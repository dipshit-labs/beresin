package httpapi_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/dipshit-labs/beresin/apps/api/internal/serviceauthoring"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

type authoringFixtureFile struct {
	Workspace struct {
		WorkspaceID         uuid.UUID `json:"workspaceId"`
		DesignerSlug        string    `json:"designerSlug"`
		WorkspaceIntakeOpen bool      `json:"workspaceIntakeOpen"`
	} `json:"workspace"`
	WorkspaceDefaultPolicy map[string]any             `json:"workspaceDefaultPolicy"`
	TermsDocuments         map[string]json.RawMessage `json:"termsDocuments"`
	Services               map[string]struct {
		ServiceID uuid.UUID      `json:"serviceId"`
		Request   map[string]any `json:"request"`
	} `json:"services"`
	PublicSelections struct {
		Answers    []pricing.BriefAnswerInput    `json:"answers"`
		Selections []pricing.BriefAddOnSelection `json:"selections"`
	} `json:"publicSelections"`
	Lifecycle struct {
		Step0 struct {
			ServiceA struct {
				ResolvedFieldValues serviceauthoring.ResolvedFieldValues            `json:"resolvedFieldValues"`
				RenderedPlainText   string                                          `json:"renderedPlainText"`
				FieldSources        serviceauthoring.EffectivePolicyFieldProvenance `json:"fieldSources"`
			} `json:"serviceA"`
			ServiceB struct {
				RenderedPlainText string `json:"renderedPlainText"`
			} `json:"serviceB"`
			ServiceC struct {
				RenderedPlainText string `json:"renderedPlainText"`
			} `json:"serviceC"`
			PublicEstimateTotal       pricing.Money `json:"publicEstimateTotal"`
			PublicEstimateWorkingDays int64         `json:"publicEstimateWorkingDays"`
		} `json:"step0"`
		Step1 struct {
			Patch    map[string]any `json:"patch"`
			ServiceA struct {
				RenderedPlainText string `json:"renderedPlainText"`
			} `json:"serviceA"`
			ServiceB struct {
				RenderedPlainText string `json:"renderedPlainText"`
			} `json:"serviceB"`
		} `json:"step1"`
		Step2 struct {
			Patch                     map[string]any                       `json:"patch"`
			ResolvedFieldValues       serviceauthoring.ResolvedFieldValues `json:"resolvedFieldValues"`
			PublicEstimateTotal       pricing.Money                        `json:"publicEstimateTotal"`
			PublicEstimateWorkingDays int64                                `json:"publicEstimateWorkingDays"`
		} `json:"step2"`
		DesignerNameUpdate struct {
			NewPublicDesignerName string `json:"newPublicDesignerName"`
		} `json:"designerNameUpdate"`
	} `json:"lifecycle"`
}

func loadAuthoringFixtures(t *testing.T, env *testutil.TestEnv) authoringFixtureFile {
	t.Helper()
	path := filepath.Join(env.MigrationsDir, "..", "..", "contracts", "service-authoring", "v2", "conformance-cases.json")
	raw, err := os.ReadFile(path)
	require.NoError(t, err)
	var out authoringFixtureFile
	require.NoError(t, json.Unmarshal(raw, &out))
	return out
}

func expandFixtureTerms(t *testing.T, val any, terms map[string]json.RawMessage) any {
	t.Helper()
	switch node := val.(type) {
	case []any:
		out := make([]any, len(node))
		for i, item := range node {
			out[i] = expandFixtureTerms(t, item, terms)
		}
		return out
	case map[string]any:
		if ref, ok := node["$terms"].(string); ok {
			raw, exists := terms[ref]
			require.True(t, exists, "missing terms fixture %q", ref)
			var expanded any
			require.NoError(t, json.Unmarshal(raw, &expanded))
			return expanded
		}
		out := make(map[string]any, len(node))
		for k, v := range node {
			out[k] = expandFixtureTerms(t, v, terms)
		}
		return out
	default:
		return val
	}
}

type seededAuthoringWorkspace struct {
	accountID   uuid.UUID
	workspaceID uuid.UUID
	policyID    uuid.UUID
	slug        string
	cookie      *http.Cookie
}

func seedV2AuthoringWorkspace(
	t *testing.T,
	env *testutil.TestEnv,
	designerSlug string,
	currency string,
	publicDesignerName string,
	includedRevisions int,
	offeredUsageRights string,
	termsDoc json.RawMessage,
	privateGuidance *string,
) seededAuthoringWorkspace {
	t.Helper()

	ctx := t.Context()
	designerID := uuid.New()
	accountID := uuid.New()
	workspaceID := uuid.New()
	policyID := uuid.New()

	_, err := env.Pool.Exec(ctx, `
		INSERT INTO designers (id, email, password_hash)
		VALUES ($1, $2, 'argon2id$test')
	`, designerID, designerSlug+"@beresin.test")
	require.NoError(t, err)

	_, err = env.Pool.Exec(ctx, `
		INSERT INTO workspaces (id, designer_id, designer_slug, currency, intake_open, working_hours)
		VALUES ($1, $2, $3, $4, TRUE, '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]'::jsonb)
	`, workspaceID, designerID, designerSlug, currency)
	require.NoError(t, err)

	_, err = env.Pool.Exec(ctx, `
		INSERT INTO accounts (id, email, email_verified)
		VALUES ($1, $2, TRUE)
	`, accountID, designerSlug+"@beresin.test")
	require.NoError(t, err)

	_, err = env.Pool.Exec(ctx, `
		INSERT INTO account_workspaces (id, account_id)
		VALUES ($1, $2)
	`, workspaceID, accountID)
	require.NoError(t, err)

	_, err = env.Pool.Exec(ctx, `
		INSERT INTO workspace_default_policies (
			workspace_id, policy_id, public_designer_name, included_revision_count,
			offered_usage_rights, terms_document, private_policy_guidance
		) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
	`, workspaceID, policyID, publicDesignerName, includedRevisions, offeredUsageRights, []byte(termsDoc), privateGuidance)
	require.NoError(t, err)

	cookie := seedAccountSession(t, env, accountID, time.Now().Add(time.Hour), nil)
	return seededAuthoringWorkspace{
		accountID:   accountID,
		workspaceID: workspaceID,
		policyID:    policyID,
		slug:        designerSlug,
		cookie:      cookie,
	}
}

func seedFixtureWorkspace(t *testing.T, env *testutil.TestEnv, fx authoringFixtureFile, slug string) seededAuthoringWorkspace {
	t.Helper()
	wsPol := fx.WorkspaceDefaultPolicy
	guidanceStr, _ := wsPol["privatePolicyGuidance"].(string)
	var guidance *string
	if guidanceStr != "" {
		guidance = &guidanceStr
	}
	return seedV2AuthoringWorkspace(
		t,
		env,
		slug,
		wsPol["currency"].(string),
		wsPol["publicDesignerName"].(string),
		int(wsPol["includedRevisionCount"].(float64)),
		wsPol["offeredUsageRights"].(string),
		fx.TermsDocuments["workspaceTermsV1"],
		guidance,
	)
}

