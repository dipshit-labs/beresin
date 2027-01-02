package httpapi

import (
	"context"
	"encoding/json"
	"io/fs"
	"log/slog"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/db"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/serviceauthoring"
)

const healthCheckTimeout = 2 * time.Second

// Dependencies holds the runtime boundaries wired into the HTTP router.
type Dependencies struct {
	AnalysisDeployment      string
	DB                      *pgxpool.Pool
	Contracts               fs.FS
	Email                   boundaries.EmailSender
	AccountEmail            boundaries.AccountEmailSender
	EmailPending            *sync.WaitGroup
	Storage                 boundaries.ObjectStorage
	PrivateStorage          boundaries.ObjectStorage
	WebBaseURL              string
	Logger                  *slog.Logger
	DisableDemoAutoReset    bool
	DemoVerificationByEmail bool
	DemoOperatorToken       string
	SignInRateLimit         int
	AllowedOrigins          []string
	TrustedProxies          []netip.Prefix
	Clock                   func() time.Time
	// EnablePasswordRegistrationForTests is only set by isolated test routers.
	EnablePasswordRegistrationForTests bool
}

type healthResponse struct {
	Status   string `json:"status"`
	Database string `json:"database"`
}

// NewRouter builds the HTTP router for the Beresin API.
func NewRouter(deps Dependencies) http.Handler {
	logger := deps.Logger
	if logger == nil {
		logger = slog.Default()
	}

	var authSvc *auth.Service
	var intake *commission.VerifiedIntake
	var catalogStore *catalog.Store
	var commissionStore *commission.Store
	var serviceAuthoringStore *serviceauthoring.Store
	if deps.DB != nil {
		authSvc = auth.NewService(deps.DB)
		catalogStore = catalog.NewStore(deps.DB, deps.Storage)
		commissionStore = commission.NewStore(deps.DB, deps.PrivateStorage)
		if deps.Clock != nil {
			commissionStore = commissionStore.WithClock(deps.Clock)
		}
		contractsFS := deps.Contracts
		if contractsFS == nil {
			if migDir, err := db.DefaultMigrationsDir(); err == nil {
				contractsFS = os.DirFS(filepath.Join(migDir, "..", "..", "contracts"))
			}
		}
		if contractsFS != nil {
			if v, err := brief.NewValidator(contractsFS); err != nil {
				logger.Error("initializing Request Form validator; v2 service authoring disabled", "error", err)
			} else {
				if deps.AnalysisDeployment != "" {
					schemas, err := fs.Sub(contractsFS, "messaging/v2/schemas")
					if err == nil {
						intake, err = commission.NewVerifiedIntake(commissionStore, v, schemas, deps.AnalysisDeployment)
					}
					if err != nil {
						logger.Error("initializing verified Intake", "error", err)
					}
				}
				serviceAuthoringStore = serviceauthoring.NewStore(deps.DB, v, serviceauthoring.WithStorage(deps.Storage))
			}
		}
	}
	signInLimit := deps.SignInRateLimit
	if signInLimit <= 0 {
		signInLimit = defaultSignInRateLimit
	}
	authH := &authHandlers{
		auth:           authSvc,
		logger:         logger,
		limiter:        newRateLimiter(signInLimit, defaultSignInRateWindow),
		trustedProxies: deps.TrustedProxies,
	}
	demoH := demoHandlers{auth: authH, operator: deps.DemoOperatorToken, autoReset: !deps.DisableDemoAutoReset}
	if deps.DB != nil {
		demoH.resetter = seed.NewResetter(deps.DB, deps.Storage, deps.PrivateStorage)
	}
	catalogH := &catalogHandlers{
		catalog: catalogStore,
		logger:  logger,
	}

	emailPending := deps.EmailPending
	if emailPending == nil {
		emailPending = &sync.WaitGroup{}
	}
	commissionH := &commissionHandlers{
		store: commissionStore, auth: authSvc, email: deps.Email, logger: logger,
		demoVerificationByEmail: deps.DemoVerificationByEmail,
		webBaseURL:              strings.TrimRight(deps.WebBaseURL, "/"), trustedProxies: deps.TrustedProxies,
		submitLimit: newRateLimiter(12, time.Minute), uploadLimit: newRateLimiter(60, time.Minute),
		verifyLimit: newRateLimiter(30, time.Minute), resendLimit: newRateLimiter(10, time.Minute),
		emailSlots: make(chan struct{}, 16), demoEmailSlots: make(chan struct{}, 16), emailPending: emailPending,
	}

	crossOrigin, allowedOrigins := newCrossOriginProtection(deps.AllowedOrigins, "cross_origin_forbidden", logger)
	workspaceCrossOrigin, _ := newCrossOriginProtection(deps.AllowedOrigins, "forbidden", logger)

	r := chi.NewRouter()
	r.Use(middleware.Recoverer)

	r.Get("/healthz", handleHealthz(deps.DB, logger))
	accountEntryH := accountEntryHandlers{
		auth: authSvc, email: deps.AccountEmail, emailPending: emailPending,
		logger: logger, webBaseURL: strings.TrimRight(deps.WebBaseURL, "/"),
		emailSlots:        make(chan struct{}, 16),
		resetEmailSlots:   make(chan struct{}, 16),
		trustedProxies:    deps.TrustedProxies,
		registerLimit:     newRateLimiter(12, time.Minute),
		passwordLimit:     newRateLimiter(signInLimit, defaultSignInRateWindow),
		resendLimit:       newRateLimiter(10, time.Minute),
		confirmLimit:      newRateLimiter(30, time.Minute),
		resetRequestLimit: newRateLimiter(10, time.Minute),
		resetConfirmLimit: newRateLimiter(30, time.Minute),

		registrationEnabled: deps.EnablePasswordRegistrationForTests,
	}
	serviceAuthoringH := &serviceAuthoringHandlers{
		auth:   authSvc,
		store:  serviceAuthoringStore,
		logger: logger,
	}
	briefUploadsV2H := &briefUploadsV2Handlers{
		store:          commissionStore,
		logger:         logger,
		trustedProxies: deps.TrustedProxies,
		uploadLimit:    newRateLimiter(60, time.Minute),
		clock:          deps.Clock,
	}
	r.Route("/api/v2", func(api chi.Router) {
		if len(allowedOrigins) > 0 {
			api.Use(corsMiddleware(allowedOrigins))
		}
		api.Get("/public/designers/{designerSlug}/services/{serviceSlug}", serviceAuthoringH.getPublicServiceDetail)
		api.Group(func(authAPI chi.Router) {
			authAPI.Use(crossOrigin.Handler)
			authAPI.Get("/session", handleAccountSession(authSvc, logger))
			authAPI.Delete("/session", handleAccountSignOut(authSvc, logger))
			authAPI.Post("/session/return-destination", handleAccountReturnDestination(authSvc, logger))
			authAPI.Post("/accounts", accountEntryH.register)
			authAPI.Post("/session/password", accountEntryH.signIn)
			authAPI.Post("/auth/email-verification/resend", accountEntryH.resendVerification)
			authAPI.Post("/auth/email-verification/confirm", accountEntryH.confirmVerification)
			authAPI.Post("/auth/password-reset/request", accountEntryH.requestPasswordReset)
			authAPI.Post("/auth/password-reset/confirm", accountEntryH.confirmPasswordReset)
			authAPI.Post("/public/designers/{designerSlug}/services/{serviceSlug}/briefs", briefUploadsV2H.submitBrief(authSvc, intake))
			authAPI.Post("/public/designers/{designerSlug}/services/{serviceSlug}/brief-uploads", briefUploadsV2H.createBriefUpload)
		})
		api.Route("/workspace", func(ws chi.Router) {
			ws.Use(workspaceCrossOrigin.Handler)
			ws.Use(serviceAuthoringH.requireWorkspaceAccountSession)
			ws.Get("/default-policy", serviceAuthoringH.getWorkspaceDefaultPolicy)
			ws.Patch("/default-policy", serviceAuthoringH.updateWorkspaceDefaultPolicy)
			ws.Get("/services", serviceAuthoringH.listWorkspaceServices)
			ws.Post("/services", serviceAuthoringH.createWorkspaceService)
			ws.Get("/services/{serviceId}", serviceAuthoringH.getWorkspaceService)
			ws.Patch("/services/{serviceId}", serviceAuthoringH.updateWorkspaceService)
			ws.Get("/services/{serviceId}/revisions/{serviceRevision}", serviceAuthoringH.getWorkspaceServiceRevision)
		})
	})

	r.Route("/api/v1", func(api chi.Router) {
		if len(allowedOrigins) > 0 {
			api.Use(corsMiddleware(allowedOrigins))
		}
		api.Use(crossOrigin.Handler)
		api.Get("/demo", demoH.launcher)
		api.Post("/demo/designer-session", demoH.startDesignerSession)
		api.Post("/demo/reset", demoH.reset)
		api.Post("/designer/session", authH.handleSignIn)
		api.Get("/public/designers/{designerSlug}/services", catalogH.handleListPublicServices)
		api.Get("/public/designers/{designerSlug}/services/{serviceSlug}", catalogH.handleGetPublicService)

		api.Post("/public/designers/{designerSlug}/services/{serviceSlug}/brief-uploads", commissionH.reserveBriefUpload)
		api.Post("/public/designers/{designerSlug}/services/{serviceSlug}/briefs", commissionH.submitBrief)
		api.Post("/commissions/{commissionId}/verify", commissionH.verifyGuest)
		api.Post("/commissions/{commissionId}/verification-resend", commissionH.resendVerification)
		api.Get("/commissions/{commissionId}", commissionH.getGuestCommission)
		api.Post("/commissions/{commissionId}/work-versions/{workVersionId}/comments", commissionH.guestWorkVersionComment)
		api.Post("/commissions/{commissionId}/reviews/{reviewId}/decision", commissionH.decideProjectReview)
		api.Post("/commissions/{commissionId}/final-delivery/accept", commissionH.acceptFinalDelivery)
		api.Post("/commissions/{commissionId}/change-offers/{changeOfferId}/decision", commissionH.decideChangeOffer)
		api.Post("/commissions/{commissionId}/clarification-reply", commissionH.replyToClarification)
		api.Post("/commissions/{commissionId}/proposal-versions/{proposalVersionId}/decline", commissionH.declineProposal)
		api.Post("/commissions/{commissionId}/proposal-versions/{proposalVersionId}/accept", commissionH.acceptProposal)
		api.Get("/commissions/{commissionId}/files/{fileId}/download", commissionH.downloadCommissionFile)

		api.Group(func(designer chi.Router) {
			designer.Use(authH.requireDesignerSession)
			designer.Get("/designer/session", authH.handleGetSession)
			designer.Delete("/designer/session", authH.handleSignOut)
			designer.Get("/designer/inbox", commissionH.listInbox)
			designer.Get("/designer/commissions/{commissionId}", commissionH.getDesignerCommission)
			designer.Get("/designer/commissions/{commissionId}/analysis", commissionH.getAnalysis)
			designer.Post("/designer/commissions/{commissionId}/analysis", commissionH.rerunAnalysis)
			designer.Put("/designer/commissions/{commissionId}/draft", commissionH.saveDraft)
			designer.Post("/designer/commissions/{commissionId}/draft/apply-recommendation", commissionH.applyRecommendation)
			designer.Post("/designer/commissions/{commissionId}/clarifications/bypass", commissionH.bypassClarification)
			designer.Post("/designer/commissions/{commissionId}/close", commissionH.closeCommission)
			designer.Post("/designer/commissions/{commissionId}/proposal-versions", commissionH.sendProposal)
			designer.Get("/designer/projects", commissionH.listProjects)
			designer.Get("/designer/projects/{projectId}", commissionH.getProject)
			designer.Patch("/designer/projects/{projectId}", commissionH.setProjectStatus)
			designer.Patch("/designer/projects/{projectId}/milestones/{milestoneId}", commissionH.setMilestoneStatus)
			designer.Post("/designer/projects/{projectId}/uploads", commissionH.reserveProjectUpload)
			designer.Post("/designer/projects/{projectId}/work-versions", commissionH.postWorkVersion)
			designer.Post("/designer/projects/{projectId}/work-versions/{workVersionId}/comments", commissionH.designerWorkVersionComment)
			designer.Post("/designer/projects/{projectId}/work-versions/{workVersionId}/reviews", commissionH.requestProjectReview)
			designer.Post("/designer/projects/{projectId}/final-delivery", commissionH.submitFinalDelivery)
			designer.Post("/designer/projects/{projectId}/change-offers", commissionH.sendChangeOffer)
			designer.Get("/designer/workspace", catalogH.handleGetWorkspace)
			designer.Patch("/designer/workspace", catalogH.handleUpdateWorkspace)
			designer.Get("/designer/services", catalogH.handleListServices)
			designer.Post("/designer/services", catalogH.handleCreateService)
			designer.Get("/designer/services/{serviceId}", catalogH.handleGetService)
			designer.Patch("/designer/services/{serviceId}", catalogH.handleUpdateService)
			designer.Delete("/designer/services/{serviceId}", catalogH.handleArchiveService)
			designer.Post("/designer/services/{serviceId}/sample-uploads", catalogH.handleCreateServiceSampleUpload)
		})
	})

	return r
}

