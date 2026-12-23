package catalog

import (
	"context"
	"encoding/json"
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
func (s *Service) ListPublicServices(ctx context.Context, designerSlug string) (PublicServiceList, error) {
	var workspaceID uuid.UUID
	var currency string
	var workspaceIntakeOpen bool
	err := s.pool.QueryRow(ctx, `
		SELECT id, currency, intake_open
		FROM workspaces
		WHERE designer_slug = $1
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
		WHERE workspace_id = $1 AND archived_at IS NULL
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
		sampleURLsByService, err := s.loadPublicSampleURLs(ctx, serviceIDs)
		if err != nil {
			return PublicServiceList{}, err
		}
		for sid, urls := range sampleURLsByService {
			if idx, ok := idxByID[sid]; ok {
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
func (s *Service) GetPublicService(ctx context.Context, designerSlug, serviceSlug string) (PublicService, error) {
	var serviceID uuid.UUID
	var out PublicService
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
		WHERE w.designer_slug = $1
		  AND s.slug = $2
		  AND s.archived_at IS NULL
	`, designerSlug, serviceSlug).Scan(
		&serviceID,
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

	sampleURLsByService, err := s.loadPublicSampleURLs(ctx, []uuid.UUID{serviceID})
	if err != nil {
		return PublicService{}, err
	}
	if urls, ok := sampleURLsByService[serviceID]; ok {
		out.SampleURLs = urls
	} else {
		out.SampleURLs = []string{}
	}

	qRows, err := s.pool.Query(ctx, `
		SELECT key, prompt, question_type, required, options
		FROM service_brief_questions
		WHERE service_id = $1
		ORDER BY position ASC
	`, serviceID)
	if err != nil {
		return PublicService{}, fmt.Errorf("loading public brief questions: %w", err)
	}
	defer qRows.Close()

	out.BriefQuestions = []BriefQuestion{}
	for qRows.Next() {
		var bq BriefQuestion
		var optionsRaw []byte
		if err := qRows.Scan(&bq.Key, &bq.Prompt, &bq.Type, &bq.Required, &optionsRaw); err != nil {
			return PublicService{}, fmt.Errorf("scanning public brief question: %w", err)
		}
		if len(optionsRaw) > 0 {
			if err := json.Unmarshal(optionsRaw, &bq.Options); err != nil {
				return PublicService{}, fmt.Errorf("decoding public brief question options: %w", err)
			}
		}
		out.BriefQuestions = append(out.BriefQuestions, bq)
	}
	if err := qRows.Err(); err != nil {
		return PublicService{}, fmt.Errorf("iterating public brief questions: %w", err)
	}

	return out, nil
}

func (s *Service) loadPublicSampleURLs(ctx context.Context, serviceIDs []uuid.UUID) (map[uuid.UUID][]string, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT ss.service_id, f.storage_key
		FROM service_samples ss
		JOIN file_uploads f ON f.id = ss.file_id
		WHERE ss.service_id = ANY($1)
		  AND f.is_public = TRUE
		  AND f.status = 'Claimed'
		ORDER BY ss.service_id, ss.position ASC
	`, serviceIDs)
	if err != nil {
		return nil, fmt.Errorf("loading public sample URLs: %w", err)
	}
	defer rows.Close()

	out := make(map[uuid.UUID][]string)
	for rows.Next() {
		var sid uuid.UUID
		var storageKey string
		if err := rows.Scan(&sid, &storageKey); err != nil {
			return nil, fmt.Errorf("scanning public sample URL: %w", err)
		}
		if s.storage != nil {
			out[sid] = append(out[sid], s.storage.PublicURL(storageKey))
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterating public sample URLs: %w", err)
	}
	return out, nil
}
