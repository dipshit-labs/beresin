package httpapi

import (
	"errors"
	"log/slog"
	"math"
	"net"
	"net/http"
	"net/mail"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
)

const (
	designerSessionCookieName = "designer_session"
	apiCookiePath             = "/api/v1"

	defaultSignInRateLimit  = 30
	defaultSignInRateWindow = time.Minute
	rateLimiterSweepEvery   = 128
)

type designerCredentialsRequest struct {
	Email    *string `json:"email"`
	Password *string `json:"password"`
}

type designerSessionResponse struct {
	DesignerID  string `json:"designerId"`
	WorkspaceID string `json:"workspaceId"`
	Email       string `json:"email"`
}

type authHandlers struct {
	auth           *auth.Service
	logger         *slog.Logger
	limiter        *rateLimiter
	trustedProxies []netip.Prefix
}

func designerFromRequest(w http.ResponseWriter, r *http.Request, logger *slog.Logger) (auth.DesignerIdentity, bool) {
	identity, ok := auth.DesignerFromContext(r.Context())
	if !ok {
		writeProblem(w, logger, http.StatusUnauthorized, "unauthorized", "Unauthorized", "A valid Designer session is required.")
		return auth.DesignerIdentity{}, false
	}
	return identity, true
}

func (h *authHandlers) requireDesignerSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if h.auth == nil {
			writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "Authentication service is unavailable.")
			return
		}

		cookie, err := r.Cookie(designerSessionCookieName)
		if err != nil || cookie.Value == "" {
			writeProblem(w, h.logger, http.StatusUnauthorized, "unauthorized", "Unauthorized", "A valid Designer session is required.")
			return
		}

		identity, err := h.auth.AuthenticateDesigner(r.Context(), cookie.Value)
		if err != nil {
			if errors.Is(err, auth.ErrUnauthorized) {
				writeProblem(w, h.logger, http.StatusUnauthorized, "unauthorized", "Unauthorized", "A valid Designer session is required.")
				return
			}
			h.logger.ErrorContext(r.Context(), "authenticating designer session", "error", err)
			writeProblem(w, h.logger, http.StatusInternalServerError, "internal_error", "Internal Server Error", "An unexpected error occurred.")
			return
		}

		next.ServeHTTP(w, r.WithContext(auth.WithDesigner(r.Context(), identity)))
	})
}

func (h *authHandlers) handleGetSession(w http.ResponseWriter, r *http.Request) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok {
		return
	}

	writeJSONResponse(w, h.logger, http.StatusOK, designerSessionResponse{
		DesignerID:  identity.DesignerID.String(),
		WorkspaceID: identity.WorkspaceID.String(),
		Email:       identity.Email,
	})
}

func (h *authHandlers) handleSignIn(w http.ResponseWriter, r *http.Request) {
	if h.auth == nil {
		writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "Authentication service is unavailable.")
		return
	}

	if h.limiter != nil {
		key := clientIPKey(r, h.trustedProxies)
		if allowed, retryAfter := h.limiter.Allow(key, time.Now()); !allowed {
			seconds := max(int(math.Ceil(retryAfter.Seconds())), 1)
			w.Header().Set("Retry-After", strconv.Itoa(seconds))
			writeProblem(w, h.logger, http.StatusTooManyRequests, "rate_limited", "Too Many Requests", "Too many sign-in attempts. Wait before retrying.")
			return
		}
	}

	var req designerCredentialsRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		writeProblem(w, h.logger, http.StatusBadRequest, "bad_request", "Bad Request", "Request body must be valid JSON matching DesignerCredentials.")
		return
	}

	if req.Email == nil || !isValidEmail(*req.Email) || req.Password == nil || *req.Password == "" {
		writeProblem(w, h.logger, http.StatusBadRequest, "bad_request", "Bad Request", "Valid email and non-empty password are required.")
		return
	}

	identity, rawToken, err := h.auth.SignIn(r.Context(), *req.Email, *req.Password)
	if err != nil {
		if errors.Is(err, auth.ErrInvalidCredentials) {
			writeProblem(w, h.logger, http.StatusUnauthorized, "invalid_credentials", "Unauthorized", "Invalid email or password.")
			return
		}
		h.logger.ErrorContext(r.Context(), "signing in designer", "error", err)
		writeProblem(w, h.logger, http.StatusInternalServerError, "internal_error", "Internal Server Error", "An unexpected error occurred.")
		return
	}

	h.setDesignerCookie(w, rawToken)

	writeJSONResponse(w, h.logger, http.StatusOK, designerSessionResponse{
		DesignerID:  identity.DesignerID.String(),
		WorkspaceID: identity.WorkspaceID.String(),
		Email:       identity.Email,
	})
}

