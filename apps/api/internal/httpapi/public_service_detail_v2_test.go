package httpapi_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/serviceauthoring"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

type storefrontConformanceFixtures struct {
	ForbiddenPublicKeys []string `json:"forbiddenPublicKeys"`
	PrivateLeakStrings  []string `json:"privateLeakStrings"`
	IntakeMatrix        []struct {
		WorkspaceIntakeOpen bool    `json:"workspaceIntakeOpen"`
		ServiceIntakeOpen   bool    `json:"serviceIntakeOpen"`
		SubmissionAvailable bool    `json:"submissionAvailable"`
		UnavailableReason   *string `json:"unavailableReason"`
	} `json:"intakeMatrix"`
}

func loadStorefrontConformanceFixtures(t *testing.T, env *testutil.TestEnv) storefrontConformanceFixtures {
	t.Helper()
	path := filepath.Join(env.MigrationsDir, "..", "..", "contracts", "public-storefront", "v2", "conformance-cases.json")
	raw, err := os.ReadFile(path)
	require.NoError(t, err)
	var out storefrontConformanceFixtures
	require.NoError(t, json.Unmarshal(raw, &out))
	return out
}

func loadHTTPV2ExampleByName(t *testing.T, env *testutil.TestEnv, name string) map[string]any {
	t.Helper()
	path := filepath.Join(env.MigrationsDir, "..", "..", "contracts", "http", "v2", "examples.json")
	raw, err := os.ReadFile(path)
	require.NoError(t, err)
	var entries []struct {
		Name  string          `json:"name"`
		Value json.RawMessage `json:"value"`
	}
	require.NoError(t, json.Unmarshal(raw, &entries))
	for _, entry := range entries {
		if entry.Name == name {
			var out map[string]any
			require.NoError(t, json.Unmarshal(entry.Value, &out))
			return out
		}
	}
	t.Fatalf("HTTP v2 example %q not found", name)
	return nil
}

type customSchemaRegexp struct {
	pattern string
	match   func(string) bool
}

func (r customSchemaRegexp) MatchString(s string) bool { return r.match(s) }
func (r customSchemaRegexp) String() string            { return r.pattern }

func storefrontTestRegexpEngine(pattern string) (jsonschema.Regexp, error) {
	re, err := regexp.Compile(pattern)
	if err == nil {
		return re, nil
	}
	slugRe := regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	switch pattern {
	case `^/designers/(?=[a-z0-9-]{1,80}$)[a-z0-9]+(?:-[a-z0-9]+)*$`:
		return customSchemaRegexp{
			pattern: pattern,
			match: func(s string) bool {
				rest, ok := strings.CutPrefix(s, "/designers/")
				return ok && len(rest) >= 1 && len(rest) <= 80 && slugRe.MatchString(rest)
			},
		}, nil
	case `^/designers/(?=[a-z0-9-]{1,80}/)[a-z0-9]+(?:-[a-z0-9]+)*/services/(?=[a-z0-9-]{1,80}$)[a-z0-9]+(?:-[a-z0-9]+)*$`:
		return customSchemaRegexp{
			pattern: pattern,
			match: func(s string) bool {
				rest, ok := strings.CutPrefix(s, "/designers/")
				if !ok {
					return false
				}
				dSlug, sSlug, ok := strings.Cut(rest, "/services/")
				return ok && len(dSlug) >= 1 && len(dSlug) <= 80 && slugRe.MatchString(dSlug) &&
					len(sSlug) >= 1 && len(sSlug) <= 80 && slugRe.MatchString(sSlug)
			},
		}, nil
	case `^(?!\s*\.\.?\s*$)(?=.*\S)[^/\\\u0000-\u001f\u007f-\u009f]+$`:
		return customSchemaRegexp{
			pattern: pattern,
			match: func(s string) bool {
				trimmed := strings.TrimSpace(s)
				if trimmed == "" || trimmed == "." || trimmed == ".." || utf8.RuneCountInString(s) > 255 {
					return false
				}
				for _, r := range s {
					if r == '/' || r == '\\' || r <= 0x1f || (r >= 0x7f && r <= 0x9f) {
						return false
					}
				}
				return true
			},
		}, nil
	default:
		return nil, err
	}
}

func compilePublicServiceDetailOverlaySchema(t *testing.T, env *testutil.TestEnv) *jsonschema.Schema {
	t.Helper()
	contractsDir := filepath.Join(env.MigrationsDir, "..", "..", "contracts")
	compiler := jsonschema.NewCompiler()
	compiler.AssertFormat()
	compiler.UseRegexpEngine(storefrontTestRegexpEngine)

	schemaFiles := []struct {
		relPath string
		uris    []string
	}{
		{
			relPath: filepath.Join("messaging", "v2", "schemas", "common.schema.json"),
			uris: []string{
				"https://schemas.beresin.example/messaging/v2/common.schema.json",
				"https://schemas.beresin.example/messaging/v2/schemas/common.schema.json",
			},
		},
		{
			relPath: filepath.Join("messaging", "v2", "schemas", "analysis-result.schema.json"),
			uris: []string{
				"https://schemas.beresin.example/messaging/v2/analysis-result.schema.json",
				"https://schemas.beresin.example/messaging/v2/schemas/analysis-result.schema.json",
			},
		},
		{
			relPath: filepath.Join("service-authoring", "v2", "schemas", "lexical-terms.schema.json"),
			uris: []string{
				"https://schemas.beresin.example/service-authoring/v2/lexical-terms.schema.json",
				"https://schemas.beresin.example/service-authoring/v2/schemas/lexical-terms.schema.json",
			},
		},
		{
			relPath: filepath.Join("service-authoring", "v2", "schemas", "service-authoring.schema.json"),
			uris: []string{
				"https://schemas.beresin.example/service-authoring/v2/service-authoring.schema.json",
				"https://schemas.beresin.example/service-authoring/v2/schemas/service-authoring.schema.json",
			},
		},
		{
			relPath: filepath.Join("public-storefront", "v2", "schemas", "public-storefront.schema.json"),
			uris: []string{
				"https://schemas.beresin.example/public-storefront/v2/public-storefront.schema.json",
				"https://schemas.beresin.example/public-storefront/v2/schemas/public-storefront.schema.json",
			},
		},
	}

	for _, sf := range schemaFiles {
		raw, err := os.ReadFile(filepath.Join(contractsDir, sf.relPath))
		require.NoError(t, err)
		doc, err := jsonschema.UnmarshalJSON(strings.NewReader(string(raw)))
		require.NoError(t, err)
		for _, uri := range sf.uris {
			require.NoError(t, compiler.AddResource(uri, doc))
		}
	}

	schema, err := compiler.Compile("https://schemas.beresin.example/public-storefront/v2/public-storefront.schema.json#/$defs/StorefrontPublicServiceDetailOverlay")
	require.NoError(t, err)
	return schema
}

