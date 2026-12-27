# 0001. Independent agent runtime

- Status: Accepted
- Date: 2026-12-22

## Context

Next.js provides the web application, and the Go REST backend owns business writes. Running the Commission Agent inside Go would tie model and workflow changes to backend changes and make agent development depend on the Go application.

## Decision

Run the agent in a separately deployable TypeScript worker that uses Mastra. The worker uses Claude for live inference and integrates with Go through [PostgreSQL-backed messages](./0005-postgres-backed-agent-queue.md) and [scoped PostgreSQL reads](./0004-shared-database-access.md).

Keep the independent Mastra worker and the queue. Worker provider profiles select the model provider and model without putting inference in Go. [Scoped Go tools](./0006-scoped-go-business-tools.md) replace direct business reads.

## Consequences

The team can develop and test the worker and backend independently against their shared contracts. Worker development does not require a running Go API. Development can use fixtures at the Go tool boundary, but live business tools require Go. A separate deployment adds a service to operate and requires compatible changes to the shared contracts.

The worker writes only its own workflow state. It recommends terms, but the Designer retains control over what to offer and Go remains responsible for every business write.
