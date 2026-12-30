package serviceauthoring_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/dipshit-labs/beresin/apps/api/internal/serviceauthoring"
)

type conformanceFixtures struct {
	Workspace struct {
		WorkspaceID         uuid.UUID `json:"workspaceId"`
		DesignerSlug        string    `json:"designerSlug"`
		WorkspaceIntakeOpen bool      `json:"workspaceIntakeOpen"`
	} `json:"workspace"`
	WorkspaceDefaultPolicy map[string]any             `json:"workspaceDefaultPolicy"`
	TermsDocuments         map[string]json.RawMessage `json:"termsDocuments"`
	AcceptedTermsDocuments []string                   `json:"acceptedTermsDocuments"`
	FieldFormatting        []struct {
		Field    string          `json:"field"`
		Input    json.RawMessage `json:"input"`
		Expected string          `json:"expected"`
	} `json:"fieldFormatting"`
	RejectedTermsDocuments []struct {
		ID        string `json:"id"`
		Mutations []struct {
			Path  string          `json:"path"`
			Value json.RawMessage `json:"value"`
		} `json:"mutations"`
		Code    string `json:"code"`
		Pointer string `json:"pointer"`
	} `json:"rejectedTermsDocuments"`
	Services map[string]struct {
		ServiceID uuid.UUID      `json:"serviceId"`
		Request   map[string]any `json:"request"`
	} `json:"services"`
	InvalidOwnerEdits []struct {
		ID        string `json:"id"`
		Mutations []struct {
			Path          string          `json:"path"`
			Value         json.RawMessage `json:"value"`
			RejectedTerms string          `json:"rejectedTerms"`
		} `json:"mutations"`
		Code    string `json:"code"`
		Pointer string `json:"pointer"`
	} `json:"invalidOwnerEdits"`
	RequestFormVariantFixtures struct {
		Valid   []json.RawMessage `json:"valid"`
		Invalid []struct {
			ID    string          `json:"id"`
			Field json.RawMessage `json:"field"`
		} `json:"invalid"`
	} `json:"requestFormVariantFixtures"`
}

func contractsRoot(t *testing.T) string {
	t.Helper()
	_, thisFile, _, ok := runtime.Caller(0)
	require.True(t, ok)
	return filepath.Join(filepath.Dir(thisFile), "..", "..", "..", "..", "contracts")
}

func loadConformanceFixtures(t *testing.T) conformanceFixtures {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(contractsRoot(t), "service-authoring", "v2", "conformance-cases.json"))
	require.NoError(t, err)
	var out conformanceFixtures
	require.NoError(t, json.Unmarshal(raw, &out))
	return out
}

func expandTermsRefs(t *testing.T, val any, terms map[string]json.RawMessage) any {
	t.Helper()
	switch node := val.(type) {
	case []any:
		out := make([]any, len(node))
		for i, item := range node {
			out[i] = expandTermsRefs(t, item, terms)
		}
		return out
	case map[string]any:
		if ref, ok := node["$terms"].(string); ok {
			raw, exists := terms[ref]
			require.True(t, exists, "unknown terms fixture %q", ref)
			var expanded any
			require.NoError(t, json.Unmarshal(raw, &expanded))
			return expanded
		}
		out := make(map[string]any, len(node))
		for k, v := range node {
			out[k] = expandTermsRefs(t, v, terms)
		}
		return out
	default:
		return val
	}
}

func applyPointerMutation(t *testing.T, target any, pointer string, val any) {
	t.Helper()
	require.True(t, strings.HasPrefix(pointer, "/"))
	segments := strings.Split(pointer[1:], "/")
	cur := target
	for i := range len(segments) - 1 {
		seg := segments[i]
		switch c := cur.(type) {
		case map[string]any:
			cur = c[seg]
		case []any:
			idx, err := strconv.Atoi(seg)
			require.NoError(t, err)
			cur = c[idx]
		default:
			t.Fatalf("cannot traverse %T at %s", cur, pointer)
		}
	}
	last := segments[len(segments)-1]
	switch c := cur.(type) {
	case map[string]any:
		c[last] = val
	case []any:
		idx, err := strconv.Atoi(last)
		require.NoError(t, err)
		if idx == len(c) {
			// Append via parent pointer when extending slice.
			parentPtr := "/" + strings.Join(segments[:len(segments)-1], "/")
			applyPointerMutation(t, target, parentPtr, append(c, val))
			return
		}
		c[idx] = val
	default:
		t.Fatalf("cannot assign %T at %s", cur, pointer)
	}
}

