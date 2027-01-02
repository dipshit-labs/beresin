package httpapi

import (
	"io/fs"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/santhosh-tekuri/jsonschema/v6"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

// CompileWorkerContract lets router tests validate wire results against the local canonical schemas.
func CompileWorkerContract(contracts fs.FS, ref string) (*jsonschema.Schema, error) {
	compiler, err := internalSchemaCompiler(contracts)
	if err != nil {
		return nil, err
	}
	return compiler.Compile(contractSchemasRoot + ref)
}

// NewInternalRouterWithClock constructs the private internal worker router using
// an explicit clock so deterministic schedule tests can compare against fixed-clock
// canonical examples regardless of wall-clock date.
func NewInternalRouterWithClock(pool *pgxpool.Pool, contracts fs.FS, credential, deployment string, logger *slog.Logger, clock func() time.Time) (http.Handler, error) {
	return newInternalRouter(commission.NewStore(pool, nil).WithScheduleClock(clock), contracts, credential, deployment, logger)
}

// NewInternalRouterWithStorageAndClock constructs the private internal worker
// router with isolated object storage and a deterministic clock for tests.
func NewInternalRouterWithStorageAndClock(pool *pgxpool.Pool, privateStorage boundaries.ObjectStorage, contracts fs.FS, credential, deployment string, logger *slog.Logger, clock func() time.Time) (http.Handler, error) {
	return newInternalRouter(commission.NewStore(pool, privateStorage).WithScheduleClock(clock), contracts, credential, deployment, logger)
}
