package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type dbQuerier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// ListServices lists active and archived Services belonging to workspaceID.
func (s *Service) ListServices(ctx context.Context, workspaceID uuid.UUID) ([]ServiceItem, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT
			s.id,
			s.slug,
			s.title,
			s.description,
			s.intake_open,
			s.base_price,
			s.estimated_turnaround_days,
			s.commercial_usage_fee_type,
			s.commercial_usage_fee_amount,
			s.commercial_usage_fee_basis_points,
			s.rush_fee_type,
			s.rush_fee_amount,
			s.rush_fee_basis_points,
			s.policy_source,
			s.policy_included_revisions,
			s.policy_extra_revision_price,
			s.policy_terms,
			s.default_milestone_labels,
			w.currency,
			s.archived_at
		FROM services s
		JOIN workspaces w ON w.id = s.workspace_id
		WHERE s.workspace_id = $1
		ORDER BY s.created_at ASC, s.id ASC
	`, workspaceID)
	if err != nil {
		return nil, fmt.Errorf("listing workspace services: %w", err)
	}
	defer rows.Close()

	services := make([]ServiceItem, 0)
	serviceIDs := make([]uuid.UUID, 0)
	for rows.Next() {
		item, err := scanServiceRow(rows)
		if err != nil {
			return nil, err
		}
		services = append(services, item)
		serviceIDs = append(serviceIDs, item.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterating workspace services: %w", err)
	}

	if err := s.hydrateServiceRelations(ctx, s.pool, services, serviceIDs); err != nil {
		return nil, err
	}
	return services, nil
}

// GetService reads a single Service (active or archived) owned by workspaceID.
func (s *Service) GetService(ctx context.Context, workspaceID, serviceID uuid.UUID) (ServiceItem, error) {
	return s.getServiceWithQuerier(ctx, s.pool, workspaceID, serviceID)
}

func (s *Service) getServiceWithQuerier(ctx context.Context, q dbQuerier, workspaceID, serviceID uuid.UUID) (ServiceItem, error) {
	item, err := scanServiceRow(q.QueryRow(ctx, `
		SELECT
			s.id,
			s.slug,
			s.title,
			s.description,
			s.intake_open,
			s.base_price,
			s.estimated_turnaround_days,
			s.commercial_usage_fee_type,
			s.commercial_usage_fee_amount,
			s.commercial_usage_fee_basis_points,
			s.rush_fee_type,
			s.rush_fee_amount,
			s.rush_fee_basis_points,
			s.policy_source,
			s.policy_included_revisions,
			s.policy_extra_revision_price,
			s.policy_terms,
			s.default_milestone_labels,
			w.currency,
			s.archived_at
		FROM services s
		JOIN workspaces w ON w.id = s.workspace_id
		WHERE s.workspace_id = $1 AND s.id = $2
	`, workspaceID, serviceID))
	if err != nil {
		return ServiceItem{}, err
	}

	items := []ServiceItem{item}
	if err := s.hydrateServiceRelations(ctx, q, items, []uuid.UUID{item.ID}); err != nil {
		return ServiceItem{}, err
	}
	return items[0], nil
}

// CreateService atomically creates a new Service with its Add-ons and Brief questions.
func (s *Service) CreateService(ctx context.Context, workspaceID uuid.UUID, in ServiceCreate) (ServiceItem, error) {
	if err := validateServiceCore(
		in.Slug,
		in.Title,
		in.Description,
		in.BasePrice,
		in.EstimatedTurnaroundDays,
		in.CommercialUsageFee,
		in.RushFee,
		in.PolicySelection,
		in.AddOns,
		in.DefaultMilestoneLabels,
		in.BriefQuestions,
	); err != nil {
		return ServiceItem{}, err
	}

	milestones := in.DefaultMilestoneLabels
	if milestones == nil {
		milestones = []string{}
	}
	milestonesJSON, err := json.Marshal(milestones)
	if err != nil {
		return ServiceItem{}, fmt.Errorf("marshaling milestone labels: %w", err)
	}

	var rushType *string
	var rushAmount *int64
	var rushBps *int
	if in.RushFee != nil {
		t := in.RushFee.Type
		rushType = &t
		rushAmount = in.RushFee.Amount
		rushBps = in.RushFee.BasisPoints
	}

	var policyRevs *int
	var policyExtra *int64
	var policyTerms *string
	if in.PolicySelection.Source == "serviceSpecific" && in.PolicySelection.Policy != nil {
		r := in.PolicySelection.Policy.IncludedRevisions
		t := in.PolicySelection.Policy.Terms
		policyRevs = &r
		policyExtra = in.PolicySelection.Policy.ExtraRevisionPrice
		policyTerms = &t
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return ServiceItem{}, fmt.Errorf("starting create service transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	serviceID := uuid.New()
	now := s.now()

	_, err = tx.Exec(ctx, `
		INSERT INTO services (
			id,
			workspace_id,
			slug,
			title,
			description,
			intake_open,
			base_price,
			estimated_turnaround_days,
			commercial_usage_fee_type,
			commercial_usage_fee_amount,
			commercial_usage_fee_basis_points,
			rush_fee_type,
			rush_fee_amount,
			rush_fee_basis_points,
			policy_source,
			policy_included_revisions,
			policy_extra_revision_price,
			policy_terms,
			default_milestone_labels,
			created_at,
			updated_at
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8,
			$9, $10, $11,
			$12, $13, $14,
			$15, $16, $17, $18,
			$19::jsonb, $20, $20
		)
	`,
		serviceID,
		workspaceID,
		in.Slug,
		in.Title,
		in.Description,
		in.IntakeOpen,
		in.BasePrice,
		in.EstimatedTurnaroundDays,
		in.CommercialUsageFee.Type,
		in.CommercialUsageFee.Amount,
		in.CommercialUsageFee.BasisPoints,
		rushType,
		rushAmount,
		rushBps,
		in.PolicySelection.Source,
		policyRevs,
		policyExtra,
		policyTerms,
		milestonesJSON,
		now,
	)
	if err != nil {
		if isUniqueViolation(err) {
			return ServiceItem{}, &ConflictError{
				Code:    "slug_already_exists",
				Message: "A Service with this slug already exists in your Workspace.",
			}
		}
		return ServiceItem{}, fmt.Errorf("inserting service: %w", err)
	}

	if err := replaceAddOns(ctx, tx, serviceID, in.AddOns); err != nil {
		return ServiceItem{}, err
	}
	if err := replaceBriefQuestions(ctx, tx, serviceID, in.BriefQuestions); err != nil {
		return ServiceItem{}, err
	}

	created, err := s.getServiceWithQuerier(ctx, tx, workspaceID, serviceID)
	if err != nil {
		return ServiceItem{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return ServiceItem{}, fmt.Errorf("committing create service transaction: %w", err)
	}
	return created, nil
}

// UpdateService updates an unarchived Service owned by workspaceID.
func (s *Service) UpdateService(ctx context.Context, workspaceID, serviceID uuid.UUID, patch ServicePatch) (ServiceItem, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return ServiceItem{}, fmt.Errorf("starting update service transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Lock the Service row and verify Workspace ownership before mutating.
	var archivedAt *time.Time
	err = tx.QueryRow(ctx, `
		SELECT archived_at
		FROM services
		WHERE workspace_id = $1 AND id = $2
		FOR UPDATE
	`, workspaceID, serviceID).Scan(&archivedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ServiceItem{}, ErrNotFound
		}
		return ServiceItem{}, fmt.Errorf("locking service: %w", err)
	}
	if archivedAt != nil {
		return ServiceItem{}, &ConflictError{
			Code:    "service_archived",
			Message: "Archived Services cannot be modified.",
		}
	}

	current, err := s.getServiceWithQuerier(ctx, tx, workspaceID, serviceID)
	if err != nil {
		return ServiceItem{}, err
	}

	if patch.Slug != nil {
		current.Slug = *patch.Slug
	}
	if patch.Title != nil {
		current.Title = *patch.Title
	}
	if patch.Description != nil {
		current.Description = *patch.Description
	}
	if patch.IntakeOpen != nil {
		current.IntakeOpen = *patch.IntakeOpen
	}
	if patch.BasePrice != nil {
		current.BasePrice = *patch.BasePrice
	}
	if patch.EstimatedTurnaroundDays != nil {
		current.EstimatedTurnaroundDays = *patch.EstimatedTurnaroundDays
	}
	if patch.AddOns != nil {
		current.AddOns = *patch.AddOns
	}
	if patch.CommercialUsageFee != nil {
		current.CommercialUsageFee = *patch.CommercialUsageFee
	}
	if patch.RushFeeSet {
		current.RushFee = patch.RushFee
	}
	if patch.PolicySelection != nil {
		current.PolicySelection = *patch.PolicySelection
	}
	if patch.DefaultMilestoneLabels != nil {
		current.DefaultMilestoneLabels = *patch.DefaultMilestoneLabels
	}
	if patch.BriefQuestions != nil {
		current.BriefQuestions = *patch.BriefQuestions
	}

	if err := validateServiceCore(
		current.Slug,
		current.Title,
		current.Description,
		current.BasePrice,
		current.EstimatedTurnaroundDays,
		current.CommercialUsageFee,
		current.RushFee,
		current.PolicySelection,
		current.AddOns,
		current.DefaultMilestoneLabels,
		current.BriefQuestions,
	); err != nil {
		return ServiceItem{}, err
	}

	milestones := current.DefaultMilestoneLabels
	if milestones == nil {
		milestones = []string{}
	}
	milestonesJSON, err := json.Marshal(milestones)
	if err != nil {
		return ServiceItem{}, fmt.Errorf("marshaling milestone labels: %w", err)
	}

	var rushType *string
	var rushAmount *int64
	var rushBps *int
	if current.RushFee != nil {
		t := current.RushFee.Type
		rushType = &t
		rushAmount = current.RushFee.Amount
		rushBps = current.RushFee.BasisPoints
	}

	var policyRevs *int
	var policyExtra *int64
	var policyTerms *string
	if current.PolicySelection.Source == "serviceSpecific" && current.PolicySelection.Policy != nil {
		r := current.PolicySelection.Policy.IncludedRevisions
		t := current.PolicySelection.Policy.Terms
		policyRevs = &r
		policyExtra = current.PolicySelection.Policy.ExtraRevisionPrice
		policyTerms = &t
	}

	_, err = tx.Exec(ctx, `
		UPDATE services
		SET slug = $3,
		    title = $4,
		    description = $5,
		    intake_open = $6,
		    base_price = $7,
		    estimated_turnaround_days = $8,
		    commercial_usage_fee_type = $9,
		    commercial_usage_fee_amount = $10,
		    commercial_usage_fee_basis_points = $11,
		    rush_fee_type = $12,
		    rush_fee_amount = $13,
		    rush_fee_basis_points = $14,
		    policy_source = $15,
		    policy_included_revisions = $16,
		    policy_extra_revision_price = $17,
		    policy_terms = $18,
		    default_milestone_labels = $19::jsonb,
		    updated_at = $20
		WHERE workspace_id = $1 AND id = $2
	`,
		workspaceID,
		serviceID,
		current.Slug,
		current.Title,
		current.Description,
		current.IntakeOpen,
		current.BasePrice,
		current.EstimatedTurnaroundDays,
		current.CommercialUsageFee.Type,
		current.CommercialUsageFee.Amount,
		current.CommercialUsageFee.BasisPoints,
		rushType,
		rushAmount,
		rushBps,
		current.PolicySelection.Source,
		policyRevs,
		policyExtra,
		policyTerms,
		milestonesJSON,
		s.now(),
	)
	if err != nil {
		if isUniqueViolation(err) {
			return ServiceItem{}, &ConflictError{
				Code:    "slug_already_exists",
				Message: "A Service with this slug already exists in your Workspace.",
			}
		}
		return ServiceItem{}, fmt.Errorf("updating service: %w", err)
	}

	if patch.AddOns != nil {
		if err := replaceAddOns(ctx, tx, serviceID, current.AddOns); err != nil {
			return ServiceItem{}, err
		}
	}
	if patch.BriefQuestions != nil {
		if err := replaceBriefQuestions(ctx, tx, serviceID, current.BriefQuestions); err != nil {
			return ServiceItem{}, err
		}
	}
	if patch.SampleFileIDs != nil {
		if err := s.replaceServiceSamples(ctx, tx, workspaceID, serviceID, *patch.SampleFileIDs); err != nil {
			return ServiceItem{}, err
		}
	}

	updated, err := s.getServiceWithQuerier(ctx, tx, workspaceID, serviceID)
	if err != nil {
		return ServiceItem{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return ServiceItem{}, fmt.Errorf("committing update service transaction: %w", err)
	}
	return updated, nil
}

// ArchiveService idempotently archives a Service owned by workspaceID.
func (s *Service) ArchiveService(ctx context.Context, workspaceID, serviceID uuid.UUID) error {
	now := s.now()
	tag, err := s.pool.Exec(ctx, `
		UPDATE services
		SET archived_at = COALESCE(archived_at, $3),
		    updated_at = CASE WHEN archived_at IS NULL THEN $3 ELSE updated_at END
		WHERE workspace_id = $1 AND id = $2
	`, workspaceID, serviceID, now)
	if err != nil {
		return fmt.Errorf("archiving service: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func replaceAddOns(ctx context.Context, tx pgx.Tx, serviceID uuid.UUID, addOns []AddOn) error {
	if _, err := tx.Exec(ctx, `DELETE FROM service_add_ons WHERE service_id = $1`, serviceID); err != nil {
		return fmt.Errorf("deleting existing add-ons: %w", err)
	}
	for pos, ao := range addOns {
		if _, err := tx.Exec(ctx, `
			INSERT INTO service_add_ons (id, service_id, key, label, price, position)
			VALUES ($1, $2, $3, $4, $5, $6)
		`, uuid.New(), serviceID, ao.Key, ao.Label, ao.Price, pos); err != nil {
			return fmt.Errorf("inserting add-on %q: %w", ao.Key, err)
		}
	}
	return nil
}

func replaceBriefQuestions(ctx context.Context, tx pgx.Tx, serviceID uuid.UUID, questions []BriefQuestion) error {
	if _, err := tx.Exec(ctx, `DELETE FROM service_brief_questions WHERE service_id = $1`, serviceID); err != nil {
		return fmt.Errorf("deleting existing brief questions: %w", err)
	}
	for pos, q := range questions {
		var optionsJSON []byte
		if q.Type == "single_choice" {
			var err error
			optionsJSON, err = json.Marshal(q.Options)
			if err != nil {
				return fmt.Errorf("marshaling brief question options: %w", err)
			}
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO service_brief_questions (id, service_id, key, prompt, question_type, required, options, position)
			VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
		`, uuid.New(), serviceID, q.Key, q.Prompt, q.Type, q.Required, optionsJSON, pos); err != nil {
			return fmt.Errorf("inserting brief question %q: %w", q.Key, err)
		}
	}
	return nil
}

