package httpapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

const (
	passwordResetRequestPath = "/api/v2/auth/password-reset/request"
	passwordResetConfirmPath = "/api/v2/auth/password-reset/confirm"
)

func TestPasswordResetRequestReceiptsAndDispatch(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnvWithPasswordRegistration(t)
	createIntakeService(t, env, "recovery-studio")
	briefPath := "/designers/recovery-studio/services/poster/brief"

	// Verified password Account
	verifiedCreds := map[string]string{"email": "verified@example.org", "password": "verified password 123"}
	verifiedEntry, _ := postAccountEntry(t, env, accountRegisterPath, verifiedCreds, nil, http.StatusCreated)
	_, err := env.Pool.Exec(t.Context(), "UPDATE accounts SET email_verified = TRUE WHERE id = $1", verifiedEntry.Session["accountId"])
	require.NoError(t, err)

	// Eligible unverified password Account
	unverifiedCreds := map[string]string{"email": "unverified@example.org", "password": "unverified password 123"}
	_, _ = postAccountEntry(t, env, accountRegisterPath, unverifiedCreds, nil, http.StatusCreated)

	// Google-only Account (no password method)
	googleID := uuid.New()
	_, err = env.Pool.Exec(t.Context(), `INSERT INTO accounts (id, email, email_verified) VALUES ($1, 'google-only@example.org', TRUE)`, googleID)
	require.NoError(t, err)

	verifiedReceipt := postPasswordResetRequest(t, env, map[string]string{
		"email":    "  VERIFIED@EXAMPLE.ORG  ",
		"returnTo": briefPath,
	}, nil)
	unverifiedReceipt := postPasswordResetRequest(t, env, map[string]string{
		"email":    "unverified@example.org",
		"returnTo": "/workspace/inbox",
	}, nil)
	googleReceipt := postPasswordResetRequest(t, env, map[string]string{
		"email":    "google-only@example.org",
		"returnTo": briefPath,
	}, nil)
	unknownReceipt := postPasswordResetRequest(t, env, map[string]string{
		"email":    "unknown@example.org",
		"returnTo": briefPath,
	}, nil)

	assert.Equal(t, `{"accepted":true}`, verifiedReceipt)
	assert.Equal(t, verifiedReceipt, unverifiedReceipt)
	assert.Equal(t, verifiedReceipt, googleReceipt)
	assert.Equal(t, verifiedReceipt, unknownReceipt)

	verifiedToken := accountPasswordResetToken(t, env, "verified@example.org", 0, briefPath)
	unverifiedToken := accountPasswordResetToken(t, env, "unverified@example.org", 0, "/dashboard")
	assert.NotEqual(t, verifiedToken, unverifiedToken)
	assert.NotContains(t, verifiedReceipt, verifiedToken)
	assert.NotContains(t, unverifiedReceipt, unverifiedToken)

	// Confirm only eligible password Accounts received tokens and emails.
	assert.Len(t, env.Email.AccountPasswordResets(), 2)
	var resetTokenCount, accountCount, methodCount int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		SELECT
			(SELECT count(*) FROM account_email_tokens WHERE purpose = 'password_reset'),
			(SELECT count(*) FROM accounts),
			(SELECT count(*) FROM account_password_methods)
	`).Scan(&resetTokenCount, &accountCount, &methodCount))
	assert.Equal(t, 2, resetTokenCount)
	assert.Equal(t, 3, accountCount)
	assert.Equal(t, 2, methodCount)
}

func TestPasswordResetRequestValidationAndSecurity(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)

	for name, body := range map[string]any{
		"missing email":           map[string]any{},
		"invalid email":           map[string]any{"email": "not-an-email"},
		"unknown field":           map[string]any{"email": "client@example.org", "extra": true},
		"null returnTo":           map[string]any{"email": "client@example.org", "returnTo": nil},
		"empty returnTo":          map[string]any{"email": "client@example.org", "returnTo": ""},
		"oversized returnTo":      map[string]any{"email": "client@example.org", "returnTo": strings.Repeat("a", 513)},
		"oversized email":         map[string]any{"email": strings.Repeat("a", 245) + "@example.org"},
		"whitespace-padded > 254": map[string]any{"email": strings.Repeat(" ", 240) + "client@example.org"},
	} {
		t.Run(name, func(t *testing.T) {
			assertAccountEntryProblem(t, env, passwordResetRequestPath, body, nil, http.StatusBadRequest, "bad_request")
		})
	}

	t.Run("cross-origin rejected", func(t *testing.T) {
		assertCrossOriginForbidden(t, env, passwordResetRequestPath, `{"email":"client@example.org"}`)
	})
}

func assertCrossOriginForbidden(t *testing.T, env *testutil.TestEnv, path, rawBody string) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, env.Server.URL+path, strings.NewReader(rawBody))
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://other.example.org")
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	resp, err := env.Client.Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusForbidden, resp.StatusCode)
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Empty(t, resp.Header.Values("Set-Cookie"))
	assert.Equal(t, "cross_origin_forbidden", decodeProblem(t, resp).Code)
}

type failingResetEmailSender struct {
	*boundaries.StubEmailSender
}

func (s *failingResetEmailSender) SendAccountPasswordReset(ctx context.Context, msg boundaries.AccountPasswordResetEmail) error {
	_ = s.StubEmailSender.SendAccountPasswordReset(ctx, msg)
	return errors.New("provider error echoing " + msg.ResetURL)
}

type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func TestPasswordResetTokenNeverLogged(t *testing.T) {
	t.Parallel()
	iso := testutil.NewMigratedDB(t)
	var logBuf syncBuffer
	var emailPending sync.WaitGroup
	logger := slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	sender := &failingResetEmailSender{
		StubEmailSender: boundaries.NewStubEmailSender(),
	}
	router := httpapi.NewRouter(httpapi.Dependencies{
		DB:           iso.Pool,
		Email:        sender,
		AccountEmail: sender,
		EmailPending: &emailPending,
		WebBaseURL:   "https://web.test.local",
		Logger:       logger,

		EnablePasswordRegistrationForTests: true,
	})
	server := httptest.NewServer(router)
	t.Cleanup(func() {
		emailPending.Wait()
		server.Close()
	})

	registerResp := doJSONRequest(t, server.Client(), http.MethodPost, server.URL+accountRegisterPath, map[string]string{
		"email":    "secret-log@example.org",
		"password": "fixture password 123",
	})
	_ = registerResp.Body.Close()
	require.Equal(t, http.StatusCreated, registerResp.StatusCode)

	resetResp := doJSONRequest(t, server.Client(), http.MethodPost, server.URL+passwordResetRequestPath, map[string]string{
		"email": "secret-log@example.org",
	})
	_ = resetResp.Body.Close()
	require.Equal(t, http.StatusAccepted, resetResp.StatusCode)

	emailPending.Wait()

	msgs := sender.AccountPasswordResets()
	require.Len(t, msgs, 1)
	link, err := url.Parse(msgs[0].ResetURL)
	require.NoError(t, err)
	fragment, err := url.ParseQuery(link.Fragment)
	require.NoError(t, err)
	token := fragment.Get("token")
	require.NotEmpty(t, token)

	assert.NotContains(t, logBuf.String(), token)
	assert.NotContains(t, logBuf.String(), msgs[0].ResetURL)
}

func TestPasswordResetRequestRateLimit(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)

	for range 10 {
		resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+passwordResetRequestPath, map[string]string{
			"email": "unknown@example.org",
		})
		_ = resp.Body.Close()
		require.Equal(t, http.StatusAccepted, resp.StatusCode)
	}
	limited := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+passwordResetRequestPath, map[string]string{
		"email": "unknown@example.org",
	})
	defer func() { _ = limited.Body.Close() }()
	require.Equal(t, http.StatusTooManyRequests, limited.StatusCode)
	assert.Equal(t, "rate_limited", decodeProblem(t, limited).Code)
	assert.Equal(t, "no-store", limited.Header.Get("Cache-Control"))
	retryAfter, err := strconv.Atoi(limited.Header.Get("Retry-After"))
	require.NoError(t, err)
	assert.Positive(t, retryAfter)
}

func postPasswordResetRequest(t *testing.T, env *testutil.TestEnv, body any, cookie *http.Cookie) string {
	t.Helper()
	resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+passwordResetRequestPath, body, cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusAccepted, resp.StatusCode)
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Empty(t, resp.Header.Values("Set-Cookie"))
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	var normalized map[string]any
	require.NoError(t, json.Unmarshal(raw, &normalized))
	canonical, err := json.Marshal(normalized)
	require.NoError(t, err)
	return string(canonical)
}

func accountPasswordResetToken(t *testing.T, env *testutil.TestEnv, to string, occurrence int, returnTo string) string {
	t.Helper()
	var message boundaries.AccountPasswordResetEmail
	require.Eventually(t, func() bool {
		seen := 0
		for _, candidate := range env.Email.AccountPasswordResets() {
			if candidate.To != to {
				continue
			}
			if seen == occurrence {
				message = candidate
				return true
			}
			seen++
		}
		return false
	}, time.Second, 5*time.Millisecond, "waiting for controlled password reset mail delivery to %s", to)
	assert.Equal(t, to, message.To)
	assert.WithinDuration(t, time.Now().Add(30*time.Minute), message.ExpiresAt, time.Minute)
	link, err := url.Parse(message.ResetURL)
	require.NoError(t, err)
	assert.Equal(t, "https", link.Scheme)
	assert.Equal(t, "web.test.local", link.Host)
	assert.Equal(t, "/auth/password-reset", link.Path)
	assert.Empty(t, link.RawQuery)
	fragment, err := url.ParseQuery(link.Fragment)
	require.NoError(t, err)
	require.NotEmpty(t, fragment.Get("token"))
	assert.Equal(t, returnTo, fragment.Get("returnTo"))
	assert.Len(t, fragment, 2)
	return fragment.Get("token")
}

func TestPasswordResetConfirmAndFreshSignIn(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnvWithPasswordRegistration(t)
	server := httptest.NewTLSServer(env.Server.Config.Handler)
	t.Cleanup(server.Close)
	briefWorkspaceID, briefServiceID, _ := createIntakeService(t, env, "recovery-brief-studio")
	briefPath := "/designers/recovery-brief-studio/services/poster/brief"

	// Pre-existing valid Brief attachment claim reserved prior to recovery; recovery must not consume or replace it.
	claimUploadID := uuid.New()
	claimHash := auth.HashToken("pre-existing-brief-claim-token")
	claimExpires := time.Now().Add(30 * time.Minute).UTC().Truncate(time.Microsecond)
	_, err := env.Pool.Exec(t.Context(), `
		INSERT INTO file_uploads (
			id, workspace_id, scope, service_id, file_name, content_type, size_bytes,
			storage_key, status, claim_token_hash, claim_expires_at
		)
		VALUES ($1, $2, 'brief_attachment', $3, 'reference.png', 'image/png', 1024,
			'staging/recovery-test/reference.png', 'Pending', $4, $5)
	`, claimUploadID, briefWorkspaceID, briefServiceID, claimHash, claimExpires)
	require.NoError(t, err)

	// 1) Unverified password Account with two live sessions and a pending email verification token.
	unverifiedOldPass := "unverified old pass 12"
	unverifiedNewPass := "unverified new pass 34"
	unverifiedEntry, sessionA := postAccountEntry(t, env, accountRegisterPath, map[string]string{
		"email":    "reserved@example.org",
		"password": unverifiedOldPass,
	}, nil, http.StatusCreated)
	unverifiedAccountID, err := uuid.Parse(unverifiedEntry.Session["accountId"].(string))
	require.NoError(t, err)
	_, sessionB := postAccountEntry(t, env, accountPasswordPath, map[string]string{
		"email": "reserved@example.org", "password": unverifiedOldPass,
	}, nil, http.StatusOK)
	browserA := newAccountBrowser(t, server, sessionA)
	browserB := newAccountBrowser(t, server, sessionB)
	mailboxBrowser := newAccountBrowser(t, server, nil)

	// Unrelated Account whose session must stay active after recovery of reserved@example.org.
	unrelatedEntry, unrelatedSession := postAccountEntry(t, env, accountRegisterPath, map[string]string{
		"email":    "unrelated@example.org",
		"password": "unrelated password 12",
	}, nil, http.StatusCreated)
	unrelatedAccountID := unrelatedEntry.Session["accountId"].(string)

	// Issue two pending password reset tokens for the unverified Account.
	postPasswordResetRequest(t, env, map[string]string{"email": "reserved@example.org", "returnTo": briefPath}, nil)
	postPasswordResetRequest(t, env, map[string]string{"email": "reserved@example.org", "returnTo": briefPath}, nil)
	firstResetToken := accountPasswordResetToken(t, env, "reserved@example.org", 0, briefPath)
	secondResetToken := accountPasswordResetToken(t, env, "reserved@example.org", 1, briefPath)
	assert.NotEqual(t, firstResetToken, secondResetToken)

	// The mailbox owner can redeem the reset without a session for the reserved Account.
	reset := doJSONRequest(t, mailboxBrowser, http.MethodPost, server.URL+passwordResetConfirmPath, map[string]string{
		"token":       secondResetToken,
		"newPassword": unverifiedNewPass,
		"returnTo":    briefPath,
	})
	assertPasswordResetResult(t, reset, entryReturn{Path: briefPath})

	// Both sessions for the recovered Account fail; unrelated Account's session still succeeds.
	assertAccountBrowserSession(t, server, browserA, http.StatusUnauthorized, false)
	assertAccountBrowserSession(t, server, browserB, http.StatusUnauthorized, false)
	assertAccountBrowserSession(t, server, mailboxBrowser, http.StatusUnauthorized, false)
	assertAccountSession(t, env, accountSessionPath, unrelatedSession, `{"accountId":"`+unrelatedAccountID+`","emailVerified":false}`)

	// Replaying the consumed token and attempting the other pending token both fail cleanly.
	assertAccountEntryProblem(t, env, passwordResetConfirmPath, map[string]string{
		"token":       secondResetToken,
		"newPassword": "another valid pass 56",
	}, nil, http.StatusUnprocessableEntity, "invalid_password_reset_token")
	assertAccountEntryProblem(t, env, passwordResetConfirmPath, map[string]string{
		"token":       firstResetToken,
		"newPassword": "another valid pass 56",
	}, nil, http.StatusUnprocessableEntity, "invalid_password_reset_token")

	// Old password fails; fresh sign-in with new password reaches the original Account and keeps emailVerified=false.
	assertAccountEntryProblem(t, env, accountPasswordPath, map[string]string{
		"email":    "reserved@example.org",
		"password": unverifiedOldPass,
	}, nil, http.StatusUnauthorized, "invalid_credentials")
	signIn := doJSONRequest(t, mailboxBrowser, http.MethodPost, server.URL+accountPasswordPath, map[string]string{
		"email":    "reserved@example.org",
		"password": unverifiedNewPass,
		"returnTo": briefPath,
	})
	signedIn, _ := assertAccountEntryResponse(t, signIn, http.StatusOK)
	assert.Equal(t, map[string]any{"accountId": unverifiedAccountID.String(), "emailVerified": false}, signedIn.Session)
	assert.Equal(t, entryReturn{Path: briefPath}, signedIn.Return)
	assertAccountBrowserSession(t, server, mailboxBrowser, http.StatusOK, false)

	// Email verification token issued at registration was not invalidated by password reset.
	var unconsumedVerification int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		SELECT count(*) FROM account_email_tokens
		WHERE account_id = $1 AND purpose = 'email_verification' AND consumed_at IS NULL
	`, unverifiedAccountID).Scan(&unconsumedVerification))
	assert.Equal(t, 1, unconsumedVerification)

	// 2) Verified Designer Account with Workspace keeps verified state and Workspace on fresh sign-in.
	verifiedOldPass := "verified old pass 123"
	verifiedNewPass := "verified new pass 456"
	verifiedEntry, verifiedSession1 := postAccountEntry(t, env, accountRegisterPath, map[string]string{
		"email":    "designer-recovery@example.org",
		"password": verifiedOldPass,
	}, nil, http.StatusCreated)
	verifiedAccountID, err := uuid.Parse(verifiedEntry.Session["accountId"].(string))
	require.NoError(t, err)
	workspaceID := uuid.New()
	_, err = env.Pool.Exec(t.Context(), "UPDATE accounts SET email_verified = TRUE WHERE id = $1", verifiedAccountID)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), "INSERT INTO account_workspaces (id, account_id) VALUES ($1, $2)", workspaceID, verifiedAccountID)
	require.NoError(t, err)
	verifiedSession2 := seedAccountSession(t, env, verifiedAccountID, time.Now().Add(time.Hour), nil)

	postPasswordResetRequest(t, env, map[string]string{"email": "designer-recovery@example.org"}, nil)
	verifiedResetToken := accountPasswordResetToken(t, env, "designer-recovery@example.org", 0, "/dashboard")
	assertPasswordResetConfirm(t, env, map[string]string{
		"token":       verifiedResetToken,
		"newPassword": verifiedNewPass,
	}, verifiedSession1, entryReturn{Path: "/dashboard", Fallback: true})

	assertAccountSessionProblem(t, env, accountSessionPath, verifiedSession1, http.StatusUnauthorized, "unauthorized")
	assertAccountSessionProblem(t, env, accountSessionPath, verifiedSession2, http.StatusUnauthorized, "unauthorized")
	assertAccountEntryProblem(t, env, accountPasswordPath, map[string]string{
		"email":    "designer-recovery@example.org",
		"password": verifiedOldPass,
	}, nil, http.StatusUnauthorized, "invalid_credentials")
	verifiedSignedIn, _ := postAccountEntry(t, env, accountPasswordPath, map[string]string{
		"email":    "designer-recovery@example.org",
		"password": verifiedNewPass,
	}, nil, http.StatusOK)
	assert.Equal(t, map[string]any{
		"accountId":     verifiedAccountID.String(),
		"emailVerified": true,
		"workspaceId":   workspaceID.String(),
	}, verifiedSignedIn.Session)

	// Confirm recovery created no duplicate Accounts, submitted no Brief, and preserved the pre-existing attachment claim.
	var accounts, commissions, briefs, requests, runs, uploads int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		SELECT
			(SELECT count(*) FROM accounts),
			(SELECT count(*) FROM commissions),
			(SELECT count(*) FROM briefs),
			(SELECT count(*) FROM requests),
			(SELECT count(*) FROM agent_runs),
			(SELECT count(*) FROM file_uploads)
	`).Scan(&accounts, &commissions, &briefs, &requests, &runs, &uploads))
	assert.Equal(t, 3, accounts)
	assert.Equal(t, [4]int{}, [4]int{commissions, briefs, requests, runs})
	assert.Equal(t, 1, uploads)

	var claimStatus, gotClaimHash string
	var gotClaimExpires time.Time
	var claimedAt *time.Time
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		SELECT status, claim_token_hash, claim_expires_at, claimed_at
		FROM file_uploads
		WHERE id = $1
	`, claimUploadID).Scan(&claimStatus, &gotClaimHash, &gotClaimExpires, &claimedAt))
	assert.Equal(t, "Pending", claimStatus)
	assert.Equal(t, claimHash, gotClaimHash)
	assert.WithinDuration(t, claimExpires, gotClaimExpires, time.Millisecond)
	assert.Nil(t, claimedAt)
}

