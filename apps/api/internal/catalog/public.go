package catalog

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// PricedAmount matches contracts/http/v1/schemas/catalog.yaml#/PricedAmount.
type PricedAmount struct {
	Amount   int64  `json:"amount"`
	Currency string `json:"currency"`
}

// PublicServiceSummary matches contracts/http/v1/schemas/catalog.yaml#/PublicServiceSummary.
type PublicServiceSummary struct {
	Slug                    string       `json:"slug"`
	Title                   string       `json:"title"`
	Description             string       `json:"description"`
	StartingPrice           PricedAmount `json:"startingPrice"`
	EstimatedTurnaroundDays int          `json:"estimatedTurnaroundDays"`
	SampleURLs              []string     `json:"sampleUrls"`
	ServiceIntakeOpen       bool         `json:"serviceIntakeOpen"`
}

// PublicServiceList matches contracts/http/v1/schemas/catalog.yaml#/PublicServiceList.
type PublicServiceList struct {
	WorkspaceIntakeOpen bool                   `json:"workspaceIntakeOpen"`
	Services            []PublicServiceSummary `json:"services"`
}

// PublicService matches contracts/http/v1/schemas/catalog.yaml#/PublicService.
type PublicService struct {
	ServiceID               uuid.UUID       `json:"-"`
	ServiceRevision         int64           `json:"-"`
	SlugResolution          SlugResolution  `json:"-"`
	Slug                    string          `json:"slug"`
	Title                   string          `json:"title"`
	Description             string          `json:"description"`
	StartingPrice           PricedAmount    `json:"startingPrice"`
	EstimatedTurnaroundDays int             `json:"estimatedTurnaroundDays"`
	SampleURLs              []string        `json:"sampleUrls"`
	ServiceIntakeOpen       bool            `json:"serviceIntakeOpen"`
	WorkspaceIntakeOpen     bool            `json:"workspaceIntakeOpen"`
	PolicySummary           ServicePolicy   `json:"policySummary"`
	BriefQuestions          []BriefQuestion `json:"briefQuestions"`
}

// ListPublicServices lists unarchived public Services and live global/per-Service Intake status by designer slug.
func (s *Store) ListPublicServices(ctx context.Context, designerSlug string) (PublicServiceList, error) {
	var workspaceID uuid.UUID
	var currency string
	var workspaceIntakeOpen bool
	err := s.pool.QueryRow(ctx, `
		SELECT w.id, w.currency, w.intake_open
		FROM workspace_slug_aliases alias
		JOIN workspaces w ON w.id = alias.workspace_id
		WHERE alias.slug = $1
	`, designerSlug).Scan(&workspaceID, &currency, &workspaceIntakeOpen)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return PublicServiceList{}, ErrNotFound
		}
		return PublicServiceList{}, fmt.Errorf("looking up public workspace: %w", err)
	}

	rows, err := s.pool.Query(ctx, `
		SELECT id, slug, title, description, base_price, estimated_turnaround_days, intake_open
		FROM services
		WHERE workspace_id = $1 AND archived_at IS NULL AND authoring_schema_version = 1
		ORDER BY created_at ASC, id ASC
	`, workspaceID)
	if err != nil {
		return PublicServiceList{}, fmt.Errorf("listing public services: %w", err)
	}
	defer rows.Close()

	summaries := make([]PublicServiceSummary, 0)
	serviceIDs := make([]uuid.UUID, 0)
	idxByID := make(map[uuid.UUID]int)
	for rows.Next() {
		var sid uuid.UUID
		var sum PublicServiceSummary
		var basePrice int64
		if err := rows.Scan(&sid, &sum.Slug, &sum.Title, &sum.Description, &basePrice, &sum.EstimatedTurnaroundDays, &sum.ServiceIntakeOpen); err != nil {
			return PublicServiceList{}, fmt.Errorf("scanning public service summary: %w", err)
		}
		sum.StartingPrice = PricedAmount{Amount: basePrice, Currency: currency}
		sum.SampleURLs = []string{}
		idxByID[sid] = len(summaries)
		summaries = append(summaries, sum)
		serviceIDs = append(serviceIDs, sid)
	}
	if err := rows.Err(); err != nil {
		return PublicServiceList{}, fmt.Errorf("iterating public services: %w", err)
	}

	if len(serviceIDs) > 0 {
		samplesByService, err := s.loadServiceSamplesByService(ctx, s.pool, serviceIDs)
		if err != nil {
			return PublicServiceList{}, err
		}
		for sid, samples := range samplesByService {
			if idx, ok := idxByID[sid]; ok {
				urls := make([]string, 0, len(samples))
				for _, sample := range samples {
					urls = append(urls, sample.URL)
				}
				summaries[idx].SampleURLs = urls
			}
		}
	}

	return PublicServiceList{
		WorkspaceIntakeOpen: workspaceIntakeOpen,
		Services:            summaries,
	}, nil
}

