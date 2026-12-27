# 0004. Scoped PostgreSQL reads for the Commission Agent

- Status: Accepted for the current MVP; superseded for V2 business access by [0006. Scoped Go tools for worker business access](./0006-scoped-go-business-tools.md).
- Date: 2026-12-22

## Context

The Commission Agent needs business data for the current Commission. Routing each read through Go would add a service round trip and a direct dependency on the Go API. Unrestricted database access would expose unrelated business data and let the Commission Agent bypass Go's validation on writes.

## Decision

Give Commission Agent tools direct, scoped, read-only access to the PostgreSQL business data needed for the current Commission. Use separate database permissions so the Commission Agent can consume commands, enqueue events ([ADR 0005](./0005-postgres-backed-agent-queue.md)), and write only its own workflow state, while Go retains all business writes.

## Consequences

Tools derive read scope from the validated job, not from identifiers the model suggests. The model cannot run arbitrary SQL. Changes to shared reads must remain compatible with both applications during deployment.

Go validates the Commission Agent's results and saves them as private Drafts. The Commission Agent cannot write Drafts or any other business data.