func TestServiceAuthoringCRUDAndHistoricalRevisions(t *testing.T) {
	t.Parallel()

	env := testutil.NewTestEnv(t)
	fx := loadAuthoringFixtures(t, env)
	ws := seedFixtureWorkspace(t, env, fx, "raka-studio")

	// 1. Read initial Workspace default policy.
	getPolResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/default-policy", nil, ws.cookie)
	defer func() { _ = getPolResp.Body.Close() }()
	require.Equal(t, http.StatusOK, getPolResp.StatusCode)
	assert.Equal(t, "no-store", getPolResp.Header.Get("Cache-Control"))
	var defaultPol serviceauthoring.WorkspaceDefaultPolicy
	require.NoError(t, json.NewDecoder(getPolResp.Body).Decode(&defaultPol))
	assert.Equal(t, ws.policyID, defaultPol.PolicyID)
	assert.Equal(t, int64(1), defaultPol.PolicyRevision)
	assert.Equal(t, ws.workspaceID, defaultPol.WorkspaceID)
	assert.Equal(t, "Raka Studio", defaultPol.PublicDesignerName)
	assert.Equal(t, "IDR", defaultPol.Currency)
	assert.Equal(t, 2, defaultPol.IncludedRevisionCount)
	require.NotNil(t, defaultPol.PrivatePolicyGuidance)

	// 2. Empty Service list must return items: [] (never null).
	emptyListResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services", nil, ws.cookie)
	defer func() { _ = emptyListResp.Body.Close() }()
	require.Equal(t, http.StatusOK, emptyListResp.StatusCode)
	assert.Equal(t, "no-store", emptyListResp.Header.Get("Cache-Control"))
	emptyBody, err := io.ReadAll(emptyListResp.Body)
	require.NoError(t, err)
	assert.JSONEq(t, `{"items":[]}`, string(emptyBody))

	// 3. Create serviceA (mixed overrides + linked form choice + private guidance + quote_only group)
	//    and serviceB (all inherit).
	createA := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services",
		expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments), ws.cookie)
	defer func() { _ = createA.Body.Close() }()
	require.Equal(t, http.StatusCreated, createA.StatusCode)
	assert.Equal(t, "no-store", createA.Header.Get("Cache-Control"))
	var svcA serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(createA.Body).Decode(&svcA))
	assert.Equal(t, ws.workspaceID, svcA.WorkspaceID)
	assert.Equal(t, int64(1), svcA.ServiceRevision)
	assert.Equal(t, "character-illustration", svcA.Slug)
	assert.Nil(t, svcA.ArchivedAt)
	assert.Equal(t, pricing.ServicePolicySourceRef{
		Kind:     pricing.SourceKindServicePolicy,
		ID:       svcA.ServiceID,
		Revision: 1,
	}, svcA.EffectivePolicy.EffectivePolicyRef)
	assert.NotEqual(t, svcA.EffectivePolicy.WorkspaceDefaultPolicyRef.ID, svcA.EffectivePolicy.EffectivePolicyRef.ID)
	require.NotNil(t, svcA.EffectivePolicy.ServiceOverridePolicyRevision)
	assert.Equal(t, int64(1), *svcA.EffectivePolicy.ServiceOverridePolicyRevision)
	assert.Equal(t, fx.Lifecycle.Step0.ServiceA.FieldSources, svcA.EffectivePolicy.FieldSources)
	assert.Equal(t, fx.Lifecycle.Step0.ServiceA.ResolvedFieldValues, svcA.EffectivePolicy.ResolvedTerms.ResolvedFieldValues)
	assert.Equal(t, fx.Lifecycle.Step0.ServiceA.RenderedPlainText, svcA.EffectivePolicy.ResolvedTerms.RenderedPlainText)
	require.NotNil(t, svcA.ServiceAgentGuidance)
	assert.Equal(t, "Ask about print size before quoting.", *svcA.ServiceAgentGuidance)

	createB := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services",
		expandFixtureTerms(t, fx.Services["serviceB"].Request, fx.TermsDocuments), ws.cookie)
	defer func() { _ = createB.Body.Close() }()
	require.Equal(t, http.StatusCreated, createB.StatusCode)
	var svcB serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(createB.Body).Decode(&svcB))
	assert.Equal(t, int64(1), svcB.ServiceRevision)
	assert.Nil(t, svcB.EffectivePolicy.ServiceOverridePolicyRevision)
	assert.Equal(t, fx.Lifecycle.Step0.ServiceB.RenderedPlainText, svcB.EffectivePolicy.ResolvedTerms.RenderedPlainText)

	// 4. List & Read single Service.
	listResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services", nil, ws.cookie)
	defer func() { _ = listResp.Body.Close() }()
	require.Equal(t, http.StatusOK, listResp.StatusCode)
	var listRes serviceauthoring.WorkspaceServiceListResponse
	require.NoError(t, json.NewDecoder(listResp.Body).Decode(&listRes))
	require.Len(t, listRes.Items, 2)
	assert.Equal(t, svcA.ServiceID, listRes.Items[0].ServiceID)
	assert.Equal(t, svcB.ServiceID, listRes.Items[1].ServiceID)

	getAResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String(), nil, ws.cookie)
	defer func() { _ = getAResp.Body.Close() }()
	require.Equal(t, http.StatusOK, getAResp.StatusCode)
	assert.Equal(t, "no-store", getAResp.Header.Get("Cache-Control"))
	var readA serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(getAResp.Body).Decode(&readA))
	assert.Equal(t, svcA.ServiceRevision, readA.ServiceRevision)
	assert.Equal(t, svcA.EffectivePolicy.ResolvedTerms.RenderedPlainText, readA.EffectivePolicy.ResolvedTerms.RenderedPlainText)

	// 5. Partial PATCH clearing serviceAgentGuidance to null and overriding includedRevisionCount to 0.
	patchA := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String(), map[string]any{
		"expectedServiceRevision": 1,
		"serviceAgentGuidance":    nil,
		"policyConfiguration": map[string]any{
			"includedRevisionCount": map[string]any{"mode": "override", "value": 0},
			"offeredUsageRights":    map[string]any{"mode": "inherit"},
			"termsDocument":         map[string]any{"mode": "override", "value": json.RawMessage(fx.TermsDocuments["serviceATerms"])},
			"privatePolicyGuidance": map[string]any{"mode": "override", "value": nil},
		},
	}, ws.cookie)
	defer func() { _ = patchA.Body.Close() }()
	require.Equal(t, http.StatusOK, patchA.StatusCode)
	var updatedA serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(patchA.Body).Decode(&updatedA))
	assert.Equal(t, int64(2), updatedA.ServiceRevision)
	assert.Nil(t, updatedA.ServiceAgentGuidance)
	assert.Empty(t, updatedA.PricingBasis.AgentGuidance)
	assert.Equal(t, 0, updatedA.EffectivePolicy.IncludedRevisionCount)
	assert.Equal(t, "0", updatedA.EffectivePolicy.ResolvedTerms.ResolvedFieldValues.IncludedRevisionCount)
	assert.Nil(t, updatedA.EffectivePolicy.PrivatePolicyGuidance)
	require.NotNil(t, updatedA.EffectivePolicy.ServiceOverridePolicyRevision)
	assert.Equal(t, int64(2), *updatedA.EffectivePolicy.ServiceOverridePolicyRevision)

	// 6. Historical revision 1 stays immutable and reports isLatestRevision=false, latestServiceRevision=2.
	rev1Resp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String()+"/revisions/1", nil, ws.cookie)
	defer func() { _ = rev1Resp.Body.Close() }()
	require.Equal(t, http.StatusOK, rev1Resp.StatusCode)
	assert.Equal(t, "no-store", rev1Resp.Header.Get("Cache-Control"))
	var snap1 serviceauthoring.AuthorizedServiceRevisionSnapshot
	require.NoError(t, json.NewDecoder(rev1Resp.Body).Decode(&snap1))
	assert.Equal(t, int64(1), snap1.ServiceRevision)
	assert.False(t, snap1.IsLatestRevision)
	assert.Equal(t, int64(2), snap1.LatestServiceRevision)
	assert.Equal(t, 2, snap1.EffectivePolicy.IncludedRevisionCount)
	require.NotNil(t, snap1.ServiceAgentGuidance)
	assert.Equal(t, "Ask about print size before quoting.", *snap1.ServiceAgentGuidance)
	assert.Equal(t, fx.Lifecycle.Step0.ServiceA.RenderedPlainText, snap1.EffectivePolicy.ResolvedTerms.RenderedPlainText)

	// Latest revision 2 reports isLatestRevision=true.
	rev2Resp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String()+"/revisions/2", nil, ws.cookie)
	defer func() { _ = rev2Resp.Body.Close() }()
	require.Equal(t, http.StatusOK, rev2Resp.StatusCode)
	var snap2 serviceauthoring.AuthorizedServiceRevisionSnapshot
	require.NoError(t, json.NewDecoder(rev2Resp.Body).Decode(&snap2))
	assert.True(t, snap2.IsLatestRevision)
	assert.Equal(t, int64(2), snap2.LatestServiceRevision)

	// 6b. Create a Service with multi-unit quantity Add-on (maxQuantity=5, +2 Working Days/unit)
	//     and verify persisted quantities multiply price and turnaround deterministically in Go.
	multiUnitAddOnID := uuid.New()
	multiUnitResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services", map[string]any{
		"slug":                               "multi-character-pack",
		"name":                               "Multi Character Pack",
		"summary":                            "Illustration supporting additional character units.",
		"serviceIntakeOpen":                  true,
		"basePrice":                          map[string]any{"currency": "IDR", "amount": 500000},
		"baseEstimatedTurnaroundWorkingDays": 4,
		"addOnGroups": []any{
			map[string]any{
				"groupId":       uuid.New().String(),
				"label":         "Characters",
				"required":      false,
				"selectionMode": "multiple",
				"options": []any{
					map[string]any{
						"addOnId":              multiUnitAddOnID.String(),
						"label":                "Extra character",
						"visibility":           "client_selectable",
						"unitRule":             map[string]any{"kind": "fixed", "unitAmount": map[string]any{"currency": "IDR", "amount": 150000}},
						"defaultQuantity":      1,
						"maxQuantity":          5,
						"additionalTurnaround": map[string]any{"enabled": true, "workingDaysPerUnit": 2},
					},
				},
			},
		},
		"policyConfiguration": map[string]any{
			"includedRevisionCount": map[string]any{"mode": "inherit"},
			"offeredUsageRights":    map[string]any{"mode": "inherit"},
			"termsDocument":         map[string]any{"mode": "inherit"},
			"privatePolicyGuidance": map[string]any{"mode": "inherit"},
		},
		"serviceAgentGuidance": nil,
		"requestFormConfig":    map[string]any{"schemaVersion": 2, "fields": []any{}},
	}, ws.cookie)
	defer func() { _ = multiUnitResp.Body.Close() }()
	require.Equal(t, http.StatusCreated, multiUnitResp.StatusCode)
	var multiSvc serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(multiUnitResp.Body).Decode(&multiSvc))
	require.Len(t, multiSvc.PricingBasis.AddOnGroups, 1)
	assert.Equal(t, int64(5), multiSvc.PricingBasis.AddOnGroups[0].Options[0].MaxQuantity)

	multiEst, pErr := pricing.CalculatePublicEstimate(multiSvc.PricingBasis, 1, pricing.PublicEstimateRequest{
		ServiceRevision: 1,
		Answers:         []pricing.BriefAnswerInput{},
		Selections:      []pricing.BriefAddOnSelection{{AddOnID: multiUnitAddOnID, Quantity: 3}},
	})
	require.NoError(t, pErr)
	assert.Equal(t, int64(950000), multiEst.TotalAmount.Amount)
	assert.Equal(t, int64(10), multiEst.EstimatedTurnaroundWorkingDays)

	// 7. Archived Service stays readable via owner GETs, does not bump revision, and rejects PATCH with 409 service_archived.
	_, err = env.Pool.Exec(t.Context(), `UPDATE services SET archived_at = now(), updated_at = now() WHERE id = $1`, svcB.ServiceID)
	require.NoError(t, err)
	getArchivedB := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcB.ServiceID.String(), nil, ws.cookie)
	defer func() { _ = getArchivedB.Body.Close() }()
	require.Equal(t, http.StatusOK, getArchivedB.StatusCode)
	var archivedB serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(getArchivedB.Body).Decode(&archivedB))
	assert.Equal(t, int64(1), archivedB.ServiceRevision)
	assert.NotNil(t, archivedB.ArchivedAt)

	patchArchivedB := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v2/workspace/services/"+svcB.ServiceID.String(), map[string]any{
		"name": "Cannot Edit Archived",
	}, ws.cookie)
	defer func() { _ = patchArchivedB.Body.Close() }()
	require.Equal(t, http.StatusConflict, patchArchivedB.StatusCode)
	assert.Equal(t, "no-store", patchArchivedB.Header.Get("Cache-Control"))
	assert.Equal(t, serviceauthoring.CodeServiceArchived, decodeProblem(t, patchArchivedB).Code)
}