func TestPasswordResetConfirmRejectsInvalidTokensAndWeakPasswords(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnvWithPasswordRegistration(t)

	oldPass := "original password 123"
	entry, cookie := postAccountEntry(t, env, accountRegisterPath, map[string]string{
		"email":    "policy@example.org",
		"password": oldPass,
	}, nil, http.StatusCreated)
	accountID, err := uuid.Parse(entry.Session["accountId"].(string))
	require.NoError(t, err)

	now := time.Now()
	validToken := seedAccountEmailToken(t, env, accountID, "password_reset", now.Add(30*time.Minute))
	expiredToken := seedAccountEmailToken(t, env, accountID, "password_reset", now.Add(-time.Second))
	wrongPurposeToken := seedAccountEmailToken(t, env, accountID, "email_verification", now.Add(time.Hour))

	t.Run("cross-origin rejected", func(t *testing.T) {
		assertCrossOriginForbidden(t, env, passwordResetConfirmPath, `{"token":"x","newPassword":"valid password 123"}`)
	})

	for name, body := range map[string]any{
		"missing token":       map[string]any{"newPassword": "valid password 123"},
		"empty token":         map[string]any{"token": "", "newPassword": "valid password 123"},
		"oversized token":     map[string]any{"token": strings.Repeat("a", 513), "newPassword": "valid password 123"},
		"missing newPassword": map[string]any{"token": validToken},
		"null newPassword":    map[string]any{"token": validToken, "newPassword": nil},
		"unknown signIn":      map[string]any{"token": validToken, "newPassword": "valid password 123", "signIn": true},
		"null returnTo":       map[string]any{"token": validToken, "newPassword": "valid password 123", "returnTo": nil},
		"empty returnTo":      map[string]any{"token": validToken, "newPassword": "valid password 123", "returnTo": ""},
		"oversized returnTo":  map[string]any{"token": validToken, "newPassword": "valid password 123", "returnTo": strings.Repeat("a", 513)},
	} {
		t.Run("bad request/"+name, func(t *testing.T) {
			assertAccountEntryProblem(t, env, passwordResetConfirmPath, body, cookie, http.StatusBadRequest, "bad_request")
		})
	}

	for name, weak := range map[string]string{
		"empty":                             "",
		"11 characters":                     strings.Repeat("x", 11),
		"129 characters":                    strings.Repeat("x", 129),
		"space only":                        strings.Repeat("\u00a0", 12),
		"control character":                 "visible\u0085password",
		"visible only after line separator": "    \u2028password",
	} {
		t.Run("weak password/"+name, func(t *testing.T) {
			problem := assertAccountEntryProblem(t, env, passwordResetConfirmPath, map[string]string{
				"token":       validToken,
				"newPassword": weak,
			}, cookie, http.StatusUnprocessableEntity, "invalid_password")
			require.Len(t, problem.Errors, 1)
			assert.Equal(t, "/newPassword", problem.Errors[0].Pointer)
		})
	}

	for _, tc := range []struct {
		name  string
		token string
		code  string
	}{
		{name: "expired 30-minute token", token: expiredToken, code: "password_reset_token_expired"},
		{name: "wrong purpose token", token: wrongPurposeToken, code: "invalid_password_reset_token"},
		{name: "unknown token", token: "unknown-reset-fixture", code: "invalid_password_reset_token"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assertAccountEntryProblem(t, env, passwordResetConfirmPath, map[string]string{
				"token":       tc.token,
				"newPassword": "valid replacement pass",
			}, cookie, http.StatusUnprocessableEntity, tc.code)
		})
	}

	// None of the rejected attempts mutated the session, password, or tokens.
	assertAccountSession(t, env, accountSessionPath, cookie, `{"accountId":"`+accountID.String()+`","emailVerified":false}`)
	var consumed int
	require.NoError(t, env.Pool.QueryRow(t.Context(), "SELECT count(*) FROM account_email_tokens WHERE consumed_at IS NOT NULL").Scan(&consumed))
	assert.Zero(t, consumed)

	// Because rejected passwords leave the token usable, confirming with a valid 128-rune password succeeds.
	maxPass := strings.Repeat("é", 128)
	assertPasswordResetConfirm(t, env, map[string]string{
		"token":       validToken,
		"newPassword": maxPass,
	}, cookie, entryReturn{Path: "/dashboard", Fallback: true})

	// Fresh sign-in with the 128-rune password works.
	signedIn, _ := postAccountEntry(t, env, accountPasswordPath, map[string]string{
		"email":    "policy@example.org",
		"password": maxPass,
	}, nil, http.StatusOK)
	assert.Equal(t, accountID.String(), signedIn.Session["accountId"])
}