func handleHealthz(pool *pgxpool.Pool, logger *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), healthCheckTimeout)
		defer cancel()

		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")

		if pool == nil {
			writeJSON(w, logger, http.StatusServiceUnavailable, healthResponse{
				Status:   "unavailable",
				Database: "unavailable",
			})
			return
		}

		if err := pingPool(ctx, pool); err != nil {
			logger.WarnContext(ctx, "healthz database check failed", "error", err)
			writeJSON(w, logger, http.StatusServiceUnavailable, healthResponse{
				Status:   "unavailable",
				Database: "unavailable",
			})
			return
		}

		writeJSON(w, logger, http.StatusOK, healthResponse{
			Status:   "ok",
			Database: "ok",
		})
	}
}

func pingPool(ctx context.Context, pool *pgxpool.Pool) error {
	var ok int
	return pool.QueryRow(ctx, "SELECT 1").Scan(&ok)
}

func writeJSON(w http.ResponseWriter, logger *slog.Logger, status int, payload any) {
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(payload); err != nil {
		logger.Error("writing JSON response", "error", err)
	}
}

func writeJSONResponse(w http.ResponseWriter, logger *slog.Logger, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, logger, status, payload)
}

func newCrossOriginProtection(rawOrigins []string, denyCode string, logger *slog.Logger) (*http.CrossOriginProtection, map[string]struct{}) {
	protection := http.NewCrossOriginProtection()
	protection.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeProblem(w, logger, http.StatusForbidden, denyCode, "Forbidden", "Cross-origin requests from this origin are not allowed.")
	}))
	allowed := make(map[string]struct{}, len(rawOrigins))
	for _, rawOrigin := range rawOrigins {
		origin := strings.TrimSpace(rawOrigin)
		if origin == "" {
			continue
		}
		if err := protection.AddTrustedOrigin(origin); err != nil {
			logger.Error("ignoring invalid allowed origin", "origin", origin, "error", err)
			continue
		}
		allowed[origin] = struct{}{}
	}
	return protection, allowed
}

func corsMiddleware(allowedOrigins map[string]struct{}) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Add("Vary", "Origin")
			origin := r.Header.Get("Origin")
			if origin != "" {
				if _, ok := allowedOrigins[origin]; ok {
					w.Header().Set("Access-Control-Allow-Origin", origin)
					w.Header().Set("Access-Control-Allow-Credentials", "true")
					if r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != "" {
						w.Header().Add("Vary", "Access-Control-Request-Method")
						w.Header().Add("Vary", "Access-Control-Request-Headers")
						w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
						w.Header().Set("Access-Control-Allow-Headers", "Content-Type, "+briefSubmissionKeyHeader)
						w.Header().Set("Access-Control-Max-Age", "600")
						w.WriteHeader(http.StatusNoContent)
						return
					}
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}