func TestServiceAuthoringInheritanceOverridesAndCommissionBasisIsolation(t *testing.T) {
	t.Parallel()

	env := testutil.NewTestEnv(t)
	fx := loadAuthoringFixtures(t, env)
	ws := seedFixtureWorkspace(t, env, fx, "raka-lifecycle")

	briefValidator, err := brief.NewValidator(os.DirFS(filepath.Join(env.MigrationsDir, "..", "..", "contracts")))
	require.NoError(t, err)
	store := serviceauthoring.NewStore(env.Pool, briefValidator)

	// Seed serviceA (mixed), serviceB (all inherit), serviceC (all override).
	createSvc := func(key string) serviceauthoring.AuthorizedServiceAuthoringRecord {
		resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services",
			expandFixtureTerms(t, fx.Services[key].Request, fx.TermsDocuments), ws.cookie)
		defer func() { _ = resp.Body.Close() }()
		require.Equal(t, http.StatusCreated, resp.StatusCode)
		var out serviceauthoring.AuthorizedServiceAuthoringRecord
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&out))
		return out
	}
	svcA := createSvc("serviceA")
	svcB := createSvc("serviceB")
	svcC := createSvc("serviceC")

	// Attach a Commission to serviceA revision 1 and verify initial pricing & brief validation.
	commissionID := uuid.New()
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
		VALUES ($1, $2, $3, $4, 'Open')
	`, commissionID, ws.workspaceID, svcA.ServiceID, svcA.Name)
	require.NoError(t, err)
	_, err = store.BindCommissionServiceBasis(t.Context(), ws.workspaceID, commissionID, svcA.ServiceID, 1)
	require.NoError(t, err)

	initEst, pErr := pricing.CalculatePublicEstimate(svcA.PricingBasis, 1, pricing.PublicEstimateRequest{
		ServiceRevision: 1,
		Answers:         fx.PublicSelections.Answers,
		Selections:      fx.PublicSelections.Selections,
	})
	require.NoError(t, pErr)
	assert.Equal(t, fx.Lifecycle.Step0.PublicEstimateTotal, initEst.TotalAmount)
	assert.Equal(t, fx.Lifecycle.Step0.PublicEstimateWorkingDays, initEst.EstimatedTurnaroundWorkingDays)

	// Step 1: Update Workspace default policy (includedRevisionCount -> 3, termsDocument -> workspaceTermsV2).
	step1Resp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v2/workspace/default-policy",
		expandFixtureTerms(t, fx.Lifecycle.Step1.Patch, fx.TermsDocuments), ws.cookie)
	defer func() { _ = step1Resp.Body.Close() }()
	require.Equal(t, http.StatusOK, step1Resp.StatusCode)
	var step1 serviceauthoring.WorkspaceDefaultPolicyUpdateResult
	require.NoError(t, json.NewDecoder(step1Resp.Body).Decode(&step1))
	assert.Equal(t, int64(2), step1.WorkspaceDefaultPolicy.PolicyRevision)
	assert.Equal(t, []uuid.UUID{svcA.ServiceID, svcB.ServiceID}, step1.AdvancedInheritingServiceIDs)

	// Verify no-op Workspace default patch does not advance policyRevision or any Service revision.
	noopResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v2/workspace/default-policy", map[string]any{
		"expectedPolicyRevision": 2,
		"includedRevisionCount":  3,
	}, ws.cookie)
	defer func() { _ = noopResp.Body.Close() }()
	require.Equal(t, http.StatusOK, noopResp.StatusCode)
	var noopRes serviceauthoring.WorkspaceDefaultPolicyUpdateResult
	require.NoError(t, json.NewDecoder(noopResp.Body).Decode(&noopRes))
	assert.Equal(t, int64(2), noopRes.WorkspaceDefaultPolicy.PolicyRevision)
	assert.Empty(t, noopRes.AdvancedInheritingServiceIDs)

	// Check serviceA kept custom termsDocument override while re-resolving includedRevisionCount=3.
	getA2 := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String(), nil, ws.cookie)
	defer func() { _ = getA2.Body.Close() }()
	require.Equal(t, http.StatusOK, getA2.StatusCode)
	var svcA2 serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(getA2.Body).Decode(&svcA2))
	assert.Equal(t, int64(2), svcA2.ServiceRevision)
	assert.Equal(t, 3, svcA2.EffectivePolicy.IncludedRevisionCount)
	assert.Equal(t, fx.Lifecycle.Step1.ServiceA.RenderedPlainText, svcA2.EffectivePolicy.ResolvedTerms.RenderedPlainText)

	// Check serviceB inherited new workspaceTermsV2 + includedRevisionCount=3.
	getB2 := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcB.ServiceID.String(), nil, ws.cookie)
	defer func() { _ = getB2.Body.Close() }()
	require.Equal(t, http.StatusOK, getB2.StatusCode)
	var svcB2 serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(getB2.Body).Decode(&svcB2))
	assert.Equal(t, int64(2), svcB2.ServiceRevision)
	assert.Equal(t, fx.Lifecycle.Step1.ServiceB.RenderedPlainText, svcB2.EffectivePolicy.ResolvedTerms.RenderedPlainText)

	// Check serviceC (all-override) did NOT advance.
	getC := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcC.ServiceID.String(), nil, ws.cookie)
	defer func() { _ = getC.Body.Close() }()
	require.Equal(t, http.StatusOK, getC.StatusCode)
	var svcC1 serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(getC.Body).Decode(&svcC1))
	assert.Equal(t, int64(1), svcC1.ServiceRevision)
	assert.Equal(t, 4, svcC1.EffectivePolicy.IncludedRevisionCount)

	// Step 2: Update serviceA basePrice -> IDR 650,000 and turnaround -> 7 Working Days.
	step2Resp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String(),
		fx.Lifecycle.Step2.Patch, ws.cookie)
	defer func() { _ = step2Resp.Body.Close() }()
	require.Equal(t, http.StatusOK, step2Resp.StatusCode)
	var svcA3 serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(step2Resp.Body).Decode(&svcA3))
	assert.Equal(t, int64(3), svcA3.ServiceRevision)
	assert.Equal(t, fx.Lifecycle.Step2.ResolvedFieldValues, svcA3.EffectivePolicy.ResolvedTerms.ResolvedFieldValues)

	estRev3, pErr := pricing.CalculatePublicEstimate(svcA3.PricingBasis, 3, pricing.PublicEstimateRequest{
		ServiceRevision: 3,
		Answers:         fx.PublicSelections.Answers,
		Selections:      fx.PublicSelections.Selections,
	})
	require.NoError(t, pErr)
	assert.Equal(t, fx.Lifecycle.Step2.PublicEstimateTotal, estRev3.TotalAmount)
	assert.Equal(t, fx.Lifecycle.Step2.PublicEstimateWorkingDays, estRev3.EstimatedTurnaroundWorkingDays)

	// Step 3: Update publicDesignerName -> advances ALL active Services including all-override serviceC.
	nameResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v2/workspace/default-policy", map[string]any{
		"expectedPolicyRevision": 2,
		"publicDesignerName":     fx.Lifecycle.DesignerNameUpdate.NewPublicDesignerName,
	}, ws.cookie)
	defer func() { _ = nameResp.Body.Close() }()
	require.Equal(t, http.StatusOK, nameResp.StatusCode)
	var nameRes serviceauthoring.WorkspaceDefaultPolicyUpdateResult
	require.NoError(t, json.NewDecoder(nameResp.Body).Decode(&nameRes))
	assert.Equal(t, int64(3), nameRes.WorkspaceDefaultPolicy.PolicyRevision)
	assert.Equal(t, []uuid.UUID{svcA.ServiceID, svcB.ServiceID, svcC.ServiceID}, nameRes.AdvancedInheritingServiceIDs)

	// Verify serviceA rev 4 reflects the new publicDesignerName, while historical rev 1 and Commission basis are untouched.
	getA4 := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String(), nil, ws.cookie)
	defer func() { _ = getA4.Body.Close() }()
	require.Equal(t, http.StatusOK, getA4.StatusCode)
	var svcA4 serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(getA4.Body).Decode(&svcA4))
	assert.Equal(t, int64(4), svcA4.ServiceRevision)
	assert.Equal(t, "Raka Creative Studio", svcA4.EffectivePolicy.ResolvedTerms.ResolvedFieldValues.PublicDesignerName)

	// Verify cross-workspace Commission basis binding is rejected without persisting a row.
	foreignWs := seedFixtureWorkspace(t, env, fx, "raka-foreign-basis")
	_, bindForeignErr := store.BindCommissionServiceBasis(t.Context(), foreignWs.workspaceID, commissionID, svcA.ServiceID, 1)
	require.Error(t, bindForeignErr)

	basisRec, boundSnap, err := store.GetCommissionServiceBasis(t.Context(), ws.workspaceID, commissionID)
	require.NoError(t, err)
	assert.Equal(t, int64(1), basisRec.SubmittedBasis.ServiceRevision)
	assert.Equal(t, int64(1), basisRec.ActiveBasis.ServiceRevision)
	assert.Equal(t, int64(4), basisRec.LatestServiceRevision)
	assert.True(t, basisRec.RebaseAvailable)
	assert.NotNil(t, basisRec.RebaseHistory)
	assert.Empty(t, basisRec.RebaseHistory)
	assert.Equal(t, fx.Lifecycle.Step0.ServiceA.ResolvedFieldValues, boundSnap.EffectivePolicy.ResolvedTerms.ResolvedFieldValues)
	assert.Equal(t, fx.Lifecycle.Step0.ServiceA.RenderedPlainText, boundSnap.EffectivePolicy.ResolvedTerms.RenderedPlainText)

	// Authorized Quote against the bound Commission revision 1 preserves earlier total IDR 600,000
	// and flags newerServiceRevisionAvailable=true without rebasing.
	quoteRev1, qErr := pricing.CalculateAuthorizedQuote(boundSnap.PricingBasis, pricing.AuthorizedQuoteInput{
		CalculationID:          uuid.New(),
		CommissionID:           commissionID,
		BoundServiceRevision:   basisRec.ActiveBasis.ServiceRevision,
		CurrentCatalogRevision: basisRec.LatestServiceRevision,
		Request: pricing.AuthorizedQuoteRequest{
			ServiceID:       svcA.ServiceID,
			ServiceRevision: 1,
			Answers:         fx.PublicSelections.Answers,
			Selections:      fx.PublicSelections.Selections,
			CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
		},
	})
	require.Nil(t, qErr)
	assert.Equal(t, fx.Lifecycle.Step0.PublicEstimateTotal, quoteRev1.TotalAmount)
	assert.Equal(t, fx.Lifecycle.Step0.PublicEstimateWorkingDays, quoteRev1.EstimatedTurnaroundWorkingDays)
	assert.True(t, quoteRev1.NewerServiceRevisionAvailable)

	// Attempting to quote against the latest revision without explicit rebase fails with 409 service_revision_mismatch.
	_, mismatchErr := pricing.CalculateAuthorizedQuote(boundSnap.PricingBasis, pricing.AuthorizedQuoteInput{
		CalculationID:          uuid.New(),
		CommissionID:           commissionID,
		BoundServiceRevision:   basisRec.ActiveBasis.ServiceRevision,
		CurrentCatalogRevision: basisRec.LatestServiceRevision,
		Request: pricing.AuthorizedQuoteRequest{
			ServiceID:       svcA.ServiceID,
			ServiceRevision: 4,
			Answers:         fx.PublicSelections.Answers,
			Selections:      fx.PublicSelections.Selections,
			CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
		},
	})
	require.Error(t, mismatchErr)
	mismatchProb, ok := errors.AsType[*pricing.ProblemError](mismatchErr)
	require.True(t, ok, "expected *pricing.ProblemError, got %T", mismatchErr)
	assert.Equal(t, http.StatusConflict, mismatchProb.Status)
	assert.Equal(t, pricing.CodeServiceRevisionMismatch, mismatchProb.Code)

	// Verify Request Form validator accepts persisted historical snapshot rev 1 and latest rev 4.
	rawForm1, err := json.Marshal(boundSnap.RequestForm)
	require.NoError(t, err)
	_, err = briefValidator.Revision(rawForm1, boundSnap.PricingBasis)
	require.NoError(t, err)
	rawForm4, err := json.Marshal(svcA4.RequestForm)
	require.NoError(t, err)
	_, err = briefValidator.Revision(rawForm4, svcA4.PricingBasis)
	require.NoError(t, err)
}

func TestServiceAuthoringRejectionsForeignIsolationAndConcurrentConflicts(t *testing.T) {
	t.Parallel()

	env := testutil.NewTestEnv(t)
	fx := loadAuthoringFixtures(t, env)
	owner := seedFixtureWorkspace(t, env, fx, "raka-owner")
	foreign := seedFixtureWorkspace(t, env, fx, "foreign-studio")

	// Client-only Account (no Workspace row).
	clientAccountID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), `INSERT INTO accounts (id, email, email_verified) VALUES ($1, 'client@beresin.test', TRUE)`, clientAccountID)
	require.NoError(t, err)
	clientCookie := seedAccountSession(t, env, clientAccountID, time.Now().Add(time.Hour), nil)

	// Create owner's serviceA.
	createResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services",
		expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments), owner.cookie)
	defer func() { _ = createResp.Body.Close() }()
	require.Equal(t, http.StatusCreated, createResp.StatusCode)
	var svcA serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(createResp.Body).Decode(&svcA))

	// 1. Auth & CSRF boundaries.
	unauthResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/default-policy", nil, nil)
	defer func() { _ = unauthResp.Body.Close() }()
	require.Equal(t, http.StatusUnauthorized, unauthResp.StatusCode)
	assert.Equal(t, "unauthorized", decodeProblem(t, unauthResp).Code)

	clientResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/default-policy", nil, clientCookie)
	defer func() { _ = clientResp.Body.Close() }()
	require.Equal(t, http.StatusForbidden, clientResp.StatusCode)
	assert.Equal(t, "forbidden", decodeProblem(t, clientResp).Code)

	csrfReq, err := http.NewRequestWithContext(t.Context(), http.MethodPatch, env.Server.URL+"/api/v2/workspace/default-policy",
		bytes.NewReader([]byte(`{"includedRevisionCount":3}`)))
	require.NoError(t, err)
	csrfReq.Header.Set("Content-Type", "application/json")
	csrfReq.Header.Set("Origin", "https://evil.example")
	csrfReq.Header.Set("Sec-Fetch-Site", "cross-site")
	csrfReq.AddCookie(owner.cookie)
	csrfResp, err := env.Client.Do(csrfReq)
	require.NoError(t, err)
	defer func() { _ = csrfResp.Body.Close() }()
	require.Equal(t, http.StatusForbidden, csrfResp.StatusCode)
	assert.Equal(t, "forbidden", decodeProblem(t, csrfResp).Code)

	// 2. Foreign Workspace access returns non-disclosing 404 not_found with zero side effects.
	for _, tc := range []struct {
		name   string
		method string
		path   string
		body   any
	}{
		{"foreign read latest", http.MethodGet, "/api/v2/workspace/services/" + svcA.ServiceID.String(), nil},
		{"foreign read revision", http.MethodGet, "/api/v2/workspace/services/" + svcA.ServiceID.String() + "/revisions/1", nil},
		{"foreign patch", http.MethodPatch, "/api/v2/workspace/services/" + svcA.ServiceID.String(), map[string]any{"name": "Hijacked"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resp := doJSONRequest(t, env.Client, tc.method, env.Server.URL+tc.path, tc.body, foreign.cookie)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusNotFound, resp.StatusCode)
			assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
			assert.Equal(t, serviceauthoring.CodeNotFound, decodeProblem(t, resp).Code)
		})
	}

	// 3. Wire 400 invalid_request rejections.
	badWireCases := []struct {
		name   string
		method string
		path   string
		body   any
	}{
		{"empty default policy patch", http.MethodPatch, "/api/v2/workspace/default-policy", map[string]any{}},
		{"revision-only default policy patch", http.MethodPatch, "/api/v2/workspace/default-policy", map[string]any{"expectedPolicyRevision": 1}},
		{"empty service patch", http.MethodPatch, "/api/v2/workspace/services/" + svcA.ServiceID.String(), map[string]any{}},
		{"revision-only service patch", http.MethodPatch, "/api/v2/workspace/services/" + svcA.ServiceID.String(), map[string]any{"expectedServiceRevision": 1}},
		{"non-nullable policyConfiguration null", http.MethodPatch, "/api/v2/workspace/services/" + svcA.ServiceID.String(), map[string]any{"policyConfiguration": nil}},
		{"caller-supplied serviceRevision", http.MethodPatch, "/api/v2/workspace/services/" + svcA.ServiceID.String(), map[string]any{"serviceRevision": 99, "name": "New"}},
		{"invalid serviceId path", http.MethodGet, "/api/v2/workspace/services/not-a-uuid", nil},
		{"zero serviceRevision path", http.MethodGet, "/api/v2/workspace/services/" + svcA.ServiceID.String() + "/revisions/0", nil},
	}
	for _, tc := range badWireCases {
		t.Run(tc.name, func(t *testing.T) {
			resp := doJSONRequest(t, env.Client, tc.method, env.Server.URL+tc.path, tc.body, owner.cookie)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusBadRequest, resp.StatusCode)
			assert.Equal(t, serviceauthoring.CodeInvalidRequest, decodeProblem(t, resp).Code)
		})
	}

	// 4. Domain 422 rejections (unsupported expressions, invalid links, currency mismatch, oversized candidate plain text).
	domainCases := []struct {
		name        string
		method      string
		path        string
		body        any
		wantCode    string
		wantPointer string
	}{
		{
			name:   "unsupported dynamic field in default policy",
			method: http.MethodPatch,
			path:   "/api/v2/workspace/default-policy",
			body: map[string]any{
				"termsDocument": map[string]any{
					"schemaVersion": 1,
					"editor":        "lexical",
					"root": map[string]any{
						"type": "root", "version": 1, "direction": "ltr", "format": "", "indent": 0,
						"children": []any{
							map[string]any{
								"type": "paragraph", "version": 1, "blockId": uuid.New().String(),
								"direction": "ltr", "format": "", "indent": 0,
								"children": []any{
									map[string]any{"type": "dynamic-field", "version": 1, "field": "discount"},
								},
							},
						},
					},
				},
			},
			wantCode:    serviceauthoring.CodeUnsupportedDynamicField,
			wantPointer: "/termsDocument/root/children/0/children/0/field",
		},
		{
			name:   "split expression across link boundary on service patch",
			method: http.MethodPatch,
			path:   "/api/v2/workspace/services/" + svcA.ServiceID.String(),
			body: map[string]any{
				"policyConfiguration": map[string]any{
					"includedRevisionCount": map[string]any{"mode": "inherit"},
					"offeredUsageRights":    map[string]any{"mode": "inherit"},
					"privatePolicyGuidance": map[string]any{"mode": "inherit"},
					"termsDocument": map[string]any{
						"mode": "override",
						"value": map[string]any{
							"schemaVersion": 1,
							"editor":        "lexical",
							"root": map[string]any{
								"type": "root", "version": 1, "direction": "ltr", "format": "", "indent": 0,
								"children": []any{
									map[string]any{
										"type": "paragraph", "version": 1, "blockId": uuid.New().String(),
										"direction": "ltr", "format": "", "indent": 0,
										"children": []any{
											map[string]any{"type": "text", "version": 1, "text": "$", "format": 0, "style": "", "detail": 0, "mode": "normal"},
											map[string]any{
												"type": "link", "version": 1, "url": "https://beresin.example/terms",
												"rel": "noreferrer", "target": nil,
												"children": []any{
													map[string]any{"type": "text", "version": 1, "text": "{basePrice * 0.9}", "format": 0, "style": "", "detail": 0, "mode": "normal"},
												},
											},
										},
									},
								},
							},
						},
					},
				},
			},
			wantCode:    serviceauthoring.CodeInvalidTermsDocument,
			wantPointer: "/policyConfiguration/termsDocument/value/root/children/0/children",
		},
		{
			name:   "invalid linked choice targeting quote_only option",
			method: http.MethodPatch,
			path:   "/api/v2/workspace/services/" + svcA.ServiceID.String(),
			body: map[string]any{
				"requestFormConfig": map[string]any{
					"schemaVersion": 2,
					"fields": []any{
						map[string]any{
							"fieldId":       "70000000-0000-4000-8000-000000000001",
							"answerType":    "choice",
							"selectionMode": "single",
							"label":         "Number of characters",
							"required":      true,
							"options": []any{
								map[string]any{
									"optionId":      "71000000-0000-4000-8000-000000000001",
									"label":         "Two characters",
									"linkedAddOnId": "60000000-0000-4000-8000-000000000001",
								},
								map[string]any{
									"optionId":      "71000000-0000-4000-8000-000000000002",
									"label":         "Private ad",
									"linkedAddOnId": "60000000-0000-4000-8000-000000000003",
								},
							},
						},
					},
				},
			},
			wantCode:    serviceauthoring.CodeInvalidLinkedFormChoice,
			wantPointer: "/requestFormConfig/fields/0/options/1/linkedAddOnId",
		},
		{
			name:        "currency mismatch on service patch",
			method:      http.MethodPatch,
			path:        "/api/v2/workspace/services/" + svcA.ServiceID.String(),
			body:        map[string]any{"basePrice": map[string]any{"currency": "USD", "amount": 50000}},
			wantCode:    serviceauthoring.CodeCurrencyMismatch,
			wantPointer: "/basePrice/currency",
		},
	}
	for _, tc := range domainCases {
		t.Run(tc.name, func(t *testing.T) {
			resp := doJSONRequest(t, env.Client, tc.method, env.Server.URL+tc.path, tc.body, owner.cookie)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusUnprocessableEntity, resp.StatusCode)
			p := decodeProblem(t, resp)
			assert.Equal(t, tc.wantCode, p.Code)
			require.NotEmpty(t, p.Errors)
			assert.Equal(t, tc.wantPointer, p.Errors[0].Pointer)
		})
	}

	// Duplicate slug rejected with 409 service_slug_conflict.
	dupSlugResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services",
		expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments), owner.cookie)
	defer func() { _ = dupSlugResp.Body.Close() }()
	require.Equal(t, http.StatusConflict, dupSlugResp.StatusCode)
	assert.Equal(t, serviceauthoring.CodeServiceSlugConflict, decodeProblem(t, dupSlugResp).Code)

	// Verify ZERO partial mutations after all rejected calls: default policy rev=1, serviceA rev=1, total=IDR 600,000.
	checkPol := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/default-policy", nil, owner.cookie)
	defer func() { _ = checkPol.Body.Close() }()
	var polAfter serviceauthoring.WorkspaceDefaultPolicy
	require.NoError(t, json.NewDecoder(checkPol.Body).Decode(&polAfter))
	assert.Equal(t, int64(1), polAfter.PolicyRevision)

	checkSvc := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String(), nil, owner.cookie)
	defer func() { _ = checkSvc.Body.Close() }()
	var svcAfter serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(checkSvc.Body).Decode(&svcAfter))
	assert.Equal(t, int64(1), svcAfter.ServiceRevision)
	estAfter, pErr := pricing.CalculatePublicEstimate(svcAfter.PricingBasis, 1, pricing.PublicEstimateRequest{
		ServiceRevision: 1,
		Answers:         fx.PublicSelections.Answers,
		Selections:      fx.PublicSelections.Selections,
	})
	require.NoError(t, pErr)
	assert.Equal(t, int64(600000), estAfter.TotalAmount.Amount)

	// 5. Candidate renderedPlainText overflow (> 40,000 Unicode code points) during Workspace default edit rolls back atomically.
	// Create a Service with a termsDocument near 40,000 chars plus publicDesignerName dynamic field.
	nearLimitChildren := make([]any, 0, 21)
	for range 19 {
		nearLimitChildren = append(nearLimitChildren, map[string]any{
			"type": "text", "version": 1, "text": strings.Repeat("a", 2000),
			"format": 0, "style": "", "detail": 0, "mode": "normal",
		})
	}
	nearLimitChildren = append(nearLimitChildren,
		map[string]any{"type": "text", "version": 1, "text": strings.Repeat("b", 1980), "format": 0, "style": "", "detail": 0, "mode": "normal"},
		map[string]any{"type": "dynamic-field", "version": 1, "field": "publicDesignerName"},
	)
	nearLimitTerms := map[string]any{
		"schemaVersion": 1,
		"editor":        "lexical",
		"root": map[string]any{
			"type": "root", "version": 1, "direction": "ltr", "format": "", "indent": 0,
			"children": []any{
				map[string]any{
					"type": "paragraph", "version": 1, "blockId": uuid.New().String(),
					"direction": "ltr", "format": "", "indent": 0,
					"children": nearLimitChildren,
				},
			},
		},
	}
	nearReq := expandFixtureTerms(t, fx.Services["serviceB"].Request, fx.TermsDocuments).(map[string]any)
	nearReq["slug"] = "near-limit-terms"
	nearReq["policyConfiguration"] = map[string]any{
		"includedRevisionCount": map[string]any{"mode": "inherit"},
		"offeredUsageRights":    map[string]any{"mode": "inherit"},
		"termsDocument":         map[string]any{"mode": "override", "value": nearLimitTerms},
		"privatePolicyGuidance": map[string]any{"mode": "inherit"},
	}
	createNear := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services", nearReq, owner.cookie)
	defer func() { _ = createNear.Body.Close() }()
	require.Equal(t, http.StatusCreated, createNear.StatusCode)
	var nearSvc serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(createNear.Body).Decode(&nearSvc))

	// Expanding publicDesignerName to 30 chars pushes nearSvc over 40,000 code points -> must fail atomically with zero mutations to Workspace or serviceA!
	overflowResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v2/workspace/default-policy", map[string]any{
		"expectedPolicyRevision": 1,
		"publicDesignerName":     strings.Repeat("R", 30),
	}, owner.cookie)
	defer func() { _ = overflowResp.Body.Close() }()
	require.Equal(t, http.StatusUnprocessableEntity, overflowResp.StatusCode)
	assert.Equal(t, serviceauthoring.CodeInvalidTermsDocument, decodeProblem(t, overflowResp).Code)

	checkPol2 := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/default-policy", nil, owner.cookie)
	defer func() { _ = checkPol2.Body.Close() }()
	var polAfterOverflow serviceauthoring.WorkspaceDefaultPolicy
	require.NoError(t, json.NewDecoder(checkPol2.Body).Decode(&polAfterOverflow))
	assert.Equal(t, int64(1), polAfterOverflow.PolicyRevision)
	assert.Equal(t, "Raka Studio", polAfterOverflow.PublicDesignerName)

	// 6. Concurrent optimistic-locking race on PATCH /workspace/services/{serviceId}:
	//    Exactly one edit wins (200 -> rev 2) and one fails with 409 service_revision_conflict.
	t.Run("concurrent service updates produce one winner and one explicit conflict", func(t *testing.T) {
		type raceOutcome struct {
			status int
			body   []byte
			err    error
		}
		start := make(chan struct{})
		outcomes := make([]raceOutcome, 2)
		var wg sync.WaitGroup
		names := []string{"Winner Candidate Alpha", "Winner Candidate Beta"}
		for i := range 2 {
			wg.Add(1)
			go func(idx int) {
				defer wg.Done()
				<-start
				payload, err := json.Marshal(map[string]any{
					"expectedServiceRevision": 1,
					"name":                    names[idx],
				})
				if err != nil {
					outcomes[idx].err = err
					return
				}
				req, err := http.NewRequestWithContext(t.Context(), http.MethodPatch, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String(), bytes.NewReader(payload))
				if err != nil {
					outcomes[idx].err = err
					return
				}
				req.Header.Set("Content-Type", "application/json")
				req.AddCookie(owner.cookie)
				resp, err := env.Client.Do(req)
				if err != nil {
					outcomes[idx].err = err
					return
				}
				defer func() { _ = resp.Body.Close() }()
				body, readErr := io.ReadAll(resp.Body)
				outcomes[idx] = raceOutcome{status: resp.StatusCode, body: body, err: readErr}
			}(i)
		}
		close(start)
		wg.Wait()

		winners := 0
		conflicts := 0
		var winningName string
		for _, o := range outcomes {
			require.NoError(t, o.err)
			switch o.status {
			case http.StatusOK:
				winners++
				var rec serviceauthoring.AuthorizedServiceAuthoringRecord
				require.NoError(t, json.Unmarshal(o.body, &rec))
				assert.Equal(t, int64(2), rec.ServiceRevision)
				winningName = rec.Name
			case http.StatusConflict:
				conflicts++
				var prob struct {
					Code string `json:"code"`
				}
				require.NoError(t, json.Unmarshal(o.body, &prob))
				assert.Equal(t, serviceauthoring.CodeServiceRevisionConflict, prob.Code)
			default:
				t.Fatalf("unexpected concurrent status %d (%s)", o.status, string(o.body))
			}
		}
		assert.Equal(t, 1, winners)
		assert.Equal(t, 1, conflicts)

		finalResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String(), nil, owner.cookie)
		defer func() { _ = finalResp.Body.Close() }()
		require.Equal(t, http.StatusOK, finalResp.StatusCode)
		var finalSvc serviceauthoring.AuthorizedServiceAuthoringRecord
		require.NoError(t, json.NewDecoder(finalResp.Body).Decode(&finalSvc))
		assert.Equal(t, int64(2), finalSvc.ServiceRevision)
		assert.Equal(t, winningName, finalSvc.Name)
	})

	// 7. Concurrent optimistic-locking race on PATCH /workspace/default-policy:
	//    Exactly one edit wins (200 -> policyRevision 2) and one fails with 409 policy_revision_conflict.
	t.Run("concurrent default policy updates produce one winner and one explicit conflict", func(t *testing.T) {
		type raceOutcome struct {
			status int
			body   []byte
			err    error
		}
		start := make(chan struct{})
		outcomes := make([]raceOutcome, 2)
		var wg sync.WaitGroup
		counts := []int{4, 5}
		for i := range 2 {
			wg.Add(1)
			go func(idx int) {
				defer wg.Done()
				<-start
				payload, err := json.Marshal(map[string]any{
					"expectedPolicyRevision": 1,
					"includedRevisionCount":  counts[idx],
				})
				if err != nil {
					outcomes[idx].err = err
					return
				}
				req, err := http.NewRequestWithContext(t.Context(), http.MethodPatch, env.Server.URL+"/api/v2/workspace/default-policy", bytes.NewReader(payload))
				if err != nil {
					outcomes[idx].err = err
					return
				}
				req.Header.Set("Content-Type", "application/json")
				req.AddCookie(owner.cookie)
				resp, err := env.Client.Do(req)
				if err != nil {
					outcomes[idx].err = err
					return
				}
				defer func() { _ = resp.Body.Close() }()
				body, readErr := io.ReadAll(resp.Body)
				outcomes[idx] = raceOutcome{status: resp.StatusCode, body: body, err: readErr}
			}(i)
		}
		close(start)
		wg.Wait()

		winners := 0
		conflicts := 0
		var winningCount int
		for _, o := range outcomes {
			require.NoError(t, o.err)
			switch o.status {
			case http.StatusOK:
				winners++
				var res serviceauthoring.WorkspaceDefaultPolicyUpdateResult
				require.NoError(t, json.Unmarshal(o.body, &res))
				assert.Equal(t, int64(2), res.WorkspaceDefaultPolicy.PolicyRevision)
				winningCount = res.WorkspaceDefaultPolicy.IncludedRevisionCount
			case http.StatusConflict:
				conflicts++
				var prob struct {
					Code string `json:"code"`
				}
				require.NoError(t, json.Unmarshal(o.body, &prob))
				assert.Equal(t, serviceauthoring.CodePolicyRevisionConflict, prob.Code)
			default:
				t.Fatalf("unexpected concurrent policy status %d (%s)", o.status, string(o.body))
			}
		}
		assert.Equal(t, 1, winners)
		assert.Equal(t, 1, conflicts)

		finalSvcResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String(), nil, owner.cookie)
		defer func() { _ = finalSvcResp.Body.Close() }()
		require.Equal(t, http.StatusOK, finalSvcResp.StatusCode)
		var finalSvc serviceauthoring.AuthorizedServiceAuthoringRecord
		require.NoError(t, json.NewDecoder(finalSvcResp.Body).Decode(&finalSvc))
		assert.Equal(t, int64(3), finalSvc.ServiceRevision)
		assert.Equal(t, winningCount, finalSvc.EffectivePolicy.IncludedRevisionCount)
	})
}

func TestDesignerSlugPosterResolvesOriginalV2Service(t *testing.T) {
	t.Parallel()

	const (
		posterDesigner = "demo-studio"
		posterService  = "ilustrasi-avatar"
	)
	ctx := t.Context()
	env := testutil.NewTestEnv(t)
	fx := loadAuthoringFixtures(t, env)
	ws := seedFixtureWorkspace(t, env, fx, posterDesigner)

	request, ok := expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments).(map[string]any)
	require.True(t, ok)
	request["slug"] = posterService
	resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services", request, ws.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusCreated, resp.StatusCode)
	var created serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&created))

	_, err := env.Pool.Exec(ctx, `UPDATE public.services SET published = TRUE WHERE id = $1`, created.ServiceID)
	require.NoError(t, err)

	// The existing v2 Go projection can resolve a public Service while its Profile is unpublished.
	catalogStore := catalog.NewStore(env.Pool, nil)
	serviceStore := serviceauthoring.NewStore(env.Pool, nil)
	for _, step := range []struct {
		canonical string
		path      string
		requested []string
	}{
		{posterDesigner, "/designers/demo-studio/services/ilustrasi-avatar", []string{posterDesigner}},
		{"studio-nadia", "/designers/studio-nadia/services/ilustrasi-avatar", []string{posterDesigner, "studio-nadia"}},
		{"nadia-karya", "/designers/nadia-karya/services/ilustrasi-avatar", []string{posterDesigner, "studio-nadia", "nadia-karya"}},
		{posterDesigner, "/designers/demo-studio/services/ilustrasi-avatar", []string{posterDesigner, "studio-nadia", "nadia-karya"}},
	} {
		state, err := catalogStore.RenameDesignerSlug(ctx, ws.workspaceID, step.canonical, nil)
		require.NoError(t, err)
		require.Equal(t, ws.workspaceID, state.WorkspaceID)
		for _, requested := range step.requested {
			detail, err := serviceStore.GetPublicServiceDetailProjection(ctx, requested, posterService)
			require.NoError(t, err)
			require.Equal(t, created.ServiceID, detail.ServiceID)
			require.Equal(t, created.ServiceRevision, detail.ServiceRevision)
			require.Equal(t, posterService, detail.ServiceSlug)
			require.Equal(t, step.canonical, detail.DesignerSlug)
			require.Equal(t, &catalog.SlugResolution{
				RequestedDesignerSlug: requested,
				CanonicalDesignerSlug: step.canonical,
				ResolvedViaAlias:      requested != step.canonical,
				CanonicalPath:         step.path,
				DestinationKind:       "direct_service",
			}, detail.SlugResolution)
		}
	}

	_, err = serviceStore.GetPublicServiceDetailProjection(ctx, posterDesigner, "other-service")
	var problem *serviceauthoring.ProblemError
	require.ErrorAs(t, err, &problem)
	require.Equal(t, http.StatusNotFound, problem.Status)
}

func TestServiceAuthoringOwnerAndClientSafeProjections(t *testing.T) {
	t.Parallel()

	env := testutil.NewTestEnv(t)
	fx := loadAuthoringFixtures(t, env)
	ws := seedFixtureWorkspace(t, env, fx, "nadia-studio")

	briefValidator, err := brief.NewValidator(os.DirFS(filepath.Join(env.MigrationsDir, "..", "..", "contracts")))
	require.NoError(t, err)
	store := serviceauthoring.NewStore(env.Pool, briefValidator)

	// Save & reload serviceA through the HTTP router.
	createResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services",
		expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments), ws.cookie)
	defer func() { _ = createResp.Body.Close() }()
	require.Equal(t, http.StatusCreated, createResp.StatusCode)
	var created serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(createResp.Body).Decode(&created))

	// Owner reload exposes both public and quote_only groups, private guidance, raw termsDocument, and provenance.
	reloadResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+created.ServiceID.String(), nil, ws.cookie)
	defer func() { _ = reloadResp.Body.Close() }()
	require.Equal(t, http.StatusOK, reloadResp.StatusCode)
	var ownerRec serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(reloadResp.Body).Decode(&ownerRec))
	assert.Len(t, ownerRec.PricingBasis.AddOnGroups, 2)
	require.NotNil(t, ownerRec.ServiceAgentGuidance)
	require.NotNil(t, ownerRec.EffectivePolicy.PrivatePolicyGuidance)
	assert.NotEmpty(t, ownerRec.EffectivePolicy.TermsDocument)

	// Unpublished Services return 404 on the public storefront route before publication.
	unpubRouteResp := doJSONRequest(t, env.Client, http.MethodGet,
		fmt.Sprintf("%s/api/v2/public/designers/%s/services/%s", env.Server.URL, ws.slug, ownerRec.Slug), nil, nil)
	defer func() { _ = unpubRouteResp.Body.Close() }()
	assert.Equal(t, http.StatusNotFound, unpubRouteResp.StatusCode)

	_, err = env.Pool.Exec(t.Context(), `UPDATE public.services SET published = TRUE WHERE id = $1`, ownerRec.ServiceID)
	require.NoError(t, err)

	// Client-safe projection strictly omits all private keys, guidance, and quote_only groups/options.
	publicDetail, err := store.GetPublicServiceDetailProjection(t.Context(), ws.slug, ownerRec.Slug)
	require.NoError(t, err)
	assert.Equal(t, ownerRec.ServiceID, publicDetail.ServiceID)
	assert.Equal(t, ownerRec.ServiceRevision, publicDetail.ServiceRevision)
	assert.Equal(t, ws.slug, publicDetail.DesignerSlug)
	assert.Equal(t, ownerRec.Slug, publicDetail.ServiceSlug)
	assert.Equal(t, "Raka Studio", publicDetail.PublicDesignerName)
	require.Len(t, publicDetail.PricingBasis.AddOnGroups, 1)
	assert.Len(t, publicDetail.PricingBasis.AddOnGroups[0].Options, 2)

	publicBytes, err := json.Marshal(publicDetail)
	require.NoError(t, err)
	var publicTree any
	require.NoError(t, json.Unmarshal(publicBytes, &publicTree))
	keys := collectKeysDeep(publicTree)
	for _, forbidden := range []string{
		"agentGuidance",
		"effectivePolicyRef",
		"fieldSources",
		"privatePolicyGuidance",
		"serviceAgentGuidance",
		"serviceOverridePolicyRevision",
		"sourcePolicyRef",
		"termsDocument",
		"workspaceDefaultPolicyRef",
		"workspaceId",
	} {
		assert.NotContains(t, keys, forbidden, "public projection leaked private key %q", forbidden)
	}
	assert.NotContains(t, string(publicBytes), "quote_only")
	assert.NotContains(t, string(publicBytes), "Paid advertising license")

	// Estimate vs Authorized Quote parity on identical public selections.
	pubEst, pErr := pricing.CalculatePublicEstimate(ownerRec.PricingBasis, ownerRec.ServiceRevision, pricing.PublicEstimateRequest{
		ServiceRevision: ownerRec.ServiceRevision,
		Answers:         fx.PublicSelections.Answers,
		Selections:      fx.PublicSelections.Selections,
	})
	require.NoError(t, pErr)
	authQuote, qErr := pricing.CalculateAuthorizedQuote(ownerRec.PricingBasis, pricing.AuthorizedQuoteInput{
		CalculationID:          uuid.New(),
		CommissionID:           uuid.New(),
		BoundServiceRevision:   ownerRec.ServiceRevision,
		CurrentCatalogRevision: ownerRec.ServiceRevision,
		Request: pricing.AuthorizedQuoteRequest{
			ServiceID:       ownerRec.ServiceID,
			ServiceRevision: ownerRec.ServiceRevision,
			Answers:         fx.PublicSelections.Answers,
			Selections:      fx.PublicSelections.Selections,
			CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
		},
	})
	require.NoError(t, qErr)
	assert.Equal(t, pubEst.TotalAmount, authQuote.TotalAmount)
	assert.Equal(t, pubEst.EstimatedTurnaroundWorkingDays, authQuote.EstimatedTurnaroundWorkingDays)

	// Required quote_only group is omitted from public projection (public estimate succeeds)
	// while authorized Quote still requires selecting an option from it.
	reqPrivatePayload := expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments).(map[string]any)
	reqPrivatePayload["slug"] = "required-private-group"
	reqPrivateGroups := reqPrivatePayload["addOnGroups"].([]any)
	reqPrivateGroups[1].(map[string]any)["required"] = true
	createReqPriv := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services", reqPrivatePayload, ws.cookie)
	defer func() { _ = createReqPriv.Body.Close() }()
	require.Equal(t, http.StatusCreated, createReqPriv.StatusCode)
	var reqPrivSvc serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(createReqPriv.Body).Decode(&reqPrivSvc))

	_, err = env.Pool.Exec(t.Context(), `UPDATE public.services SET published = TRUE WHERE id = $1`, reqPrivSvc.ServiceID)
	require.NoError(t, err)

	pubReqPriv, err := store.GetPublicServiceDetailProjection(t.Context(), ws.slug, reqPrivSvc.Slug)
	require.NoError(t, err)
	assert.Len(t, pubReqPriv.PricingBasis.AddOnGroups, 1)

	pubReqPrivEst, pErr := pricing.CalculatePublicEstimate(reqPrivSvc.PricingBasis, reqPrivSvc.ServiceRevision, pricing.PublicEstimateRequest{
		ServiceRevision: reqPrivSvc.ServiceRevision,
		Answers:         fx.PublicSelections.Answers,
		Selections:      fx.PublicSelections.Selections,
	})
	require.NoError(t, pErr)
	assert.Equal(t, int64(600000), pubReqPrivEst.TotalAmount.Amount)

	_, reqPrivQuoteErr := pricing.CalculateAuthorizedQuote(reqPrivSvc.PricingBasis, pricing.AuthorizedQuoteInput{
		CalculationID:          uuid.New(),
		CommissionID:           uuid.New(),
		BoundServiceRevision:   reqPrivSvc.ServiceRevision,
		CurrentCatalogRevision: reqPrivSvc.ServiceRevision,
		Request: pricing.AuthorizedQuoteRequest{
			ServiceID:       reqPrivSvc.ServiceID,
			ServiceRevision: reqPrivSvc.ServiceRevision,
			Answers:         fx.PublicSelections.Answers,
			Selections:      fx.PublicSelections.Selections,
			CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
		},
	})
	require.Error(t, reqPrivQuoteErr)
	reqPrivProb, ok := errors.AsType[*pricing.ProblemError](reqPrivQuoteErr)
	require.True(t, ok)
	assert.Equal(t, http.StatusUnprocessableEntity, reqPrivProb.Status)
	assert.Equal(t, pricing.CodeMissingRequiredAddOnGroup, reqPrivProb.Code)

	// Published v2 Services are served anonymously through HTTP v2, while v1 Brief intake
	// must stay isolated from v2 Services.
	pubRouteResp := doJSONRequest(t, env.Client, http.MethodGet,
		fmt.Sprintf("%s/api/v2/public/designers/%s/services/%s", env.Server.URL, ws.slug, ownerRec.Slug), nil, nil)
	defer func() { _ = pubRouteResp.Body.Close() }()
	assert.Equal(t, http.StatusOK, pubRouteResp.StatusCode)
	assert.Equal(t, "no-store", pubRouteResp.Header.Get("Cache-Control"))

	v1BriefResp := doJSONRequest(t, env.Client, http.MethodPost,
		fmt.Sprintf("%s/api/v1/public/designers/%s/services/%s/briefs", env.Server.URL, ws.slug, ownerRec.Slug),
		map[string]any{
			"clientName":  "Budi",
			"clientEmail": "budi@example.com",
			"description": "Should not reach v2 service",
		}, nil)
	defer func() { _ = v1BriefResp.Body.Close() }()
	assert.Equal(t, http.StatusNotFound, v1BriefResp.StatusCode)

	// Save & reload the accepted HTTP v2 CreateWorkspaceServiceRequest example (example 350) directly.
	examplesPath := filepath.Join(env.MigrationsDir, "..", "..", "contracts", "http", "v2", "examples.json")
	examplesRaw, err := os.ReadFile(examplesPath)
	require.NoError(t, err)
	var examples []struct {
		Schema      string          `json:"schema"`
		Description string          `json:"description"`
		Valid       bool            `json:"valid"`
		Value       json.RawMessage `json:"value"`
	}
	require.NoError(t, json.Unmarshal(examplesRaw, &examples))
	var createExample json.RawMessage
	for _, ex := range examples {
		if ex.Schema == "CreateWorkspaceServiceRequest" && ex.Valid {
			createExample = ex.Value
			break
		}
	}
	require.NotEmpty(t, createExample, "expected valid CreateWorkspaceServiceRequest example in contracts/http/v2/examples.json")

	exReq, err := http.NewRequestWithContext(t.Context(), http.MethodPost, env.Server.URL+"/api/v2/workspace/services", bytes.NewReader(createExample))
	require.NoError(t, err)
	exReq.Header.Set("Content-Type", "application/json")
	exReq.AddCookie(ws.cookie)
	exResp, err := env.Client.Do(exReq)
	require.NoError(t, err)
	defer func() { _ = exResp.Body.Close() }()
	require.Equal(t, http.StatusCreated, exResp.StatusCode)
	var exRec serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(exResp.Body).Decode(&exRec))
	assert.Equal(t, "brand-illustration-pack", exRec.Slug)
	assert.Equal(t, int64(1), exRec.ServiceRevision)
}

func TestServiceAuthoringCurrencySafetyAndArchivedV2Isolation(t *testing.T) {
	t.Parallel()

	env := testutil.NewTestEnv(t)
	fx := loadAuthoringFixtures(t, env)
	ws := seedFixtureWorkspace(t, env, fx, "currency-guard-studio")

	// Create two v2 Services in IDR (serviceA and serviceB).
	createA := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services",
		expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments), ws.cookie)
	defer func() { _ = createA.Body.Close() }()
	require.Equal(t, http.StatusCreated, createA.StatusCode)
	var svcA serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(createA.Body).Decode(&svcA))

	createB := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services",
		expandFixtureTerms(t, fx.Services["serviceB"].Request, fx.TermsDocuments), ws.cookie)
	defer func() { _ = createB.Body.Close() }()
	require.Equal(t, http.StatusCreated, createB.StatusCode)
	var svcB serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(createB.Body).Decode(&svcB))

	// Archive serviceB: archiving keeps revision=1, and a subsequent v2 Workspace default edit
	// advances only active serviceA while leaving archived serviceB on revision=1.
	var archivedRev int64
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		UPDATE services SET archived_at = now(), updated_at = now()
		WHERE id = $1
		RETURNING revision
	`, svcB.ServiceID).Scan(&archivedRev))
	assert.Equal(t, int64(1), archivedRev)

	defUpdateResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v2/workspace/default-policy", map[string]any{
		"expectedPolicyRevision": 1,
		"includedRevisionCount":  3,
	}, ws.cookie)
	defer func() { _ = defUpdateResp.Body.Close() }()
	require.Equal(t, http.StatusOK, defUpdateResp.StatusCode)
	var defRes serviceauthoring.WorkspaceDefaultPolicyUpdateResult
	require.NoError(t, json.NewDecoder(defUpdateResp.Body).Decode(&defRes))
	assert.Equal(t, []uuid.UUID{svcA.ServiceID}, defRes.AdvancedInheritingServiceIDs)

	getBResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcB.ServiceID.String(), nil, ws.cookie)
	defer func() { _ = getBResp.Body.Close() }()
	require.Equal(t, http.StatusOK, getBResp.StatusCode)
	var reloadedB serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(getBResp.Body).Decode(&reloadedB))
	assert.Equal(t, int64(1), reloadedB.ServiceRevision)
	require.NotNil(t, reloadedB.ArchivedAt)

	// v1 PATCH /api/v1/designer/workspace must reject currency changes while v2 Services exist,
	// while same-currency PATCH remains allowed.
	pwHash, err := auth.HashPassword("currency-guard-pw")
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		UPDATE designers d
		SET password_hash = $2
		FROM workspaces w
		WHERE w.id = $1 AND d.id = w.designer_id
	`, ws.workspaceID, pwHash)
	require.NoError(t, err)
	v1Cookie := signInDesigner(t, env, ws.slug+"@beresin.test", "currency-guard-pw")

	sameCurrResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/workspace", map[string]any{
		"currency": "IDR",
	}, v1Cookie)
	defer func() { _ = sameCurrResp.Body.Close() }()
	require.Equal(t, http.StatusOK, sameCurrResp.StatusCode)

	changeCurrResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/workspace", map[string]any{
		"currency": "USD",
	}, v1Cookie)
	defer func() { _ = changeCurrResp.Body.Close() }()
	require.Equal(t, http.StatusConflict, changeCurrResp.StatusCode)
	assert.Equal(t, "workspace_currency_locked", decodeProblem(t, changeCurrResp).Code)

	// Defense in depth: even if workspaces.currency diverges directly in the database,
	// neither PATCH /workspace/default-policy nor a non-basePrice PATCH /workspace/services/{id}
	// may silently relabel basePrice.currency or stage mixed currencies.
	_, err = env.Pool.Exec(t.Context(), `UPDATE workspaces SET currency = 'USD' WHERE id = $1`, ws.workspaceID)
	require.NoError(t, err)

	policyMismatchResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v2/workspace/default-policy", map[string]any{
		"expectedPolicyRevision": 2,
		"includedRevisionCount":  4,
	}, ws.cookie)
	defer func() { _ = policyMismatchResp.Body.Close() }()
	require.Equal(t, http.StatusUnprocessableEntity, policyMismatchResp.StatusCode)
	assert.Equal(t, serviceauthoring.CodeCurrencyMismatch, decodeProblem(t, policyMismatchResp).Code)

	svcMismatchResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String(), map[string]any{
		"expectedServiceRevision": 2,
		"name":                    "Renamed Without Repricing",
	}, ws.cookie)
	defer func() { _ = svcMismatchResp.Body.Close() }()
	require.Equal(t, http.StatusUnprocessableEntity, svcMismatchResp.StatusCode)
	assert.Equal(t, serviceauthoring.CodeCurrencyMismatch, decodeProblem(t, svcMismatchResp).Code)

	// Confirm serviceA remains untouched at revision 2 with its original IDR currency.
	checkAResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v2/workspace/services/"+svcA.ServiceID.String(), nil, ws.cookie)
	defer func() { _ = checkAResp.Body.Close() }()
	require.Equal(t, http.StatusOK, checkAResp.StatusCode)
	var unchangedA serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(checkAResp.Body).Decode(&unchangedA))
	assert.Equal(t, int64(2), unchangedA.ServiceRevision)
	assert.Equal(t, "IDR", unchangedA.PricingBasis.BasePrice.Currency)
	assert.Equal(t, int64(500000), unchangedA.PricingBasis.BasePrice.Amount)
}

func TestServiceAuthoringJSONBNumericBoundsAndConcurrentBasisBinding(t *testing.T) {
	t.Parallel()

	env := testutil.NewTestEnv(t)
	fx := loadAuthoringFixtures(t, env)
	ws := seedFixtureWorkspace(t, env, fx, "jsonb-and-lock-studio")

	briefValidator, err := brief.NewValidator(os.DirFS(filepath.Join(env.MigrationsDir, "..", "..", "contracts")))
	require.NoError(t, err)
	store := serviceauthoring.NewStore(env.Pool, briefValidator)

	buildNumberBoundService := func(slug, minRaw, maxRaw string) []byte {
		payload := expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments).(map[string]any)
		payload["slug"] = slug
		payload["addOnGroups"] = []any{}
		constraints := map[string]any{"integerOnly": false}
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

	// Oversized positive and negative exponents are rejected with 400 invalid_request before PostgreSQL JSONB persistence.
	for _, tc := range []struct {
		name   string
		minRaw string
		maxRaw string
	}{
		{"positive overflow 1e1000000", "1e1000000", ""},
		{"positive overflow 1e131072", "", "1e131072"},
		{"negative overflow 1e-1000000", "1e-1000000", "1"},
		{"negative overflow 1e-16384", "1e-16384", "1"},
		{"zero negative overflow 0e-1000000", "0e-1000000", "1"},
		{"dual rendered expansion over 256KiB", "1e131071", "1e131071"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, env.Server.URL+"/api/v2/workspace/services",
				bytes.NewReader(buildNumberBoundService("bad-num-bound", tc.minRaw, tc.maxRaw)))
			require.NoError(t, err)
			req.Header.Set("Content-Type", "application/json")
			req.AddCookie(ws.cookie)
			resp, err := env.Client.Do(req)
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusBadRequest, resp.StatusCode)
			assert.Equal(t, serviceauthoring.CodeInvalidRequest, decodeProblem(t, resp).Code)
		})
	}

	// Boundary-safe scientific-notation bounds persist cleanly to PostgreSQL JSONB and reload cleanly.
	okReq, err := http.NewRequestWithContext(t.Context(), http.MethodPost, env.Server.URL+"/api/v2/workspace/services",
		bytes.NewReader(buildNumberBoundService("safe-num-bound", "1e-16383", "1")))
	require.NoError(t, err)
	okReq.Header.Set("Content-Type", "application/json")
	okReq.AddCookie(ws.cookie)
	okResp, err := env.Client.Do(okReq)
	require.NoError(t, err)
	defer func() { _ = okResp.Body.Close() }()
	require.Equal(t, http.StatusCreated, okResp.StatusCode)
	var persisted serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(okResp.Body).Decode(&persisted))
	assert.Equal(t, int64(1), persisted.ServiceRevision)

	// Concurrent BindCommissionServiceBasis and UpdateWorkspaceDefaultPolicy follow the same
	// workspaces-before-services lock order and both complete without deadlocking.
	commissionID := uuid.New()
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
		VALUES ($1, $2, $3, $4, 'Open')
	`, commissionID, ws.workspaceID, persisted.ServiceID, persisted.Name)
	require.NoError(t, err)

	start := make(chan struct{})
	var wg sync.WaitGroup
	var bindErr, policyErr error
	var bindRec serviceauthoring.CommissionServiceBasisRecord
	var polRes serviceauthoring.WorkspaceDefaultPolicyUpdateResult

	wg.Add(2)
	go func() {
		defer wg.Done()
		<-start
		bindRec, bindErr = store.BindCommissionServiceBasis(t.Context(), ws.workspaceID, commissionID, persisted.ServiceID, 1)
	}()
	go func() {
		defer wg.Done()
		<-start
		polRes, policyErr = store.UpdateWorkspaceDefaultPolicy(t.Context(), ws.workspaceID, []byte(`{"expectedPolicyRevision":1,"includedRevisionCount":4}`))
	}()
	close(start)
	wg.Wait()

	require.NoError(t, bindErr)
	require.NoError(t, policyErr)
	assert.Equal(t, int64(1), bindRec.SubmittedBasis.ServiceRevision)
	assert.Equal(t, int64(2), polRes.WorkspaceDefaultPolicy.PolicyRevision)
	assert.Equal(t, []uuid.UUID{persisted.ServiceID}, polRes.AdvancedInheritingServiceIDs)
}

func collectKeysDeep(v any) map[string]struct{} {
	out := make(map[string]struct{})
	var walk func(any)
	walk = func(node any) {
		switch typed := node.(type) {
		case map[string]any:
			for k, val := range typed {
				out[k] = struct{}{}
				walk(val)
			}
		case []any:
			for _, item := range typed {
				walk(item)
			}
		}
	}
	walk(v)
	return out
}