func assertPasswordResetConfirm(t *testing.T, env *testutil.TestEnv, body any, cookie *http.Cookie, destination entryReturn) {
	t.Helper()
	assertPasswordResetResult(t, doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+passwordResetConfirmPath, body, cookie), destination)
}

func assertPasswordResetResult(t *testing.T, resp *http.Response, destination entryReturn) {
	t.Helper()
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))

	setCookies := resp.Header.Values("Set-Cookie")
	require.Len(t, setCookies, 1)
	assert.Contains(t, setCookies[0], "Max-Age=0")
	cleared := findCookie(resp.Cookies(), "account_session")
	require.NotNil(t, cleared)
	assert.Empty(t, cleared.Value)
	assert.Equal(t, -1, cleared.MaxAge)
	assert.Equal(t, "/api/v2", cleared.Path)
	assert.True(t, cleared.HttpOnly)
	assert.True(t, cleared.Secure)
	assert.Equal(t, http.SameSiteLaxMode, cleared.SameSite)
	assert.Empty(t, cleared.Domain)

	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	want, err := json.Marshal(map[string]any{
		"passwordReset":   true,
		"sessionsRevoked": true,
		"signInRequired":  true,
		"returnTo":        destination,
	})
	require.NoError(t, err)
	assert.JSONEq(t, string(want), string(raw))
}

