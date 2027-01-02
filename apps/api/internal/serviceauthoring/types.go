package serviceauthoring

import (
	"encoding/json"
	"time"

	"github.com/google/uuid"

	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
)

// PolicyFieldSource identifies whether an effective policy field comes from the Workspace default
// or from an explicit Service-specific override.
type PolicyFieldSource string

const (
	PolicyFieldSourceWorkspaceDefault PolicyFieldSource = "workspace_default"
	PolicyFieldSourceServiceOverride  PolicyFieldSource = "service_override"
)

// PolicyRuleMode selects inheritance or explicit override for one policy field.
type PolicyRuleMode string

const (
	PolicyRuleModeInherit  PolicyRuleMode = "inherit"
	PolicyRuleModeOverride PolicyRuleMode = "override"
)

// IncludedRevisionCountRule configures includedRevisionCount inheritance or override.
type IncludedRevisionCountRule struct {
	Mode  PolicyRuleMode `json:"mode"`
	Value *int           `json:"value,omitempty"`
}

// OfferedUsageRightsRule configures offeredUsageRights inheritance or override.
type OfferedUsageRightsRule struct {
	Mode  PolicyRuleMode `json:"mode"`
	Value *string        `json:"value,omitempty"`
}

// TermsDocumentRule configures termsDocument inheritance or override.
type TermsDocumentRule struct {
	Mode  PolicyRuleMode  `json:"mode"`
	Value json.RawMessage `json:"value,omitempty"`
}

// PrivatePolicyGuidanceRule configures privatePolicyGuidance inheritance or override.
// When Mode is override, Value may be nil (serialized as explicit JSON null).
type PrivatePolicyGuidanceRule struct {
	Mode  PolicyRuleMode
	Value *string
}

// MarshalJSON omits value when inheriting and writes explicit null or string when overriding.
func (r PrivatePolicyGuidanceRule) MarshalJSON() ([]byte, error) {
	if r.Mode == PolicyRuleModeInherit {
		return json.Marshal(struct {
			Mode PolicyRuleMode `json:"mode"`
		}{Mode: r.Mode})
	}
	return json.Marshal(struct {
		Mode  PolicyRuleMode `json:"mode"`
		Value *string        `json:"value"`
	}{Mode: r.Mode, Value: r.Value})
}

