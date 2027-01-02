package httpapi_test

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

type manualClock struct {
	mu  sync.Mutex
	now time.Time
}

func newManualClock(start time.Time) *manualClock {
	return &manualClock{now: start.UTC()}
}

func (c *manualClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *manualClock) Set(t time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = t.UTC()
}

func (c *manualClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

// signedPutTestStorage wraps boundaries.StubObjectStorage with a real TLS HTTP server
// that validates signed PUT requests (method, signature, Content-Type, Content-Length,
// explicit clock expiry) and rejects downloads (GET/HEAD) and leaked credentials.
type signedPutTestStorage struct {
	*boundaries.StubObjectStorage
	clock  *manualClock
	secret []byte
	server *httptest.Server

	mu            sync.Mutex
	putCookies    []string
	putQueryKeys  []string
	putHeaderMaps []http.Header
}

func newSignedPutTestStorage(t *testing.T, clock *manualClock) *signedPutTestStorage {
	t.Helper()
	s := &signedPutTestStorage{
		clock:  clock,
		secret: []byte("isolated-test-signing-key"),
	}
	s.server = httptest.NewTLSServer(http.HandlerFunc(s.handleHTTP))
	t.Cleanup(s.server.Close)
	s.StubObjectStorage = boundaries.NewStubObjectStorage(s.server.URL)
	s.SetClock(clock.Now)
	return s
}

func (s *signedPutTestStorage) Client() *http.Client {
	return s.server.Client()
}

func (s *signedPutTestStorage) sign(key, contentType string, sizeBytes int64, expUnix int64) string {
	mac := hmac.New(sha256.New, s.secret)
	_, _ = fmt.Fprintf(mac, "PUT\n%s\n%s\n%d\n%d", strings.TrimLeft(key, "/"), contentType, sizeBytes, expUnix)
	return hex.EncodeToString(mac.Sum(nil))
}

func (s *signedPutTestStorage) PresignUpload(ctx context.Context, req boundaries.UploadPresignRequest) (boundaries.PresignedURL, error) {
	base, err := s.StubObjectStorage.PresignUpload(ctx, req)
	if err != nil {
		return boundaries.PresignedURL{}, err
	}
	exp := base.ExpiresAt.UTC()
	sig := s.sign(req.Key, req.ContentType, req.SizeBytes, exp.Unix())
	trimmed := strings.TrimLeft(req.Key, "/")
	parts := strings.Split(trimmed, "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	q := url.Values{}
	q.Set("exp", strconv.FormatInt(exp.Unix(), 10))
	q.Set("sig", sig)
	base.URL = fmt.Sprintf("%s/upload/%s?%s", s.server.URL, strings.Join(parts, "/"), q.Encode())
	return base, nil
}

func (s *signedPutTestStorage) handleHTTP(w http.ResponseWriter, r *http.Request) {
	// A signed PUT reservation never grants download access.
	if r.Method != http.MethodPut {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	const prefix = "/upload/"
	if !strings.HasPrefix(r.URL.Path, prefix) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	key := strings.TrimPrefix(r.URL.Path, prefix)
	expUnix, err := strconv.ParseInt(r.URL.Query().Get("exp"), 10, 64)
	if err != nil || s.clock.Now().Unix() >= expUnix {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	ct := r.Header.Get("Content-Type")
	clHeader := r.Header.Get("Content-Length")
	sizeBytes, err := strconv.ParseInt(clHeader, 10, 64)
	if err != nil || sizeBytes < 1 {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	expectedSig := s.sign(key, ct, sizeBytes, expUnix)
	if !hmac.Equal([]byte(r.URL.Query().Get("sig")), []byte(expectedSig)) {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	body, err := io.ReadAll(r.Body)
	if err != nil || int64(len(body)) != sizeBytes {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	s.mu.Lock()
	s.putCookies = append(s.putCookies, r.Header.Get("Cookie"))
	s.putQueryKeys = append(s.putQueryKeys, r.URL.RawQuery)
	s.putHeaderMaps = append(s.putHeaderMaps, r.Header.Clone())
	s.mu.Unlock()

	s.PutObject(key, ct, body)
	w.WriteHeader(http.StatusOK)
}

type briefUploadV2Env struct {
	iso            *testutil.IsolatedDB
	clock          *manualClock
	storage        *signedPutTestStorage
	server         *httptest.Server
	client         *http.Client
	store          *commission.Store
	logBuf         *syncBuffer
	workspaceID    uuid.UUID
	serviceID      uuid.UUID
	designerSlug   string
	serviceSlug    string
	textFieldID    uuid.UUID
	filesField1ID  uuid.UUID
	filesField2ID  uuid.UUID
	fileFields     map[uuid.UUID]commission.BriefFileFieldConstraints
	otherWorkspace uuid.UUID
	otherServiceID uuid.UUID
}

func newBriefUploadV2Env(t *testing.T, start time.Time) *briefUploadV2Env {
	t.Helper()
	iso := testutil.NewMigratedDB(t)
	clock := newManualClock(start)
	privateStorage := newSignedPutTestStorage(t, clock)
	publicStorage := boundaries.NewStubObjectStorage("https://public-storage.test.local")
	emailStub := boundaries.NewStubEmailSender()
	logBuf := &syncBuffer{}
	logger := slog.New(slog.NewTextHandler(logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))

	router := httpapi.NewRouter(httpapi.Dependencies{
		DB:             iso.Pool,
		Contracts:      os.DirFS(filepath.Join(iso.MigrationsDir, "..", "..", "contracts")),
		Email:          emailStub,
		AccountEmail:   emailStub,
		Storage:        publicStorage,
		PrivateStorage: privateStorage,
		WebBaseURL:     "https://web.test.local",
		Logger:         logger,
		Clock:          clock.Now,
	})
	server := httptest.NewServer(router)
	t.Cleanup(server.Close)

	store := commission.NewStore(iso.Pool, privateStorage).WithClock(clock.Now)

	env := &briefUploadV2Env{
		iso:          iso,
		clock:        clock,
		storage:      privateStorage,
		server:       server,
		client:       server.Client(),
		store:        store,
		logBuf:       logBuf,
		designerSlug: "nusa-studio",
		serviceSlug:  "poster-ilustrasi",
	}

	env.workspaceID, env.serviceID, env.textFieldID, env.filesField1ID, env.filesField2ID, env.fileFields =
		seedPublishedV2UploadService(t, iso, env.designerSlug, env.serviceSlug, true, true, true)
	env.otherWorkspace, env.otherServiceID, _, _, _, _ =
		seedPublishedV2UploadService(t, iso, "lain-studio", "komik-strip", true, true, true)

	return env
}

func seedPublishedV2UploadService(
	t *testing.T,
	iso *testutil.IsolatedDB,
	designerSlug, serviceSlug string,
	published, workspaceIntakeOpen, serviceIntakeOpen bool,
) (workspaceID, serviceID, textFieldID, filesField1ID, filesField2ID uuid.UUID, fileFields map[uuid.UUID]commission.BriefFileFieldConstraints) {
	t.Helper()
	ctx := t.Context()
	designerID := uuid.New()
	workspaceID = uuid.New()
	serviceID = uuid.New()
	textFieldID = uuid.New()
	filesField1ID = uuid.New()
	filesField2ID = uuid.New()

	_, err := iso.Pool.Exec(ctx, `
		INSERT INTO public.designers (id, email, password_hash)
		VALUES ($1, $2, 'argon2id$stub')
	`, designerID, designerSlug+"@example.test")
	require.NoError(t, err)

	// Keep profile_published = FALSE to confirm published Services work independently of Profile publication.
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO public.workspaces (id, designer_id, designer_slug, intake_open, profile_published, working_hours)
		VALUES ($1, $2, $3, $4, FALSE, '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]'::jsonb)
	`, workspaceID, designerID, designerSlug, workspaceIntakeOpen)
	require.NoError(t, err)

	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO public.services (
			id, workspace_id, authoring_schema_version, slug, title, description,
			intake_open, published, base_price
		) VALUES ($1, $2, 2, $3, 'Poster Ilustrasi', 'Ilustrasi poster kustom.', $4, $5, 500000)
	`, serviceID, workspaceID, serviceSlug, serviceIntakeOpen, published)
	require.NoError(t, err)

	requestFormDoc := map[string]any{
		"schemaVersion":   2,
		"serviceId":       serviceID,
		"serviceRevision": 1,
		"fields": []map[string]any{
			{
				"fieldId":    textFieldID,
				"answerType": "text",
				"label":      "Judul proyek",
				"required":   true,
				"presentation": map[string]any{
					"textStyle": "short_text",
				},
			},
			{
				"fieldId":    filesField1ID,
				"answerType": "files",
				"label":      "Referensi gaya",
				"required":   false,
				"constraints": map[string]any{
					"maxFiles":            2,
					"allowedContentTypes": []string{"image/png", "image/jpeg", "image/webp", "application/pdf"},
					"maxSizeBytes":        10_000_000,
				},
			},
			{
				"fieldId":    filesField2ID,
				"answerType": "files",
				"label":      "Denah lokasi",
				"required":   false,
				"constraints": map[string]any{
					"maxFiles":            1,
					"allowedContentTypes": []string{"image/webp", "application/pdf"},
					"maxSizeBytes":        5_000_000,
				},
			},
		},
	}
	requestFormRaw, err := json.Marshal(requestFormDoc)
	require.NoError(t, err)

	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO public.service_authoring_configs (
			service_id, workspace_id, base_estimated_turnaround_working_days, service_override_policy_revision,
			inherit_included_revision_count, inherit_offered_usage_rights,
			inherit_terms_document, inherit_private_policy_guidance,
			add_on_groups, policy_configuration, service_agent_guidance, request_form_config
		) VALUES ($1, $2, 5, 0, TRUE, TRUE, TRUE, TRUE, '[]'::jsonb, '{}'::jsonb, NULL, $3)
	`, serviceID, workspaceID, requestFormRaw)
	require.NoError(t, err)

	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO public.service_authoring_revisions (
			service_id, service_revision, workspace_id, slug, name, summary,
			service_intake_open, public_designer_name, base_price_currency, base_price_amount,
			base_estimated_turnaround_working_days, pricing_basis, policy_configuration,
			effective_policy, service_agent_guidance, request_form
		) VALUES (
			$1, 1, $2, $3, 'Poster Ilustrasi', 'Ilustrasi poster kustom.',
			$4, 'Nusa Studio', 'IDR', 500000, 5, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, NULL, $5
		)
	`, serviceID, workspaceID, serviceSlug, serviceIntakeOpen, requestFormRaw)
	require.NoError(t, err)

	fileFields, err = commission.ExtractBriefFileFields(requestFormRaw)
	require.NoError(t, err)
	return workspaceID, serviceID, textFieldID, filesField1ID, filesField2ID, fileFields
}

func (e *briefUploadV2Env) uploadURL(designerSlug, serviceSlug string) string {
	return fmt.Sprintf("%s/api/v2/public/designers/%s/services/%s/brief-uploads", e.server.URL, designerSlug, serviceSlug)
}

func (e *briefUploadV2Env) postUpload(t *testing.T, designerSlug, serviceSlug string, body any) *http.Response {
	t.Helper()
	return doJSONRequest(t, e.client, http.MethodPost, e.uploadURL(designerSlug, serviceSlug), body)
}

func (e *briefUploadV2Env) reserveOK(t *testing.T, designerSlug, serviceSlug string, body map[string]any) commission.UploadReservation {
	t.Helper()
	resp := e.postUpload(t, designerSlug, serviceSlug, body)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusCreated, resp.StatusCode)
	require.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	require.Equal(t, "application/json; charset=utf-8", resp.Header.Get("Content-Type"))
	require.Empty(t, resp.Cookies(), "anonymous upload reservation must not set cookies")

	var raw map[string]json.RawMessage
	rawBytes, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	require.NoError(t, json.Unmarshal(rawBytes, &raw))
	require.ElementsMatch(t, []string{"upload", "claimToken", "claimExpiresAt"}, mapKeys(raw))

	var res commission.UploadReservation
	require.NoError(t, json.Unmarshal(rawBytes, &res))
	require.NotEqual(t, uuid.Nil, res.Upload.FileID)
	require.True(t, strings.HasPrefix(res.Upload.URL, "https://"), "signed upload URL must use https")
	require.NotEmpty(t, res.ClaimToken)
	require.NotEmpty(t, res.Upload.Headers["Content-Type"])
	require.NotEmpty(t, res.Upload.Headers["Content-Length"])
	require.True(t, res.ClaimExpiresAt.After(res.Upload.ExpiresAt), "claim window must outlive PUT URL")
	return res
}

func (e *briefUploadV2Env) executeSignedPUT(t *testing.T, res commission.UploadReservation, data []byte) *http.Response {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPut, res.Upload.URL, bytes.NewReader(data))
	require.NoError(t, err)
	for k, v := range res.Upload.Headers {
		if strings.EqualFold(k, "Content-Length") {
			req.Header.Set("Content-Length", v)
			if parsed, parseErr := strconv.ParseInt(v, 10, 64); parseErr == nil {
				req.ContentLength = parsed
			}
			continue
		}
		req.Header.Set(k, v)
	}
	// Explicitly verify we send no Account cookie and no claim token.
	require.Empty(t, req.Header.Get("Cookie"))
	require.NotContains(t, req.URL.String(), res.ClaimToken)

	resp, err := e.storage.Client().Do(req)
	require.NoError(t, err)
	return resp
}

func mapKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	return keys
}

func makeValidPDFOfExactSize(t *testing.T, targetSize int) []byte {
	t.Helper()
	build := func(streamSize int) []byte {
		var pdf bytes.Buffer
		pdf.WriteString("%PDF-1.4\n")
		objects := []string{
			"<< /Type /Catalog /Pages 2 0 R >>",
			"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Contents 4 0 R >>",
			fmt.Sprintf("<< /Length %08d >>\nstream\n%sendstream", streamSize+1, strings.Repeat(" ", streamSize)+"\n"),
		}
		offsets := make([]int, len(objects))
		for i, object := range objects {
			offsets[i] = pdf.Len()
			fmt.Fprintf(&pdf, "%d 0 obj\n%s\nendobj\n", i+1, object)
		}
		xref := pdf.Len()
		fmt.Fprintf(&pdf, "xref\n0 %d\n0000000000 65535 f \n", len(objects)+1)
		for _, offset := range offsets {
			fmt.Fprintf(&pdf, "%010d 00000 n \n", offset)
		}
		fmt.Fprintf(&pdf, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%010d\n%%%%EOF\n", len(objects)+1, xref)
		return pdf.Bytes()
	}
	baseSize := len(build(0))
	require.GreaterOrEqual(t, targetSize, baseSize)
	pdf := build(targetSize - baseSize)
	require.Len(t, pdf, targetSize)
	return pdf
}

func assertZeroIntakeSideEffects(t *testing.T, iso *testutil.IsolatedDB) {
	t.Helper()
	var commissionsCount, requestsCount, briefsCount, briefAttachmentsCount, runsCount, commandsCount, holdsCount int
	require.NoError(t, iso.Pool.QueryRow(t.Context(), `
		SELECT
			(SELECT count(*) FROM public.commissions),
			(SELECT count(*) FROM public.requests),
			(SELECT count(*) FROM public.briefs),
			(SELECT count(*) FROM public.brief_attachments),
			(SELECT count(*) FROM public.agent_runs),
			(SELECT count(*) FROM public.agent_commands),
			(SELECT count(*) FROM public.holds)
	`).Scan(&commissionsCount, &requestsCount, &briefsCount, &briefAttachmentsCount, &runsCount, &commandsCount, &holdsCount))
	assert.Zero(t, commissionsCount, "no implicit Commission may be created")
	assert.Zero(t, requestsCount, "no implicit Request/receipt may be created")
	assert.Zero(t, briefsCount, "no implicit Brief may be created")
	assert.Zero(t, briefAttachmentsCount, "no implicit brief_attachments row may be created")
	assert.Zero(t, runsCount, "no implicit Analysis Run may be created")
	assert.Zero(t, commandsCount, "no implicit queue command may be created")
	assert.Zero(t, holdsCount, "no implicit Capacity Hold may be created")
}

func TestBriefUploadV2ReservationScopeAndContract(t *testing.T) {
	t.Parallel()
	start := time.Date(2027, 1, 2, 9, 0, 0, 0, time.UTC)
	env := newBriefUploadV2Env(t, start)
	agentPool := testutil.OpenAgentPool(t, env.iso.DatabaseURL)

	// Rename Designer slug twice so both retired aliases and current slug exist.
	catStore := catalog.NewStore(env.iso.Pool, nil)
	_, err := catStore.RenameDesignerSlug(t.Context(), env.workspaceID, "nusa-mid", nil)
	require.NoError(t, err)
	_, err = catStore.RenameDesignerSlug(t.Context(), env.workspaceID, "nusa-current", nil)
	require.NoError(t, err)

	pngBytes := makeValidPNG(t)
	jpgBytes := makeValidJPEG(t)
	webpBytes := makeValidWebP()
	pdfMaxBytes := makeValidPDFOfExactSize(t, 10_000_000)

	// 1. Reserve anonymously through current slug and both retired aliases, exercising
	// unbound and field-bound reservations across PNG, JPEG, WebP, and 10,000,000-byte PDF.
	resPNG := env.reserveOK(t, "nusa-current", env.serviceSlug, map[string]any{
		"fileName":    "ref.png",
		"contentType": "image/png",
		"sizeBytes":   len(pngBytes),
	})
	assert.Equal(t, start.Add(5*time.Minute), resPNG.Upload.ExpiresAt)
	assert.Equal(t, start.Add(30*time.Minute), resPNG.ClaimExpiresAt)
	assert.Equal(t, "image/png", resPNG.Upload.Headers["Content-Type"])
	assert.Equal(t, strconv.Itoa(len(pngBytes)), resPNG.Upload.Headers["Content-Length"])

	resJPG := env.reserveOK(t, "nusa-studio", env.serviceSlug, map[string]any{
		"fieldId":     env.filesField1ID.String(),
		"fileName":    "sketsa.jpg",
		"contentType": "image/jpeg",
		"sizeBytes":   len(jpgBytes),
	})
	resWebP := env.reserveOK(t, "nusa-mid", env.serviceSlug, map[string]any{
		"fieldId":     env.filesField2ID.String(),
		"fileName":    "denah.webp",
		"contentType": "image/webp",
		"sizeBytes":   len(webpBytes),
	})
	resPDF := env.reserveOK(t, "nusa-current", env.serviceSlug, map[string]any{
		"fileName":    "Reference sheet.pdf",
		"contentType": "application/pdf",
		"sizeBytes":   len(pdfMaxBytes),
	})

	// 2. Exercise signed PUT with returned headers only, no Account cookie or claim token.
	for _, tc := range []struct {
		res  commission.UploadReservation
		data []byte
	}{
		{resPNG, pngBytes},
		{resJPG, jpgBytes},
		{resWebP, webpBytes},
		{resPDF, pdfMaxBytes},
	} {
		putResp := env.executeSignedPUT(t, tc.res, tc.data)
		require.Equal(t, http.StatusOK, putResp.StatusCode)
		require.NoError(t, putResp.Body.Close())
	}
	claims := []commission.BriefAttachmentClaimInput{
		{FileID: resPNG.Upload.FileID, ClaimToken: brief.ClaimProof(resPNG.ClaimToken)},
		{FileID: resJPG.Upload.FileID, ClaimToken: brief.ClaimProof(resJPG.ClaimToken), FieldID: &env.filesField1ID},
		{FileID: resWebP.Upload.FileID, ClaimToken: brief.ClaimProof(resWebP.ClaimToken), FieldID: &env.filesField2ID},
		{FileID: resPDF.Upload.FileID, ClaimToken: brief.ClaimProof(resPDF.ClaimToken)},
	}
	scope := commission.BriefClaimScope{
		WorkspaceID: env.workspaceID, ServiceID: env.serviceID, CommissionID: uuid.New(), FileFields: env.fileFields,
	}
	prepared, err := env.store.PrepareBriefClaims(t.Context(), scope, claims)
	require.NoError(t, err)
	tx, err := env.iso.Pool.Begin(t.Context())
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(t.Context()) }()
	claimed, err := env.store.ConsumeBriefClaims(t.Context(), tx, prepared)
	require.NoError(t, err)
	require.Len(t, claimed, 4)
	assert.Equal(t, "image/png", claimed[0].ContentType)
	assert.Equal(t, "image/jpeg", claimed[1].ContentType)
	assert.Equal(t, "image/webp", claimed[2].ContentType)
	assert.Equal(t, "application/pdf", claimed[3].ContentType)
	assert.Equal(t, int64(10_000_000), claimed[3].SizeBytes)
	require.NoError(t, tx.Rollback(t.Context()))
	prepared.Cleanup(t.Context())

	// Confirm the isolated storage server received no cookies or claim tokens.
	for _, cookie := range env.storage.putCookies {
		assert.Empty(t, cookie)
	}
	for _, rawQuery := range env.storage.putQueryKeys {
		assert.NotContains(t, rawQuery, resPNG.ClaimToken)
		assert.NotContains(t, rawQuery, resJPG.ClaimToken)
		assert.NotContains(t, rawQuery, resWebP.ClaimToken)
		assert.NotContains(t, rawQuery, resPDF.ClaimToken)
	}

	// A reservation never grants private download through the application API either.
	dlResp := doJSONRequest(t, env.client, http.MethodGet,
		env.server.URL+"/api/v1/commissions/"+uuid.NewString()+"/files/"+resPNG.Upload.FileID.String()+"/download", nil)
	require.Equal(t, http.StatusUnauthorized, dlResp.StatusCode)
	require.Equal(t, "no-store", dlResp.Header.Get("Cache-Control"))
	require.NoError(t, dlResp.Body.Close())
	assert.Empty(t, env.storage.Downloads(), "reservation must not presign a private read")

	// 3. Reject missing, unpublished, archived, and v1 Services with 404 not_found.
	_, unpubSvcID, _, _, _, _ := seedPublishedV2UploadService(t, env.iso, "draft-studio", "draft-svc", false, true, true)
	require.NotEqual(t, uuid.Nil, unpubSvcID)
	_, archSvcID, _, _, _, _ := seedPublishedV2UploadService(t, env.iso, "arch-studio", "arch-svc", true, true, true)
	_, err = env.iso.Pool.Exec(t.Context(), `UPDATE public.services SET archived_at = now() WHERE id = $1`, archSvcID)
	require.NoError(t, err)
	// Also seed a v1 Service and confirm v2 upload route returns 404 for it.
	v1DesignerID, v1WorkspaceID := uuid.New(), uuid.New()
	_, err = env.iso.Pool.Exec(t.Context(), `INSERT INTO public.designers (id, email, password_hash) VALUES ($1, 'v1-up@example.test', 'hash')`, v1DesignerID)
	require.NoError(t, err)
	_, err = env.iso.Pool.Exec(t.Context(), `
		INSERT INTO public.workspaces (id, designer_id, designer_slug, working_hours)
		VALUES ($1, $2, 'v1-studio', '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]'::jsonb)
	`, v1WorkspaceID, v1DesignerID)
	require.NoError(t, err)
	_, err = env.iso.Pool.Exec(t.Context(), `
		INSERT INTO public.services (id, workspace_id, slug, title, description, intake_open, published, base_price,
		    estimated_turnaround_days, commercial_usage_fee_type, commercial_usage_fee_amount, policy_source)
		VALUES ($1, $2, 'legacy', 'Legacy', 'Legacy v1', TRUE, TRUE, 100000, 3, 'fixed', 0, 'workspaceDefault')
	`, uuid.New(), v1WorkspaceID)
	require.NoError(t, err)

	validBody := map[string]any{"fileName": "ok.png", "contentType": "image/png", "sizeBytes": 128}
	for _, tc := range []struct {
		name, designer, service string
	}{
		{"missing designer", "unknown-studio", env.serviceSlug},
		{"missing service", "nusa-current", "unknown-service"},
		{"unpublished service", "draft-studio", "draft-svc"},
		{"archived service", "arch-studio", "arch-svc"},
		{"v1 service", "v1-studio", "legacy"},
	} {
		resp := env.postUpload(t, tc.designer, tc.service, validBody)
		require.Equal(t, http.StatusNotFound, resp.StatusCode, tc.name)
		prob := decodeProblem(t, resp)
		assert.Equal(t, "not_found", prob.Code, tc.name)
		assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"), tc.name)
	}

	// 4. Reject closed Intake at either Workspace or Service level with 409 intake_closed.
	for _, tc := range []struct {
		name, closeSQL, openSQL string
		id                      uuid.UUID
	}{
		{"workspace intake closed", "UPDATE public.workspaces SET intake_open = FALSE WHERE id = $1", "UPDATE public.workspaces SET intake_open = TRUE WHERE id = $1", env.workspaceID},
		{"service intake closed", "UPDATE public.services SET intake_open = FALSE WHERE id = $1", "UPDATE public.services SET intake_open = TRUE WHERE id = $1", env.serviceID},
	} {
		_, err = env.iso.Pool.Exec(t.Context(), tc.closeSQL, tc.id)
		require.NoError(t, err)
		resp := env.postUpload(t, "nusa-studio", env.serviceSlug, validBody)
		require.Equal(t, http.StatusConflict, resp.StatusCode, tc.name)
		prob := decodeProblem(t, resp)
		assert.Equal(t, "intake_closed", prob.Code, tc.name)
		_, err = env.iso.Pool.Exec(t.Context(), tc.openSQL, tc.id)
		require.NoError(t, err)
	}

	// 5. Reject malformed slugs and malformed JSON / schema shape with 400 invalid_request.
	for _, tc := range []struct {
		name, designer, service string
		body                    any
	}{
		{"bad designer slug", "UPPER_SLUG", env.serviceSlug, validBody},
		{"bad service slug", "nusa-current", "bad_slug", validBody},
		{"unknown property", "nusa-current", env.serviceSlug, map[string]any{"fileName": "ok.png", "contentType": "image/png", "sizeBytes": 10, "extra": true}},
		{"missing fileName", "nusa-current", env.serviceSlug, map[string]any{"contentType": "image/png", "sizeBytes": 10}},
		{"null fieldId", "nusa-current", env.serviceSlug, map[string]any{"fieldId": nil, "fileName": "ok.png", "contentType": "image/png", "sizeBytes": 10}},
		{"malformed fieldId", "nusa-current", env.serviceSlug, map[string]any{"fieldId": "not-a-uuid", "fileName": "ok.png", "contentType": "image/png", "sizeBytes": 10}},
		{"nil uuid fieldId", "nusa-current", env.serviceSlug, map[string]any{"fieldId": uuid.Nil.String(), "fileName": "ok.png", "contentType": "image/png", "sizeBytes": 10}},
	} {
		resp := env.postUpload(t, tc.designer, tc.service, tc.body)
		require.Equal(t, http.StatusBadRequest, resp.StatusCode, tc.name)
		prob := decodeProblem(t, resp)
		assert.Equal(t, "invalid_request", prob.Code, tc.name)
	}

	// 6. Reject size limit + 1, 0 bytes, unsupported MIME, bad filename, non-file / unknown fieldId,
	// and field-specific constraint violations with 422.
	for _, tc := range []struct {
		name    string
		body    map[string]any
		pointer string
	}{
		{"one byte over 10 MB", map[string]any{"fileName": "over.png", "contentType": "image/png", "sizeBytes": 10_000_001}, "/sizeBytes"},
		{"zero bytes", map[string]any{"fileName": "empty.jpeg", "contentType": "image/jpeg", "sizeBytes": 0}, "/sizeBytes"},
		{"unsupported svg mime", map[string]any{"fileName": "vector.svg", "contentType": "image/svg+xml", "sizeBytes": 250}, "/contentType"},
		{"backslash path separator", map[string]any{"fileName": `reference\draft.jpeg`, "contentType": "image/jpeg", "sizeBytes": 250}, "/fileName"},
		{"slash path separator", map[string]any{"fileName": "a/b.png", "contentType": "image/png", "sizeBytes": 250}, "/fileName"},
		{"blank filename", map[string]any{"fileName": "   ", "contentType": "image/png", "sizeBytes": 250}, "/fileName"},
		{"control char filename", map[string]any{"fileName": "bad\x00.png", "contentType": "image/png", "sizeBytes": 250}, "/fileName"},
		{"non-file fieldId", map[string]any{"fieldId": env.textFieldID.String(), "fileName": "ok.png", "contentType": "image/png", "sizeBytes": 128}, "/fieldId"},
		{"unknown fieldId", map[string]any{"fieldId": uuid.NewString(), "fileName": "ok.png", "contentType": "image/png", "sizeBytes": 128}, "/fieldId"},
		{"field2 disallows png", map[string]any{"fieldId": env.filesField2ID.String(), "fileName": "ok.png", "contentType": "image/png", "sizeBytes": 128}, "/contentType"},
		{"field2 over 5MB field limit", map[string]any{"fieldId": env.filesField2ID.String(), "fileName": "big.pdf", "contentType": "application/pdf", "sizeBytes": 5_000_001}, "/sizeBytes"},
	} {
		resp := env.postUpload(t, "nusa-current", env.serviceSlug, tc.body)
		require.Equal(t, http.StatusUnprocessableEntity, resp.StatusCode, tc.name)
		prob := decodeProblem(t, resp)
		assert.Equal(t, commission.CodeInvalidUpload, prob.Code, tc.name)
		require.NotEmpty(t, prob.Errors, tc.name)
		assert.Equal(t, tc.pointer, prob.Errors[0].Pointer, tc.name)
	}

	// 7. Verify zero implicit side effects, zero token/URL log leaks, and zero Agent visibility.
	assertZeroIntakeSideEffects(t, env.iso)

	// Explicitly exercise slog redaction on UploadReservation and Upload too.
	slog.New(slog.NewTextHandler(env.logBuf, nil)).Info("audit", "reservation", resPNG)
	logs := env.logBuf.String()
	for _, secret := range []string{
		resPNG.ClaimToken, resJPG.ClaimToken, resWebP.ClaimToken, resPDF.ClaimToken,
		resPNG.Upload.URL, resJPG.Upload.URL, resWebP.Upload.URL, resPDF.Upload.URL,
	} {
		assert.NotContains(t, logs, secret, "logs must never expose claim tokens or signed URLs")
	}

	// Agent role cannot read file_uploads and sees zero unclaimed reservations in agent_brief_attachments.
	var dummy int
	require.Error(t, agentPool.QueryRow(t.Context(), `SELECT count(*) FROM public.file_uploads`).Scan(&dummy))
	var agentAttachmentCount int
	require.NoError(t, agentPool.QueryRow(t.Context(), `SELECT count(*) FROM public.agent_brief_attachments`).Scan(&agentAttachmentCount))
	assert.Zero(t, agentAttachmentCount)
}

func TestBriefUploadV2ClaimLifecycleExpiryAndScopeIsolation(t *testing.T) {
	t.Parallel()
	t0 := time.Date(2027, 1, 2, 9, 0, 0, 0, time.UTC)
	env := newBriefUploadV2Env(t, t0)

	pngBytes := makeValidPNG(t)
	jpgBytes := makeValidJPEG(t)
	webpBytes := makeValidWebP()
	pdfBytes := makeValidPDFOfExactSize(t, 10_000_000)

	// At 09:00: reserve File A (unbound PNG, uploaded) and File B (unbound JPEG, never uploaded).
	resA := env.reserveOK(t, env.designerSlug, env.serviceSlug, map[string]any{
		"fileName": "a.png", "contentType": "image/png", "sizeBytes": len(pngBytes),
	})
	resp := env.executeSignedPUT(t, resA, pngBytes)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.NoError(t, resp.Body.Close())

	resB := env.reserveOK(t, env.designerSlug, env.serviceSlug, map[string]any{
		"fileName": "b.jpg", "contentType": "image/jpeg", "sizeBytes": len(jpgBytes),
	})

	// Advance to 09:10: PUT URLs for A and B expired at 09:05; claims remain valid until 09:30.
	env.clock.Set(t0.Add(10 * time.Minute))

	// Expired PUT URL must reject a new PUT attempt.
	expiredPutResp := env.executeSignedPUT(t, resA, pngBytes)
	require.Equal(t, http.StatusForbidden, expiredPutResp.StatusCode)
	require.NoError(t, expiredPutResp.Body.Close())

	// At 09:10: reserve staggered File C (field-bound WebP, PUT expires 09:15, claim expires 09:40) and upload.
	resC := env.reserveOK(t, env.designerSlug, env.serviceSlug, map[string]any{
		"fieldId": env.filesField1ID.String(), "fileName": "c.webp", "contentType": "image/webp", "sizeBytes": len(webpBytes),
	})
	resp = env.executeSignedPUT(t, resC, webpBytes)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.NoError(t, resp.Body.Close())

	// Advance to 09:16: all three PUT URLs expired, but all claims are unexpired.
	env.clock.Set(t0.Add(16 * time.Minute))

	scope := commission.BriefClaimScope{
		WorkspaceID:  env.workspaceID,
		ServiceID:    env.serviceID,
		CommissionID: uuid.New(),
		FileFields:   env.fileFields,
	}

	claimA := commission.BriefAttachmentClaimInput{FileID: resA.Upload.FileID, ClaimToken: brief.ClaimProof(resA.ClaimToken)}
	claimB := commission.BriefAttachmentClaimInput{FileID: resB.Upload.FileID, ClaimToken: brief.ClaimProof(resB.ClaimToken)}
	claimC := commission.BriefAttachmentClaimInput{FileID: resC.Upload.FileID, ClaimToken: brief.ClaimProof(resC.ClaimToken), FieldID: &env.filesField1ID}

	// Completed PUT with expired URL (A and C) succeeds!
	prepOK, err := env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{claimA, claimC})
	require.NoError(t, err)
	prepOK.Cleanup(t.Context())

	// Missing upload (B) fails with invalid_attachment_claim pointing ONLY at /attachments/1, not A.
	_, err = env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{claimA, claimB})
	pErr := requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
	require.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/1", Message: "Attachment claim is invalid."}}, pErr.Errors)

	// Advance to exact 30-minute boundary for A (09:30:00Z): A is expired, C is still valid until 09:40!
	env.clock.Set(t0.Add(30 * time.Minute))

	// Only File A is reported as attachment_claim_expired at /attachments/0/claimToken; File C is unaffected.
	_, err = env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{claimA, claimC})
	pErr = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeAttachmentClaimExpired)
	require.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/0/claimToken", Message: "Upload this attachment again."}}, pErr.Errors)

	// Mixed invalid (missing upload B) + expired (A) produces top-level invalid_attachment_claim with exact pointers.
	_, err = env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{claimB, claimA})
	pErr = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
	require.Equal(t, []brief.ProblemViolation{
		{Pointer: "/attachments/0", Message: "Attachment claim is invalid."},
		{Pointer: "/attachments/1/claimToken", Message: "Upload this attachment again."},
	}, pErr.Errors)

	// Replace ONLY File A at 09:31 (10,000,000-byte PDF); File C (with expired PUT URL from 09:15) survives!
	env.clock.Set(t0.Add(31 * time.Minute))
	resA2 := env.reserveOK(t, env.designerSlug, env.serviceSlug, map[string]any{
		"fileName": "a2-full-10mb.pdf", "contentType": "application/pdf", "sizeBytes": len(pdfBytes),
	})
	resp = env.executeSignedPUT(t, resA2, pdfBytes)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.NoError(t, resp.Body.Close())
	claimA2 := commission.BriefAttachmentClaimInput{FileID: resA2.Upload.FileID, ClaimToken: brief.ClaimProof(resA2.ClaimToken)}

	// Verify scope, field, token, metadata, duplicate, and removed-field denials before consuming.
	t.Run("rejects wrong scope, wrong field, bad token, metadata tamper, removed field, and duplicates without disclosure", func(t *testing.T) {
		// Wrong Workspace
		wrongWS := scope
		wrongWS.WorkspaceID = env.otherWorkspace
		_, err := env.store.PrepareBriefClaims(t.Context(), wrongWS, []commission.BriefAttachmentClaimInput{claimA2})
		p := requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		assert.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/0", Message: "Attachment claim is invalid."}}, p.Errors)

		// Wrong Service
		wrongSvc := scope
		wrongSvc.ServiceID = env.otherServiceID
		_, err = env.store.PrepareBriefClaims(t.Context(), wrongSvc, []commission.BriefAttachmentClaimInput{claimA2})
		p = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		assert.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/0", Message: "Attachment claim is invalid."}}, p.Errors)

		// Unbound reservation claimed with fieldId
		_, err = env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{
			{FileID: resA2.Upload.FileID, ClaimToken: brief.ClaimProof(resA2.ClaimToken), FieldID: &env.filesField1ID},
		})
		p = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		assert.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/0", Message: "Attachment claim is invalid."}}, p.Errors)

		// Field-bound reservation claimed unbound or with wrong fieldId
		_, err = env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{
			{FileID: resC.Upload.FileID, ClaimToken: brief.ClaimProof(resC.ClaimToken)},
		})
		p = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		assert.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/0", Message: "Attachment claim is invalid."}}, p.Errors)

		_, err = env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{
			{FileID: resC.Upload.FileID, ClaimToken: brief.ClaimProof(resC.ClaimToken), FieldID: &env.filesField2ID},
		})
		p = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		assert.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/0", Message: "Attachment claim is invalid."}}, p.Errors)

		// Wrong claim token or unknown fileId
		_, err = env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{
			{FileID: resA2.Upload.FileID, ClaimToken: brief.ClaimProof("wrong-token")},
		})
		p = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		assert.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/0", Message: "Attachment claim is invalid."}}, p.Errors)

		_, err = env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{
			{FileID: uuid.New(), ClaimToken: brief.ClaimProof(resA2.ClaimToken)},
		})
		p = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		assert.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/0", Message: "Attachment claim is invalid."}}, p.Errors)

		// A field-bound claim cannot be used without the effective file field.
		for _, fields := range []map[uuid.UUID]commission.BriefFileFieldConstraints{nil, {}} {
			missingFieldScope := scope
			missingFieldScope.FileFields = fields
			_, err = env.store.PrepareBriefClaims(t.Context(), missingFieldScope, []commission.BriefAttachmentClaimInput{claimC})
			p = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
			assert.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/0", Message: "Attachment claim is invalid."}}, p.Errors)
		}
		tightenedScope := scope
		tightenedScope.FileFields = map[uuid.UUID]commission.BriefFileFieldConstraints{
			env.filesField1ID: {AllowedContentTypes: []string{"application/pdf"}},
		}
		_, err = env.store.PrepareBriefClaims(t.Context(), tightenedScope, []commission.BriefAttachmentClaimInput{claimC})
		p = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		assert.Equal(t, "/attachments/0", p.Errors[0].Pointer)
		atExpiry := env.store.WithClock(func() time.Time { return resC.ClaimExpiresAt })
		_, err = atExpiry.PrepareBriefClaims(t.Context(), tightenedScope, []commission.BriefAttachmentClaimInput{claimC})
		p = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeAttachmentClaimExpired)
		assert.Equal(t, "/attachments/0/claimToken", p.Errors[0].Pointer)

		// Repeated fileId in the same batch (even with a different token)
		_, err = env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{
			claimA2,
			{FileID: resA2.Upload.FileID, ClaimToken: brief.ClaimProof("other-token")},
		})
		p = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		assert.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/1", Message: "Attachment claim is invalid."}}, p.Errors)

		// Six claims exceed the five-file Brief limit -> 400 invalid_request.
		_, err = env.store.PrepareBriefClaims(t.Context(), scope, make([]commission.BriefAttachmentClaimInput, 6))
		p = requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
		assert.Equal(t, "/attachments", p.Errors[0].Pointer)

		// Actual stored metadata tamper checks: mismatched magic bytes, mismatched MIME, 0 bytes, wrong size, over limit.
		resTamper := env.reserveOK(t, env.designerSlug, env.serviceSlug, map[string]any{
			"fileName": "tamper.png", "contentType": "image/png", "sizeBytes": len(pngBytes),
		})
		tamperClaim := commission.BriefAttachmentClaimInput{FileID: resTamper.Upload.FileID, ClaimToken: brief.ClaimProof(resTamper.ClaimToken)}
		var tamperKey string
		require.NoError(t, env.iso.Pool.QueryRow(t.Context(), `SELECT storage_key FROM public.file_uploads WHERE id = $1`, resTamper.Upload.FileID).Scan(&tamperKey))

		fakeSameLen := bytes.Repeat([]byte("X"), len(pngBytes))
		for _, tc := range []struct {
			name string
			ct   string
			data []byte
		}{
			{"wrong magic bytes", "image/png", fakeSameLen},
			{"wrong stored content type", "application/pdf", pngBytes},
			{"zero byte object", "image/png", []byte{}},
			{"one byte short", "image/png", pngBytes[:len(pngBytes)-1]},
			{"over 10MB stored object", "image/png", append(make([]byte, 0, 10_000_001), bytes.Repeat([]byte{'a'}, 10_000_001)...)},
		} {
			env.storage.PutObject(tamperKey, tc.ct, tc.data)
			_, err = env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{tamperClaim})
			p = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
			assert.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/0", Message: "Attachment claim is invalid."}}, p.Errors, tc.name)
		}
	})

	// Now atomically consume [claimA2, claimC] inside a transaction.
	prepared, err := env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{claimA2, claimC})
	require.NoError(t, err)
	tx, err := env.iso.Pool.Begin(t.Context())
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(t.Context()) }()
	claimed, err := env.store.ConsumeBriefClaims(t.Context(), tx, prepared)
	require.NoError(t, err)
	require.NoError(t, tx.Commit(t.Context()))

	require.Len(t, claimed, 2)
	assert.Equal(t, resA2.Upload.FileID, claimed[0].FileID)
	assert.Nil(t, claimed[0].FieldID)
	assert.Equal(t, int64(10_000_000), claimed[0].SizeBytes)
	assert.Equal(t, resC.Upload.FileID, claimed[1].FileID)
	require.NotNil(t, claimed[1].FieldID)
	assert.Equal(t, env.filesField1ID, *claimed[1].FieldID)
	assert.True(t, env.storage.HasObject(claimed[0].PrivateKey))
	assert.True(t, env.storage.HasObject(claimed[1].PrivateKey))

	// Spent claims are rejected with invalid_attachment_claim (never attachment_claim_expired, even after 30 minutes).
	_, err = env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{claimC})
	pErr = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
	assert.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/0", Message: "Attachment claim is invalid."}}, pErr.Errors)
	env.clock.Advance(2 * time.Hour)
	_, err = env.store.PrepareBriefClaims(t.Context(), scope, []commission.BriefAttachmentClaimInput{claimC})
	pErr = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
	assert.Equal(t, []brief.ProblemViolation{{Pointer: "/attachments/0", Message: "Attachment claim is invalid."}}, pErr.Errors)

	assertZeroIntakeSideEffects(t, env.iso)
}

