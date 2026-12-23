package catalog

import (
	"math"
	"strconv"
	"time"

	"github.com/google/uuid"
)

// Fee represents a fixed amount in the Workspace currency or a percentage in basis points of basePrice.
type Fee struct {
	Type        string `json:"type"`
	Amount      *int64 `json:"amount,omitempty"`
	BasisPoints *int   `json:"basisPoints,omitempty"`
}

// AddOn represents a fixed-price optional extra offered with a Service.
type AddOn struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Price int64  `json:"price"`
}

// PolicySelection chooses either the Workspace default Service Policy or a Service-specific policy.
type PolicySelection struct {
	Source string         `json:"source"`
	Policy *ServicePolicy `json:"policy,omitempty"`
}

// BriefQuestion represents one of up to three Service-specific Brief questions.
type BriefQuestion struct {
	Key      string   `json:"key"`
	Prompt   string   `json:"prompt"`
	Type     string   `json:"type"`
	Required bool     `json:"required"`
	Options  []string `json:"options,omitempty"`
}

// ServiceSample represents an attached public work sample image for a Service.
type ServiceSample struct {
	ID          uuid.UUID `json:"id"`
	FileName    string    `json:"fileName"`
	ContentType string    `json:"contentType"`
	SizeBytes   int64     `json:"sizeBytes"`
	URL         string    `json:"url"`
}

// ServiceItem matches contracts/http/v1/schemas/catalog.yaml#/Service.
type ServiceItem struct {
	ID                      uuid.UUID       `json:"id"`
	Slug                    string          `json:"slug"`
	Title                   string          `json:"title"`
	Description             string          `json:"description"`
	IntakeOpen              bool            `json:"intakeOpen"`
	BasePrice               int64           `json:"basePrice"`
	EstimatedTurnaroundDays int             `json:"estimatedTurnaroundDays"`
	AddOns                  []AddOn         `json:"addOns"`
	CommercialUsageFee      Fee             `json:"commercialUsageFee"`
	RushFee                 *Fee            `json:"rushFee"`
	PolicySelection         PolicySelection `json:"policySelection"`
	DefaultMilestoneLabels  []string        `json:"defaultMilestoneLabels"`
	BriefQuestions          []BriefQuestion `json:"briefQuestions"`
	Currency                string          `json:"currency"`
	Samples                 []ServiceSample `json:"samples"`
	ArchivedAt              *time.Time      `json:"archivedAt"`
}

// ServiceCreate holds validated inputs for creating a new Service.
type ServiceCreate struct {
	Slug                    string
	Title                   string
	Description             string
	IntakeOpen              bool
	BasePrice               int64
	EstimatedTurnaroundDays int
	AddOns                  []AddOn
	CommercialUsageFee      Fee
	RushFee                 *Fee
	PolicySelection         PolicySelection
	DefaultMilestoneLabels  []string
	BriefQuestions          []BriefQuestion
}

// ServicePatch holds partial updates to an unarchived Service.
type ServicePatch struct {
	Slug                    *string
	Title                   *string
	Description             *string
	IntakeOpen              *bool
	BasePrice               *int64
	EstimatedTurnaroundDays *int
	AddOns                  *[]AddOn
	CommercialUsageFee      *Fee
	RushFeeSet              bool
	RushFee                 *Fee
	PolicySelection         *PolicySelection
	DefaultMilestoneLabels  *[]string
	BriefQuestions          *[]BriefQuestion
	SampleFileIDs           *[]uuid.UUID
}