func scanServiceRow(row pgx.Row) (ServiceItem, error) {
	var item ServiceItem
	var commType string
	var commAmount *int64
	var commBps *int
	var rushType *string
	var rushAmount *int64
	var rushBps *int
	var policySource string
	var policyRevs *int
	var policyExtra *int64
	var policyTerms *string
	var milestonesRaw []byte

	err := row.Scan(
		&item.ID,
		&item.Slug,
		&item.Title,
		&item.Description,
		&item.IntakeOpen,
		&item.BasePrice,
		&item.EstimatedTurnaroundDays,
		&commType,
		&commAmount,
		&commBps,
		&rushType,
		&rushAmount,
		&rushBps,
		&policySource,
		&policyRevs,
		&policyExtra,
		&policyTerms,
		&milestonesRaw,
		&item.Currency,
		&item.ArchivedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ServiceItem{}, ErrNotFound
		}
		return ServiceItem{}, fmt.Errorf("scanning service: %w", err)
	}

	item.CommercialUsageFee = Fee{
		Type:        commType,
		Amount:      commAmount,
		BasisPoints: commBps,
	}
	if rushType != nil {
		item.RushFee = &Fee{
			Type:        *rushType,
			Amount:      rushAmount,
			BasisPoints: rushBps,
		}
	}
	item.PolicySelection = PolicySelection{Source: policySource}
	if policySource == "serviceSpecific" && policyRevs != nil && policyTerms != nil {
		item.PolicySelection.Policy = &ServicePolicy{
			IncludedRevisions:  *policyRevs,
			ExtraRevisionPrice: policyExtra,
			Terms:              *policyTerms,
		}
	}

	if err := json.Unmarshal(milestonesRaw, &item.DefaultMilestoneLabels); err != nil {
		return ServiceItem{}, fmt.Errorf("decoding milestone labels: %w", err)
	}
	if item.DefaultMilestoneLabels == nil {
		item.DefaultMilestoneLabels = []string{}
	}
	item.AddOns = []AddOn{}
	item.BriefQuestions = []BriefQuestion{}
	item.Samples = []ServiceSample{}
	return item, nil
}