func TestPasswordResetConfirmRace(t *testing.T) {
	t.Parallel()

	type raceOutcome struct {
		password  string
		status    int
		code      string
		setCookie []string
	}

	runRace := func(t *testing.T, twoDistinctTokens bool) {
		t.Helper()
		env := testutil.NewTestEnvWithPasswordRegistration(t)
		oldPass := "race original pass 12"
		entry, session1 := postAccountEntry(t, env, accountRegisterPath, map[string]string{
			"email":    "race@example.org",
			"password": oldPass,
		}, nil, http.StatusCreated)
		accountID, err := uuid.Parse(entry.Session["accountId"].(string))
		require.NoError(t, err)
		session2 := seedAccountSession(t, env, accountID, time.Now().Add(time.Hour), nil)

		token1 := seedAccountEmailToken(t, env, accountID, "password_reset", time.Now().Add(30*time.Minute))
		token2 := token1
		if twoDistinctTokens {
			token2 = seedAccountEmailToken(t, env, accountID, "password_reset", time.Now().Add(30*time.Minute))
		}
		extraPending := seedAccountEmailToken(t, env, accountID, "password_reset", time.Now().Add(30*time.Minute))

		contenders := []struct {
			token    string
			password string
		}{
			{token: token1, password: "winner password alpha"},
			{token: token2, password: "winner password bravo"},
		}

		start := make(chan struct{})
		results := make(chan raceOutcome, len(contenders))
		for _, c := range contenders {
			go func(tok, pass string) {
				<-start
				payload, marshalErr := json.Marshal(map[string]string{
					"token":       tok,
					"newPassword": pass,
				})
				if marshalErr != nil {
					results <- raceOutcome{password: pass}
					return
				}
				req, reqErr := http.NewRequestWithContext(t.Context(), http.MethodPost, env.Server.URL+passwordResetConfirmPath, bytes.NewReader(payload))
				if reqErr != nil {
					results <- raceOutcome{password: pass}
					return
				}
				req.Header.Set("Content-Type", "application/json")
				resp, doErr := env.Client.Do(req)
				if doErr != nil {
					results <- raceOutcome{password: pass}
					return
				}
				defer func() { _ = resp.Body.Close() }()
				out := raceOutcome{
					password:  pass,
					status:    resp.StatusCode,
					setCookie: resp.Header.Values("Set-Cookie"),
				}
				if resp.StatusCode != http.StatusOK {
					var prob problemResponse
					_ = json.NewDecoder(resp.Body).Decode(&prob)
					out.code = prob.Code
				}
				results <- out
			}(c.token, c.password)
		}
		close(start)

		first, second := <-results, <-results
		outcomes := []raceOutcome{first, second}
		var winner, loser raceOutcome
		var okCount, errCount int
		for _, o := range outcomes {
			switch o.status {
			case http.StatusOK:
				okCount++
				winner = o
			case http.StatusUnprocessableEntity:
				errCount++
				loser = o
			}
		}
		require.Equal(t, 1, okCount, "exactly one confirmation must succeed; got %+v", outcomes)
		require.Equal(t, 1, errCount, "competing confirmation must fail with 422; got %+v", outcomes)
		assert.Equal(t, "invalid_password_reset_token", loser.code)
		assert.Empty(t, loser.setCookie)
		require.Len(t, winner.setCookie, 1)
		assert.Contains(t, winner.setCookie[0], "Max-Age=0")

		// Every session for the Account is revoked, and all pending reset tokens are invalidated.
		assertAccountSessionProblem(t, env, accountSessionPath, session1, http.StatusUnauthorized, "unauthorized")
		assertAccountSessionProblem(t, env, accountSessionPath, session2, http.StatusUnauthorized, "unauthorized")
		assertAccountEntryProblem(t, env, passwordResetConfirmPath, map[string]string{
			"token":       extraPending,
			"newPassword": "unused replacement 12",
		}, nil, http.StatusUnprocessableEntity, "invalid_password_reset_token")

		var unconsumed int
		require.NoError(t, env.Pool.QueryRow(t.Context(), `
			SELECT count(*) FROM account_email_tokens
			WHERE account_id = $1 AND purpose = 'password_reset' AND consumed_at IS NULL
		`, accountID).Scan(&unconsumed))
		assert.Zero(t, unconsumed)

		// Old password and losing password fail; winning password signs into the original unverified Account.
		assertAccountEntryProblem(t, env, accountPasswordPath, map[string]string{
			"email":    "race@example.org",
			"password": oldPass,
		}, nil, http.StatusUnauthorized, "invalid_credentials")
		assertAccountEntryProblem(t, env, accountPasswordPath, map[string]string{
			"email":    "race@example.org",
			"password": loser.password,
		}, nil, http.StatusUnauthorized, "invalid_credentials")
		signedIn, _ := postAccountEntry(t, env, accountPasswordPath, map[string]string{
			"email":    "race@example.org",
			"password": winner.password,
		}, nil, http.StatusOK)
		assert.Equal(t, map[string]any{"accountId": accountID.String(), "emailVerified": false}, signedIn.Session)
	}

	t.Run("same token", func(t *testing.T) {
		t.Parallel()
		runRace(t, false)
	})
	t.Run("two distinct pending tokens", func(t *testing.T) {
		t.Parallel()
		runRace(t, true)
	})
}

