// Package brief evaluates drafts against immutable Service revisions before Intake.
package brief

import (
	"bytes"
	"encoding/json"
	"errors"
	"io/fs"
	"math"
	"time"

	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/google/uuid"
	"github.com/santhosh-tekuri/jsonschema/v6"
)

type localSchemasOnly struct{}

func (localSchemasOnly) Load(string) (any, error) {
	return nil, errors.New("missing local request form reference")
}

type Validator struct{ schema *jsonschema.Schema }

// NewValidator compiles the published v2 schema once from the contracts directory.
func NewValidator(contracts fs.FS) (*Validator, error) {
	compiler := jsonschema.NewCompiler()
	compiler.AssertFormat()
	compiler.UseLoader(localSchemasOnly{})
	const base = "https://schemas.beresin.example/"
	for _, path := range []string{"messaging/v2/schemas/common.schema.json", "request-form/v2/schemas/request-form.schema.json"} {
		data, err := fs.ReadFile(contracts, path)
		if err != nil {
			return nil, err
		}
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
		if err != nil {
			return nil, err
		}
		root, _ := doc.(map[string]any)
		id, _ := root["$id"].(string)
		if id == "" {
			return nil, ErrInvalidForm
		}
		if err = compiler.AddResource(id, doc); err != nil {
			return nil, err
		}
	}
	schema, err := compiler.Compile(base + "request-form/v2/request-form.schema.json")
	if err != nil {
		return nil, err
	}
	return &Validator{schema}, nil
}

type Revision struct {
	basis   pricing.ServiceBasis
	public  pricing.PublicServiceBasis
	ordered []field
	fields  map[uuid.UUID]field
}

type field struct {
	FieldID                                       uuid.UUID
	AnswerType, Label, Description, SelectionMode string
	Required                                      bool
	Constraints                                   constraints
	Options                                       []option
	choices                                       map[uuid.UUID]option
}

type option struct {
	OptionID           uuid.UUID
	Label, Description string
	LinkedAddOnID      *uuid.UUID
}

type constraints struct {
	MinLength, MaxLength, MinSelections, MaxSelections int
	Min, Max                                           *float64
	IntegerOnly                                        bool
	MinDate, MaxDate                                   string
	MaxFiles, MaxSizeBytes                             int
	AllowedContentTypes                                []string
}

func validDate(s string) bool {
	_, err := time.Parse(time.DateOnly, s)
	return err == nil && s[:4] != "0000"
}

func (c constraints) valid(count int) bool {
	if c.MaxLength > 0 && c.MinLength > c.MaxLength {
		return false
	}
	if c.MinSelections > count || c.MaxSelections > count || (c.MaxSelections > 0 && c.MinSelections > c.MaxSelections) {
		return false
	}
	if c.Min != nil && c.Max != nil && (*c.Min > *c.Max || c.IntegerOnly && math.Ceil(*c.Min) > math.Floor(*c.Max)) {
		return false
	}
	return (c.MinDate == "" || validDate(c.MinDate)) && (c.MaxDate == "" || validDate(c.MaxDate) && c.MinDate <= c.MaxDate)
}

var ErrInvalidForm = errors.New("invalid request form or pricing links")

// Revision binds a form to the supplied immutable catalog. The catalog is copied once.
func (v *Validator) Revision(raw []byte, basis pricing.ServiceBasis) (*Revision, error) {
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
	if err != nil || v.schema.Validate(doc) != nil {
		return nil, ErrInvalidForm
	}
	var form struct {
		ServiceID       uuid.UUID
		ServiceRevision int64
		Fields          []field
	}
	if json.Unmarshal(raw, &form) != nil || form.ServiceID != basis.ServiceID || form.ServiceRevision != basis.ServiceRevision {
		return nil, ErrInvalidForm
	}
	// The caller may reuse nested catalog slices and pointers to prepare a later revision.
	snapshot, err := json.Marshal(basis)
	if err != nil {
		return nil, err
	}
	var frozen pricing.ServiceBasis
	if err = json.Unmarshal(snapshot, &frozen); err != nil {
		return nil, err
	}
	public, err := pricing.ProjectPublicBasis(frozen)
	if err != nil {
		return nil, err
	}
	links := map[uuid.UUID]pricing.LinkedFormChoiceRef{}
	for _, group := range public.AddOnGroups {
		for _, o := range group.Options {
			if o.LinkedFormChoice != nil {
				links[o.AddOnID] = *o.LinkedFormChoice
			}
		}
	}
	requiredFiles := 0
	fields := make(map[uuid.UUID]field)
	for i := range form.Fields {
		f := &form.Fields[i]
		if _, exists := fields[f.FieldID]; exists || !f.Constraints.valid(len(f.Options)) {
			return nil, ErrInvalidForm
		}
		if f.Required && f.AnswerType == "files" {
			requiredFiles++
			if requiredFiles > maxAttachments {
				return nil, ErrInvalidForm
			}
		}
		f.choices = make(map[uuid.UUID]option)
		for _, o := range f.Options {
			if _, exists := f.choices[o.OptionID]; exists {
				return nil, ErrInvalidForm
			}
			f.choices[o.OptionID] = o
			if o.LinkedAddOnID != nil {
				ref, ok := links[*o.LinkedAddOnID]
				if !ok || ref.FieldID != f.FieldID || ref.OptionID != o.OptionID {
					return nil, ErrInvalidForm
				}
				delete(links, *o.LinkedAddOnID)
			}
		}
		fields[f.FieldID] = *f
	}
	if len(links) > 0 {
		return nil, ErrInvalidForm
	}
	return &Revision{frozen, public, form.Fields, fields}, nil
}
