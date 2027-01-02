package serviceauthoring

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
)

// Store persists v2 Workspace default policies, versioned Services, immutable
// Service revision snapshots, and Commission Service basis bindings in PostgreSQL.
type Store struct {
	pool           *pgxpool.Pool
	briefValidator *brief.Validator
	storage        boundaries.ObjectStorage
}

// Option configures optional Store dependencies.
type Option func(*Store)

// WithStorage wires public object storage for building public sample and avatar URLs.
func WithStorage(storage boundaries.ObjectStorage) Option {
	return func(s *Store) {
		s.storage = storage
	}
}

// NewStore creates a PostgreSQL-backed Service authoring store.
func NewStore(pool *pgxpool.Pool, briefValidator *brief.Validator, opts ...Option) *Store {
	store := &Store{
		pool:           pool,
		briefValidator: briefValidator,
	}
	for _, opt := range opts {
		if opt != nil {
			opt(store)
		}
	}
	return store
}

const workspaceDefaultPolicySelectColumns = `
	p.policy_id,
	p.policy_revision,
	p.workspace_id,
	p.public_designer_name,
	w.currency,
	p.included_revision_count,
	p.offered_usage_rights,
	p.terms_document,
	p.private_policy_guidance,
	p.updated_at
`

type activeServiceRow struct {
	serviceID            uuid.UUID
	slug                 string
	name                 string
	summary              string
	serviceIntakeOpen    bool
	basePriceCurrency    string
	basePriceAmount      int64
	baseTurnaroundDays   int64
	revision             int64
	overridePolicyRev    int64
	inheritIncludedRev   bool
	inheritUsageRights   bool
	inheritTermsDoc      bool
	inheritPrivateGuid   bool
	addOnGroups          []pricing.AddOnGroup
	policyConfiguration  ServicePolicyConfiguration
	serviceAgentGuidance *string
	requestFormConfig    ServiceRequestFormAuthoringConfig
}

type stagedRevisionSnapshot struct {
	workspaceID        uuid.UUID
	serviceID          uuid.UUID
	serviceRevision    int64
	slug               string
	name               string
	summary            string
	serviceIntakeOpen  bool
	publicDesignerName string
	basePrice          pricing.Money
	baseTurnaroundDays int64
	pricingBasis       pricing.ServiceBasis
	policyConfig       ServicePolicyConfiguration
	effectivePolicy    AuthorizedEffectivePolicy
	agentGuidance      *string
	requestForm        PublicRequestFormConfiguration
	recordedAt         time.Time
}

type marshaledServiceConfig struct {
	addOnGroupsJSON    []byte
	policyConfigJSON   []byte
	requestFormCfgJSON []byte
	inheritIncludedRev bool
	inheritUsageRights bool
	inheritTermsDoc    bool
	inheritPrivateGuid bool
}

// GetWorkspaceDefaultPolicy returns the current Workspace default Service Policy.
func (s *Store) GetWorkspaceDefaultPolicy(ctx context.Context, workspaceID uuid.UUID) (WorkspaceDefaultPolicy, error) {
	row := s.pool.QueryRow(ctx, `
		SELECT `+workspaceDefaultPolicySelectColumns+`
		FROM public.workspaces w
		JOIN public.workspace_default_policies p ON p.workspace_id = w.id
		WHERE w.id = $1
	`, workspaceID)
	out, err := scanWorkspaceDefaultPolicy(row)
	if err != nil {
		return WorkspaceDefaultPolicy{}, err
	}
	return out, nil
}

