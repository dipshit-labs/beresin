set dotenv-load
set windows-shell := ["pwsh", "-NoLogo", "-NoProfile", "-Command"]

# List available commands
default:
    @just --list

# Install workspace dependencies and download Go modules
setup:
    pnpm install --frozen-lockfile
    go -C apps/api mod download

# Check all workspaces
check: ts-check api-check

# Generate Next.js route types before type-aware linting and type checking
ts-check:
    pnpm --filter web exec next typegen
    pnpm check

# Check Go formatting, lint and tests
[working-directory: 'apps/api']
api-check:
    {{ if os_family() == 'windows' { 'if (gofmt -l .) { gofmt -d .; exit 1 }' } else { 'test -z "$(gofmt -l .)" || { gofmt -d .; exit 1; }' } }}
    golangci-lint run
    go test {{ if os_family() == 'windows' { '' } else { '-race' } }} ./...

# Run the Next.js development server
dev-web:
    pnpm --filter web dev

# Run the Go entry point
dev-api:
    go -C apps/api run . serve

# Start local PostgreSQL and Mailpit services
stack-up:
    docker compose up -d

# Stop local PostgreSQL and Mailpit services
stack-down:
    docker compose down

# Apply shared PostgreSQL migrations
db-migrate:
    go -C apps/api run . migrate up

# Seed the isolated demo Workspace deterministically
db-seed:
    go -C apps/api run . seed

# Watch the TypeScript agent for changes
dev-agent:
    pnpm --filter agent dev
