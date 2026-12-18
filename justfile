set shell := ["sh", "-cu"]
set windows-shell := ["pwsh", "-NoLogo", "-NoProfile", "-Command"]
set dotenv-load

# Show available recipes
default:
    @just --list

# Install workspace and Go dependencies
setup:
    pnpm install
    just api-setup

# Run all configured checks across the monorepo
check: ts-check
    just api-check
    just contracts-lint

# Regenerate TypeScript contract types and Go SQL code
gen:
    just gen-ts
    just api-gen

# TypeScript and root workspace

# Format files with Oxfmt
fmt:
    pnpm fmt

# Verify formatting with Oxfmt
fmt-check:
    pnpm fmt:check

# Lint TypeScript with Oxlint
lint:
    pnpm lint

# Fix lint issues with Oxlint
lint-fix:
    pnpm lint:fix

# Typecheck TypeScript workspaces
typecheck:
    pnpm typecheck

# Run root pnpm checks
ts-check:
    pnpm check

# Run Next.js frontend in development mode
dev-web:
    pnpm --filter web dev

# Run TypeScript agent in development mode
dev-agent:
    pnpm --filter agent dev

# Contracts

# Validate OpenAPI 3.1 specifications
contracts-lint:
    pnpm exec redocly lint

# Generate TypeScript types from OpenAPI contracts
gen-ts:
    pnpm --filter @dipshit-labs/contract-types gen

# Go backend in apps/api

# Download Go modules
[working-directory('apps/api')]
api-setup:
    go mod download

# Format Go files
[working-directory('apps/api')]
api-fmt:
    gofmt -w .

# Lint Go code with golangci-lint
[working-directory('apps/api')]
api-lint:
    golangci-lint run

# Run Go tests
[working-directory('apps/api')]
api-test:
    {{ if os_family() == "windows" { "go test ./..." } else { "go test -race ./..." } }}

# Run Go tests with the race detector
[working-directory('apps/api')]
api-test-race:
    go test -race ./...

# Run Go lint and tests
api-check: api-lint api-test

# Generate Go SQL code with sqlc
[working-directory('apps/api')]
api-gen:
    sqlc generate

# Run Go backend
[working-directory('apps/api')]
dev-api:
    go run main.go

# Database and migrations

# Start local PostgreSQL container
db-up:
    docker compose up -d postgres

# Stop local Docker Compose services
db-down:
    docker compose down

# Apply Go business and agent_read migrations
migrate-api:
    goose -dir apps/api/migrations postgres "{{ env('API_MIGRATOR_DATABASE_URL') }}" up

# Apply TypeScript agent schema migrations
migrate-agent:
    pnpm --filter agent migrate

# Apply migrations in schema dependency order
migrate: migrate-api migrate-agent