func TestPasswordResetAllowsOnlyContractedNonPrivateReturnDestinations(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnvWithPasswordRegistration(t)
	workspace, service, _ := createIntakeService(t, env, "public-studio")
	archivedService := uuid.New()
	_, err := env.Pool.Exec(t.Context(), `
		INSERT INTO services (
			id, workspace_id, slug, title, description, intake_open, base_price,
			estimated_turnaround_days, commercial_usage_fee_type, commercial_usage_fee_amount,
			policy_source, archived_at
		)
		VALUES ($1, $2, 'archived-poster', 'Archived Poster', 'Archived', TRUE, 100000, 3, 'fixed', 0, 'workspaceDefault', now())
	`, archivedService, workspace)
	require.NoError(t, err)

	entry, cookie := postAccountEntry(t, env, accountRegisterPath, map[string]string{
		"email":    "return-check@example.org",
		"password": "initial password 123",
	}, nil, http.StatusCreated)
	accountID, err := uuid.Parse(entry.Session["accountId"].(string))
	require.NoError(t, err)

	ownedCommission, asClientCommission, ownedProposal, ownedAgreement, ownedProject := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	otherWorkspace, otherService, _ := createIntakeService(t, env, "other-studio")
	_, err = env.Pool.Exec(t.Context(), "INSERT INTO account_workspaces (id, account_id) VALUES ($1, $2)", workspace, accountID)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, client_account_id)
		VALUES ($1, $3, $4, 'Poster', NULL), ($2, $5, $6, 'Poster', $7)
	`, ownedCommission, asClientCommission, workspace, service, otherWorkspace, otherService, accountID)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO proposal_versions (id, commission_id, version, status, terms, expires_at)
		VALUES ($1, $2, 1, 'Accepted', '{}'::jsonb, now() + interval '72 hours')
	`, ownedProposal, ownedCommission)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO agreements (id, commission_id, proposal_version_id, terms)
		VALUES ($1, $2, $3, '{}'::jsonb)
	`, ownedAgreement, ownedCommission, ownedProposal)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO projects (id, commission_id, workspace_id, agreement_id, status, current_terms)
		VALUES ($1, $2, $3, $4, 'To Do', '{}'::jsonb)
	`, ownedProject, ownedCommission, workspace, ownedAgreement)
	require.NoError(t, err)

	cases := []struct {
		name  string
		path  string
		allow bool
	}{
		{name: "dashboard", path: "/dashboard", allow: true},
		{name: "public designer profile", path: "/designers/public-studio", allow: true},
		{name: "public service", path: "/designers/public-studio/services/poster", allow: true},
		{name: "public brief", path: "/designers/public-studio/services/poster/brief", allow: true},
		{name: "missing designer", path: "/designers/missing/services/poster/brief"},
		{name: "archived service brief", path: "/designers/public-studio/services/archived-poster/brief"},
		{name: "private workspace root", path: "/workspace"},
		{name: "private workspace inbox", path: "/workspace/inbox"},
		{name: "private workspace inbox item", path: "/workspace/inbox/" + ownedCommission.String()},
		{name: "private workspace project", path: "/workspace/projects/" + ownedProject.String()},
		{name: "private workspace services", path: "/workspace/services"},
		{name: "private workspace settings", path: "/workspace/settings"},
		{name: "private commission as designer", path: "/commissions/" + ownedCommission.String()},
		{name: "private commission as client", path: "/commissions/" + asClientCommission.String()},
		{name: "external URL", path: "https://external.example.org/dashboard"},
		{name: "protocol-relative URL", path: "//external.example.org/dashboard"},
		{name: "backslash URL", path: `/\external.example.org/dashboard`},
		{name: "query parameter on dashboard", path: "/dashboard?next=https://external.example.org"},
		{name: "query parameter on brief", path: "/designers/public-studio/services/poster/brief?claim=secret"},
		{name: "percent-encoded brief", path: "/designers/public-studio/services/poster/%62rief"},
		{name: "fragment on brief", path: "/designers/public-studio/services/poster/brief#frag"},
	}

	// Verify both request (emailed link fragment) and confirm (JSON returnTo) enforce non-private routes.
	emailIdx := 0
	for _, tc := range cases {
		t.Run("confirm/"+tc.name, func(t *testing.T) {
			token := seedAccountEmailToken(t, env, accountID, "password_reset", time.Now().Add(30*time.Minute))
			want := entryReturn{Path: "/dashboard", Fallback: true}
			if tc.allow {
				want = entryReturn{Path: tc.path}
			}
			// Present the live cookie (before first confirm revokes it) to verify private routes are still rejected.
			assertPasswordResetConfirm(t, env, map[string]string{
				"token":       token,
				"newPassword": "replacement pass 1234",
				"returnTo":    tc.path,
			}, cookie, want)
		})
	}

	for _, tc := range []struct {
		name     string
		path     string
		wantLink string
	}{
		{name: "public brief", path: "/designers/public-studio/services/poster/brief", wantLink: "/designers/public-studio/services/poster/brief"},
		{name: "private workspace", path: "/workspace/inbox", wantLink: "/dashboard"},
		{name: "private commission", path: "/commissions/" + ownedCommission.String(), wantLink: "/dashboard"},
		{name: "external with token", path: "https://external.example.org/brief?claim=secret", wantLink: "/dashboard"},
	} {
		t.Run("request/"+tc.name, func(t *testing.T) {
			postPasswordResetRequest(t, env, map[string]string{
				"email":    "return-check@example.org",
				"returnTo": tc.path,
			}, nil)
			_ = accountPasswordResetToken(t, env, "return-check@example.org", emailIdx, tc.wantLink)
			emailIdx++
		})
	}
}