func buildRejectedTermsMap(t *testing.T, fx conformanceFixtures, id string) any {
	t.Helper()
	for _, entry := range fx.RejectedTermsDocuments {
		if entry.ID != id {
			continue
		}
		var doc any
		require.NoError(t, json.Unmarshal(fx.TermsDocuments["minimalTerms"], &doc))
		for _, m := range entry.Mutations {
			var v any
			require.NoError(t, json.Unmarshal(m.Value, &v))
			applyPointerMutation(t, doc, m.Path, v)
		}
		return doc
	}
	t.Fatalf("unknown rejectedTerms %q", id)
	return nil
}

func TestISO4217AndDynamicFieldFormattingMatchesConformance(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)

	for _, tc := range fx.FieldFormatting {
		t.Run(tc.Field+"_"+tc.Expected, func(t *testing.T) {
			src := serviceauthoring.DynamicFieldSource{
				ServiceName:                        "Character Illustration",
				BasePrice:                          pricing.Money{Currency: "IDR", Amount: 500000},
				BaseEstimatedTurnaroundWorkingDays: 5,
				IncludedRevisionCount:              2,
				PublicDesignerName:                 "Raka Studio",
			}
			switch tc.Field {
			case "basePrice":
				require.NoError(t, json.Unmarshal(tc.Input, &src.BasePrice))
			case "estimatedTurnaroundWorkingDays":
				require.NoError(t, json.Unmarshal(tc.Input, &src.BaseEstimatedTurnaroundWorkingDays))
			case "includedRevisionCount":
				require.NoError(t, json.Unmarshal(tc.Input, &src.IncludedRevisionCount))
			default:
				t.Fatalf("unexpected field %q", tc.Field)
			}
			got, err := serviceauthoring.FormatDynamicFieldValues(src)
			require.NoError(t, err)
			switch tc.Field {
			case "basePrice":
				assert.Equal(t, tc.Expected, got.BasePrice)
			case "estimatedTurnaroundWorkingDays":
				assert.Equal(t, tc.Expected, got.EstimatedTurnaroundWorkingDays)
			case "includedRevisionCount":
				assert.Equal(t, tc.Expected, got.IncludedRevisionCount)
			}
		})
	}

	t.Run("rejects N.A. and unknown ISO 4217 currency codes", func(t *testing.T) {
		for _, code := range []string{"XAU", "XAG", "XTS", "XXX", "ZZZ"} {
			assert.False(t, serviceauthoring.IsSupportedISOCurrency(code), "expected %s unsupported", code)
			_, err := serviceauthoring.FormatMoney(pricing.Money{Currency: code, Amount: 100})
			require.Error(t, err)
		}
		gotCLF, err := serviceauthoring.FormatMoney(pricing.Money{Currency: "CLF", Amount: 123456})
		require.NoError(t, err)
		assert.Equal(t, "CLF 12.3456", gotCLF)
	})
}