// UpdateWorkspaceDefaultPolicy atomically updates the Workspace default Service Policy
// and advances every affected active Service revision after pre-validating all candidate snapshots.
func (s *Store) UpdateWorkspaceDefaultPolicy(ctx context.Context, workspaceID uuid.UUID, rawPatch []byte) (WorkspaceDefaultPolicyUpdateResult, error) {
	patch, pErr := ParseWorkspaceDefaultPolicyPatch(rawPatch)
	if pErr != nil {
		return WorkspaceDefaultPolicyUpdateResult{}, pErr
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return WorkspaceDefaultPolicyUpdateResult{}, fmt.Errorf("starting workspace default policy update: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Lock workspaces before services to keep lock ordering consistent across all writers.
	current, err := scanWorkspaceDefaultPolicy(tx.QueryRow(ctx, `
		SELECT `+workspaceDefaultPolicySelectColumns+`
		FROM public.workspaces w
		JOIN public.workspace_default_policies p ON p.workspace_id = w.id
		WHERE w.id = $1
		FOR UPDATE OF w, p
	`, workspaceID))
	if err != nil {
		return WorkspaceDefaultPolicyUpdateResult{}, err
	}

	if patch.ExpectedPolicyRevision != nil && *patch.ExpectedPolicyRevision != current.PolicyRevision {
		return WorkspaceDefaultPolicyUpdateResult{}, newProblem(http.StatusConflict, CodePolicyRevisionConflict, "Workspace default policy has changed since it was last read.")
	}

	if pErr := ValidateWorkspaceDefaultPolicyPatchDomain(&patch); pErr != nil {
		return WorkspaceDefaultPolicyUpdateResult{}, pErr
	}

	next := current
	designerNameChanged := false
	includedRevChanged := false
	usageRightsChanged := false
	termsDocChanged := false
	guidanceChanged := false

	if patch.HasPublicDesignerName && patch.PublicDesignerName != current.PublicDesignerName {
		next.PublicDesignerName = patch.PublicDesignerName
		designerNameChanged = true
	}
	if patch.HasIncludedRevisionCount && patch.IncludedRevisionCount != current.IncludedRevisionCount {
		next.IncludedRevisionCount = patch.IncludedRevisionCount
		includedRevChanged = true
	}
	if patch.HasOfferedUsageRights && patch.OfferedUsageRights != current.OfferedUsageRights {
		next.OfferedUsageRights = patch.OfferedUsageRights
		usageRightsChanged = true
	}
	if patch.HasTermsDocument && !EqualJSONValues(patch.TermsDocument, current.TermsDocument) {
		next.TermsDocument = patch.TermsDocument
		termsDocChanged = true
	}
	if patch.HasPrivatePolicyGuidance && !equalStringPtr(patch.PrivatePolicyGuidance, current.PrivatePolicyGuidance) {
		next.PrivatePolicyGuidance = cloneStringPtr(patch.PrivatePolicyGuidance)
		guidanceChanged = true
	}

	if !designerNameChanged && !includedRevChanged && !usageRightsChanged && !termsDocChanged && !guidanceChanged {
		return WorkspaceDefaultPolicyUpdateResult{
			WorkspaceDefaultPolicy:       current,
			AdvancedInheritingServiceIDs: []uuid.UUID{},
		}, nil
	}

	next.PolicyRevision = current.PolicyRevision + 1
	now := time.Now().UTC()

	// Lock all active v2 Services in deterministic order before staging candidate snapshots.
	activeServices, err := lockActiveV2Services(ctx, tx, workspaceID)
	if err != nil {
		return WorkspaceDefaultPolicyUpdateResult{}, err
	}

	staged := make([]stagedRevisionSnapshot, 0, len(activeServices))
	for _, svc := range activeServices {
		affected := designerNameChanged ||
			(includedRevChanged && svc.inheritIncludedRev) ||
			(usageRightsChanged && svc.inheritUsageRights) ||
			(termsDocChanged && svc.inheritTermsDoc) ||
			(guidanceChanged && svc.inheritPrivateGuid)
		if !affected {
			continue
		}

		basePrice := pricing.Money{Currency: svc.basePriceCurrency, Amount: svc.basePriceAmount}
		if pErr := validateCatalogCurrency(basePrice, svc.addOnGroups, current.Currency); pErr != nil {
			return WorkspaceDefaultPolicyUpdateResult{}, pErr
		}

		snap, err := s.stageRevisionSnapshot(
			next,
			workspaceID,
			svc.serviceID,
			svc.revision+1,
			svc.overridePolicyRev,
			ServiceWriteCandidate{
				Slug:                               svc.slug,
				Name:                               svc.name,
				Summary:                            svc.summary,
				ServiceIntakeOpen:                  svc.serviceIntakeOpen,
				BasePrice:                          basePrice,
				BaseEstimatedTurnaroundWorkingDays: svc.baseTurnaroundDays,
				AddOnGroups:                        svc.addOnGroups,
				PolicyConfiguration:                svc.policyConfiguration,
				ServiceAgentGuidance:               svc.serviceAgentGuidance,
				RequestFormConfig:                  svc.requestFormConfig,
			},
			now,
		)
		if err != nil {
			return WorkspaceDefaultPolicyUpdateResult{}, err
		}
		staged = append(staged, snap)
	}

	var persistedRev int64
	var updatedAt time.Time
	err = tx.QueryRow(ctx, `
		UPDATE public.workspace_default_policies
		SET public_designer_name = $2,
		    included_revision_count = $3,
		    offered_usage_rights = $4,
		    terms_document = $5::jsonb,
		    private_policy_guidance = $6,
		    updated_at = $7
		WHERE workspace_id = $1
		RETURNING policy_revision, updated_at
	`,
		workspaceID,
		next.PublicDesignerName,
		next.IncludedRevisionCount,
		next.OfferedUsageRights,
		[]byte(next.TermsDocument),
		next.PrivatePolicyGuidance,
		now,
	).Scan(&persistedRev, &updatedAt)
	if err != nil {
		return WorkspaceDefaultPolicyUpdateResult{}, fmt.Errorf("updating workspace default policy: %w", err)
	}
	if persistedRev != next.PolicyRevision {
		return WorkspaceDefaultPolicyUpdateResult{}, fmt.Errorf("unexpected workspace default policy revision: got %d, want %d", persistedRev, next.PolicyRevision)
	}
	next.UpdatedAt = updatedAt.UTC()

	advancedIDs := make([]uuid.UUID, 0, len(staged))
	for _, adv := range staged {
		var returnedSvcRev int64
		err := tx.QueryRow(ctx, `
			UPDATE public.services
			SET updated_at = $2
			WHERE id = $1 AND workspace_id = $3 AND authoring_schema_version = 2 AND archived_at IS NULL
			RETURNING revision
		`, adv.serviceID, now, workspaceID).Scan(&returnedSvcRev)
		if err != nil {
			return WorkspaceDefaultPolicyUpdateResult{}, fmt.Errorf("advancing inheriting service %s: %w", adv.serviceID, err)
		}
		if returnedSvcRev != adv.serviceRevision {
			return WorkspaceDefaultPolicyUpdateResult{}, fmt.Errorf("unexpected service %s revision: got %d, want %d", adv.serviceID, returnedSvcRev, adv.serviceRevision)
		}
		if err := insertServiceRevisionSnapshot(ctx, tx, adv); err != nil {
			return WorkspaceDefaultPolicyUpdateResult{}, err
		}
		advancedIDs = append(advancedIDs, adv.serviceID)
	}

	if err := tx.Commit(ctx); err != nil {
		return WorkspaceDefaultPolicyUpdateResult{}, fmt.Errorf("committing workspace default policy update: %w", err)
	}

	return WorkspaceDefaultPolicyUpdateResult{
		WorkspaceDefaultPolicy:       next,
		AdvancedInheritingServiceIDs: advancedIDs,
	}, nil
}

// ListWorkspaceServices lists all authorized v2 Services (active and archived) in workspaceID.
func (s *Store) ListWorkspaceServices(ctx context.Context, workspaceID uuid.UUID) (WorkspaceServiceListResponse, error) {
	var workspaceIntakeOpen bool
	err := s.pool.QueryRow(ctx, `
		SELECT w.intake_open
		FROM public.workspaces w
		JOIN public.workspace_default_policies p ON p.workspace_id = w.id
		WHERE w.id = $1
	`, workspaceID).Scan(&workspaceIntakeOpen)
	if errors.Is(err, pgx.ErrNoRows) {
		return WorkspaceServiceListResponse{}, newProblem(http.StatusNotFound, CodeNotFound, "Workspace was not found.")
	}
	if err != nil {
		return WorkspaceServiceListResponse{}, fmt.Errorf("checking workspace existence: %w", err)
	}

	rows, err := s.pool.Query(ctx, `
		SELECT
			r.service_id,
			r.workspace_id,
			r.service_revision,
			r.slug,
			r.name,
			r.summary,
			r.service_intake_open,
			s.archived_at,
			r.pricing_basis,
			r.policy_configuration,
			r.effective_policy,
			r.service_agent_guidance,
			r.request_form,
			s.created_at,
			s.updated_at
		FROM public.services s
		JOIN public.service_authoring_revisions r
		  ON r.service_id = s.id AND r.service_revision = s.revision
		WHERE s.workspace_id = $1 AND s.authoring_schema_version = 2
		ORDER BY s.created_at ASC, s.id ASC
	`, workspaceID)
	if err != nil {
		return WorkspaceServiceListResponse{}, fmt.Errorf("listing workspace services: %w", err)
	}
	defer rows.Close()

	items := make([]AuthorizedServiceAuthoringRecord, 0)
	for rows.Next() {
		rec, err := scanAuthorizedServiceRecord(rows, workspaceIntakeOpen)
		if err != nil {
			return WorkspaceServiceListResponse{}, err
		}
		items = append(items, rec)
	}
	if err := rows.Err(); err != nil {
		return WorkspaceServiceListResponse{}, fmt.Errorf("iterating workspace services: %w", err)
	}
	return WorkspaceServiceListResponse{Items: items}, nil
}

// CreateWorkspaceService creates a new v2 Service at immutable revision 1.
func (s *Store) CreateWorkspaceService(ctx context.Context, workspaceID uuid.UUID, rawBody []byte) (AuthorizedServiceAuthoringRecord, error) {
	cand, pErr := ParseCreateServiceRequest(rawBody)
	if pErr != nil {
		return AuthorizedServiceAuthoringRecord{}, pErr
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("starting create service transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	wsPolicy, workspaceIntakeOpen, err := lockWorkspaceDefaultPolicyForShare(ctx, tx, workspaceID)
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, err
	}

	var slugExists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM public.services WHERE workspace_id = $1 AND slug = $2)`, workspaceID, cand.Slug).Scan(&slugExists); err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("checking service slug uniqueness: %w", err)
	}
	if slugExists {
		return AuthorizedServiceAuthoringRecord{}, newProblem(http.StatusConflict, CodeServiceSlugConflict, "A Service with this slug already exists in your Workspace.")
	}

	if pErr := ValidateServiceDomain(&cand, wsPolicy.Currency); pErr != nil {
		return AuthorizedServiceAuthoringRecord{}, pErr
	}

	serviceID := uuid.New()
	const initialRev int64 = 1
	var overrideRev int64
	if HasAnyServiceOverride(cand.PolicyConfiguration) {
		overrideRev = 1
	}

	now := time.Now().UTC()
	snap, err := s.stageRevisionSnapshot(wsPolicy, workspaceID, serviceID, initialRev, overrideRev, cand, now)
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, err
	}

	var persistedRev int64
	var createdAt, updatedAt time.Time
	err = tx.QueryRow(ctx, `
		INSERT INTO public.services (
			id,
			workspace_id,
			authoring_schema_version,
			slug,
			title,
			description,
			intake_open,
			base_price,
			created_at,
			updated_at
		) VALUES ($1, $2, 2, $3, $4, $5, $6, $7, $8, $8)
		RETURNING revision, created_at, updated_at
	`,
		serviceID,
		workspaceID,
		cand.Slug,
		cand.Name,
		cand.Summary,
		cand.ServiceIntakeOpen,
		cand.BasePrice.Amount,
		now,
	).Scan(&persistedRev, &createdAt, &updatedAt)
	if err != nil {
		if isUniqueViolation(err) {
			return AuthorizedServiceAuthoringRecord{}, newProblem(http.StatusConflict, CodeServiceSlugConflict, "A Service with this slug already exists in your Workspace.")
		}
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("inserting v2 service: %w", err)
	}
	if persistedRev != initialRev {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("unexpected initial service revision: got %d, want %d", persistedRev, initialRev)
	}

	cfgCols, err := marshalServiceConfigColumns(snap.pricingBasis.AddOnGroups, cand.PolicyConfiguration, snap.requestForm.Fields)
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, err
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO public.service_authoring_configs (
			service_id,
			workspace_id,
			base_estimated_turnaround_working_days,
			service_override_policy_revision,
			inherit_included_revision_count,
			inherit_offered_usage_rights,
			inherit_terms_document,
			inherit_private_policy_guidance,
			add_on_groups,
			policy_configuration,
			service_agent_guidance,
			request_form_config
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12::jsonb)
	`,
		serviceID,
		workspaceID,
		cand.BaseEstimatedTurnaroundWorkingDays,
		overrideRev,
		cfgCols.inheritIncludedRev,
		cfgCols.inheritUsageRights,
		cfgCols.inheritTermsDoc,
		cfgCols.inheritPrivateGuid,
		cfgCols.addOnGroupsJSON,
		cfgCols.policyConfigJSON,
		cand.ServiceAgentGuidance,
		cfgCols.requestFormCfgJSON,
	)
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("inserting service authoring config: %w", err)
	}

	if err := insertServiceRevisionSnapshot(ctx, tx, snap); err != nil {
		return AuthorizedServiceAuthoringRecord{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("committing create service transaction: %w", err)
	}

	return snap.toAuthorizedRecord(workspaceIntakeOpen, nil, createdAt.UTC(), updatedAt.UTC()), nil
}

// GetWorkspaceService returns the latest revision of one v2 Service owned by workspaceID.
func (s *Store) GetWorkspaceService(ctx context.Context, workspaceID, serviceID uuid.UUID) (AuthorizedServiceAuthoringRecord, error) {
	var workspaceIntakeOpen bool
	var rec AuthorizedServiceAuthoringRecord
	var pricingRaw, policyCfgRaw, effPolicyRaw, formRaw []byte
	err := s.pool.QueryRow(ctx, `
		SELECT
			w.intake_open,
			r.service_id,
			r.workspace_id,
			r.service_revision,
			r.slug,
			r.name,
			r.summary,
			r.service_intake_open,
			s.archived_at,
			r.pricing_basis,
			r.policy_configuration,
			r.effective_policy,
			r.service_agent_guidance,
			r.request_form,
			s.created_at,
			s.updated_at
		FROM public.services s
		JOIN public.workspaces w ON w.id = s.workspace_id
		JOIN public.service_authoring_revisions r
		  ON r.service_id = s.id AND r.service_revision = s.revision
		WHERE s.workspace_id = $1 AND s.id = $2 AND s.authoring_schema_version = 2
	`, workspaceID, serviceID).Scan(
		&workspaceIntakeOpen,
		&rec.ServiceID,
		&rec.WorkspaceID,
		&rec.ServiceRevision,
		&rec.Slug,
		&rec.Name,
		&rec.Summary,
		&rec.ServiceIntakeOpen,
		&rec.ArchivedAt,
		&pricingRaw,
		&policyCfgRaw,
		&effPolicyRaw,
		&rec.ServiceAgentGuidance,
		&formRaw,
		&rec.CreatedAt,
		&rec.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return AuthorizedServiceAuthoringRecord{}, newProblem(http.StatusNotFound, CodeNotFound, "Service was not found.")
	}
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("reading workspace service: %w", err)
	}
	if err := decodeServiceRecordJSON(&rec, workspaceIntakeOpen, pricingRaw, policyCfgRaw, effPolicyRaw, formRaw); err != nil {
		return AuthorizedServiceAuthoringRecord{}, err
	}
	return rec, nil
}

