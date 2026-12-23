# Testing standards

## Contract-only changes

Treat the published schema as the source of truth for what a contract accepts. When a contract changes, update its affected fixtures in place and run `pnpm contracts:check`:

- REST: Lint the OpenAPI document and compile the bundled schema components to verify that references resolve in the published bundle.
- Messaging queue: Run the existing schema validator against the message fixtures and check the existing message sequences.

For important cases that lint and fixtures do not cover, use focused, disposable payloads to verify what the affected schema accepts and rejects. Reserve runtime behavioral tests for changes to runtime behavior.

When REST and the message queue publish the same data, reference the canonical schema instead of copying field definitions. If parallel edits touch shared fields, agree on the canonical schema and who will edit it before drafting.

## Runtime testing

- **Web (`apps/web`):** Use Vitest and Testing Library for Client Components, hooks, and extracted UI logic. Cover async Server Components and full browser flows with Playwright.
- **Worker (`apps/agent`):** Use Vitest for tools, workflow transitions, and queue consumer/producer behavior.
- **Contracts (`contracts/messaging/v1/contract.test.mjs`):** Keep on `node:test` so contract checks stay decoupled from app test runners.
- **Backend (`apps/api`):** Use Go's standard `testing` package, `net/http/httptest`, and `github.com/stretchr/testify/require` against a real PostgreSQL instance (Docker Compose locally, service container in CI) with `go test -race ./...`. Do not mock SQL for transactional invariants such as Holds, Agreement acceptance, or `FOR UPDATE SKIP LOCKED` queue claims.
