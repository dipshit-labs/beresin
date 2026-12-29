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

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

const (
	briefEvidencePath    = "/internal/v2/analysis-runs/brief-evidence"
	briefEvidenceTimeout = 5 * time.Second
)

var workerBearerSyntax = regexp.MustCompile(`^[a-zA-Z0-9._~+/-]+=*$`)

// NewInternalRouter builds the private HTTPS handler. The public router never
// mounts it. contracts is rooted at the canonical contracts directory.
func NewInternalRouter(pool *pgxpool.Pool, contracts fs.FS, credential, deployment string, logger *slog.Logger) (http.Handler, error) {
	if !workerBearerSyntax.MatchString(credential) || deployment == "" || strings.TrimSpace(deployment) != deployment {
		return nil, errors.New("invalid private worker authentication or deployment configuration")
	}
	if logger == nil {
		logger = slog.Default()
	}
	schema, err := compileBriefEvidenceRequest(contracts)
	if err != nil {
		return nil, err
	}
	handler := briefEvidenceHandler{
		store: commission.NewStore(pool, nil), schema: schema, deployment: deployment,
		credentialHash: sha256.Sum256([]byte(credential)), logger: logger,
	}
	router := chi.NewRouter()
	router.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			next.ServeHTTP(w, r)
		})
	})
	router.Post(briefEvidencePath, handler.read)
	return router, nil
}

func compileBriefEvidenceRequest(contracts fs.FS) (*jsonschema.Schema, error) {
	const root = "https://schemas.beresin.example/"
	const spec = "http/internal/v2/openapi.yaml"
	compiler := jsonschema.NewCompiler()
	compiler.AssertFormat()
	compiler.UseLoader(localSchemasOnly{})
	for _, path := range []string{
		spec,
		"messaging/v2/schemas/common.schema.json",
		"messaging/v2/schemas/analysis-result.schema.json",
	} {
		body, err := fs.ReadFile(contracts, path)
		if err != nil {
			return nil, fmt.Errorf("reading private evidence contract: %w", err)
		}
		var document any
		if path == spec {
			err = yaml.Unmarshal(body, &document)
		} else {
			document, err = jsonschema.UnmarshalJSON(bytes.NewReader(body))
		}
		if err != nil {
			return nil, fmt.Errorf("decoding private evidence contract %s: %w", path, err)
		}
		if err := compiler.AddResource(root+path, document); err != nil {
			return nil, fmt.Errorf("loading private evidence contract %s: %w", path, err)
		}
		// OpenAPI links by repository path; messaging cross-references resolve
		// relative to the canonical schema IDs.
		if object, ok := document.(map[string]any); ok {
			if id, ok := object["$id"].(string); ok {
				if err := compiler.AddResource(id, document); err != nil {
					return nil, fmt.Errorf("loading private evidence contract ID %s: %w", path, err)
				}
			}
		}
	}
	return compiler.Compile(root + spec + "#/components/schemas/BriefEvidenceReadRequest")
}

type localSchemasOnly struct{}

func (localSchemasOnly) Load(url string) (any, error) {
	return nil, fmt.Errorf("missing local schema %s", url)
}

type briefEvidenceHandler struct {
	store          *commission.Store
	schema         *jsonschema.Schema
	deployment     string
	credentialHash [sha256.Size]byte
	logger         *slog.Logger
}

func (h briefEvidenceHandler) authenticated(r *http.Request) bool {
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

func (h briefEvidenceHandler) read(w http.ResponseWriter, r *http.Request) {
	if !h.authenticated(r) {
		w.Header().Set("WWW-Authenticate", "Bearer")
		writeProblem(w, h.logger, http.StatusUnauthorized, "worker_authentication_required", "Unauthorized", "")
		return
	}

	var body json.RawMessage
	var read commission.BriefEvidenceRead
	if err := decodeStrictJSON(w, r, &body); err != nil || !h.validRequest(body, &read) {
		writeProblem(w, h.logger, http.StatusBadRequest, "invalid_request", "Bad Request", "")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), briefEvidenceTimeout)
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
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		if err := json.NewEncoder(w).Encode(evidence); err != nil {
			h.logger.Error("writing private Brief evidence response", "error", err)
		}
	}
}

func (h briefEvidenceHandler) validRequest(body json.RawMessage, read *commission.BriefEvidenceRead) bool {
	// Reject duplicate keys and malformed Unicode before interpreting the JSON in
	// either the schema validator or PostgreSQL.
	if !jsontext.Value(body).IsValid() {
		return false
	}
	document, err := jsonschema.UnmarshalJSON(bytes.NewReader(body))
	return err == nil && h.schema.Validate(document) == nil && json.Unmarshal(body, read) == nil
}