// UpdateWorkspaceService partially updates a non-archived v2 Service and publishes a new immutable revision.
func (s *Store) UpdateWorkspaceService(ctx context.Context, workspaceID, serviceID uuid.UUID, rawPatch []byte) (AuthorizedServiceAuthoringRecord, error) {
	patch, pErr := ParseUpdateServiceRequest(rawPatch)
	if pErr != nil {
		return AuthorizedServiceAuthoringRecord{}, pErr
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("starting update service transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Lock workspaces before services for deadlock freedom with Workspace default policy updates.
	wsPolicy, workspaceIntakeOpen, err := lockWorkspaceDefaultPolicyForShare(ctx, tx, workspaceID)
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, err
	}

	var (
		curSlug           string
		curName           string
		curSummary        string
		curIntakeOpen     bool
		curBaseAmount     int64
		curTurnaroundDays int64
		curRevision       int64
		archivedAt        *time.Time
		createdAt         time.Time
		curOverrideRev    int64
		curAddOnGroupsRaw []byte
		curPolicyCfgRaw   []byte
		curAgentGuidance  *string
		curFormCfgRaw     []byte
	)
	err = tx.QueryRow(ctx, `
		SELECT
			s.slug,
			s.title,
			s.description,
			s.intake_open,
			s.base_price,
			c.base_estimated_turnaround_working_days,
			s.revision,
			s.archived_at,
			s.created_at,
			c.service_override_policy_revision,
			c.add_on_groups,
			c.policy_configuration,
			c.service_agent_guidance,
			c.request_form_config
		FROM public.services s
		JOIN public.service_authoring_configs c ON c.service_id = s.id
		WHERE s.workspace_id = $1 AND s.id = $2 AND s.authoring_schema_version = 2
		FOR UPDATE OF s, c
	`, workspaceID, serviceID).Scan(
		&curSlug,
		&curName,
		&curSummary,
		&curIntakeOpen,
		&curBaseAmount,
		&curTurnaroundDays,
		&curRevision,
		&archivedAt,
		&createdAt,
		&curOverrideRev,
		&curAddOnGroupsRaw,
		&curPolicyCfgRaw,
		&curAgentGuidance,
		&curFormCfgRaw,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return AuthorizedServiceAuthoringRecord{}, newProblem(http.StatusNotFound, CodeNotFound, "Service was not found.")
	}
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("locking service for update: %w", err)
	}

	if archivedAt != nil {
		return AuthorizedServiceAuthoringRecord{}, newProblem(http.StatusConflict, CodeServiceArchived, "Archived Services cannot be modified.")
	}
	if patch.ExpectedServiceRevision != nil && *patch.ExpectedServiceRevision != curRevision {
		return AuthorizedServiceAuthoringRecord{}, newProblem(http.StatusConflict, CodeServiceRevisionConflict, "Service has changed since it was last read.")
	}

	// Read the current revision's base_price_currency in a separate statement after
	// locking s and c FOR UPDATE so PostgreSQL Read Committed EPQ never drops the row
	// when a concurrent writer commits a newer revision snapshot.
	var curBaseCurrency string
	err = tx.QueryRow(ctx, `
		SELECT base_price_currency
		FROM public.service_authoring_revisions
		WHERE service_id = $1 AND service_revision = $2
	`, serviceID, curRevision).Scan(&curBaseCurrency)
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("reading current service base price currency: %w", err)
	}

	var curAddOnGroups []pricing.AddOnGroup
	if err := json.Unmarshal(curAddOnGroupsRaw, &curAddOnGroups); err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("decoding stored addOnGroups: %w", err)
	}
	var curPolicyCfg ServicePolicyConfiguration
	if err := json.Unmarshal(curPolicyCfgRaw, &curPolicyCfg); err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("decoding stored policyConfiguration: %w", err)
	}
	var curFormCfg ServiceRequestFormAuthoringConfig
	if err := json.Unmarshal(curFormCfgRaw, &curFormCfg); err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("decoding stored requestFormConfig: %w", err)
	}

	cand := ServiceWriteCandidate{
		Slug:                               curSlug,
		Name:                               curName,
		Summary:                            curSummary,
		ServiceIntakeOpen:                  curIntakeOpen,
		BasePrice:                          pricing.Money{Currency: curBaseCurrency, Amount: curBaseAmount},
		BaseEstimatedTurnaroundWorkingDays: curTurnaroundDays,
		AddOnGroups:                        curAddOnGroups,
		ServiceAgentGuidance:               curAgentGuidance,
		RequestFormConfig:                  curFormCfg,
	}

	if patch.Slug != nil {
		cand.Slug = *patch.Slug
	}
	if cand.Slug != curSlug {
		var slugConflict bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM public.services WHERE workspace_id = $1 AND slug = $2 AND id <> $3)`, workspaceID, cand.Slug, serviceID).Scan(&slugConflict); err != nil {
			return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("checking updated slug uniqueness: %w", err)
		}
		if slugConflict {
			return AuthorizedServiceAuthoringRecord{}, newProblem(http.StatusConflict, CodeServiceSlugConflict, "A Service with this slug already exists in your Workspace.")
		}
	}
	if patch.Name != nil {
		cand.Name = *patch.Name
	}
	if patch.Summary != nil {
		cand.Summary = *patch.Summary
	}
	if patch.ServiceIntakeOpen != nil {
		cand.ServiceIntakeOpen = *patch.ServiceIntakeOpen
	}
	if patch.BasePrice != nil {
		cand.BasePrice = *patch.BasePrice
	}
	if patch.BaseEstimatedTurnaroundWorkingDays != nil {
		cand.BaseEstimatedTurnaroundWorkingDays = *patch.BaseEstimatedTurnaroundWorkingDays
	}
	if patch.HasAddOnGroups {
		cand.AddOnGroups = patch.AddOnGroups
	}
	if patch.HasPolicyConfiguration {
		cand.RawPolicyConfiguration = patch.RawPolicyConfiguration
	} else {
		rawMap, err := decodeStoredObjectMap(curPolicyCfgRaw)
		if err != nil {
			return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("decoding stored policyConfiguration map: %w", err)
		}
		cand.RawPolicyConfiguration = rawMap
	}
	if patch.HasServiceAgentGuidance {
		cand.ServiceAgentGuidance = patch.ServiceAgentGuidance
	}
	if patch.HasRequestFormConfig {
		cand.RequestFormConfig = patch.RequestFormConfig
		cand.RawRequestFormFields = patch.RawRequestFormFields
	} else {
		rawFields, err := decodeStoredFieldMaps(curFormCfg.Fields)
		if err != nil {
			return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("decoding stored requestFormConfig fields: %w", err)
		}
		cand.RawRequestFormFields = rawFields
	}

	if pErr := ValidateServiceDomain(&cand, wsPolicy.Currency); pErr != nil {
		return AuthorizedServiceAuthoringRecord{}, pErr
	}

	nextRev := curRevision + 1
	nextOverrideRev := curOverrideRev
	if !EqualPolicyConfigurations(cand.PolicyConfiguration, curPolicyCfg) && HasAnyServiceOverride(cand.PolicyConfiguration) {
		nextOverrideRev = curOverrideRev + 1
	}

	now := time.Now().UTC()
	snap, err := s.stageRevisionSnapshot(wsPolicy, workspaceID, serviceID, nextRev, nextOverrideRev, cand, now)
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, err
	}

	var persistedRev int64
	err = tx.QueryRow(ctx, `
		UPDATE public.services
		SET slug = $3,
		    title = $4,
		    description = $5,
		    intake_open = $6,
		    base_price = $7,
		    updated_at = $8
		WHERE workspace_id = $1 AND id = $2 AND authoring_schema_version = 2
		RETURNING revision
	`,
		workspaceID,
		serviceID,
		cand.Slug,
		cand.Name,
		cand.Summary,
		cand.ServiceIntakeOpen,
		cand.BasePrice.Amount,
		now,
	).Scan(&persistedRev)
	if err != nil {
		if isUniqueViolation(err) {
			return AuthorizedServiceAuthoringRecord{}, newProblem(http.StatusConflict, CodeServiceSlugConflict, "A Service with this slug already exists in your Workspace.")
		}
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("updating v2 service: %w", err)
	}
	if persistedRev != nextRev {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("unexpected updated service revision: got %d, want %d", persistedRev, nextRev)
	}

	cfgCols, err := marshalServiceConfigColumns(snap.pricingBasis.AddOnGroups, cand.PolicyConfiguration, snap.requestForm.Fields)
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, err
	}

	_, err = tx.Exec(ctx, `
		UPDATE public.service_authoring_configs
		SET base_estimated_turnaround_working_days = $2,
		    service_override_policy_revision = $3,
		    inherit_included_revision_count = $4,
		    inherit_offered_usage_rights = $5,
		    inherit_terms_document = $6,
		    inherit_private_policy_guidance = $7,
		    add_on_groups = $8::jsonb,
		    policy_configuration = $9::jsonb,
		    service_agent_guidance = $10,
		    request_form_config = $11::jsonb
		WHERE service_id = $1
	`,
		serviceID,
		cand.BaseEstimatedTurnaroundWorkingDays,
		nextOverrideRev,
		cfgCols.inheritIncludedRev,
		cfgCols.inheritUsageRights,
		cfgCols.inheritTermsDoc,
		cfgCols.inheritPrivateGuid,
		cfgCols.addOnGroupsJSON,
		cfgCols.policyConfigJSON,
		cand.ServiceAgentGuidance,
		cfgCols.requestFormCfgJSON,
	)
	if err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("updating service authoring config: %w", err)
	}

	if err := insertServiceRevisionSnapshot(ctx, tx, snap); err != nil {
		return AuthorizedServiceAuthoringRecord{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("committing update service transaction: %w", err)
	}

	return snap.toAuthorizedRecord(workspaceIntakeOpen, nil, createdAt.UTC(), now), nil
}

// GetWorkspaceServiceRevision returns one immutable historical or latest Service revision snapshot.
func (s *Store) GetWorkspaceServiceRevision(ctx context.Context, workspaceID, serviceID uuid.UUID, serviceRevision int64) (AuthorizedServiceRevisionSnapshot, error) {
	var snap AuthorizedServiceRevisionSnapshot
	var latestRev int64
	var pricingRaw, policyCfgRaw, effPolicyRaw, formRaw []byte
	err := s.pool.QueryRow(ctx, `
		SELECT
			r.service_id,
			r.workspace_id,
			r.service_revision,
			s.revision,
			r.slug,
			r.name,
			r.summary,
			r.service_intake_open,
			r.pricing_basis,
			r.policy_configuration,
			r.effective_policy,
			r.service_agent_guidance,
			r.request_form,
			r.recorded_at
		FROM public.service_authoring_revisions r
		JOIN public.services s ON s.id = r.service_id
		WHERE s.workspace_id = $1
		  AND r.service_id = $2
		  AND r.service_revision = $3
		  AND s.authoring_schema_version = 2
	`, workspaceID, serviceID, serviceRevision).Scan(
		&snap.ServiceID,
		&snap.WorkspaceID,
		&snap.ServiceRevision,
		&latestRev,
		&snap.Slug,
		&snap.Name,
		&snap.Summary,
		&snap.ServiceIntakeOpen,
		&pricingRaw,
		&policyCfgRaw,
		&effPolicyRaw,
		&snap.ServiceAgentGuidance,
		&formRaw,
		&snap.RecordedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return AuthorizedServiceRevisionSnapshot{}, newProblem(http.StatusNotFound, CodeNotFound, "Service revision was not found.")
	}
	if err != nil {
		return AuthorizedServiceRevisionSnapshot{}, fmt.Errorf("reading service revision snapshot: %w", err)
	}
	snap.LatestServiceRevision = latestRev
	snap.IsLatestRevision = snap.ServiceRevision == latestRev
	snap.RecordedAt = snap.RecordedAt.UTC()
	if err := decodeSnapshotJSON(&snap, pricingRaw, policyCfgRaw, effPolicyRaw, formRaw); err != nil {
		return AuthorizedServiceRevisionSnapshot{}, err
	}
	return snap, nil
}

type nullableProfileMedia struct {
	id          *uuid.UUID
	fileName    *string
	contentType *string
	sizeBytes   *int64
	storageKey  *string
	altText     *string
}

func (m nullableProfileMedia) toPublicMediaAsset(storage boundaries.ObjectStorage) *PublicMediaAsset {
	if storage == nil || m.id == nil || m.fileName == nil || m.contentType == nil || m.sizeBytes == nil || m.storageKey == nil {
		return nil
	}
	publicURL := storage.PublicURL(*m.storageKey)
	if !isValidPublicHTTPSURL(publicURL) {
		return nil
	}
	return &PublicMediaAsset{
		MediaID:     *m.id,
		FileName:    *m.fileName,
		ContentType: *m.contentType,
		SizeBytes:   *m.sizeBytes,
		URL:         publicURL,
		AltText:     m.altText,
	}
}

// GetPublicServiceDetailProjection loads the latest active published revision snapshot for
// (designerSlug, serviceSlug) across current and retired Designer slugs, and projects it into
// the Client-safe PublicServiceDetail with all four additive M03.1 properties and zero private fields.
func (s *Store) GetPublicServiceDetailProjection(ctx context.Context, designerSlug, serviceSlug string) (PublicServiceDetail, error) {
	if !isValidSlug(designerSlug) {
		return PublicServiceDetail{}, newPointerProblem(http.StatusBadRequest, CodeInvalidRequest, "/designerSlug", "Invalid designerSlug path parameter.")
	}
	if !isValidSlug(serviceSlug) {
		return PublicServiceDetail{}, newPointerProblem(http.StatusBadRequest, CodeInvalidRequest, "/serviceSlug", "Invalid serviceSlug path parameter.")
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{
		IsoLevel:   pgx.RepeatableRead,
		AccessMode: pgx.ReadOnly,
	})
	if err != nil {
		return PublicServiceDetail{}, fmt.Errorf("starting public service detail read transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var (
		snap                  AuthorizedServiceRevisionSnapshot
		publicDesignerName    string
		profileDisplayName    string
		canonicalDesignerSlug string
		workspaceIntakeOpen   bool
		profilePublished      bool
		pricingRaw, policyRaw []byte
		effPolicyRaw, formRaw []byte
		avatarRow             nullableProfileMedia
	)
	err = tx.QueryRow(ctx, `
		SELECT
			r.service_id,
			r.workspace_id,
			r.service_revision,
			s.revision,
			r.slug,
			r.name,
			r.summary,
			s.intake_open,
			r.public_designer_name,
			COALESCE(p.public_designer_name, r.public_designer_name),
			w.designer_slug,
			w.intake_open,
			w.profile_published,
			r.pricing_basis,
			r.policy_configuration,
			r.effective_policy,
			r.service_agent_guidance,
			r.request_form,
			r.recorded_at,
			pm.id,
			pm.file_name,
			pm.content_type,
			pm.size_bytes,
			pm.storage_key,
			pm.alt_text
		FROM public.workspace_slug_aliases alias
		JOIN public.workspaces w ON w.id = alias.workspace_id
		JOIN public.services s ON s.workspace_id = w.id
		JOIN public.service_authoring_revisions r
		  ON r.service_id = s.id AND r.service_revision = s.revision
		LEFT JOIN public.workspace_default_policies p
		  ON p.workspace_id = w.id
		LEFT JOIN public.profile_media pm
		  ON pm.id = w.avatar_media_id
		 AND pm.workspace_id = w.id
		 AND w.profile_published = TRUE
		 AND pm.purpose = 'avatar'
		 AND pm.is_public = TRUE
		 AND pm.status = 'Claimed'
		 AND pm.storage_key LIKE 'public/%'
		 AND pm.content_type IN ('image/png', 'image/jpeg', 'image/webp')
		WHERE alias.slug = $1
		  AND s.slug = $2
		  AND s.published = TRUE
		  AND s.archived_at IS NULL
		  AND s.authoring_schema_version = 2
	`, designerSlug, serviceSlug).Scan(
		&snap.ServiceID,
		&snap.WorkspaceID,
		&snap.ServiceRevision,
		&snap.LatestServiceRevision,
		&snap.Slug,
		&snap.Name,
		&snap.Summary,
		&snap.ServiceIntakeOpen,
		&publicDesignerName,
		&profileDisplayName,
		&canonicalDesignerSlug,
		&workspaceIntakeOpen,
		&profilePublished,
		&pricingRaw,
		&policyRaw,
		&effPolicyRaw,
		&snap.ServiceAgentGuidance,
		&formRaw,
		&snap.RecordedAt,
		&avatarRow.id,
		&avatarRow.fileName,
		&avatarRow.contentType,
		&avatarRow.sizeBytes,
		&avatarRow.storageKey,
		&avatarRow.altText,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return PublicServiceDetail{}, newProblem(http.StatusNotFound, CodeNotFound, "Service was not found.")
	}
	if err != nil {
		return PublicServiceDetail{}, fmt.Errorf("reading public service detail snapshot: %w", err)
	}
	snap.IsLatestRevision = true
	snap.RecordedAt = snap.RecordedAt.UTC()
	if err := decodeSnapshotJSON(&snap, pricingRaw, policyRaw, effPolicyRaw, formRaw); err != nil {
		return PublicServiceDetail{}, err
	}

	samples, err := s.loadPublicServiceSamples(ctx, tx, snap.WorkspaceID, snap.ServiceID)
	if err != nil {
		return PublicServiceDetail{}, err
	}

	var avatar *PublicMediaAsset
	if profilePublished {
		avatar = avatarRow.toPublicMediaAsset(s.storage)
	}
	return projectPublicServiceDetailWithStorefront(snap, publicDesignerName, workspaceIntakeOpen, publicServiceStorefrontInput{
		requestedDesignerSlug: designerSlug,
		canonicalDesignerSlug: canonicalDesignerSlug,
		profilePublished:      profilePublished,
		profileDisplayName:    profileDisplayName,
		avatar:                avatar,
		samples:               samples,
	})
}

func (s *Store) loadPublicServiceSamples(ctx context.Context, tx pgx.Tx, workspaceID, serviceID uuid.UUID) ([]PublicServiceSample, error) {
	samples := []PublicServiceSample{}
	if s.storage == nil {
		return samples, nil
	}

	rows, err := tx.Query(ctx, `
		SELECT f.id, f.file_name, f.content_type, f.size_bytes, f.storage_key, ss.alt_text
		FROM public.service_samples ss
		JOIN public.file_uploads f ON f.id = ss.file_id
		WHERE ss.service_id = $1
		  AND f.workspace_id = $2
		  AND f.service_id = $1
		  AND f.scope = 'service_sample'
		  AND f.is_public = TRUE
		  AND f.status = 'Claimed'
		  AND f.storage_key LIKE 'public/%'
		  AND f.content_type IN ('image/png', 'image/jpeg', 'image/webp')
		ORDER BY ss.position ASC, f.id ASC
		LIMIT 50
	`, serviceID, workspaceID)
	if err != nil {
		return nil, fmt.Errorf("loading public service samples: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var sample PublicServiceSample
		var storageKey string
		if err := rows.Scan(
			&sample.SampleID,
			&sample.FileName,
			&sample.ContentType,
			&sample.SizeBytes,
			&storageKey,
			&sample.AltText,
		); err != nil {
			return nil, fmt.Errorf("scanning public service sample: %w", err)
		}
		publicURL := s.storage.PublicURL(storageKey)
		if !isValidPublicHTTPSURL(publicURL) {
			continue
		}
		sample.URL = publicURL
		samples = append(samples, sample)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterating public service samples: %w", err)
	}
	return samples, nil
}

// BindCommissionServiceBasis atomically verifies Workspace, Commission, and immutable Service
// revision ownership and binds the Commission to (serviceId, serviceRevision).
func (s *Store) BindCommissionServiceBasis(ctx context.Context, workspaceID, commissionID, serviceID uuid.UUID, serviceRevision int64) (CommissionServiceBasisRecord, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return CommissionServiceBasisRecord{}, fmt.Errorf("starting bind commission basis transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Lock the Workspace row FOR KEY SHARE first to maintain workspaces-before-services
	// lock ordering with UpdateWorkspaceDefaultPolicy before the FK check on INSERT.
	var lockedWorkspaceID uuid.UUID
	err = tx.QueryRow(ctx, `
		SELECT id
		FROM public.workspaces
		WHERE id = $1
		FOR KEY SHARE
	`, workspaceID).Scan(&lockedWorkspaceID)
	if errors.Is(err, pgx.ErrNoRows) {
		return CommissionServiceBasisRecord{}, newProblem(http.StatusNotFound, CodeNotFound, "Commission or Service revision was not found in this Workspace.")
	}
	if err != nil {
		return CommissionServiceBasisRecord{}, fmt.Errorf("locking workspace for commission basis binding: %w", err)
	}

	var latestRev int64
	err = tx.QueryRow(ctx, `
		SELECT s.revision
		FROM public.commissions c
		JOIN public.services s ON s.id = c.service_id AND s.workspace_id = c.workspace_id
		JOIN public.service_authoring_revisions r
		  ON r.service_id = s.id AND r.workspace_id = s.workspace_id AND r.service_revision = $4
		WHERE c.id = $1 AND c.workspace_id = $2 AND c.service_id = $3 AND s.authoring_schema_version = 2
		FOR SHARE OF c, s
	`, commissionID, workspaceID, serviceID, serviceRevision).Scan(&latestRev)
	if errors.Is(err, pgx.ErrNoRows) {
		return CommissionServiceBasisRecord{}, newProblem(http.StatusNotFound, CodeNotFound, "Commission or Service revision was not found in this Workspace.")
	}
	if err != nil {
		return CommissionServiceBasisRecord{}, fmt.Errorf("verifying commission basis scope: %w", err)
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO public.commission_service_bases (
			commission_id, workspace_id, service_id, submitted_service_revision, active_service_revision
		) VALUES ($1, $2, $3, $4, $4)
	`, commissionID, workspaceID, serviceID, serviceRevision)
	if err != nil {
		return CommissionServiceBasisRecord{}, fmt.Errorf("binding commission service basis: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return CommissionServiceBasisRecord{}, fmt.Errorf("committing commission service basis: %w", err)
	}

	basisRef := ServiceRevisionRef{
		ServiceID:       serviceID,
		ServiceRevision: serviceRevision,
		EffectivePolicyRef: pricing.ServicePolicySourceRef{
			Kind:     pricing.SourceKindServicePolicy,
			ID:       serviceID,
			Revision: serviceRevision,
		},
	}
	return CommissionServiceBasisRecord{
		CommissionID:          commissionID,
		SubmittedBasis:        basisRef,
		ActiveBasis:           basisRef,
		LatestServiceRevision: latestRev,
		RebaseAvailable:       latestRev > serviceRevision,
		RebaseHistory:         []CommissionServiceBasisRebaseEntry{},
	}, nil
}

