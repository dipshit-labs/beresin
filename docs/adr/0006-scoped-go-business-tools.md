# 0006. Scoped Go tools for worker business access

- Status: Accepted for V2; the MVP still uses [ADR 0004](./0004-shared-database-access.md).
- Date: 2026-12-28

## Decision

Expose scoped business reads and deterministic pricing and scheduling calculations through authenticated internal HTTP endpoints in Go. The worker carries scope from the validated invocation in Mastra's `RequestContext`. Go verifies the caller and scope rather than trusting identifiers supplied by the model.

## Consequences

Direct PostgreSQL reads avoided the Go round trip, but tied the worker to business tables and let pricing and scheduling rules diverge across runtimes. The Go endpoints add a round trip and require Go to be reachable during tool execution. They keep access checks and calculations in the service that owns business state. The worker retains its own workflow state and the [durable PostgreSQL queue](./0005-postgres-backed-agent-queue.md); internal tool calls do not replace queue messages.