func doAnonymousPublicServiceGet(t *testing.T, client *http.Client, url string, cookies ...*http.Cookie) (*http.Response, []byte) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, url, nil)
	require.NoError(t, err)
	for _, c := range cookies {
		if c != nil {
			req.AddCookie(c)
		}
	}
	resp, err := client.Do(req)
	require.NoError(t, err)
	body, err := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	require.NoError(t, err)
	return resp, body
}

func assertNoPrivateLeaks(t *testing.T, rawBody []byte, tree any, sfFx storefrontConformanceFixtures, extraForbiddenStrings ...string) {
	t.Helper()
	keys := collectKeysDeep(tree)
	for _, forbidden := range sfFx.ForbiddenPublicKeys {
		assert.NotContains(t, keys, forbidden, "public response leaked forbidden key %q", forbidden)
	}
	for _, disallowed := range []string{"publicLocation", "publicTimezone"} {
		assert.NotContains(t, keys, disallowed, "PublicServiceDetail must omit %q", disallowed)
	}
	bodyText := string(rawBody)
	for _, secret := range sfFx.PrivateLeakStrings {
		assert.NotContains(t, bodyText, secret, "public response leaked private string %q", secret)
	}
	for _, extra := range extraForbiddenStrings {
		assert.NotContains(t, bodyText, extra, "public response leaked private string %q", extra)
	}
}