func TestLexicalTermsValidationMatchesConformanceFixtures(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)

	for _, name := range fx.AcceptedTermsDocuments {
		t.Run("accepted_"+name, func(t *testing.T) {
			pErr := serviceauthoring.ValidateLexicalDocument(fx.TermsDocuments[name], "")
			assert.Nil(t, pErr)
		})
	}

	for _, tc := range fx.RejectedTermsDocuments {
		t.Run("rejected_"+tc.ID, func(t *testing.T) {
			doc := buildRejectedTermsMap(t, fx, tc.ID)
			raw, err := json.Marshal(doc)
			require.NoError(t, err)
			pErr := serviceauthoring.ValidateLexicalDocument(raw, "")
			require.NotNil(t, pErr, "expected rejection for %s", tc.ID)
			assert.Equal(t, 422, pErr.Status)
			assert.Equal(t, tc.Code, pErr.Code)
			require.NotEmpty(t, pErr.Errors)
			assert.Equal(t, tc.Pointer, pErr.Errors[0].Pointer)
		})
	}

	t.Run("rejects unsafe https URL edge cases matching RFC 3986 and JS URL bounds", func(t *testing.T) {
		badURLs := []string{
			"https://beresin.example:99999/terms",
			"https://beresin.example/{{basePrice}}",
			"https://beresin.example/<script>",
			"https://beresin.example/terms\u00a0extra",
		}
		for _, badURL := range badURLs {
			doc := map[string]any{
				"schemaVersion": 1,
				"editor":        "lexical",
				"root": map[string]any{
					"type": "root", "version": 1, "direction": "ltr", "format": "", "indent": 0,
					"children": []any{
						map[string]any{
							"type": "paragraph", "version": 1, "blockId": uuid.New().String(),
							"direction": "ltr", "format": "", "indent": 0,
							"children": []any{
								map[string]any{
									"type": "link", "version": 1, "url": badURL,
									"rel": "noreferrer", "target": nil,
									"children": []any{
										map[string]any{"type": "text", "version": 1, "text": "Open", "format": 0, "style": "", "detail": 0, "mode": "normal"},
									},
								},
							},
						},
					},
				},
			}
			raw, err := json.Marshal(doc)
			require.NoError(t, err)
			pErr := serviceauthoring.ValidateLexicalDocument(raw, "")
			require.NotNil(t, pErr, "expected URL %q to be rejected", badURL)
			assert.Equal(t, 422, pErr.Status)
			assert.Equal(t, serviceauthoring.CodeInvalidTermsDocument, pErr.Code)
			require.NotEmpty(t, pErr.Errors)
			assert.Equal(t, "/root/children/0/children/0/url", pErr.Errors[0].Pointer)
		}
	})

	t.Run("reports property-level JSON Pointers for invalid text node metadata", func(t *testing.T) {
		cases := []struct {
			field   string
			badVal  any
			wantPtr string
		}{
			{field: "version", badVal: 2, wantPtr: "/root/children/0/children/0/version"},
			{field: "detail", badVal: 1, wantPtr: "/root/children/0/children/0/detail"},
			{field: "mode", badVal: "token", wantPtr: "/root/children/0/children/0/mode"},
		}
		for _, tc := range cases {
			t.Run(tc.field, func(t *testing.T) {
				textNode := map[string]any{
					"type": "text", "version": 1, "text": "Terms",
					"format": 0, "style": "", "detail": 0, "mode": "normal",
				}
				textNode[tc.field] = tc.badVal
				doc := map[string]any{
					"schemaVersion": 1,
					"editor":        "lexical",
					"root": map[string]any{
						"type": "root", "version": 1, "direction": "ltr", "format": "", "indent": 0,
						"children": []any{
							map[string]any{
								"type": "paragraph", "version": 1, "blockId": uuid.New().String(),
								"direction": "ltr", "format": "", "indent": 0,
								"children": []any{textNode},
							},
						},
					},
				}
				raw, err := json.Marshal(doc)
				require.NoError(t, err)
				pErr := serviceauthoring.ValidateLexicalDocument(raw, "")
				require.NotNil(t, pErr)
				assert.Equal(t, 422, pErr.Status)
				assert.Equal(t, serviceauthoring.CodeInvalidTermsDocument, pErr.Code)
				require.NotEmpty(t, pErr.Errors)
				assert.Equal(t, tc.wantPtr, pErr.Errors[0].Pointer)
			})
		}
	})
}