func (h *authHandlers) setDesignerCookie(w http.ResponseWriter, rawToken string) {
	http.SetCookie(w, &http.Cookie{
		Name:     designerSessionCookieName,
		Value:    rawToken,
		Path:     apiCookiePath,
		MaxAge:   int(h.auth.SessionTTL().Seconds()),
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteLaxMode,
	})
}

func (h *authHandlers) handleSignOut(w http.ResponseWriter, r *http.Request) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok {
		return
	}

	if err := h.auth.SignOut(r.Context(), identity.SessionID); err != nil {
		h.logger.ErrorContext(r.Context(), "signing out designer", "error", err)
		writeProblem(w, h.logger, http.StatusInternalServerError, "internal_error", "Internal Server Error", "An unexpected error occurred.")
		return
	}

	http.SetCookie(w, &http.Cookie{
		Name:     designerSessionCookieName,
		Value:    "",
		Path:     apiCookiePath,
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteLaxMode,
	})
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

func isValidEmail(raw string) bool {
	if raw == "" || strings.TrimSpace(raw) != raw {
		return false
	}
	parsed, err := mail.ParseAddress(raw)
	if err != nil || parsed.Address != raw {
		return false
	}
	local, domain, ok := strings.Cut(parsed.Address, "@")
	return ok && local != "" && strings.Contains(domain, ".") && !strings.HasPrefix(domain, ".") && !strings.HasSuffix(domain, ".")
}

func clientIPKey(r *http.Request, trustedProxies []netip.Prefix) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	peer, err := netip.ParseAddr(host)
	if err != nil {
		return host
	}
	peer = peer.Unmap()
	if !isTrustedProxy(peer, trustedProxies) {
		return peer.String()
	}

	// Peer is a trusted reverse proxy: walk X-Forwarded-For from right to left and
	// select the rightmost IP that is not itself a trusted proxy.
	var hops []string
	for _, header := range r.Header.Values("X-Forwarded-For") {
		for part := range strings.SplitSeq(header, ",") {
			if trimmed := strings.TrimSpace(part); trimmed != "" {
				hops = append(hops, trimmed)
			}
		}
	}
	for i := len(hops) - 1; i >= 0; i-- {
		addr, parseErr := netip.ParseAddr(hops[i])
		if parseErr != nil {
			break
		}
		addr = addr.Unmap()
		if !isTrustedProxy(addr, trustedProxies) {
			return addr.String()
		}
	}
	return peer.String()
}

func isTrustedProxy(addr netip.Addr, trusted []netip.Prefix) bool {
	for _, prefix := range trusted {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

type rateLimiter struct {
	mu      sync.Mutex
	limit   int
	window  time.Duration
	calls   int
	entries map[string][]time.Time
}

func newRateLimiter(limit int, window time.Duration) *rateLimiter {
	return &rateLimiter{
		limit:   limit,
		window:  window,
		entries: make(map[string][]time.Time),
	}
}

func (l *rateLimiter) Allow(key string, now time.Time) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()

	cutoff := now.Add(-l.window)
	l.calls++
	if l.calls%rateLimiterSweepEvery == 0 {
		l.pruneExpiredLocked(cutoff)
	}

	kept := pruneTimestamps(l.entries[key], cutoff)
	if len(kept) >= l.limit {
		l.entries[key] = kept
		retryAfter := kept[0].Add(l.window).Sub(now)
		if retryAfter < time.Second {
			retryAfter = time.Second
		}
		return false, retryAfter
	}

	kept = append(kept, now)
	l.entries[key] = kept
	return true, 0
}

func (l *rateLimiter) pruneExpiredLocked(cutoff time.Time) {
	for k, history := range l.entries {
		kept := pruneTimestamps(history, cutoff)
		if len(kept) == 0 {
			delete(l.entries, k)
		} else {
			l.entries[k] = kept
		}
	}
}

func pruneTimestamps(history []time.Time, cutoff time.Time) []time.Time {
	kept := history[:0]
	for _, ts := range history {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	return kept
}