func TestPublicServiceDetailV2ServesPublishedRevisionAndAdditiveFields(t *testing.T) {
	t.Parallel()

	env := testutil.NewTestEnv(t)
	fx := loadAuthoringFixtures(t, env)
	sfFx := loadStorefrontConformanceFixtures(t, env)
	overlaySchema := compilePublicServiceDetailOverlaySchema(t, env)
	canonicalExample := loadHTTPV2ExampleByName(t, env, "Valid PublicServiceDetail with M03.1 storefront fields and poster QR alias resolution")

	// Seed Designer with distinct private Account secrets so any accidental fallback is caught.
	const privateEmail = "PRIVATE_NADIA_ACCOUNT_EMAIL@secret-inbox.invalid"
	const privatePasswordHash = "$argon2id$v=19$m=65536,t=3,p=2$private-nadia-salt$private-nadia-hash"
	privatePolicyGuidance := "INTERNAL_POLICY_GUIDANCE_TOKEN_DO_NOT_LEAK"
	ws := seedV2AuthoringWorkspace(
		t,
		env,
		"nadia-karya",
		"IDR",
		"Nadia Karya",
		2,
		"Penggunaan profil digital dan media sosial non-komersial.",
		fx.TermsDocuments["workspaceTermsV1"],
		&privatePolicyGuidance,
	)
	_, err := env.Pool.Exec(t.Context(), `UPDATE designers SET email = $2, password_hash = $3 WHERE id = (SELECT designer_id FROM workspaces WHERE id = $1)`, ws.workspaceID, privateEmail, privatePasswordHash)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `UPDATE accounts SET email = $2 WHERE id = $1`, ws.accountID, privateEmail)
	require.NoError(t, err)

	// Create a second Workspace to ensure foreign uploads never leak.
	otherWS := seedFixtureWorkspace(t, env, fx, "rival-studio")

	// Create a v2 Service containing public + quote_only options, quote_only-only group, and private guidance.
	createReq, ok := expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments).(map[string]any)
	require.True(t, ok)
	createReq["slug"] = "ilustrasi-avatar"
	createReq["serviceAgentGuidance"] = "INTERNAL_SERVICE_GUIDANCE_TOKEN_DO_NOT_LEAK"
	createResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services", createReq, ws.cookie)
	defer func() { _ = createResp.Body.Close() }()
	require.Equal(t, http.StatusCreated, createResp.StatusCode)
	var created serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(createResp.Body).Decode(&created))

	endpoint := fmt.Sprintf("%s/api/v2/public/designers/%s/services/%s", env.Server.URL, ws.slug, created.Slug)

	// Newly authored v2 Services start unpublished and return 404 with Cache-Control: no-store.
	unpubResp, unpubBody := doAnonymousPublicServiceGet(t, env.Client, endpoint)
	require.Equal(t, http.StatusNotFound, unpubResp.StatusCode)
	assert.Equal(t, "no-store", unpubResp.Header.Get("Cache-Control"))
	assert.Empty(t, unpubResp.Header.Values("Set-Cookie"))
	var unpubProblem problemResponse
	require.NoError(t, json.Unmarshal(unpubBody, &unpubProblem))
	assert.Equal(t, "not_found", unpubProblem.Code)

	// Publish the Service (preserving serviceRevision = 1) and publish the Designer Profile with an avatar.
	var publishedRev int64
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		UPDATE public.services SET published = TRUE WHERE id = $1 RETURNING revision
	`, created.ServiceID).Scan(&publishedRev))
	require.Equal(t, int64(1), publishedRev)

	// Attach 2 claimed public samples (with and without altText) plus non-public / pending / private / foreign files that MUST stay excluded.
	sample1ID := uuid.New()
	sample2ID := uuid.New()
	pendingSampleID := uuid.New()
	privateBriefFileID := uuid.New()
	stagingSampleID := uuid.New()
	foreignSampleID := uuid.New()
	avatarMediaID := uuid.New()
	portfolioMediaID := uuid.New()

	sample1Alt := "Contoh ilustrasi avatar setengah badan"
	for _, q := range []struct {
		sql  string
		args []any
	}{
		{
			sql: `INSERT INTO public.file_uploads (id, workspace_id, scope, service_id, is_public, file_name, content_type, size_bytes, storage_key, status)
			      VALUES ($1, $2, 'service_sample', $3, TRUE, 'ilustrasi-avatar-sample.png', 'image/png', 524288, $4, 'Claimed')`,
			args: []any{sample1ID, ws.workspaceID, created.ServiceID, "public/workspaces/" + ws.workspaceID.String() + "/samples/" + sample1ID.String() + ".png"},
		},
		{
			sql: `INSERT INTO public.file_uploads (id, workspace_id, scope, service_id, is_public, file_name, content_type, size_bytes, storage_key, status)
			      VALUES ($1, $2, 'service_sample', $3, TRUE, 'ilustrasi-avatar-detail.webp', 'image/webp', 210000, $4, 'Claimed')`,
			args: []any{sample2ID, ws.workspaceID, created.ServiceID, "public/workspaces/" + ws.workspaceID.String() + "/samples/" + sample2ID.String() + ".webp"},
		},
		{
			sql: `INSERT INTO public.file_uploads (id, workspace_id, scope, service_id, is_public, file_name, content_type, size_bytes, storage_key, status)
			      VALUES ($1, $2, 'service_sample', $3, FALSE, 'pending-sample.png', 'image/png', 100000, $4, 'Pending')`,
			args: []any{pendingSampleID, ws.workspaceID, created.ServiceID, "staging/workspaces/" + ws.workspaceID.String() + "/pending.png"},
		},
		{
			sql: `INSERT INTO public.file_uploads (id, workspace_id, scope, service_id, is_public, file_name, content_type, size_bytes, storage_key, status)
			      VALUES ($1, $2, 'service_sample', $3, TRUE, 'staging-leaked.png', 'image/png', 100000, $4, 'Claimed')`,
			args: []any{stagingSampleID, ws.workspaceID, created.ServiceID, "staging/workspaces/" + ws.workspaceID.String() + "/staging-leaked.png"},
		},
		{
			sql: `INSERT INTO public.file_uploads (id, workspace_id, scope, service_id, is_public, file_name, content_type, size_bytes, storage_key, status)
			      VALUES ($1, $2, 'brief_attachment', $3, FALSE, 'PRIVATE_BRIEF_FILE_SECRET.png', 'image/png', 120000, $4, 'Claimed')`,
			args: []any{privateBriefFileID, ws.workspaceID, created.ServiceID, "private-object/commissions/PRIVATE_BRIEF_FILE_SECRET"},
		},
		{
			sql: `INSERT INTO public.file_uploads (id, workspace_id, scope, service_id, is_public, file_name, content_type, size_bytes, storage_key, status)
			      VALUES ($1, $2, 'service_sample', NULL, TRUE, 'foreign-sample.png', 'image/png', 120000, $3, 'Claimed')`,
			args: []any{foreignSampleID, otherWS.workspaceID, "public/workspaces/" + otherWS.workspaceID.String() + "/foreign.png"},
		},
		{
			sql:  `INSERT INTO public.service_samples (service_id, file_id, position, alt_text) VALUES ($1, $2, 0, $3)`,
			args: []any{created.ServiceID, sample1ID, sample1Alt},
		},
		{
			sql:  `INSERT INTO public.service_samples (service_id, file_id, position, alt_text) VALUES ($1, $2, 1, NULL)`,
			args: []any{created.ServiceID, sample2ID},
		},
		{
			sql:  `INSERT INTO public.service_samples (service_id, file_id, position, alt_text) VALUES ($1, $2, 2, NULL)`,
			args: []any{created.ServiceID, pendingSampleID},
		},
		{
			sql:  `INSERT INTO public.service_samples (service_id, file_id, position, alt_text) VALUES ($1, $2, 3, NULL)`,
			args: []any{created.ServiceID, stagingSampleID},
		},
		{
			sql:  `INSERT INTO public.service_samples (service_id, file_id, position, alt_text) VALUES ($1, $2, 4, NULL)`,
			args: []any{created.ServiceID, privateBriefFileID},
		},
		{
			sql: `INSERT INTO public.profile_media (id, workspace_id, purpose, file_name, content_type, size_bytes, storage_key, is_public, status, alt_text, attached_at)
			      VALUES ($1, $2, 'avatar', 'nadia-avatar.webp', 'image/webp', 184320, $3, TRUE, 'Claimed', 'Potret ilustrasi Nadia Karya', now())`,
			args: []any{avatarMediaID, ws.workspaceID, "public/workspaces/" + ws.workspaceID.String() + "/media/" + avatarMediaID.String() + ".webp"},
		},
		{
			sql: `INSERT INTO public.profile_media (id, workspace_id, purpose, file_name, content_type, size_bytes, storage_key, is_public, status, alt_text, attached_at)
			      VALUES ($1, $2, 'portfolio', 'portfolio-only.png', 'image/png', 100000, $3, TRUE, 'Claimed', 'Portfolio only', now())`,
			args: []any{portfolioMediaID, ws.workspaceID, "public/workspaces/" + ws.workspaceID.String() + "/media/" + portfolioMediaID.String() + ".png"},
		},
		{
			sql:  `UPDATE public.workspaces SET profile_published = TRUE, avatar_media_id = $2 WHERE id = $1`,
			args: []any{ws.workspaceID, avatarMediaID},
		},
	} {
		_, execErr := env.Pool.Exec(t.Context(), q.sql, q.args...)
		require.NoError(t, execErr)
	}

	// Update the Service through owner PATCH to create revision 2 and confirm the public route serves the latest revision.
	patchResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v2/workspace/services/"+created.ServiceID.String(), map[string]any{
		"expectedServiceRevision":            1,
		"summary":                            "Ilustrasi avatar karakter bergaya editorial untuk profil digital revisi 2.",
		"basePrice":                          map[string]any{"currency": "IDR", "amount": 550000},
		"baseEstimatedTurnaroundWorkingDays": 6,
	}, ws.cookie)
	defer func() { _ = patchResp.Body.Close() }()
	require.Equal(t, http.StatusOK, patchResp.StatusCode)
	var updated serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(patchResp.Body).Decode(&updated))
	require.Equal(t, int64(2), updated.ServiceRevision)

	// Anonymous GET (also passing a bogus session cookie to prove the route never requires or depends on auth).
	bogusCookie := &http.Cookie{Name: "account_session", Value: "invalid-expired-token"}
	resp, rawBody := doAnonymousPublicServiceGet(t, env.Client, endpoint, bogusCookie)
	require.Equal(t, http.StatusOK, resp.StatusCode, "response body: %s", string(rawBody))
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Empty(t, resp.Header.Values("Set-Cookie"))
	assert.Contains(t, resp.Header.Get("Content-Type"), "application/json")

	// Validate against the canonical Draft 2020-12 StorefrontPublicServiceDetailOverlay schema.
	var tree any
	require.NoError(t, json.Unmarshal(rawBody, &tree))
	require.NoError(t, overlaySchema.Validate(tree), "response failed StorefrontPublicServiceDetailOverlay schema: %s", string(rawBody))

	// Compare exact top-level and additive nested key shapes against the canonical HTTP v2 example.
	rawMap, ok := tree.(map[string]any)
	require.True(t, ok)
	assert.Equal(t, keysOf(canonicalExample), keysOf(rawMap), "top-level keys must match canonical PublicServiceDetail example")
	assert.Equal(t, keysOf(canonicalExample["slugResolution"].(map[string]any)), keysOf(rawMap["slugResolution"].(map[string]any)))
	assert.Equal(t, keysOf(canonicalExample["intakeStatus"].(map[string]any)), keysOf(rawMap["intakeStatus"].(map[string]any)))
	assert.Equal(t, keysOf(canonicalExample["designerProfile"].(map[string]any)), keysOf(rawMap["designerProfile"].(map[string]any)))
	assert.Equal(
		t,
		keysOf(canonicalExample["designerProfile"].(map[string]any)["avatar"].(map[string]any)),
		keysOf(rawMap["designerProfile"].(map[string]any)["avatar"].(map[string]any)),
	)
	rawSamples := rawMap["samples"].([]any)
	require.Len(t, rawSamples, 2)
	assert.Equal(
		t,
		keysOf(canonicalExample["samples"].([]any)[0].(map[string]any)),
		keysOf(rawSamples[0].(map[string]any)),
	)

	// Decode typed response and verify latest revision, pricing basis, resolved policy, Request Form, and all four additive properties.
	var detail serviceauthoring.PublicServiceDetail
	require.NoError(t, json.Unmarshal(rawBody, &detail))
	assert.Equal(t, created.ServiceID, detail.ServiceID)
	assert.Equal(t, int64(2), detail.ServiceRevision)
	assert.Equal(t, "nadia-karya", detail.DesignerSlug)
	assert.Equal(t, "ilustrasi-avatar", detail.ServiceSlug)
	assert.Equal(t, "Nadia Karya", detail.PublicDesignerName)
	assert.Equal(t, updated.Name, detail.Name)
	assert.Equal(t, updated.Summary, detail.Summary)
	assert.True(t, detail.WorkspaceIntakeOpen)
	assert.True(t, detail.ServiceIntakeOpen)

	// Pricing basis omits quote_only option and quote_only-only group.
	assert.Equal(t, int64(550000), detail.PricingBasis.BasePrice.Amount)
	assert.Equal(t, "IDR", detail.PricingBasis.BasePrice.Currency)
	assert.Equal(t, int64(6), detail.PricingBasis.BaseEstimatedTurnaroundWorkingDays)
	require.Len(t, detail.PricingBasis.AddOnGroups, 1)
	assert.Len(t, detail.PricingBasis.AddOnGroups[0].Options, 2)

	// Effective policy includes resolved terms for revision 2.
	assert.Equal(t, 2, detail.EffectivePolicy.IncludedRevisionCount)
	assert.Equal(t, int64(2), detail.EffectivePolicy.ResolvedTerms.ServiceRevision)
	assert.Equal(t, "Nadia Karya", detail.EffectivePolicy.ResolvedTerms.ResolvedFieldValues.PublicDesignerName)
	assert.Contains(t, detail.EffectivePolicy.ResolvedTerms.RenderedPlainText, "Nadia Karya")

	// Effective Request Form matches revision 2.
	assert.Equal(t, 2, detail.RequestForm.SchemaVersion)
	assert.Equal(t, created.ServiceID, detail.RequestForm.ServiceID)
	assert.Equal(t, int64(2), detail.RequestForm.ServiceRevision)
	assert.NotEmpty(t, detail.RequestForm.Fields)

	// Additive property 1: samples (only verified claimed public samples bound to this Service).
	require.Len(t, detail.Samples, 2)
	assert.Equal(t, sample1ID, detail.Samples[0].SampleID)
	assert.Equal(t, "ilustrasi-avatar-sample.png", detail.Samples[0].FileName)
	assert.Equal(t, "image/png", detail.Samples[0].ContentType)
	assert.Equal(t, int64(524288), detail.Samples[0].SizeBytes)
	assert.True(t, strings.HasPrefix(detail.Samples[0].URL, "https://storage.test.local/public/"))
	require.NotNil(t, detail.Samples[0].AltText)
	assert.Equal(t, sample1Alt, *detail.Samples[0].AltText)

	assert.Equal(t, sample2ID, detail.Samples[1].SampleID)
	assert.Nil(t, detail.Samples[1].AltText)

	// Additive property 2: slugResolution.
	require.Equal(t, &catalog.SlugResolution{
		RequestedDesignerSlug: "nadia-karya",
		CanonicalDesignerSlug: "nadia-karya",
		ResolvedViaAlias:      false,
		CanonicalPath:         "/designers/nadia-karya/services/ilustrasi-avatar",
		DestinationKind:       "direct_service",
	}, detail.SlugResolution)

	// Additive property 3: intakeStatus.
	assert.Equal(t, serviceauthoring.PublicIntakeStatus{
		WorkspaceIntakeOpen: true,
		ServiceIntakeOpen:   true,
		SubmissionAvailable: true,
		UnavailableReason:   nil,
	}, detail.IntakeStatus)

	// Additive property 4: designerProfile.
	assert.True(t, detail.DesignerProfile.ProfilePublished)
	require.NotNil(t, detail.DesignerProfile.ProfilePath)
	assert.Equal(t, "/designers/nadia-karya", *detail.DesignerProfile.ProfilePath)
	assert.Equal(t, "Nadia Karya", detail.DesignerProfile.PublicDisplayName)
	assert.Equal(t, "nadia-karya", detail.DesignerProfile.DesignerSlug)
	require.NotNil(t, detail.DesignerProfile.Avatar)
	assert.Equal(t, avatarMediaID, detail.DesignerProfile.Avatar.MediaID)
	assert.Equal(t, "nadia-avatar.webp", detail.DesignerProfile.Avatar.FileName)
	assert.Equal(t, "image/webp", detail.DesignerProfile.Avatar.ContentType)
	assert.Equal(t, int64(184320), detail.DesignerProfile.Avatar.SizeBytes)
	assert.True(t, strings.HasPrefix(detail.DesignerProfile.Avatar.URL, "https://storage.test.local/public/"))
	require.NotNil(t, detail.DesignerProfile.Avatar.AltText)
	assert.Equal(t, "Potret ilustrasi Nadia Karya", *detail.DesignerProfile.Avatar.AltText)

	// Verify complete absence of private Account data, identifiers, guidance, raw/source terms,
	// private options/groups, file locations, staging/private uploads, and slug history.
	assertNoPrivateLeaks(t, rawBody, tree, sfFx,
		privateEmail,
		privatePasswordHash,
		"Paid advertising license",
		"Private adjustments",
		"pending-sample.png",
		"staging-leaked.png",
		"foreign-sample.png",
		"portfolio-only.png",
		"staging/",
	)
}

func TestPublicServiceDetailV2PosterQRAndChainedRenames(t *testing.T) {
	t.Parallel()

	const (
		posterDesigner = "demo-studio"
		posterService  = "ilustrasi-avatar"
	)

	env := testutil.NewTestEnv(t)
	fx := loadAuthoringFixtures(t, env)
	sfFx := loadStorefrontConformanceFixtures(t, env)
	overlaySchema := compilePublicServiceDetailOverlaySchema(t, env)
	ws := seedFixtureWorkspace(t, env, fx, posterDesigner)

	createReq, ok := expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments).(map[string]any)
	require.True(t, ok)
	createReq["slug"] = posterService
	createResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services", createReq, ws.cookie)
	defer func() { _ = createResp.Body.Close() }()
	require.Equal(t, http.StatusCreated, createResp.StatusCode)
	var created serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(createResp.Body).Decode(&created))

	_, err := env.Pool.Exec(t.Context(), `UPDATE public.services SET published = TRUE WHERE id = $1`, created.ServiceID)
	require.NoError(t, err)

	// Disable redirects on the HTTP client to guarantee no sign-in or Profile 3xx redirect ever occurs.
	noRedirectClient := &http.Client{
		Transport: env.Client.Transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	catalogStore := catalog.NewStore(env.Pool, nil)
	steps := []struct {
		renameTo      string
		canonicalSlug string
		canonicalPath string
		probeSlugs    []string
	}{
		{
			renameTo:      "",
			canonicalSlug: "demo-studio",
			canonicalPath: "/designers/demo-studio/services/ilustrasi-avatar",
			probeSlugs:    []string{"demo-studio"},
		},
		{
			renameTo:      "studio-nadia",
			canonicalSlug: "studio-nadia",
			canonicalPath: "/designers/studio-nadia/services/ilustrasi-avatar",
			probeSlugs:    []string{"demo-studio", "studio-nadia"},
		},
		{
			renameTo:      "nadia-karya",
			canonicalSlug: "nadia-karya",
			canonicalPath: "/designers/nadia-karya/services/ilustrasi-avatar",
			probeSlugs:    []string{"demo-studio", "studio-nadia", "nadia-karya"},
		},
	}

	for _, step := range steps {
		if step.renameTo != "" {
			_, err := catalogStore.RenameDesignerSlug(t.Context(), ws.workspaceID, step.renameTo, nil)
			require.NoError(t, err)
		}
		for _, requested := range step.probeSlugs {
			url := fmt.Sprintf("%s/api/v2/public/designers/%s/services/%s", env.Server.URL, requested, posterService)
			resp, rawBody := doAnonymousPublicServiceGet(t, noRedirectClient, url)
			require.Equal(t, http.StatusOK, resp.StatusCode, "slug %q -> canonical %q failed: %s", requested, step.canonicalSlug, string(rawBody))
			assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
			assert.Empty(t, resp.Header.Get("Location"))
			assert.Empty(t, resp.Header.Values("Set-Cookie"))

			var tree any
			require.NoError(t, json.Unmarshal(rawBody, &tree))
			require.NoError(t, overlaySchema.Validate(tree))

			var detail serviceauthoring.PublicServiceDetail
			require.NoError(t, json.Unmarshal(rawBody, &detail))
			assert.Equal(t, created.ServiceID, detail.ServiceID)
			assert.Equal(t, created.ServiceRevision, detail.ServiceRevision)
			assert.Equal(t, step.canonicalSlug, detail.DesignerSlug)
			assert.Equal(t, posterService, detail.ServiceSlug)
			assert.Equal(t, &catalog.SlugResolution{
				RequestedDesignerSlug: requested,
				CanonicalDesignerSlug: step.canonicalSlug,
				ResolvedViaAlias:      requested != step.canonicalSlug,
				CanonicalPath:         step.canonicalPath,
				DestinationKind:       "direct_service",
			}, detail.SlugResolution)
			assert.Equal(t, step.canonicalSlug, detail.DesignerProfile.DesignerSlug)

			// Ensure slug history (other retired aliases) never leaks.
			var extraForbidden []string
			for _, other := range step.probeSlugs {
				if other != requested && other != step.canonicalSlug {
					extraForbidden = append(extraForbidden, other)
				}
			}
			assertNoPrivateLeaks(t, rawBody, tree, sfFx, extraForbidden...)
		}
	}
}

func TestPublicServiceDetailV2IntakeMatrixProfileVisibilityAndErrorCases(t *testing.T) {
	t.Parallel()

	env := testutil.NewTestEnv(t)
	fx := loadAuthoringFixtures(t, env)
	sfFx := loadStorefrontConformanceFixtures(t, env)
	overlaySchema := compilePublicServiceDetailOverlaySchema(t, env)
	unpublishedProfileExample := loadHTTPV2ExampleByName(t, env, "Valid PublicServiceDetail with unpublished designer profile")

	ws := seedFixtureWorkspace(t, env, fx, "intake-old-slug")

	// Attach a valid avatar on the Workspace while keeping profile_published = FALSE.
	avatarMediaID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), `
		INSERT INTO public.profile_media (id, workspace_id, purpose, file_name, content_type, size_bytes, storage_key, is_public, status, alt_text, attached_at)
		VALUES ($1, $2, 'avatar', 'hidden-avatar.png', 'image/png', 102400, $3, TRUE, 'Claimed', 'Hidden until profile published', now())
	`, avatarMediaID, ws.workspaceID, "public/workspaces/"+ws.workspaceID.String()+"/media/"+avatarMediaID.String()+".png")
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		UPDATE public.workspaces SET profile_published = FALSE, avatar_media_id = $2 WHERE id = $1
	`, ws.workspaceID, avatarMediaID)
	require.NoError(t, err)

	// Rename Designer so we can verify both canonical and retired alias paths.
	catalogStore := catalog.NewStore(env.Pool, nil)
	_, err = catalogStore.RenameDesignerSlug(t.Context(), ws.workspaceID, "intake-studio", nil)
	require.NoError(t, err)

	// Create published Service, unpublished Service, and archived Service.
	createSvc := func(slug string, publish bool, archive bool) serviceauthoring.AuthorizedServiceAuthoringRecord {
		t.Helper()
		req, ok := expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments).(map[string]any)
		require.True(t, ok)
		req["slug"] = slug
		resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services", req, ws.cookie)
		defer func() { _ = resp.Body.Close() }()
		require.Equal(t, http.StatusCreated, resp.StatusCode)
		var rec serviceauthoring.AuthorizedServiceAuthoringRecord
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&rec))
		if publish {
			_, execErr := env.Pool.Exec(t.Context(), `UPDATE public.services SET published = TRUE WHERE id = $1`, rec.ServiceID)
			require.NoError(t, execErr)
		}
		if archive {
			_, execErr := env.Pool.Exec(t.Context(), `UPDATE public.services SET archived_at = now(), updated_at = now() WHERE id = $1`, rec.ServiceID)
			require.NoError(t, execErr)
		}
		return rec
	}

	publishedSvc := createSvc("open-service", true, false)
	draftSvc := createSvc("draft-service", false, false)
	archivedSvc := createSvc("archived-service", true, true)

	// 1. Exercise all four Intake combinations (both open, Workspace closed, Service closed, both closed)
	//    while Profile remains unpublished (must keep Service accessible with profilePath=null and avatar=null).
	currentRev := publishedSvc.ServiceRevision
	for _, tc := range sfFx.IntakeMatrix {
		_, err = env.Pool.Exec(t.Context(), `UPDATE public.workspaces SET intake_open = $2 WHERE id = $1`, ws.workspaceID, tc.WorkspaceIntakeOpen)
		require.NoError(t, err)

		patchResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v2/workspace/services/"+publishedSvc.ServiceID.String(), map[string]any{
			"expectedServiceRevision": currentRev,
			"serviceIntakeOpen":       tc.ServiceIntakeOpen,
		}, ws.cookie)
		var patched serviceauthoring.AuthorizedServiceAuthoringRecord
		require.Equal(t, http.StatusOK, patchResp.StatusCode)
		require.NoError(t, json.NewDecoder(patchResp.Body).Decode(&patched))
		_ = patchResp.Body.Close()
		currentRev = patched.ServiceRevision

		url := fmt.Sprintf("%s/api/v2/public/designers/intake-studio/services/%s", env.Server.URL, publishedSvc.Slug)
		resp, rawBody := doAnonymousPublicServiceGet(t, env.Client, url)
		require.Equal(t, http.StatusOK, resp.StatusCode, "intake (%v, %v): %s", tc.WorkspaceIntakeOpen, tc.ServiceIntakeOpen, string(rawBody))
		assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))

		var tree any
		require.NoError(t, json.Unmarshal(rawBody, &tree))
		require.NoError(t, overlaySchema.Validate(tree))

		rawMap := tree.(map[string]any)
		assert.Equal(t, keysOf(unpublishedProfileExample), keysOf(rawMap))
		assert.Equal(t, keysOf(unpublishedProfileExample["designerProfile"].(map[string]any)), keysOf(rawMap["designerProfile"].(map[string]any)))

		var detail serviceauthoring.PublicServiceDetail
		require.NoError(t, json.Unmarshal(rawBody, &detail))
		assert.Equal(t, tc.WorkspaceIntakeOpen, detail.WorkspaceIntakeOpen)
		assert.Equal(t, tc.ServiceIntakeOpen, detail.ServiceIntakeOpen)
		assert.Equal(t, serviceauthoring.PublicIntakeStatus{
			WorkspaceIntakeOpen: tc.WorkspaceIntakeOpen,
			ServiceIntakeOpen:   tc.ServiceIntakeOpen,
			SubmissionAvailable: tc.SubmissionAvailable,
			UnavailableReason:   tc.UnavailableReason,
		}, detail.IntakeStatus)

		// Unpublished Profile hides profilePath and avatar even when avatar_media_id is set on the Workspace.
		assert.False(t, detail.DesignerProfile.ProfilePublished)
		assert.Nil(t, detail.DesignerProfile.ProfilePath)
		assert.Nil(t, detail.DesignerProfile.Avatar)
		assert.NotContains(t, string(rawBody), "hidden-avatar.png")
		assert.NotContains(t, string(rawBody), "Hidden until profile published")
		assert.Empty(t, detail.Samples)
	}

	// 2. Seed v1 demo Services and ensure v1 Services remain 404 on the v2 route.
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))

	// 3. Missing, unpublished, archived, and v1-only Services return 404 with Cache-Control: no-store
	//    on both canonical slugs and retired aliases.
	notFoundPaths := []string{
		"/api/v2/public/designers/intake-studio/services/" + draftSvc.Slug,
		"/api/v2/public/designers/intake-old-slug/services/" + draftSvc.Slug,
		"/api/v2/public/designers/intake-studio/services/" + archivedSvc.Slug,
		"/api/v2/public/designers/intake-old-slug/services/" + archivedSvc.Slug,
		"/api/v2/public/designers/intake-studio/services/missing-service",
		"/api/v2/public/designers/intake-old-slug/services/missing-service",
		"/api/v2/public/designers/unknown-designer/services/" + publishedSvc.Slug,
		"/api/v2/public/designers/" + seed.DemoDesignerSlug + "/services/ilustrasi-avatar",
	}
	for _, path := range notFoundPaths {
		resp, body := doAnonymousPublicServiceGet(t, env.Client, env.Server.URL+path)
		assert.Equal(t, http.StatusNotFound, resp.StatusCode, "path %s should return 404", path)
		assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"), "path %s must set Cache-Control: no-store", path)
		assert.Empty(t, resp.Header.Values("Set-Cookie"))
		var problem problemResponse
		require.NoError(t, json.Unmarshal(body, &problem))
		assert.Equal(t, http.StatusNotFound, problem.Status)
		assert.Equal(t, "not_found", problem.Code)
	}

	// 4. Malformed designerSlug or serviceSlug returns 400 invalid_request with Cache-Control: no-store.
	overlongSlug := strings.Repeat("a", 81)
	badSlugCases := []struct {
		name        string
		path        string
		wantPointer string
	}{
		{"uppercase designer slug", "/api/v2/public/designers/Demo-Studio/services/open-service", "/designerSlug"},
		{"underscore designer slug", "/api/v2/public/designers/demo_studio/services/open-service", "/designerSlug"},
		{"double hyphen designer slug", "/api/v2/public/designers/demo--studio/services/open-service", "/designerSlug"},
		{"leading hyphen designer slug", "/api/v2/public/designers/-demo/services/open-service", "/designerSlug"},
		{"overlong designer slug", "/api/v2/public/designers/" + overlongSlug + "/services/open-service", "/designerSlug"},
		{"encoded space designer slug", "/api/v2/public/designers/demo%20studio/services/open-service", "/designerSlug"},
		{"uppercase service slug", "/api/v2/public/designers/intake-studio/services/Open-Service", "/serviceSlug"},
		{"underscore service slug", "/api/v2/public/designers/intake-studio/services/open_service", "/serviceSlug"},
		{"trailing hyphen service slug", "/api/v2/public/designers/intake-studio/services/open-", "/serviceSlug"},
		{"overlong service slug", "/api/v2/public/designers/intake-studio/services/" + overlongSlug, "/serviceSlug"},
	}
	for _, tc := range badSlugCases {
		t.Run(tc.name, func(t *testing.T) {
			resp, body := doAnonymousPublicServiceGet(t, env.Client, env.Server.URL+tc.path)
			assert.Equal(t, http.StatusBadRequest, resp.StatusCode, "body: %s", string(body))
			assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
			assert.Empty(t, resp.Header.Values("Set-Cookie"))
			var problem problemResponse
			require.NoError(t, json.Unmarshal(body, &problem))
			assert.Equal(t, http.StatusBadRequest, problem.Status)
			assert.Equal(t, "invalid_request", problem.Code)
			require.NotEmpty(t, problem.Errors)
			assert.Equal(t, tc.wantPointer, problem.Errors[0].Pointer)
		})
	}
}

