package httpapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"go.yaml.in/yaml/v3"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

const (
	briefEvidencePath    = "/internal/v2/analysis-runs/brief-evidence"
	workerRequestTimeout = 5 * time.Second
)

var workerBearerSyntax = regexp.MustCompile(`^[a-zA-Z0-9._~+/-]+=*$`)

// NewInternalRouter builds the private HTTPS handler. The public router never
// mounts it. contracts is rooted at the canonical contracts directory.
func NewInternalRouter(pool *pgxpool.Pool, contracts fs.FS, credential, deployment string, logger *slog.Logger) (http.Handler, error) {
	return NewInternalRouterWithStorage(pool, nil, contracts, credential, deployment, logger)
}

// NewInternalRouterWithStorage builds the private HTTPS handler wired to the
// isolated private object storage used to stream authorized Vision image bytes.
func NewInternalRouterWithStorage(pool *pgxpool.Pool, privateStorage boundaries.ObjectStorage, contracts fs.FS, credential, deployment string, logger *slog.Logger) (http.Handler, error) {
	return newInternalRouter(commission.NewStore(pool, privateStorage), contracts, credential, deployment, logger)
}

func newInternalRouter(store *commission.Store, contracts fs.FS, credential, deployment string, logger *slog.Logger) (http.Handler, error) {
	if !workerBearerSyntax.MatchString(credential) || deployment == "" || strings.TrimSpace(deployment) != deployment {
		return nil, errors.New("invalid private worker authentication or deployment configuration")
	}
	if logger == nil {
		logger = slog.Default()
	}
	compiler, err := internalSchemaCompiler(contracts)
	if err != nil {
		return nil, err
	}
	briefSchema, err := compiler.Compile(internalSchemasURL + "#/components/schemas/BriefEvidenceReadRequest")
	if err != nil {
		return nil, err
	}
	quoteSchema, err := compiler.Compile(internalSchemasURL + "#/components/schemas/InternalQuoteCalculationRequest")
	if err != nil {
		return nil, err
	}
	scheduleSchema, err := compiler.Compile(internalSchemasURL + "#/components/schemas/InternalScheduleCalculationRequest")
	if err != nil {
		return nil, err
	}
	visionAuthorizeSchema, err := compiler.Compile(internalSchemasURL + "#/components/schemas/VisionInspectionRequest")
	if err != nil {
		return nil, err
	}
	visionContentSchema, err := compiler.Compile(internalSchemasURL + "#/components/schemas/VisionInspectionContentRequest")
	if err != nil {
		return nil, err
	}
	visionObservationSchema, err := compiler.Compile(internalSchemasURL + "#/components/schemas/VisionObservationRecordRequest")
	if err != nil {
		return nil, err
	}
	handler := internalWorkerHandler{
		store: store, deployment: deployment,
		credentialHash: sha256.Sum256([]byte(credential)), logger: logger,
	}
	router := chi.NewRouter()
	router.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			next.ServeHTTP(w, r)
		})
	})
	router.With(handler.requireWorker).Post(briefEvidencePath, handler.readBriefEvidence(briefSchema))
	router.With(handler.requireWorker).Post(runQuotePath, handler.calculateRunQuote(quoteSchema))
	router.With(handler.requireWorker).Post(runSchedulePath, handler.calculateRunSchedule(scheduleSchema))
	router.With(handler.requireWorker).Post(visionAuthorizePath, handler.authorizeVisionInspection(visionAuthorizeSchema))
	router.With(handler.requireWorker).Post(visionContentPath, handler.readVisionInspectionContent(visionContentSchema))
	router.With(handler.requireWorker).Post(visionObservationsPath, handler.recordVisionObservation(visionObservationSchema))
	return router, nil
}

const (
	contractSchemasRoot = "https://schemas.beresin.example/"
	internalSpecPath    = "http/internal/v2/openapi.yaml"
	internalSchemasURL  = contractSchemasRoot + internalSpecPath
)