func TestBriefUploadV2ClaimConcurrencyRaceAndRollbackSafety(t *testing.T) {
	t.Parallel()
	t0 := time.Date(2027, 1, 2, 10, 0, 0, 0, time.UTC)
	env := newBriefUploadV2Env(t, t0)
	pngBytes := makeValidPNG(t)
	webpBytes := makeValidWebP()

	t.Run("rollback preserves claim for a waiting consumer and cleans up unlinked private copy", func(t *testing.T) {
		res := env.reserveOK(t, env.designerSlug, env.serviceSlug, map[string]any{
			"fileName": "rollback.png", "contentType": "image/png", "sizeBytes": len(pngBytes),
		})
		putResp := env.executeSignedPUT(t, res, pngBytes)
		require.Equal(t, http.StatusOK, putResp.StatusCode)
		require.NoError(t, putResp.Body.Close())

		claim := []commission.BriefAttachmentClaimInput{{FileID: res.Upload.FileID, ClaimToken: brief.ClaimProof(res.ClaimToken)}}
		scope := commission.BriefClaimScope{WorkspaceID: env.workspaceID, ServiceID: env.serviceID, CommissionID: uuid.New(), FileFields: env.fileFields}

		prep1, err := env.store.PrepareBriefClaims(t.Context(), scope, claim)
		require.NoError(t, err)
		prep2, err := env.store.PrepareBriefClaims(t.Context(), scope, claim)
		require.NoError(t, err)

		tx1, err := env.iso.Pool.Begin(t.Context())
		require.NoError(t, err)
		defer func() { _ = tx1.Rollback(t.Context()) }()
		claimed1, err := env.store.ConsumeBriefClaims(t.Context(), tx1, prep1)
		require.NoError(t, err)
		require.Len(t, claimed1, 1)

		// Start Consumer 2 concurrently: it must block on the row lock held by tx1.
		type consumeOutcome struct {
			claimed []commission.ClaimedBriefAttachment
			err     error
		}
		done2 := make(chan consumeOutcome, 1)
		started2 := make(chan uint32, 1)
		go func() {
			defer close(started2)
			tx2, txErr := env.iso.Pool.Begin(t.Context())
			if txErr != nil {
				done2 <- consumeOutcome{err: txErr}
				return
			}
			defer func() { _ = tx2.Rollback(t.Context()) }()
			started2 <- tx2.Conn().PgConn().PID()
			c2, cErr := env.store.ConsumeBriefClaims(t.Context(), tx2, prep2)
			if cErr != nil {
				done2 <- consumeOutcome{err: cErr}
				return
			}
			if commitErr := tx2.Commit(t.Context()); commitErr != nil {
				done2 <- consumeOutcome{err: commitErr}
				return
			}
			done2 <- consumeOutcome{claimed: c2}
		}()

		pid2, started := <-started2
		require.True(t, started, "consumer 2 must begin a transaction")
		pid1 := tx1.Conn().PgConn().PID()
		require.EventuallyWithT(t, func(c *assert.CollectT) {
			var blocked bool
			err := env.iso.Pool.QueryRow(t.Context(), `
				SELECT $1::int = ANY(pg_blocking_pids($2::int))
			`, int64(pid1), int64(pid2)).Scan(&blocked)
			if assert.NoError(c, err) {
				assert.True(c, blocked, "consumer 2 must wait for consumer 1's transaction")
			}
		}, 5*time.Second, 10*time.Millisecond)

		require.NoError(t, tx1.Rollback(t.Context()))
		prep1.Cleanup(t.Context())

		out2 := <-done2
		require.NoError(t, out2.err)
		require.Len(t, out2.claimed, 1)
		assert.False(t, env.storage.HasObject(claimed1[0].PrivateKey), "rolled-back private copy must be cleaned up")
		assert.True(t, env.storage.HasObject(out2.claimed[0].PrivateKey), "committed consumer's private copy must persist")

		var status, storageKey string
		var tokenHash *string
		require.NoError(t, env.iso.Pool.QueryRow(t.Context(), `
			SELECT status, storage_key, claim_token_hash FROM public.file_uploads WHERE id = $1
		`, res.Upload.FileID).Scan(&status, &storageKey, &tokenHash))
		assert.Equal(t, "Claimed", status)
		assert.Equal(t, out2.claimed[0].PrivateKey, storageKey)
		assert.Nil(t, tokenHash)
	})

	t.Run("two concurrent consumers racing against the same two-file reservations commit at most once without deadlock", func(t *testing.T) {
		res1 := env.reserveOK(t, env.designerSlug, env.serviceSlug, map[string]any{
			"fileName": "race-1.png", "contentType": "image/png", "sizeBytes": len(pngBytes),
		})
		putResp := env.executeSignedPUT(t, res1, pngBytes)
		require.Equal(t, http.StatusOK, putResp.StatusCode)
		require.NoError(t, putResp.Body.Close())

		res2 := env.reserveOK(t, env.designerSlug, env.serviceSlug, map[string]any{
			"fieldId": env.filesField1ID.String(), "fileName": "race-2.webp", "contentType": "image/webp", "sizeBytes": len(webpBytes),
		})
		putResp = env.executeSignedPUT(t, res2, webpBytes)
		require.Equal(t, http.StatusOK, putResp.StatusCode)
		require.NoError(t, putResp.Body.Close())

		c1 := commission.BriefAttachmentClaimInput{FileID: res1.Upload.FileID, ClaimToken: brief.ClaimProof(res1.ClaimToken)}
		c2 := commission.BriefAttachmentClaimInput{FileID: res2.Upload.FileID, ClaimToken: brief.ClaimProof(res2.ClaimToken), FieldID: &env.filesField1ID}

		// Deliberately submit in opposite order ([c1, c2] vs [c2, c1]) to verify deadlock-free row locking.
		batches := [][]commission.BriefAttachmentClaimInput{
			{c1, c2},
			{c2, c1},
		}
		scope := commission.BriefClaimScope{
			WorkspaceID:  env.workspaceID,
			ServiceID:    env.serviceID,
			CommissionID: uuid.New(),
			FileFields:   env.fileFields,
		}

		type raceOutcome struct {
			claimed []commission.ClaimedBriefAttachment
			err     error
		}
		startGate := make(chan struct{})
		outcomes := make(chan raceOutcome, 2)
		var wg sync.WaitGroup

		for _, batch := range batches {
			wg.Add(1)
			go func(claims []commission.BriefAttachmentClaimInput) {
				defer wg.Done()
				<-startGate
				prep, err := env.store.PrepareBriefClaims(t.Context(), scope, claims)
				if err != nil {
					outcomes <- raceOutcome{err: err}
					return
				}
				committed := false
				defer func() {
					if !committed {
						prep.Cleanup(t.Context())
					}
				}()
				tx, err := env.iso.Pool.Begin(t.Context())
				if err != nil {
					outcomes <- raceOutcome{err: err}
					return
				}
				defer func() { _ = tx.Rollback(t.Context()) }()
				claimed, err := env.store.ConsumeBriefClaims(t.Context(), tx, prep)
				if err != nil {
					outcomes <- raceOutcome{err: err}
					return
				}
				if err := tx.Commit(t.Context()); err != nil {
					outcomes <- raceOutcome{err: err}
					return
				}
				committed = true
				outcomes <- raceOutcome{claimed: claimed}
			}(batch)
		}

		close(startGate)
		wg.Wait()
		close(outcomes)

		var wins []raceOutcome
		var losses []raceOutcome
		for o := range outcomes {
			if o.err == nil {
				wins = append(wins, o)
			} else {
				losses = append(losses, o)
			}
		}
		require.Len(t, wins, 1, "exactly one consumer must commit")
		require.Len(t, losses, 1, "competing consumer must fail")
		lossProb := requireBriefProblem(t, losses[0].err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		require.NotEmpty(t, lossProb.Errors)

		require.Len(t, wins[0].claimed, 2)
		for _, item := range wins[0].claimed {
			assert.True(t, env.storage.HasObject(item.PrivateKey))
			var status, key string
			var hash *string
			var claimedAt *time.Time
			require.NoError(t, env.iso.Pool.QueryRow(t.Context(), `
				SELECT status, storage_key, claim_token_hash, claimed_at FROM public.file_uploads WHERE id = $1
			`, item.FileID).Scan(&status, &key, &hash, &claimedAt))
			assert.Equal(t, "Claimed", status)
			assert.Equal(t, item.PrivateKey, key)
			assert.Nil(t, hash)
			require.NotNil(t, claimedAt)
		}

		assertZeroIntakeSideEffects(t, env.iso)
	})
}

func requireBriefProblem(t *testing.T, err error, status int, code string) *brief.ProblemError {
	t.Helper()
	require.Error(t, err)
	var pErr *brief.ProblemError
	require.True(t, errors.As(err, &pErr), "expected *brief.ProblemError, got %T: %v", err, err)
	require.Equal(t, status, pErr.Status)
	require.Equal(t, code, pErr.Code)
	return pErr
}