func TestPublicServiceDetailV2UnavailableSetsNoStore(t *testing.T) {
	t.Parallel()

	router := httpapi.NewRouter(httpapi.Dependencies{})
	server := httptest.NewServer(router)
	defer server.Close()

	resp, body := doAnonymousPublicServiceGet(t, server.Client(), server.URL+"/api/v2/public/designers/demo-studio/services/ilustrasi-avatar")
	require.Equal(t, http.StatusServiceUnavailable, resp.StatusCode, "body: %s", string(body))
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Empty(t, resp.Header.Values("Set-Cookie"))
	var problem problemResponse
	require.NoError(t, json.Unmarshal(body, &problem))
	assert.Equal(t, http.StatusServiceUnavailable, problem.Status)
	assert.Equal(t, "service_unavailable", problem.Code)
}

func TestPublicServiceDetailV2MediaURLHTTPSContract(t *testing.T) {
	t.Parallel()

	env := testutil.NewTestEnv(t)
	fx := loadAuthoringFixtures(t, env)
	overlaySchema := compilePublicServiceDetailOverlaySchema(t, env)
	ws := seedFixtureWorkspace(t, env, fx, "media-https-studio")

	createReq, ok := expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments).(map[string]any)
	require.True(t, ok)
	createReq["slug"] = "https-media-service"
	createResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v2/workspace/services", createReq, ws.cookie)
	defer func() { _ = createResp.Body.Close() }()
	require.Equal(t, http.StatusCreated, createResp.StatusCode)
	var created serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(createResp.Body).Decode(&created))

	sampleID := uuid.New()
	avatarID := uuid.New()
	for _, q := range []struct {
		sql  string
		args []any
	}{
		{
			sql:  `UPDATE public.services SET published = TRUE WHERE id = $1`,
			args: []any{created.ServiceID},
		},
		{
			sql: `INSERT INTO public.file_uploads (id, workspace_id, scope, service_id, is_public, file_name, content_type, size_bytes, storage_key, status)
			      VALUES ($1, $2, 'service_sample', $3, TRUE, 'sample.png', 'image/png', 102400, $4, 'Claimed')`,
			args: []any{sampleID, ws.workspaceID, created.ServiceID, "public/workspaces/" + ws.workspaceID.String() + "/samples/" + sampleID.String() + ".png"},
		},
		{
			sql:  `INSERT INTO public.service_samples (service_id, file_id, position, alt_text) VALUES ($1, $2, 0, 'Contoh karya')`,
			args: []any{created.ServiceID, sampleID},
		},
		{
			sql: `INSERT INTO public.profile_media (id, workspace_id, purpose, file_name, content_type, size_bytes, storage_key, is_public, status, alt_text, attached_at)
			      VALUES ($1, $2, 'avatar', 'avatar.webp', 'image/webp', 51200, $3, TRUE, 'Claimed', 'Avatar studio', now())`,
			args: []any{avatarID, ws.workspaceID, "public/workspaces/" + ws.workspaceID.String() + "/media/" + avatarID.String() + ".webp"},
		},
		{
			sql:  `UPDATE public.workspaces SET profile_published = TRUE, avatar_media_id = $2 WHERE id = $1`,
			args: []any{ws.workspaceID, avatarID},
		},
	} {
		_, err := env.Pool.Exec(t.Context(), q.sql, q.args...)
		require.NoError(t, err)
	}

	contractsFS := os.DirFS(filepath.Join(env.MigrationsDir, "..", "..", "contracts"))
	path := fmt.Sprintf("/api/v2/public/designers/%s/services/%s", ws.slug, created.Slug)

	t.Run("non-HTTPS public storage origin omits sample and avatar media to preserve PublicHttpsUrl contract", func(t *testing.T) {
		httpServer := httptest.NewServer(httpapi.NewRouter(httpapi.Dependencies{
			DB:        env.Pool,
			Contracts: contractsFS,
			Storage:   boundaries.NewStubObjectStorage("http://files.local"),
		}))
		defer httpServer.Close()

		resp, rawBody := doAnonymousPublicServiceGet(t, httpServer.Client(), httpServer.URL+path)
		require.Equal(t, http.StatusOK, resp.StatusCode, "body: %s", string(rawBody))
		assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
		assert.NotContains(t, string(rawBody), "http://files.local")

		var tree any
		require.NoError(t, json.Unmarshal(rawBody, &tree))
		require.NoError(t, overlaySchema.Validate(tree))

		var detail serviceauthoring.PublicServiceDetail
		require.NoError(t, json.Unmarshal(rawBody, &detail))
		assert.Empty(t, detail.Samples)
		assert.True(t, detail.DesignerProfile.ProfilePublished)
		require.NotNil(t, detail.DesignerProfile.ProfilePath)
		assert.Equal(t, "/designers/"+ws.slug, *detail.DesignerProfile.ProfilePath)
		assert.Nil(t, detail.DesignerProfile.Avatar)
	})

	t.Run("HTTPS public storage origin serves sample and avatar media matching PublicHttpsUrl contract", func(t *testing.T) {
		httpsServer := httptest.NewServer(httpapi.NewRouter(httpapi.Dependencies{
			DB:        env.Pool,
			Contracts: contractsFS,
			Storage:   boundaries.NewStubObjectStorage("https://files.beresin.example"),
		}))
		defer httpsServer.Close()

		resp, rawBody := doAnonymousPublicServiceGet(t, httpsServer.Client(), httpsServer.URL+path)
		require.Equal(t, http.StatusOK, resp.StatusCode, "body: %s", string(rawBody))
		assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))

		var tree any
		require.NoError(t, json.Unmarshal(rawBody, &tree))
		require.NoError(t, overlaySchema.Validate(tree))

		var detail serviceauthoring.PublicServiceDetail
		require.NoError(t, json.Unmarshal(rawBody, &detail))
		require.Len(t, detail.Samples, 1)
		assert.Equal(t, sampleID, detail.Samples[0].SampleID)
		assert.True(t, strings.HasPrefix(detail.Samples[0].URL, "https://files.beresin.example/public/"))
		require.NotNil(t, detail.DesignerProfile.Avatar)
		assert.Equal(t, avatarID, detail.DesignerProfile.Avatar.MediaID)
		assert.True(t, strings.HasPrefix(detail.DesignerProfile.Avatar.URL, "https://files.beresin.example/public/"))
	})
}