// GetCommissionServiceBasis returns a Commission's submitted/active basis record and its bound snapshot.
func (s *Store) GetCommissionServiceBasis(ctx context.Context, workspaceID, commissionID uuid.UUID) (CommissionServiceBasisRecord, AuthorizedServiceRevisionSnapshot, error) {
	var serviceID uuid.UUID
	var submittedRev, activeRev, latestRev int64
	err := s.pool.QueryRow(ctx, `
		SELECT b.service_id, b.submitted_service_revision, b.active_service_revision, s.revision
		FROM public.commission_service_bases b
		JOIN public.services s ON s.id = b.service_id AND s.workspace_id = b.workspace_id
		WHERE b.workspace_id = $1 AND b.commission_id = $2
	`, workspaceID, commissionID).Scan(&serviceID, &submittedRev, &activeRev, &latestRev)
	if errors.Is(err, pgx.ErrNoRows) {
		return CommissionServiceBasisRecord{}, AuthorizedServiceRevisionSnapshot{}, newProblem(http.StatusNotFound, CodeNotFound, "Commission Service basis was not found.")
	}
	if err != nil {
		return CommissionServiceBasisRecord{}, AuthorizedServiceRevisionSnapshot{}, fmt.Errorf("reading commission service basis: %w", err)
	}
	snap, err := s.GetWorkspaceServiceRevision(ctx, workspaceID, serviceID, activeRev)
	if err != nil {
		return CommissionServiceBasisRecord{}, AuthorizedServiceRevisionSnapshot{}, err
	}
	return CommissionServiceBasisRecord{
		CommissionID: commissionID,
		SubmittedBasis: ServiceRevisionRef{
			ServiceID:       serviceID,
			ServiceRevision: submittedRev,
			EffectivePolicyRef: pricing.ServicePolicySourceRef{
				Kind:     pricing.SourceKindServicePolicy,
				ID:       serviceID,
				Revision: submittedRev,
			},
		},
		ActiveBasis: ServiceRevisionRef{
			ServiceID:       serviceID,
			ServiceRevision: activeRev,
			EffectivePolicyRef: pricing.ServicePolicySourceRef{
				Kind:     pricing.SourceKindServicePolicy,
				ID:       serviceID,
				Revision: activeRev,
			},
		},
		LatestServiceRevision: latestRev,
		RebaseAvailable:       latestRev > activeRev,
		RebaseHistory:         []CommissionServiceBasisRebaseEntry{},
	}, snap, nil
}