func TestPasswordResetRequestEmailUnavailable(t *testing.T) {
	t.Parallel()
	iso := testutil.NewMigratedDB(t)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	// Router without AccountEmail configured (e.g., logEmailSender or unconfigured mail) must fail closed with 503.
	noMailRouter := httpapi.NewRouter(httpapi.Dependencies{
		DB:         iso.Pool,
		WebBaseURL: "https://web.test.local",
		Logger:     logger,
	})
	noMailServer := httptest.NewServer(noMailRouter)
	t.Cleanup(noMailServer.Close)

	resp := doJSONRequest(t, noMailServer.Client(), http.MethodPost, noMailServer.URL+passwordResetRequestPath, map[string]string{
		"email": "any@example.org",
	})
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusServiceUnavailable, resp.StatusCode)
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Empty(t, resp.Header.Values("Set-Cookie"))
	assert.Equal(t, "email_unavailable", decodeProblem(t, resp).Code)
}

func TestPasswordResetConfirmRateLimit(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)

	for range 30 {
		r := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+passwordResetConfirmPath, map[string]string{
			"token":       "unknown-rate-limit-token",
			"newPassword": "valid password 12345",
		})
		_ = r.Body.Close()
		require.Equal(t, http.StatusUnprocessableEntity, r.StatusCode)
	}
	limited := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+passwordResetConfirmPath, map[string]string{
		"token":       "unknown-rate-limit-token",
		"newPassword": "valid password 12345",
	})
	defer func() { _ = limited.Body.Close() }()
	require.Equal(t, http.StatusTooManyRequests, limited.StatusCode)
	assert.Equal(t, "rate_limited", decodeProblem(t, limited).Code)
	assert.Equal(t, "no-store", limited.Header.Get("Cache-Control"))
	assert.Empty(t, limited.Header.Values("Set-Cookie"))
	retryAfter, err := strconv.Atoi(limited.Header.Get("Retry-After"))
	require.NoError(t, err)
	assert.Positive(t, retryAfter)
}

