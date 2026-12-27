# 0001. Independent agent runtime

- Status: Accepted
- Date: 2026-12-22

## Context

Next.js provides the web application, and the Go REST backend owns business writes. Running the Commission Agent inside Go would tie model and workflow changes to the backend's release cycle and make agent development depend on the Go application.

## Decision

Run the agent in a separately deployable TypeScript worker that uses Mastra. In the MVP, the worker uses Claude for live inference and integrates with Go through [PostgreSQL-backed messages](./0005-postgres-backed-agent-queue.md) and [scoped PostgreSQL reads](./0004-shared-database-access.md).

V2 keeps the independent Mastra worker and the queue. Worker provider profiles select the model provider and model without putting inference in Go. [Scoped Go tools](./0006-scoped-go-business-tools.md) replace the MVP's direct business reads.

## Consequences

The team can develop and test the worker and backend independently against their shared contracts. The MVP worker does not require a running Go API. V2 development can use fixtures at the Go tool boundary, but live business tools require Go. A separate deployment adds a service to operate and requires compatible changes to the shared contracts.

The worker writes only its own workflow state. It recommends terms, but the Designer retains control over what to offer and Go remains responsible for every business write.