func (s *Store) stageRevisionSnapshot(
	wsPolicy WorkspaceDefaultPolicy,
	workspaceID, serviceID uuid.UUID,
	serviceRevision, overrideRevision int64,
	cand ServiceWriteCandidate,
	recordedAt time.Time,
) (stagedRevisionSnapshot, error) {
	effectivePolicy, pErr := ResolveEffectivePolicy(
		wsPolicy,
		serviceID,
		serviceRevision,
		overrideRevision,
		cand.Name,
		cand.BasePrice,
		cand.BaseEstimatedTurnaroundWorkingDays,
		cand.PolicyConfiguration,
	)
	if pErr != nil {
		return stagedRevisionSnapshot{}, pErr
	}

	pricingBasis := BuildAuthorizedPricingBasis(
		serviceID,
		serviceRevision,
		cand.BasePrice,
		cand.BaseEstimatedTurnaroundWorkingDays,
		cand.AddOnGroups,
		effectivePolicy.EffectivePolicyRef,
		cand.ServiceAgentGuidance,
	)
	fields := cand.RequestFormConfig.Fields
	if fields == nil {
		fields = []json.RawMessage{}
	}
	requestForm := PublicRequestFormConfiguration{
		SchemaVersion:   2,
		ServiceID:       serviceID,
		ServiceRevision: serviceRevision,
		Fields:          fields,
	}
	if err := CrossVerifyWithPricingAndBrief(s.briefValidator, pricingBasis, requestForm); err != nil {
		return stagedRevisionSnapshot{}, err
	}

	return stagedRevisionSnapshot{
		workspaceID:        workspaceID,
		serviceID:          serviceID,
		serviceRevision:    serviceRevision,
		slug:               cand.Slug,
		name:               cand.Name,
		summary:            cand.Summary,
		serviceIntakeOpen:  cand.ServiceIntakeOpen,
		publicDesignerName: wsPolicy.PublicDesignerName,
		basePrice:          cand.BasePrice,
		baseTurnaroundDays: cand.BaseEstimatedTurnaroundWorkingDays,
		pricingBasis:       pricingBasis,
		policyConfig:       cand.PolicyConfiguration,
		effectivePolicy:    effectivePolicy,
		agentGuidance:      cand.ServiceAgentGuidance,
		requestForm:        requestForm,
		recordedAt:         recordedAt,
	}, nil
}