func TestStrictJSONParsingRejectsTrailingBytesNULAndHandlesHugeExponents(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)
	baseServiceARaw, err := json.Marshal(expandTermsRefs(t, fx.Services["serviceA"].Request, fx.TermsDocuments))
	require.NoError(t, err)

	t.Run("rejects malformed and valid trailing JSON bytes", func(t *testing.T) {
		for _, raw := range []string{
			`{"name":"New"}garbage`,
			`{"name":"New"}{`,
			`{"name":"New"}{}`,
		} {
			_, pErr := serviceauthoring.ParseUpdateServiceRequest([]byte(raw))
			require.NotNil(t, pErr, "expected trailing data rejection for %q", raw)
			assert.Equal(t, 400, pErr.Status)
			assert.Equal(t, serviceauthoring.CodeInvalidRequest, pErr.Code)
		}
	})

	t.Run("rejects embedded NUL bytes in top-level and nested strings", func(t *testing.T) {
		_, polErr := serviceauthoring.ParseWorkspaceDefaultPolicyPatch([]byte(`{"publicDesignerName":"Raka\u0000Studio"}`))
		require.NotNil(t, polErr)
		assert.Equal(t, 400, polErr.Status)
		assert.Equal(t, serviceauthoring.CodeInvalidRequest, polErr.Code)

		_, svcErr := serviceauthoring.ParseUpdateServiceRequest([]byte(`{"name":"Portrait\u0000Pack"}`))
		require.NotNil(t, svcErr)
		assert.Equal(t, 400, svcErr.Status)
		assert.Equal(t, serviceauthoring.CodeInvalidRequest, svcErr.Code)

		nestedNUL := `{"termsDocument":{"schemaVersion":1,"editor":"lexical","root":{"type":"root","version":1,"direction":"ltr","format":"","indent":0,"children":[{"type":"paragraph","version":1,"blockId":"` + uuid.New().String() + `","direction":"ltr","format":"","indent":0,"children":[{"type":"text","version":1,"text":"Hello\u0000World","format":0,"style":"","detail":0,"mode":"normal"}]}]}}}`
		_, nestedErr := serviceauthoring.ParseWorkspaceDefaultPolicyPatch([]byte(nestedNUL))
		require.NotNil(t, nestedErr)
		assert.Equal(t, 400, nestedErr.Status)
		assert.Equal(t, serviceauthoring.CodeInvalidRequest, nestedErr.Code)
	})

	t.Run("enforces PostgreSQL JSONB numeric bounds and validates large safe exponents without expansion", func(t *testing.T) {
		buildNumberFieldPayload := func(minRaw, maxRaw string, integerOnly bool) []byte {
			var payload map[string]any
			require.NoError(t, json.Unmarshal(baseServiceARaw, &payload))
			payload["addOnGroups"] = []any{}
			constraints := map[string]any{"integerOnly": integerOnly}
			if minRaw != "" {
				constraints["min"] = json.Number(minRaw)
			}
			if maxRaw != "" {
				constraints["max"] = json.Number(maxRaw)
			}
			payload["requestFormConfig"] = map[string]any{
				"schemaVersion": 2,
				"fields": []any{
					map[string]any{
						"fieldId":     uuid.New().String(),
						"answerType":  "number",
						"label":       "Scale",
						"required":    false,
						"constraints": constraints,
					},
				},
			}
			b, err := json.Marshal(payload)
			require.NoError(t, err)
			return b
		}

		// Boundary values within PostgreSQL JSONB numeric limits pass wire validation
		// and evaluate integerOnly bounds without big.Rat exponent expansion.
		validCand, wireErr := serviceauthoring.ParseCreateServiceRequest(buildNumberFieldPayload("1e-16383", "1", true))
		require.Nil(t, wireErr)
		require.Nil(t, serviceauthoring.ValidateServiceDomain(&validCand, "IDR"))

		maxIntCand, wireErr := serviceauthoring.ParseCreateServiceRequest(buildNumberFieldPayload("0", "1e131071", true))
		require.Nil(t, wireErr)
		require.Nil(t, serviceauthoring.ValidateServiceDomain(&maxIntCand, "IDR"))

		emptyIntCand, wireErr := serviceauthoring.ParseCreateServiceRequest(buildNumberFieldPayload("1e-16383", "0.5", true))
		require.Nil(t, wireErr)
		domErr := serviceauthoring.ValidateServiceDomain(&emptyIntCand, "IDR")
		require.NotNil(t, domErr)
		assert.Equal(t, 422, domErr.Status)
		assert.Equal(t, serviceauthoring.CodeInvalidLinkedFormChoice, domErr.Code)

		// Literals exceeding PostgreSQL JSONB numeric precision/scale fail wire validation with 400 invalid_request.
		for _, bad := range []string{
			"1e1000000",
			"1e-1000000",
			"1e131072",
			"0.00001e131077",
			"1e-16384",
			"1.0000e-16380",
			"0e-1000000",
			"0e1000000",
		} {
			_, badErr := serviceauthoring.ParseCreateServiceRequest(buildNumberFieldPayload(bad, "", false))
			require.NotNil(t, badErr, "expected JSONB overflow rejection for %q", bad)
			assert.Equal(t, 400, badErr.Status)
			assert.Equal(t, serviceauthoring.CodeInvalidRequest, badErr.Code)
		}

		// Expanded PostgreSQL JSONB size across fields is bounded to prevent read-time amplification
		// (e.g. min=1e131071 and max=1e131071 on one field expands to ~262 KB > 256 KiB).
		_, dualExpErr := serviceauthoring.ParseCreateServiceRequest(buildNumberFieldPayload("1e131071", "1e131071", false))
		require.NotNil(t, dualExpErr)
		assert.Equal(t, 400, dualExpErr.Status)
		assert.Equal(t, serviceauthoring.CodeInvalidRequest, dualExpErr.Code)

		var multiField map[string]any
		require.NoError(t, json.Unmarshal(baseServiceARaw, &multiField))
		multiField["addOnGroups"] = []any{}
		fields := make([]any, 0, 20)
		for range 20 {
			fields = append(fields, map[string]any{
				"fieldId":    uuid.New().String(),
				"answerType": "number",
				"label":      "Scale",
				"required":   false,
				"constraints": map[string]any{
					"min": json.Number("1e-16383"),
					"max": json.Number("1"),
				},
			})
		}
		multiField["requestFormConfig"] = map[string]any{
			"schemaVersion": 2,
			"fields":        fields,
		}
		multiRaw, err := json.Marshal(multiField)
		require.NoError(t, err)
		_, multiErr := serviceauthoring.ParseCreateServiceRequest(multiRaw)
		require.NotNil(t, multiErr)
		assert.Equal(t, 400, multiErr.Status)
		assert.Equal(t, serviceauthoring.CodeInvalidRequest, multiErr.Code)
	})
}