// GetPublicService returns an unarchived public Service, its public samples, effective Service Policy, and Brief questions.
func (s *Store) GetPublicService(ctx context.Context, designerSlug, serviceSlug string) (PublicService, error) {
	var out PublicService
	var canonicalDesignerSlug string
	var currency string
	var basePrice int64
	var policySource string
	var wsDefaultRevs int
	var wsDefaultExtra *int64
	var wsDefaultTerms string
	var svcRevs *int
	var svcExtra *int64
	var svcTerms *string

	err := s.pool.QueryRow(ctx, `
		SELECT
			s.id,
			s.revision,
			w.designer_slug,
			s.slug,
			s.title,
			s.description,
			s.base_price,
			s.estimated_turnaround_days,
			s.intake_open,
			w.currency,
			w.intake_open,
			s.policy_source,
			w.default_policy_included_revisions,
			w.default_policy_extra_revision_price,
			w.default_policy_terms,
			s.policy_included_revisions,
			s.policy_extra_revision_price,
			s.policy_terms
		FROM services s
		JOIN workspaces w ON w.id = s.workspace_id
		JOIN workspace_slug_aliases alias ON alias.workspace_id = w.id
		WHERE alias.slug = $1
		  AND s.slug = $2
		  AND s.archived_at IS NULL
		  AND s.authoring_schema_version = 1
	`, designerSlug, serviceSlug).Scan(
		&out.ServiceID,
		&out.ServiceRevision,
		&canonicalDesignerSlug,
		&out.Slug,
		&out.Title,
		&out.Description,
		&basePrice,
		&out.EstimatedTurnaroundDays,
		&out.ServiceIntakeOpen,
		&currency,
		&out.WorkspaceIntakeOpen,
		&policySource,
		&wsDefaultRevs,
		&wsDefaultExtra,
		&wsDefaultTerms,
		&svcRevs,
		&svcExtra,
		&svcTerms,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return PublicService{}, ErrNotFound
		}
		return PublicService{}, fmt.Errorf("looking up public service: %w", err)
	}

	out.SlugResolution = DirectServiceSlugResolution(designerSlug, canonicalDesignerSlug, out.Slug)
	out.StartingPrice = PricedAmount{Amount: basePrice, Currency: currency}
	if policySource == "serviceSpecific" && svcRevs != nil && svcTerms != nil {
		out.PolicySummary = ServicePolicy{
			IncludedRevisions:  *svcRevs,
			ExtraRevisionPrice: svcExtra,
			Terms:              *svcTerms,
		}
	} else {
		out.PolicySummary = ServicePolicy{
			IncludedRevisions:  wsDefaultRevs,
			ExtraRevisionPrice: wsDefaultExtra,
			Terms:              wsDefaultTerms,
		}
	}

	samplesByService, err := s.loadServiceSamplesByService(ctx, s.pool, []uuid.UUID{out.ServiceID})
	if err != nil {
		return PublicService{}, err
	}
	out.SampleURLs = []string{}
	for _, sample := range samplesByService[out.ServiceID] {
		out.SampleURLs = append(out.SampleURLs, sample.URL)
	}

	questionsByService, err := loadBriefQuestionsByService(ctx, s.pool, []uuid.UUID{out.ServiceID})
	if err != nil {
		return PublicService{}, err
	}
	out.BriefQuestions = questionsByService[out.ServiceID]
	if out.BriefQuestions == nil {
		out.BriefQuestions = []BriefQuestion{}
	}

	return out, nil
}