func (st stagedRevisionSnapshot) toAuthorizedRecord(workspaceIntakeOpen bool, archivedAt *time.Time, createdAt, updatedAt time.Time) AuthorizedServiceAuthoringRecord {
	return AuthorizedServiceAuthoringRecord{
		ServiceID:            st.serviceID,
		WorkspaceID:          st.workspaceID,
		ServiceRevision:      st.serviceRevision,
		Slug:                 st.slug,
		Name:                 st.name,
		Summary:              st.summary,
		ServiceIntakeOpen:    st.serviceIntakeOpen,
		WorkspaceIntakeOpen:  workspaceIntakeOpen,
		ArchivedAt:           archivedAt,
		PricingBasis:         st.pricingBasis,
		PolicyConfiguration:  st.policyConfig,
		EffectivePolicy:      st.effectivePolicy,
		ServiceAgentGuidance: st.agentGuidance,
		RequestForm:          st.requestForm,
		CreatedAt:            createdAt,
		UpdatedAt:            updatedAt,
	}
}

func scanWorkspaceDefaultPolicy(row pgx.Row) (WorkspaceDefaultPolicy, error) {
	var out WorkspaceDefaultPolicy
	var termsRaw []byte
	err := row.Scan(
		&out.PolicyID,
		&out.PolicyRevision,
		&out.WorkspaceID,
		&out.PublicDesignerName,
		&out.Currency,
		&out.IncludedRevisionCount,
		&out.OfferedUsageRights,
		&termsRaw,
		&out.PrivatePolicyGuidance,
		&out.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return WorkspaceDefaultPolicy{}, newProblem(http.StatusNotFound, CodeNotFound, "Workspace default policy was not found.")
	}
	if err != nil {
		return WorkspaceDefaultPolicy{}, fmt.Errorf("reading workspace default policy: %w", err)
	}
	out.TermsDocument = json.RawMessage(termsRaw)
	out.UpdatedAt = out.UpdatedAt.UTC()
	return out, nil
}