// ValidateFee validates a fixed or percentage Fee structure.
func ValidateFee(fee Fee, basePointer string) error {
	switch fee.Type {
	case "fixed":
		if fee.Amount == nil {
			return validationErr("invalid_fee", "Fixed fee requires amount.", FieldViolation{
				Pointer: basePointer + "/amount",
				Message: "is required when type is fixed",
			})
		}
		if fee.BasisPoints != nil {
			return validationErr("invalid_fee", "Fixed fee must not include basisPoints.", FieldViolation{
				Pointer: basePointer + "/basisPoints",
				Message: "must be omitted when type is fixed",
			})
		}
		return ValidateMoneyAmount(*fee.Amount, basePointer+"/amount")
	case "percentage":
		if fee.BasisPoints == nil {
			return validationErr("invalid_fee", "Percentage fee requires basisPoints.", FieldViolation{
				Pointer: basePointer + "/basisPoints",
				Message: "is required when type is percentage",
			})
		}
		if fee.Amount != nil {
			return validationErr("invalid_fee", "Percentage fee must not include amount.", FieldViolation{
				Pointer: basePointer + "/amount",
				Message: "must be omitted when type is percentage",
			})
		}
		if *fee.BasisPoints < 0 || *fee.BasisPoints > math.MaxInt32 {
			return validationErr("invalid_fee", "basisPoints must be a non-negative integer.", FieldViolation{
				Pointer: basePointer + "/basisPoints",
				Message: "must be >= 0",
			})
		}
		return nil
	default:
		return validationErr("invalid_fee", "Fee type must be fixed or percentage.", FieldViolation{
			Pointer: basePointer + "/type",
			Message: "must be fixed or percentage",
		})
	}
}

// ValidatePolicySelection validates workspaceDefault vs serviceSpecific choice.
func ValidatePolicySelection(sel PolicySelection, basePointer string) error {
	switch sel.Source {
	case "workspaceDefault":
		if sel.Policy != nil {
			return validationErr("invalid_policy_selection", "workspaceDefault must not include a policy object.", FieldViolation{
				Pointer: basePointer + "/policy",
				Message: "must be omitted when source is workspaceDefault",
			})
		}
		return nil
	case "serviceSpecific":
		if sel.Policy == nil {
			return validationErr("invalid_policy_selection", "serviceSpecific requires a complete policy object.", FieldViolation{
				Pointer: basePointer + "/policy",
				Message: "is required when source is serviceSpecific",
			})
		}
		return ValidateServicePolicy(*sel.Policy, basePointer+"/policy")
	default:
		return validationErr("invalid_policy_selection", "Policy source must be workspaceDefault or serviceSpecific.", FieldViolation{
			Pointer: basePointer + "/source",
			Message: "must be workspaceDefault or serviceSpecific",
		})
	}
}

// ValidateAddOns validates Add-on keys, labels, prices, and uniqueness within a Service.
func ValidateAddOns(addOns []AddOn) error {
	seen := make(map[string]struct{}, len(addOns))
	for i, ao := range addOns {
		ptr := "/addOns/" + strconv.Itoa(i)
		if err := ValidateSlug(ao.Key, ptr+"/key"); err != nil {
			return err
		}
		if _, dup := seen[ao.Key]; dup {
			return validationErr("duplicate_add_on_key", "Add-on keys must be unique within a Service.", FieldViolation{
				Pointer: ptr + "/key",
				Message: "duplicate add-on key",
			})
		}
		seen[ao.Key] = struct{}{}
		if ao.Label == "" {
			return validationErr("invalid_add_on", "Add-on label must not be empty.", FieldViolation{
				Pointer: ptr + "/label",
				Message: "must not be empty",
			})
		}
		if err := ValidateMoneyAmount(ao.Price, ptr+"/price"); err != nil {
			return err
		}
	}
	return nil
}

// ValidateMilestoneLabels validates default Milestone labels.
func ValidateMilestoneLabels(labels []string) error {
	for i, label := range labels {
		if label == "" {
			return validationErr("invalid_milestone_label", "Milestone labels must not be empty.", FieldViolation{
				Pointer: "/defaultMilestoneLabels/" + strconv.Itoa(i),
				Message: "must not be empty",
			})
		}
	}
	return nil
}