func internalSchemaCompiler(contracts fs.FS) (*jsonschema.Compiler, error) {
	compiler := jsonschema.NewCompiler()
	compiler.AssertFormat()
	compiler.UseLoader(localSchemasOnly{})
	for _, path := range []string{
		internalSpecPath,
		"http/v2/openapi.yaml",
		"messaging/v2/schemas/common.schema.json",
		"messaging/v2/schemas/analysis-result.schema.json",
	} {
		body, err := fs.ReadFile(contracts, path)
		if err != nil {
			return nil, fmt.Errorf("reading private worker contract: %w", err)
		}
		var document any
		if strings.HasSuffix(path, ".yaml") {
			err = yaml.Unmarshal(body, &document)
		} else {
			document, err = jsonschema.UnmarshalJSON(bytes.NewReader(body))
		}
		if err != nil {
			return nil, fmt.Errorf("decoding private worker contract %s: %w", path, err)
		}
		if err := compiler.AddResource(contractSchemasRoot+path, document); err != nil {
			return nil, fmt.Errorf("loading private worker contract %s: %w", path, err)
		}
		// OpenAPI links by repository path; messaging cross-references resolve
		// relative to the canonical schema IDs.
		if object, ok := document.(map[string]any); ok {
			if id, ok := object["$id"].(string); ok {
				if err := compiler.AddResource(id, document); err != nil {
					return nil, fmt.Errorf("loading private worker contract ID %s: %w", path, err)
				}
			}
		}
	}
	return compiler, nil
}

type localSchemasOnly struct{}

func (localSchemasOnly) Load(url string) (any, error) {
	return nil, fmt.Errorf("missing local schema %s", url)
}

type internalWorkerHandler struct {
	store          *commission.Store
	deployment     string
	credentialHash [sha256.Size]byte
	logger         *slog.Logger
}

func (h internalWorkerHandler) authenticated(r *http.Request) bool {
	headers := r.Header.Values("Authorization")
	if r.TLS == nil || len(headers) != 1 {
		return false
	}
	scheme, credential, ok := strings.Cut(headers[0], " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") || !workerBearerSyntax.MatchString(credential) {
		return false
	}
	hash := sha256.Sum256([]byte(credential))
	return subtle.ConstantTimeCompare(hash[:], h.credentialHash[:]) == 1
}

func (h internalWorkerHandler) requireWorker(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !h.authenticated(r) {
			w.Header().Set("WWW-Authenticate", "Bearer")
			writeProblem(w, h.logger, http.StatusUnauthorized, "worker_authentication_required", "Unauthorized", "")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (h internalWorkerHandler) readBriefEvidence(schema *jsonschema.Schema) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var read commission.BriefEvidenceRead
		if !decodeWorkerRequest(w, r, func(document any) bool { return schema.Validate(document) == nil }, &read) {
			writeProblem(w, h.logger, http.StatusBadRequest, "invalid_request", "Bad Request", "")
			return
		}

		ctx, cancel := context.WithTimeout(r.Context(), workerRequestTimeout)
		defer cancel()
		evidence, err := h.store.ReadBriefEvidence(ctx, h.deployment, read)
		switch {
		case errors.Is(err, commission.ErrEvidenceAccessDenied):
			writeProblem(w, h.logger, http.StatusForbidden, "evidence_access_denied", "Forbidden", "")
		case errors.Is(err, commission.ErrStaleRunInput):
			writeProblem(w, h.logger, http.StatusConflict, "stale_run_input", "Conflict", "")
		case errors.Is(err, commission.ErrInvalidLocator):
			writeProblem(w, h.logger, http.StatusUnprocessableEntity, "invalid_evidence_locator", "Unprocessable Entity", "")
		case err != nil:
			h.logger.Error("private Brief evidence read unavailable")
			writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "")
		default:
			h.writeResult(w, evidence)
		}
	}
}

func (h internalWorkerHandler) writeResult(w http.ResponseWriter, result any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if err := json.NewEncoder(w).Encode(result); err != nil {
		h.logger.Error("writing private worker response", "error", err)
	}
}

func decodeWorkerRequest(w http.ResponseWriter, r *http.Request, valid func(any) bool, dst any) bool {
	var body json.RawMessage
	// Reject duplicate keys and malformed Unicode before interpreting the JSON in
	// either the schema validator or PostgreSQL.
	if decodeStrictJSON(w, r, &body) != nil || !jsontext.Value(body).IsValid() {
		return false
	}
	document, err := jsonschema.UnmarshalJSON(bytes.NewReader(body))
	return err == nil && valid(document) && json.Unmarshal(body, dst) == nil
}