func lockWorkspaceDefaultPolicyForShare(ctx context.Context, tx pgx.Tx, workspaceID uuid.UUID) (WorkspaceDefaultPolicy, bool, error) {
	var intakeOpen bool
	var wsPolicy WorkspaceDefaultPolicy
	var termsRaw []byte
	err := tx.QueryRow(ctx, `
		SELECT
			w.intake_open,
			`+workspaceDefaultPolicySelectColumns+`
		FROM public.workspaces w
		JOIN public.workspace_default_policies p ON p.workspace_id = w.id
		WHERE w.id = $1
		FOR KEY SHARE OF w
		FOR SHARE OF p
	`, workspaceID).Scan(
		&intakeOpen,
		&wsPolicy.PolicyID,
		&wsPolicy.PolicyRevision,
		&wsPolicy.WorkspaceID,
		&wsPolicy.PublicDesignerName,
		&wsPolicy.Currency,
		&wsPolicy.IncludedRevisionCount,
		&wsPolicy.OfferedUsageRights,
		&termsRaw,
		&wsPolicy.PrivatePolicyGuidance,
		&wsPolicy.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return WorkspaceDefaultPolicy{}, false, newProblem(http.StatusNotFound, CodeNotFound, "Workspace default policy was not found.")
	}
	if err != nil {
		return WorkspaceDefaultPolicy{}, false, fmt.Errorf("locking workspace default policy: %w", err)
	}
	wsPolicy.TermsDocument = json.RawMessage(termsRaw)
	wsPolicy.UpdatedAt = wsPolicy.UpdatedAt.UTC()
	return wsPolicy, intakeOpen, nil
}