func TestInvalidOwnerEditsAndRequestFormVariantsMatchConformance(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)
	briefValidator, err := brief.NewValidator(os.DirFS(contractsRoot(t)))
	require.NoError(t, err)

	baseServiceARaw, err := json.Marshal(expandTermsRefs(t, fx.Services["serviceA"].Request, fx.TermsDocuments))
	require.NoError(t, err)

	t.Run("accepted serviceA passes wire, domain, pricing, and brief validation", func(t *testing.T) {
		cand, pErr := serviceauthoring.ParseCreateServiceRequest(baseServiceARaw)
		require.Nil(t, pErr)
		require.Nil(t, serviceauthoring.ValidateServiceDomain(&cand, "IDR"))

		serviceID := fx.Services["serviceA"].ServiceID
		basis := serviceauthoring.BuildAuthorizedPricingBasis(
			serviceID,
			1,
			cand.BasePrice,
			cand.BaseEstimatedTurnaroundWorkingDays,
			cand.AddOnGroups,
			pricing.ServicePolicySourceRef{Kind: pricing.SourceKindServicePolicy, ID: serviceID, Revision: 1},
			cand.ServiceAgentGuidance,
		)
		form := serviceauthoring.PublicRequestFormConfiguration{
			SchemaVersion:   2,
			ServiceID:       serviceID,
			ServiceRevision: 1,
			Fields:          cand.RequestFormConfig.Fields,
		}
		require.NoError(t, serviceauthoring.CrossVerifyWithPricingAndBrief(briefValidator, basis, form))
	})

	t.Run("rejects unknown keys on override rules and non-canonical or nil UUIDs with 400 invalid_request", func(t *testing.T) {
		var overrideExtra map[string]any
		require.NoError(t, json.Unmarshal(baseServiceARaw, &overrideExtra))
		overrideExtra["policyConfiguration"].(map[string]any)["offeredUsageRights"] = map[string]any{
			"mode":    "override",
			"value":   "Personal use.",
			"unknown": true,
		}
		rawExtra, err := json.Marshal(overrideExtra)
		require.NoError(t, err)
		_, pErr := serviceauthoring.ParseCreateServiceRequest(rawExtra)
		require.NotNil(t, pErr)
		assert.Equal(t, 400, pErr.Status)
		assert.Equal(t, serviceauthoring.CodeInvalidRequest, pErr.Code)

		for _, badID := range []string{"urn:uuid:70000000-0000-4000-8000-000000000001", uuid.Nil.String()} {
			var badUUID map[string]any
			require.NoError(t, json.Unmarshal(baseServiceARaw, &badUUID))
			badUUID["addOnGroups"] = []any{}
			badUUID["requestFormConfig"] = map[string]any{
				"schemaVersion": 2,
				"fields": []any{
					map[string]any{
						"fieldId":      badID,
						"answerType":   "text",
						"label":        "Notes",
						"required":     false,
						"presentation": map[string]any{"textStyle": "short_text"},
					},
				},
			}
			rawBadUUID, err := json.Marshal(badUUID)
			require.NoError(t, err)
			_, uuidErr := serviceauthoring.ParseCreateServiceRequest(rawBadUUID)
			require.NotNil(t, uuidErr, "expected %q to fail wire validation", badID)
			assert.Equal(t, 400, uuidErr.Status)
			assert.Equal(t, serviceauthoring.CodeInvalidRequest, uuidErr.Code)
		}
	})

	for _, tc := range fx.InvalidOwnerEdits {
		t.Run("invalid_edit_"+tc.ID, func(t *testing.T) {
			var payload any
			require.NoError(t, json.Unmarshal(baseServiceARaw, &payload))
			for _, m := range tc.Mutations {
				var val any
				if m.RejectedTerms != "" {
					val = buildRejectedTermsMap(t, fx, m.RejectedTerms)
				} else {
					require.NoError(t, json.Unmarshal(m.Value, &val))
				}
				applyPointerMutation(t, payload, m.Path, val)
			}
			raw, err := json.Marshal(payload)
			require.NoError(t, err)

			cand, wireErr := serviceauthoring.ParseCreateServiceRequest(raw)
			require.Nil(t, wireErr, "expected %s to reach domain validation, got wire error: %v", tc.ID, wireErr)
			domErr := serviceauthoring.ValidateServiceDomain(&cand, "IDR")
			require.NotNil(t, domErr, "expected domain rejection for %s", tc.ID)
			assert.Equal(t, 422, domErr.Status)
			assert.Equal(t, tc.Code, domErr.Code)
			require.NotEmpty(t, domErr.Errors)
			assert.Equal(t, tc.Pointer, domErr.Errors[0].Pointer)
		})
	}

	t.Run("requestFormConfig accepts all 6 valid variants and rejects invalid variants", func(t *testing.T) {
		var validPayload map[string]any
		require.NoError(t, json.Unmarshal(baseServiceARaw, &validPayload))
		validPayload["addOnGroups"] = []any{}
		validPayload["requestFormConfig"] = map[string]any{
			"schemaVersion": 2,
			"fields":        fx.RequestFormVariantFixtures.Valid,
		}
		raw, err := json.Marshal(validPayload)
		require.NoError(t, err)
		cand, wireErr := serviceauthoring.ParseCreateServiceRequest(raw)
		require.Nil(t, wireErr)
		require.Nil(t, serviceauthoring.ValidateServiceDomain(&cand, "IDR"))

		for _, inv := range fx.RequestFormVariantFixtures.Invalid {
			t.Run("invalid_variant_"+inv.ID, func(t *testing.T) {
				var badPayload map[string]any
				require.NoError(t, json.Unmarshal(baseServiceARaw, &badPayload))
				badPayload["addOnGroups"] = []any{}
				badPayload["requestFormConfig"] = map[string]any{
					"schemaVersion": 2,
					"fields":        []json.RawMessage{inv.Field},
				}
				badRaw, err := json.Marshal(badPayload)
				require.NoError(t, err)
				_, errRes := serviceauthoring.ParseCreateServiceRequest(badRaw)
				require.NotNil(t, errRes)
				assert.Equal(t, 400, errRes.Status)
				assert.Equal(t, serviceauthoring.CodeInvalidRequest, errRes.Code)
			})
		}
	})
}