func TestPasswordResetEligibleFailureReturnsGenericReceipt(t *testing.T) {
	t.Parallel()
	iso := testutil.NewMigratedDB(t)
	var logBuf syncBuffer
	var emailPending sync.WaitGroup
	logger := slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	sender := boundaries.NewStubEmailSender()
	router := httpapi.NewRouter(httpapi.Dependencies{
		DB:           iso.Pool,
		Email:        sender,
		AccountEmail: sender,
		EmailPending: &emailPending,
		WebBaseURL:   "https://web.test.local",
		Logger:       logger,

		EnablePasswordRegistrationForTests: true,
	})
	server := httptest.NewServer(router)
	t.Cleanup(func() {
		emailPending.Wait()
		server.Close()
	})

	regResp := doJSONRequest(t, server.Client(), http.MethodPost, server.URL+accountRegisterPath, map[string]string{
		"email":    "eligible-failure@example.org",
		"password": "fixture password 123",
	})
	_ = regResp.Body.Close()
	require.Equal(t, http.StatusCreated, regResp.StatusCode)
	emailPending.Wait()

	// Force an eligible-only database write failure when inserting a password_reset token.
	_, err := iso.Pool.Exec(t.Context(), `
		CREATE FUNCTION fail_password_reset_insert() RETURNS trigger AS $$
		BEGIN
			IF NEW.purpose = 'password_reset' THEN
				RAISE EXCEPTION 'simulated token insert failure';
			END IF;
			RETURN NEW;
		END;
		$$ LANGUAGE plpgsql;
		CREATE TRIGGER fail_password_reset_insert_trg
		BEFORE INSERT ON account_email_tokens
		FOR EACH ROW EXECUTE FUNCTION fail_password_reset_insert();
	`)
	require.NoError(t, err)

	postReset := func(email string) (int, string, string, []string) {
		resp := doJSONRequest(t, server.Client(), http.MethodPost, server.URL+passwordResetRequestPath, map[string]string{"email": email})
		defer func() { _ = resp.Body.Close() }()
		raw, readErr := io.ReadAll(resp.Body)
		require.NoError(t, readErr)
		return resp.StatusCode, strings.TrimSpace(string(raw)), resp.Header.Get("Cache-Control"), resp.Header.Values("Set-Cookie")
	}

	eligibleStatus, eligibleBody, eligibleCC, eligibleCookies := postReset("eligible-failure@example.org")
	unknownStatus, unknownBody, unknownCC, unknownCookies := postReset("unknown-failure@example.org")

	assert.Equal(t, http.StatusAccepted, eligibleStatus)
	assert.Equal(t, `{"accepted":true}`, eligibleBody)
	assert.Equal(t, "no-store", eligibleCC)
	assert.Empty(t, eligibleCookies)
	assert.Equal(t, unknownStatus, eligibleStatus)
	assert.Equal(t, unknownBody, eligibleBody)
	assert.Equal(t, unknownCC, eligibleCC)
	assert.Equal(t, unknownCookies, eligibleCookies)
	assert.Empty(t, sender.AccountPasswordResets())
	assert.Contains(t, logBuf.String(), "requesting Account password reset")

	// Malformed email still returns 400 bad_request.
	badResp := doJSONRequest(t, server.Client(), http.MethodPost, server.URL+passwordResetRequestPath, map[string]string{"email": "not-an-email"})
	defer func() { _ = badResp.Body.Close() }()
	require.Equal(t, http.StatusBadRequest, badResp.StatusCode)
	assert.Equal(t, "bad_request", decodeProblem(t, badResp).Code)
}

type blockingAccountEmailSender struct {
	*boundaries.StubEmailSender

	mu                  sync.Mutex
	blockVerification   bool
	blockPasswordReset  bool
	verificationStarted chan struct{}
	verificationRelease chan struct{}
	resetStarted        chan struct{}
	resetRelease        chan struct{}
}