func (s *Service) hydrateServiceRelations(ctx context.Context, q dbQuerier, services []ServiceItem, serviceIDs []uuid.UUID) error {
	if len(serviceIDs) == 0 {
		return nil
	}

	idxByID := make(map[uuid.UUID]int, len(services))
	for i, svc := range services {
		idxByID[svc.ID] = i
	}

	// Load Add-ons ordered by position.
	aoRows, err := q.Query(ctx, `
		SELECT service_id, key, label, price
		FROM service_add_ons
		WHERE service_id = ANY($1)
		ORDER BY service_id, position ASC, id ASC
	`, serviceIDs)
	if err != nil {
		return fmt.Errorf("loading service add-ons: %w", err)
	}
	defer aoRows.Close()

	for aoRows.Next() {
		var sid uuid.UUID
		var ao AddOn
		if err := aoRows.Scan(&sid, &ao.Key, &ao.Label, &ao.Price); err != nil {
			return fmt.Errorf("scanning service add-on: %w", err)
		}
		if idx, ok := idxByID[sid]; ok {
			services[idx].AddOns = append(services[idx].AddOns, ao)
		}
	}
	if err := aoRows.Err(); err != nil {
		return fmt.Errorf("iterating service add-ons: %w", err)
	}

	// Load Brief questions ordered by position.
	qRows, err := q.Query(ctx, `
		SELECT service_id, key, prompt, question_type, required, options
		FROM service_brief_questions
		WHERE service_id = ANY($1)
		ORDER BY service_id, position ASC
	`, serviceIDs)
	if err != nil {
		return fmt.Errorf("loading service brief questions: %w", err)
	}
	defer qRows.Close()

	for qRows.Next() {
		var sid uuid.UUID
		var bq BriefQuestion
		var optionsRaw []byte
		if err := qRows.Scan(&sid, &bq.Key, &bq.Prompt, &bq.Type, &bq.Required, &optionsRaw); err != nil {
			return fmt.Errorf("scanning brief question: %w", err)
		}
		if len(optionsRaw) > 0 {
			if err := json.Unmarshal(optionsRaw, &bq.Options); err != nil {
				return fmt.Errorf("decoding brief question options: %w", err)
			}
		}
		if idx, ok := idxByID[sid]; ok {
			services[idx].BriefQuestions = append(services[idx].BriefQuestions, bq)
		}
	}
	if err := qRows.Err(); err != nil {
		return fmt.Errorf("iterating service brief questions: %w", err)
	}

	// Load attached public work samples ordered by position.
	sRows, err := q.Query(ctx, `
		SELECT ss.service_id, f.id, f.file_name, f.content_type, f.size_bytes, f.storage_key
		FROM service_samples ss
		JOIN file_uploads f ON f.id = ss.file_id
		WHERE ss.service_id = ANY($1)
		  AND f.is_public = TRUE
		  AND f.status = 'Claimed'
		ORDER BY ss.service_id, ss.position ASC
	`, serviceIDs)
	if err != nil {
		return fmt.Errorf("loading service samples: %w", err)
	}
	defer sRows.Close()

	for sRows.Next() {
		var sid uuid.UUID
		var sample ServiceSample
		var storageKey string
		if err := sRows.Scan(&sid, &sample.ID, &sample.FileName, &sample.ContentType, &sample.SizeBytes, &storageKey); err != nil {
			return fmt.Errorf("scanning service sample: %w", err)
		}
		if s.storage != nil {
			sample.URL = s.storage.PublicURL(storageKey)
		}
		if idx, ok := idxByID[sid]; ok {
			services[idx].Samples = append(services[idx].Samples, sample)
		}
	}
	if err := sRows.Err(); err != nil {
		return fmt.Errorf("iterating service samples: %w", err)
	}

	return nil
}

func isUniqueViolation(err error) bool {
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok {
		return pgErr.Code == "23505"
	}
	return false
}