func lockActiveV2Services(ctx context.Context, tx pgx.Tx, workspaceID uuid.UUID) ([]activeServiceRow, error) {
	rows, err := tx.Query(ctx, `
		SELECT
			s.id,
			s.slug,
			s.title,
			s.description,
			s.intake_open,
			s.base_price,
			c.base_estimated_turnaround_working_days,
			s.revision,
			c.service_override_policy_revision,
			c.inherit_included_revision_count,
			c.inherit_offered_usage_rights,
			c.inherit_terms_document,
			c.inherit_private_policy_guidance,
			c.add_on_groups,
			c.policy_configuration,
			c.service_agent_guidance,
			c.request_form_config
		FROM public.services s
		JOIN public.service_authoring_configs c ON c.service_id = s.id
		WHERE s.workspace_id = $1
		  AND s.authoring_schema_version = 2
		  AND s.archived_at IS NULL
		ORDER BY s.created_at ASC, s.id ASC
		FOR UPDATE OF s, c
	`, workspaceID)
	if err != nil {
		return nil, fmt.Errorf("locking active workspace services: %w", err)
	}
	defer rows.Close()

	out := make([]activeServiceRow, 0)
	for rows.Next() {
		var r activeServiceRow
		var addOnsRaw, policyCfgRaw, formCfgRaw []byte
		if err := rows.Scan(
			&r.serviceID,
			&r.slug,
			&r.name,
			&r.summary,
			&r.serviceIntakeOpen,
			&r.basePriceAmount,
			&r.baseTurnaroundDays,
			&r.revision,
			&r.overridePolicyRev,
			&r.inheritIncludedRev,
			&r.inheritUsageRights,
			&r.inheritTermsDoc,
			&r.inheritPrivateGuid,
			&addOnsRaw,
			&policyCfgRaw,
			&r.serviceAgentGuidance,
			&formCfgRaw,
		); err != nil {
			return nil, fmt.Errorf("scanning active service: %w", err)
		}
		if err := json.Unmarshal(addOnsRaw, &r.addOnGroups); err != nil {
			return nil, fmt.Errorf("decoding service addOnGroups: %w", err)
		}
		if err := json.Unmarshal(policyCfgRaw, &r.policyConfiguration); err != nil {
			return nil, fmt.Errorf("decoding service policyConfiguration: %w", err)
		}
		if err := json.Unmarshal(formCfgRaw, &r.requestFormConfig); err != nil {
			return nil, fmt.Errorf("decoding service requestFormConfig: %w", err)
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterating active services: %w", err)
	}
	if len(out) == 0 {
		return out, nil
	}

	// Read each locked Service's current revision base_price_currency in a separate
	// statement so PostgreSQL Read Committed EPQ cannot miss newly committed snapshots.
	currRows, err := tx.Query(ctx, `
		SELECT r.service_id, r.base_price_currency
		FROM public.service_authoring_revisions r
		JOIN public.services s
		  ON s.id = r.service_id AND s.revision = r.service_revision
		WHERE s.workspace_id = $1
		  AND s.authoring_schema_version = 2
		  AND s.archived_at IS NULL
	`, workspaceID)
	if err != nil {
		return nil, fmt.Errorf("reading active service base price currencies: %w", err)
	}
	defer currRows.Close()

	currencies := make(map[uuid.UUID]string, len(out))
	for currRows.Next() {
		var svcID uuid.UUID
		var curr string
		if err := currRows.Scan(&svcID, &curr); err != nil {
			return nil, fmt.Errorf("scanning active service base price currency: %w", err)
		}
		currencies[svcID] = curr
	}
	if err := currRows.Err(); err != nil {
		return nil, fmt.Errorf("iterating active service base price currencies: %w", err)
	}
	for i := range out {
		curr, ok := currencies[out[i].serviceID]
		if !ok {
			return nil, fmt.Errorf("missing revision snapshot currency for service %s revision %d", out[i].serviceID, out[i].revision)
		}
		out[i].basePriceCurrency = curr
	}
	return out, nil
}

func marshalServiceConfigColumns(addOnGroups []pricing.AddOnGroup, policyConfig ServicePolicyConfiguration, fields []json.RawMessage) (marshaledServiceConfig, error) {
	addOnGroupsJSON, err := json.Marshal(addOnGroups)
	if err != nil {
		return marshaledServiceConfig{}, fmt.Errorf("marshaling addOnGroups: %w", err)
	}
	policyConfigJSON, err := json.Marshal(policyConfig)
	if err != nil {
		return marshaledServiceConfig{}, fmt.Errorf("marshaling policyConfiguration: %w", err)
	}
	requestFormCfgJSON, err := json.Marshal(ServiceRequestFormAuthoringConfig{SchemaVersion: 2, Fields: fields})
	if err != nil {
		return marshaledServiceConfig{}, fmt.Errorf("marshaling requestFormConfig: %w", err)
	}
	return marshaledServiceConfig{
		addOnGroupsJSON:    addOnGroupsJSON,
		policyConfigJSON:   policyConfigJSON,
		requestFormCfgJSON: requestFormCfgJSON,
		inheritIncludedRev: policyConfig.IncludedRevisionCount.Mode == PolicyRuleModeInherit,
		inheritUsageRights: policyConfig.OfferedUsageRights.Mode == PolicyRuleModeInherit,
		inheritTermsDoc:    policyConfig.TermsDocument.Mode == PolicyRuleModeInherit,
		inheritPrivateGuid: policyConfig.PrivatePolicyGuidance.Mode == PolicyRuleModeInherit,
	}, nil
}

func insertServiceRevisionSnapshot(ctx context.Context, tx pgx.Tx, snap stagedRevisionSnapshot) error {
	pricingJSON, err := json.Marshal(snap.pricingBasis)
	if err != nil {
		return fmt.Errorf("marshaling pricingBasis snapshot: %w", err)
	}
	policyCfgJSON, err := json.Marshal(snap.policyConfig)
	if err != nil {
		return fmt.Errorf("marshaling policyConfiguration snapshot: %w", err)
	}
	effPolicyJSON, err := json.Marshal(snap.effectivePolicy)
	if err != nil {
		return fmt.Errorf("marshaling effectivePolicy snapshot: %w", err)
	}
	formJSON, err := json.Marshal(snap.requestForm)
	if err != nil {
		return fmt.Errorf("marshaling requestForm snapshot: %w", err)
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO public.service_authoring_revisions (
			service_id,
			service_revision,
			workspace_id,
			slug,
			name,
			summary,
			service_intake_open,
			public_designer_name,
			base_price_currency,
			base_price_amount,
			base_estimated_turnaround_working_days,
			pricing_basis,
			policy_configuration,
			effective_policy,
			service_agent_guidance,
			request_form,
			recorded_at
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
			$12::jsonb, $13::jsonb, $14::jsonb, $15, $16::jsonb, $17
		)
	`,
		snap.serviceID,
		snap.serviceRevision,
		snap.workspaceID,
		snap.slug,
		snap.name,
		snap.summary,
		snap.serviceIntakeOpen,
		snap.publicDesignerName,
		snap.basePrice.Currency,
		snap.basePrice.Amount,
		snap.baseTurnaroundDays,
		pricingJSON,
		policyCfgJSON,
		effPolicyJSON,
		snap.agentGuidance,
		formJSON,
		snap.recordedAt,
	)
	if err != nil {
		return fmt.Errorf("inserting immutable service revision snapshot: %w", err)
	}
	return nil
}

func scanAuthorizedServiceRecord(rows pgx.Rows, workspaceIntakeOpen bool) (AuthorizedServiceAuthoringRecord, error) {
	var rec AuthorizedServiceAuthoringRecord
	var pricingRaw, policyCfgRaw, effPolicyRaw, formRaw []byte
	if err := rows.Scan(
		&rec.ServiceID,
		&rec.WorkspaceID,
		&rec.ServiceRevision,
		&rec.Slug,
		&rec.Name,
		&rec.Summary,
		&rec.ServiceIntakeOpen,
		&rec.ArchivedAt,
		&pricingRaw,
		&policyCfgRaw,
		&effPolicyRaw,
		&rec.ServiceAgentGuidance,
		&formRaw,
		&rec.CreatedAt,
		&rec.UpdatedAt,
	); err != nil {
		return AuthorizedServiceAuthoringRecord{}, fmt.Errorf("scanning workspace service: %w", err)
	}
	if err := decodeServiceRecordJSON(&rec, workspaceIntakeOpen, pricingRaw, policyCfgRaw, effPolicyRaw, formRaw); err != nil {
		return AuthorizedServiceAuthoringRecord{}, err
	}
	return rec, nil
}

func decodeServiceRecordJSON(rec *AuthorizedServiceAuthoringRecord, workspaceIntakeOpen bool, pricingRaw, policyCfgRaw, effPolicyRaw, formRaw []byte) error {
	var snap AuthorizedServiceRevisionSnapshot
	if err := decodeSnapshotJSON(&snap, pricingRaw, policyCfgRaw, effPolicyRaw, formRaw); err != nil {
		return err
	}
	rec.WorkspaceIntakeOpen = workspaceIntakeOpen
	rec.CreatedAt = rec.CreatedAt.UTC()
	rec.UpdatedAt = rec.UpdatedAt.UTC()
	if rec.ArchivedAt != nil {
		t := rec.ArchivedAt.UTC()
		rec.ArchivedAt = &t
	}
	rec.PricingBasis = snap.PricingBasis
	rec.PolicyConfiguration = snap.PolicyConfiguration
	rec.EffectivePolicy = snap.EffectivePolicy
	rec.RequestForm = snap.RequestForm
	return nil
}

func decodeSnapshotJSON(snap *AuthorizedServiceRevisionSnapshot, pricingRaw, policyCfgRaw, effPolicyRaw, formRaw []byte) error {
	if err := json.Unmarshal(pricingRaw, &snap.PricingBasis); err != nil {
		return fmt.Errorf("decoding snapshot pricingBasis: %w", err)
	}
	if snap.PricingBasis.AddOnGroups == nil {
		snap.PricingBasis.AddOnGroups = []pricing.AddOnGroup{}
	}
	if err := json.Unmarshal(policyCfgRaw, &snap.PolicyConfiguration); err != nil {
		return fmt.Errorf("decoding snapshot policyConfiguration: %w", err)
	}
	if err := json.Unmarshal(effPolicyRaw, &snap.EffectivePolicy); err != nil {
		return fmt.Errorf("decoding snapshot effectivePolicy: %w", err)
	}
	if err := json.Unmarshal(formRaw, &snap.RequestForm); err != nil {
		return fmt.Errorf("decoding snapshot requestForm: %w", err)
	}
	if snap.RequestForm.Fields == nil {
		snap.RequestForm.Fields = []json.RawMessage{}
	}
	return nil
}

func decodeStoredObjectMap(raw []byte) (map[string]any, error) {
	val, err := decodeRawJSONValue(raw)
	if err != nil {
		return nil, err
	}
	m, ok := val.(map[string]any)
	if !ok {
		return nil, errors.New("expected JSON object")
	}
	return m, nil
}

func decodeStoredFieldMaps(fields []json.RawMessage) ([]map[string]any, error) {
	out := make([]map[string]any, 0, len(fields))
	for _, raw := range fields {
		m, err := decodeStoredObjectMap(raw)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, nil
}

func equalStringPtr(a, b *string) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func cloneStringPtr(s *string) *string {
	if s == nil {
		return nil
	}
	cp := *s
	return &cp
}

func isUniqueViolation(err error) bool {
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok {
		return pgErr.Code == "23505"
	}
	return false
}