func (s *blockingAccountEmailSender) SendAccountVerification(ctx context.Context, msg boundaries.AccountVerificationEmail) error {
	s.mu.Lock()
	block := s.blockVerification
	started := s.verificationStarted
	release := s.verificationRelease
	s.mu.Unlock()
	if block {
		started <- struct{}{}
		select {
		case <-release:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return s.StubEmailSender.SendAccountVerification(ctx, msg)
}

func (s *blockingAccountEmailSender) SendAccountPasswordReset(ctx context.Context, msg boundaries.AccountPasswordResetEmail) error {
	s.mu.Lock()
	block := s.blockPasswordReset
	started := s.resetStarted
	release := s.resetRelease
	s.mu.Unlock()
	if block {
		started <- struct{}{}
		select {
		case <-release:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return s.StubEmailSender.SendAccountPasswordReset(ctx, msg)
}

func TestPasswordResetIsolatesVerificationResendCapacity(t *testing.T) {
	t.Parallel()
	iso := testutil.NewMigratedDB(t)
	var emailPending sync.WaitGroup
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	sender := &blockingAccountEmailSender{
		StubEmailSender:     boundaries.NewStubEmailSender(),
		verificationStarted: make(chan struct{}, 32),
		verificationRelease: make(chan struct{}),
		resetStarted:        make(chan struct{}, 32),
		resetRelease:        make(chan struct{}),
	}
	router := httpapi.NewRouter(httpapi.Dependencies{
		DB:           iso.Pool,
		Email:        sender,
		AccountEmail: sender,
		EmailPending: &emailPending,
		WebBaseURL:   "https://web.test.local",
		Logger:       logger,
		TrustedProxies: []netip.Prefix{
			netip.MustParsePrefix("127.0.0.1/32"),
			netip.MustParsePrefix("::1/128"),
		},

		EnablePasswordRegistrationForTests: true,
	})
	server := httptest.NewServer(router)
	var releaseOnce sync.Once
	releaseAll := func() {
		releaseOnce.Do(func() {
			close(sender.verificationRelease)
			close(sender.resetRelease)
		})
	}
	t.Cleanup(func() {
		releaseAll()
		emailPending.Wait()
		server.Close()
	})

	doForwardedJSON := func(path string, body any, cookie *http.Cookie, clientIP string) *http.Response {
		raw, err := json.Marshal(body)
		require.NoError(t, err)
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, server.URL+path, bytes.NewReader(raw))
		require.NoError(t, err)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Forwarded-For", clientIP)
		if cookie != nil {
			req.AddCookie(cookie)
		}
		resp, err := server.Client().Do(req)
		require.NoError(t, err)
		return resp
	}

	// Register an unverified Account (probe caller) and an eligible target password Account.
	probeReg := doForwardedJSON(accountRegisterPath, map[string]string{
		"email":    "probe-caller@example.org",
		"password": "fixture password 123",
	}, nil, "198.51.100.1")
	probeCookie := findCookie(probeReg.Cookies(), "account_session")
	_ = probeReg.Body.Close()
	require.Equal(t, http.StatusCreated, probeReg.StatusCode)
	require.NotNil(t, probeCookie)

	targetReg := doForwardedJSON(accountRegisterPath, map[string]string{
		"email":    "eligible-target@example.org",
		"password": "fixture password 123",
	}, nil, "198.51.100.2")
	_ = targetReg.Body.Close()
	require.Equal(t, http.StatusCreated, targetReg.StatusCode)
	emailPending.Wait()

	// Enable blocking on both verification and password reset sends.
	sender.mu.Lock()
	sender.blockVerification = true
	sender.blockPasswordReset = true
	sender.mu.Unlock()

	// 1) Hold 15 of 16 verification email slots, leaving exactly 1 verification slot free.
	for i := range 15 {
		ip := "198.51.100.10"
		if i >= 8 {
			ip = "198.51.100.11"
		}
		resp := doForwardedJSON(accountResendPath, map[string]string{}, probeCookie, ip)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusAccepted, resp.StatusCode)
		<-sender.verificationStarted
	}

	// 2) Saturate all 16 password reset slots with pending eligible sends so reset capacity is full.
	for i := range 16 {
		ip := "198.51.100.20"
		if i >= 8 {
			ip = "198.51.100.21"
		}
		resp := doForwardedJSON(passwordResetRequestPath, map[string]string{"email": "eligible-target@example.org"}, nil, ip)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusAccepted, resp.StatusCode)
		<-sender.resetStarted
	}

	// While all 16 reset sends are pending, a 17th reset for eligible and unknown addresses both return 202
	// without inserting another token or exposing slot occupancy, and invalid email still returns 400.
	saturatedEligible := doForwardedJSON(passwordResetRequestPath, map[string]string{"email": "eligible-target@example.org"}, nil, "198.51.100.22")
	saturatedEligibleBody, err := io.ReadAll(saturatedEligible.Body)
	require.NoError(t, err)
	_ = saturatedEligible.Body.Close()
	require.Equal(t, http.StatusAccepted, saturatedEligible.StatusCode)
	assert.JSONEq(t, `{"accepted":true}`, string(saturatedEligibleBody))

	saturatedUnknown := doForwardedJSON(passwordResetRequestPath, map[string]string{"email": "unknown-probe@example.org"}, nil, "198.51.100.22")
	saturatedUnknownBody, err := io.ReadAll(saturatedUnknown.Body)
	require.NoError(t, err)
	_ = saturatedUnknown.Body.Close()
	require.Equal(t, http.StatusAccepted, saturatedUnknown.StatusCode)
	assert.Equal(t, string(saturatedEligibleBody), string(saturatedUnknownBody))

	saturatedBad := doForwardedJSON(passwordResetRequestPath, map[string]string{"email": "not-an-email"}, nil, "198.51.100.22")
	_ = saturatedBad.Body.Close()
	require.Equal(t, http.StatusBadRequest, saturatedBad.StatusCode)

	var resetTokens int
	require.NoError(t, iso.Pool.QueryRow(t.Context(), `
		SELECT count(*) FROM account_email_tokens WHERE purpose = 'password_reset'
	`).Scan(&resetTokens))
	assert.Equal(t, 16, resetTokens)

	// 3) Verification resend still takes the 16th verification slot and returns 202 (identical to unknown-address case),
	// proving pending password reset sends neither starve nor leak into verification capacity.
	eligibleProbe := doForwardedJSON(accountResendPath, map[string]string{}, probeCookie, "198.51.100.12")
	_ = eligibleProbe.Body.Close()
	require.Equal(t, http.StatusAccepted, eligibleProbe.StatusCode)
	<-sender.verificationStarted

	// Release all pending sends and compare against the unknown-address reset case under identical conditions.
	releaseAll()
	emailPending.Wait()

	sender.mu.Lock()
	sender.verificationRelease = make(chan struct{})
	sender.resetRelease = make(chan struct{})
	sender.mu.Unlock()
	t.Cleanup(func() {
		close(sender.verificationRelease)
		close(sender.resetRelease)
		emailPending.Wait()
	})

	for i := range 15 {
		ip := "198.51.100.30"
		if i >= 8 {
			ip = "198.51.100.31"
		}
		resp := doForwardedJSON(accountResendPath, map[string]string{}, probeCookie, ip)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusAccepted, resp.StatusCode)
		<-sender.verificationStarted
	}
	unknownReset := doForwardedJSON(passwordResetRequestPath, map[string]string{"email": "unknown-probe@example.org"}, nil, "198.51.100.32")
	_ = unknownReset.Body.Close()
	require.Equal(t, http.StatusAccepted, unknownReset.StatusCode)

	unknownProbe := doForwardedJSON(accountResendPath, map[string]string{}, probeCookie, "198.51.100.33")
	_ = unknownProbe.Body.Close()
	require.Equal(t, http.StatusAccepted, unknownProbe.StatusCode)
	<-sender.verificationStarted
}