// ValidateBriefQuestions validates up to 3 Service-specific Brief questions and their types/options.
func ValidateBriefQuestions(questions []BriefQuestion) error {
	if len(questions) > 3 {
		return validationErr("too_many_brief_questions", "A Service can have at most 3 custom Brief questions.", FieldViolation{
			Pointer: "/briefQuestions",
			Message: "must contain at most 3 items",
		})
	}

	seenKeys := make(map[string]struct{}, len(questions))
	for i, q := range questions {
		ptr := "/briefQuestions/" + strconv.Itoa(i)
		if err := ValidateSlug(q.Key, ptr+"/key"); err != nil {
			return err
		}
		if _, dup := seenKeys[q.Key]; dup {
			return validationErr("duplicate_question_key", "Brief question keys must be unique within a Service.", FieldViolation{
				Pointer: ptr + "/key",
				Message: "duplicate question key",
			})
		}
		seenKeys[q.Key] = struct{}{}

		if q.Prompt == "" {
			return validationErr("invalid_brief_question", "Brief question prompt must not be empty.", FieldViolation{
				Pointer: ptr + "/prompt",
				Message: "must not be empty",
			})
		}

		switch q.Type {
		case "short_text", "long_text":
			if len(q.Options) > 0 || q.Options != nil {
				return validationErr("invalid_brief_question", "Text questions must not include options.", FieldViolation{
					Pointer: ptr + "/options",
					Message: "must be omitted for short_text and long_text questions",
				})
			}
		case "single_choice":
			if len(q.Options) < 2 {
				return validationErr("invalid_brief_question", "single_choice questions require at least 2 options.", FieldViolation{
					Pointer: ptr + "/options",
					Message: "must contain at least 2 options",
				})
			}
			seenOpts := make(map[string]struct{}, len(q.Options))
			for j, opt := range q.Options {
				optPtr := ptr + "/options/" + strconv.Itoa(j)
				if opt == "" {
					return validationErr("invalid_brief_question", "Choice option must not be empty.", FieldViolation{
						Pointer: optPtr,
						Message: "must not be empty",
					})
				}
				if _, dup := seenOpts[opt]; dup {
					return validationErr("invalid_brief_question", "Choice options must be unique.", FieldViolation{
						Pointer: optPtr,
						Message: "duplicate option",
					})
				}
				seenOpts[opt] = struct{}{}
			}
		default:
			return validationErr("invalid_brief_question", "Unsupported Brief question type.", FieldViolation{
				Pointer: ptr + "/type",
				Message: "must be short_text, long_text, or single_choice",
			})
		}
	}
	return nil
}

func validateServiceCore(slug, title, description string, basePrice int64, turnaroundDays int, commercialFee Fee, rushFee *Fee, policySel PolicySelection, addOns []AddOn, milestones []string, questions []BriefQuestion) error {
	if err := ValidateSlug(slug, "/slug"); err != nil {
		return err
	}
	if title == "" {
		return validationErr("invalid_service", "Service title must not be empty.", FieldViolation{
			Pointer: "/title",
			Message: "must not be empty",
		})
	}
	if description == "" {
		return validationErr("invalid_service", "Service description must not be empty.", FieldViolation{
			Pointer: "/description",
			Message: "must not be empty",
		})
	}
	if err := ValidateMoneyAmount(basePrice, "/basePrice"); err != nil {
		return err
	}
	if turnaroundDays < 1 || turnaroundDays > math.MaxInt32 {
		return validationErr("invalid_turnaround", "Estimated turnaround days must be at least 1.", FieldViolation{
			Pointer: "/estimatedTurnaroundDays",
			Message: "must be >= 1",
		})
	}
	if err := ValidateFee(commercialFee, "/commercialUsageFee"); err != nil {
		return err
	}
	if rushFee != nil {
		if err := ValidateFee(*rushFee, "/rushFee"); err != nil {
			return err
		}
	}
	if err := ValidatePolicySelection(policySel, "/policySelection"); err != nil {
		return err
	}
	if err := ValidateAddOns(addOns); err != nil {
		return err
	}
	if err := ValidateMilestoneLabels(milestones); err != nil {
		return err
	}
	if err := ValidateBriefQuestions(questions); err != nil {
		return err
	}
	return nil
}