// UnmarshalJSON decodes a persisted or wire PrivatePolicyGuidanceRule.
func (r *PrivatePolicyGuidanceRule) UnmarshalJSON(data []byte) error {
	var raw struct {
		Mode  PolicyRuleMode `json:"mode"`
		Value *string        `json:"value"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	r.Mode = raw.Mode
	if raw.Mode == PolicyRuleModeOverride {
		r.Value = raw.Value
	} else {
		r.Value = nil
	}
	return nil
}

// ServicePolicyConfiguration defines explicit per-field inheritance or override rules.
type ServicePolicyConfiguration struct {
	IncludedRevisionCount IncludedRevisionCountRule `json:"includedRevisionCount"`
	OfferedUsageRights    OfferedUsageRightsRule    `json:"offeredUsageRights"`
	TermsDocument         TermsDocumentRule         `json:"termsDocument"`
	PrivatePolicyGuidance PrivatePolicyGuidanceRule `json:"privatePolicyGuidance"`
}

// EffectivePolicyFieldProvenance records the source of each of the four policy fields.
type EffectivePolicyFieldProvenance struct {
	IncludedRevisionCount PolicyFieldSource `json:"includedRevisionCount"`
	OfferedUsageRights    PolicyFieldSource `json:"offeredUsageRights"`
	TermsDocument         PolicyFieldSource `json:"termsDocument"`
	PrivatePolicyGuidance PolicyFieldSource `json:"privatePolicyGuidance"`
}

// ResolvedFieldValues holds the five rendered dynamic field strings for one immutable Service revision.
type ResolvedFieldValues struct {
	ServiceName                    string `json:"serviceName"`
	BasePrice                      string `json:"basePrice"`
	EstimatedTurnaroundWorkingDays string `json:"estimatedTurnaroundWorkingDays"`
	IncludedRevisionCount          string `json:"includedRevisionCount"`
	PublicDesignerName             string `json:"publicDesignerName"`
}

// ResolvedLexicalTermsDocument matches lexical-terms.schema.json#/$defs/ResolvedLexicalTermsDocument.
type ResolvedLexicalTermsDocument struct {
	SchemaVersion       int                            `json:"schemaVersion"`
	Editor              string                         `json:"editor"`
	SourcePolicyRef     pricing.ServicePolicySourceRef `json:"sourcePolicyRef"`
	ServiceRevision     int64                          `json:"serviceRevision"`
	ResolvedFieldValues ResolvedFieldValues            `json:"resolvedFieldValues"`
	RenderedPlainText   string                         `json:"renderedPlainText"`
	Root                json.RawMessage                `json:"root"`
}

// PublicResolvedLexicalTermsDocument matches lexical-terms.schema.json#/$defs/PublicResolvedLexicalTermsDocument.
// It structurally omits SourcePolicyRef.
type PublicResolvedLexicalTermsDocument struct {
	SchemaVersion       int                 `json:"schemaVersion"`
	Editor              string              `json:"editor"`
	ServiceRevision     int64               `json:"serviceRevision"`
	ResolvedFieldValues ResolvedFieldValues `json:"resolvedFieldValues"`
	RenderedPlainText   string              `json:"renderedPlainText"`
	Root                json.RawMessage     `json:"root"`
}

// WorkspaceDefaultPolicy matches service-authoring.schema.json#/$defs/WorkspaceDefaultPolicy.
type WorkspaceDefaultPolicy struct {
	PolicyID              uuid.UUID       `json:"policyId"`
	PolicyRevision        int64           `json:"policyRevision"`
	WorkspaceID           uuid.UUID       `json:"workspaceId"`
	PublicDesignerName    string          `json:"publicDesignerName"`
	Currency              string          `json:"currency"`
	IncludedRevisionCount int             `json:"includedRevisionCount"`
	OfferedUsageRights    string          `json:"offeredUsageRights"`
	TermsDocument         json.RawMessage `json:"termsDocument"`
	PrivatePolicyGuidance *string         `json:"privatePolicyGuidance"`
	UpdatedAt             time.Time       `json:"updatedAt"`
}

// WorkspaceDefaultPolicyUpdateResult matches service-authoring.schema.json#/$defs/WorkspaceDefaultPolicyUpdateResult.
type WorkspaceDefaultPolicyUpdateResult struct {
	WorkspaceDefaultPolicy       WorkspaceDefaultPolicy `json:"workspaceDefaultPolicy"`
	AdvancedInheritingServiceIDs []uuid.UUID            `json:"advancedInheritingServiceIds"`
}

// AuthorizedEffectivePolicy matches service-authoring.schema.json#/$defs/AuthorizedEffectivePolicy.
type AuthorizedEffectivePolicy struct {
	EffectivePolicyRef            pricing.ServicePolicySourceRef `json:"effectivePolicyRef"`
	WorkspaceDefaultPolicyRef     pricing.ServicePolicySourceRef `json:"workspaceDefaultPolicyRef"`
	ServiceOverridePolicyRevision *int64                         `json:"serviceOverridePolicyRevision"`
	FieldSources                  EffectivePolicyFieldProvenance `json:"fieldSources"`
	IncludedRevisionCount         int                            `json:"includedRevisionCount"`
	OfferedUsageRights            string                         `json:"offeredUsageRights"`
	TermsDocument                 json.RawMessage                `json:"termsDocument"`
	ResolvedTerms                 ResolvedLexicalTermsDocument   `json:"resolvedTerms"`
	PrivatePolicyGuidance         *string                        `json:"privatePolicyGuidance"`
}

// PublicEffectivePolicy matches service-authoring.schema.json#/$defs/PublicEffectivePolicy.
// It structurally omits effectivePolicyRef, sourcePolicyRef, privatePolicyGuidance, raw termsDocument,
// workspaceDefaultPolicyRef, serviceOverridePolicyRevision, and fieldSources.
type PublicEffectivePolicy struct {
	IncludedRevisionCount int                                `json:"includedRevisionCount"`
	OfferedUsageRights    string                             `json:"offeredUsageRights"`
	ResolvedTerms         PublicResolvedLexicalTermsDocument `json:"resolvedTerms"`
}

// ServiceRequestFormAuthoringConfig matches OpenAPI v2 ServiceRequestFormAuthoringConfig.
type ServiceRequestFormAuthoringConfig struct {
	SchemaVersion int               `json:"schemaVersion"`
	Fields        []json.RawMessage `json:"fields"`
}

// PublicRequestFormConfiguration matches OpenAPI v2 PublicRequestFormConfiguration.
type PublicRequestFormConfiguration struct {
	SchemaVersion   int               `json:"schemaVersion"`
	ServiceID       uuid.UUID         `json:"serviceId"`
	ServiceRevision int64             `json:"serviceRevision"`
	Fields          []json.RawMessage `json:"fields"`
}

// AuthorizedServiceAuthoringRecord matches OpenAPI v2 AuthorizedServiceAuthoringRecord.
type AuthorizedServiceAuthoringRecord struct {
	ServiceID            uuid.UUID                      `json:"serviceId"`
	WorkspaceID          uuid.UUID                      `json:"workspaceId"`
	ServiceRevision      int64                          `json:"serviceRevision"`
	Slug                 string                         `json:"slug"`
	Name                 string                         `json:"name"`
	Summary              string                         `json:"summary"`
	ServiceIntakeOpen    bool                           `json:"serviceIntakeOpen"`
	WorkspaceIntakeOpen  bool                           `json:"workspaceIntakeOpen"`
	ArchivedAt           *time.Time                     `json:"archivedAt"`
	PricingBasis         pricing.ServiceBasis           `json:"pricingBasis"`
	PolicyConfiguration  ServicePolicyConfiguration     `json:"policyConfiguration"`
	EffectivePolicy      AuthorizedEffectivePolicy      `json:"effectivePolicy"`
	ServiceAgentGuidance *string                        `json:"serviceAgentGuidance"`
	RequestForm          PublicRequestFormConfiguration `json:"requestForm"`
	CreatedAt            time.Time                      `json:"createdAt"`
	UpdatedAt            time.Time                      `json:"updatedAt"`
}

// AuthorizedServiceRevisionSnapshot matches OpenAPI v2 AuthorizedServiceRevisionSnapshot.
type AuthorizedServiceRevisionSnapshot struct {
	ServiceID             uuid.UUID                      `json:"serviceId"`
	WorkspaceID           uuid.UUID                      `json:"workspaceId"`
	ServiceRevision       int64                          `json:"serviceRevision"`
	IsLatestRevision      bool                           `json:"isLatestRevision"`
	LatestServiceRevision int64                          `json:"latestServiceRevision"`
	Slug                  string                         `json:"slug"`
	Name                  string                         `json:"name"`
	Summary               string                         `json:"summary"`
	ServiceIntakeOpen     bool                           `json:"serviceIntakeOpen"`
	PricingBasis          pricing.ServiceBasis           `json:"pricingBasis"`
	PolicyConfiguration   ServicePolicyConfiguration     `json:"policyConfiguration"`
	EffectivePolicy       AuthorizedEffectivePolicy      `json:"effectivePolicy"`
	ServiceAgentGuidance  *string                        `json:"serviceAgentGuidance"`
	RequestForm           PublicRequestFormConfiguration `json:"requestForm"`
	RecordedAt            time.Time                      `json:"recordedAt"`
}

// WorkspaceServiceListResponse matches OpenAPI v2 WorkspaceServiceListResponse.
type WorkspaceServiceListResponse struct {
	Items []AuthorizedServiceAuthoringRecord `json:"items"`
}

// PublicServiceDetail matches OpenAPI v2 PublicServiceDetail.
// It structurally omits workspaceId, quote_only options, private guidance, raw termsDocument,
// effectivePolicyRef, sourcePolicyRef, workspaceDefaultPolicyRef, serviceOverridePolicyRevision,
// fieldSources, retiredSlugs, profileRevision, published, storageKey, and private Account fields.
type PublicServiceDetail struct {
	ServiceID           uuid.UUID                      `json:"serviceId"`
	ServiceRevision     int64                          `json:"serviceRevision"`
	DesignerSlug        string                         `json:"designerSlug"`
	ServiceSlug         string                         `json:"serviceSlug"`
	PublicDesignerName  string                         `json:"publicDesignerName"`
	Name                string                         `json:"name"`
	Summary             string                         `json:"summary"`
	WorkspaceIntakeOpen bool                           `json:"workspaceIntakeOpen"`
	ServiceIntakeOpen   bool                           `json:"serviceIntakeOpen"`
	PricingBasis        pricing.PublicServiceBasis     `json:"pricingBasis"`
	EffectivePolicy     PublicEffectivePolicy          `json:"effectivePolicy"`
	RequestForm         PublicRequestFormConfiguration `json:"requestForm"`
	Samples             []PublicServiceSample          `json:"samples"`
	SlugResolution      *catalog.SlugResolution        `json:"slugResolution"`
	IntakeStatus        PublicIntakeStatus             `json:"intakeStatus"`
	DesignerProfile     PublicServiceDesignerSummary   `json:"designerProfile"`
}

// PublicMediaAsset matches public-storefront.schema.json#/$defs/PublicMediaAsset.
type PublicMediaAsset struct {
	MediaID     uuid.UUID `json:"mediaId"`
	FileName    string    `json:"fileName"`
	ContentType string    `json:"contentType"`
	SizeBytes   int64     `json:"sizeBytes"`
	URL         string    `json:"url"`
	AltText     *string   `json:"altText"`
}

// PublicServiceSample matches public-storefront.schema.json#/$defs/PublicServiceSample.
type PublicServiceSample struct {
	SampleID    uuid.UUID `json:"sampleId"`
	FileName    string    `json:"fileName"`
	ContentType string    `json:"contentType"`
	SizeBytes   int64     `json:"sizeBytes"`
	URL         string    `json:"url"`
	AltText     *string   `json:"altText"`
}

// Canonical PublicIntakeStatus unavailable reasons from public-storefront.schema.json#/$defs/PublicIntakeStatus.
const (
	IntakeUnavailableReasonWorkspaceClosed = "workspace_intake_closed"
	IntakeUnavailableReasonServiceClosed   = "service_intake_closed"
	IntakeUnavailableReasonBothClosed      = "both_intakes_closed"
)

// PublicIntakeStatus matches public-storefront.schema.json#/$defs/PublicIntakeStatus.
type PublicIntakeStatus struct {
	WorkspaceIntakeOpen bool    `json:"workspaceIntakeOpen"`
	ServiceIntakeOpen   bool    `json:"serviceIntakeOpen"`
	SubmissionAvailable bool    `json:"submissionAvailable"`
	UnavailableReason   *string `json:"unavailableReason"`
}

// PublicServiceDesignerSummary matches public-storefront.schema.json#/$defs/PublicServiceDesignerSummary.
type PublicServiceDesignerSummary struct {
	ProfilePublished  bool              `json:"profilePublished"`
	ProfilePath       *string           `json:"profilePath"`
	PublicDisplayName string            `json:"publicDisplayName"`
	DesignerSlug      string            `json:"designerSlug"`
	Avatar            *PublicMediaAsset `json:"avatar"`
}

// ServiceRevisionRef matches service-authoring.schema.json#/$defs/ServiceRevisionRef.
type ServiceRevisionRef struct {
	ServiceID          uuid.UUID                      `json:"serviceId"`
	ServiceRevision    int64                          `json:"serviceRevision"`
	EffectivePolicyRef pricing.ServicePolicySourceRef `json:"effectivePolicyRef"`
}

// CommissionServiceBasisRebaseEntry records one explicit Designer-initiated Commission basis rebase.
type CommissionServiceBasisRebaseEntry struct {
	FromServiceRevision int64     `json:"fromServiceRevision"`
	ToServiceRevision   int64     `json:"toServiceRevision"`
	RebasedByActor      string    `json:"rebasedByActor"`
	RebasedAt           time.Time `json:"rebasedAt"`
}

// CommissionServiceBasisRecord tracks the immutable submitted Service revision and active basis.
type CommissionServiceBasisRecord struct {
	CommissionID          uuid.UUID                           `json:"commissionId"`
	SubmittedBasis        ServiceRevisionRef                  `json:"submittedBasis"`
	ActiveBasis           ServiceRevisionRef                  `json:"activeBasis"`
	LatestServiceRevision int64                               `json:"latestServiceRevision"`
	RebaseAvailable       bool                                `json:"rebaseAvailable"`
	RebaseHistory         []CommissionServiceBasisRebaseEntry `json:"rebaseHistory"`
}

// DynamicFieldSource supplies the five authoritative values used to resolve Lexical terms.
type DynamicFieldSource struct {
	ServiceName                        string
	BasePrice                          pricing.Money
	BaseEstimatedTurnaroundWorkingDays int64
	IncludedRevisionCount              int
	PublicDesignerName                 string
}
