# 0001. Independent agent runtime

- Status: Accepted
- Date: 2026-12-22

## Context

Next.js provides the web application, and the Go REST backend owns business writes. Running the Commission Agent inside Go would tie model and workflow changes to the backend's release cycle and make agent development depend on the Go application.

## Decision

Run the Commission Agent in a separately deployable TypeScript worker that uses Mastra and Claude. Use shared [PostgreSQL-backed message contracts](./0005-postgres-backed-agent-queue.md) and a [scoped PostgreSQL read interface](./0004-shared-database-access.md) to integrate the worker with Go.

## Consequences

The team can develop and test the worker and backend independently against their shared message contracts. Agent development does not require a running Go API. A separate deployment adds a service to operate and requires compatible changes to the shared contracts and read interface.

The worker writes only its own workflow state. It recommends terms, but the Designer retains control over what to offer and Go remains responsible for every business write.
