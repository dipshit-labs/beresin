# 0005. PostgreSQL-backed agent queue

- Status: Accepted
- Date: 2026-12-23

## Context

Direct HTTP calls between Go and the Commission Agent would require the receiving service to be available when the caller makes the request. Go needs to accept Requests and Clarification replies without waiting for the agent or Claude.

[ADR 0002](./0002-asynchronous-agent-messaging.md) originally chose RabbitMQ for asynchronous messaging. On a KVM 2 VPS, RabbitMQ's Erlang runtime and persistent broker service add memory overhead, backups, and operational complexity for only two commands and five events. Because Go and the Commission Agent already share PostgreSQL ([ADR 0004](./0004-shared-database-access.md)) and already require durable publication inside the same transaction as business or workflow state changes, a separate broker adds a dual-write outbox publisher loop without removing PostgreSQL as a dependency.

## Considered Options

- **RabbitMQ (dropped from ADR 0002):** Mature AMQP 0-9-1 broker, but too resource-heavy and operationally redundant for low-volume, single-pair messaging on a small VPS.
- **LavinMQ:** Lighter Crystal-based AMQP 0-9-1 broker supporting publisher confirms and dead-letter exchanges with low RAM use. Rejected because it still adds a second stateful container, persistent volume, credentials, backups, and an outbox publisher loop on both runtimes.
- **`pg-boss` (Node.js) and `River` (Go):** Single-runtime PostgreSQL job queues. Rejected because Beresin passes commands and events in both directions between Go and Node.js: either library couples the other runtime to internal tables (such as `pg-boss`'s list-partitioned `pgboss.job` table), complicates least-privilege database role grants across separate command and event queues, splits schema migration ownership away from `goose`, and still leaves the opposite runtime writing its own claim loop for the return path.
- **Direct HTTP calls:** Rejected because requests would couple API availability to the worker runtime and break durable queueing across restarts.

## Decision

Send commands from Go to the Commission Agent and return events to Go through PostgreSQL queue tables in the shared database, using `FOR UPDATE SKIP LOCKED` to claim jobs and optional `LISTEN/NOTIFY` to wake consumers. Insert each outgoing message in the same PostgreSQL transaction as the state change that requires it, and mark each incoming message processed only in the same transaction that commits its durable effect.

## Consequences

Dropping the broker removes one container, one persistent volume, and separate outbox-publisher plumbing from both runtimes and from Dokploy. Queue availability matches PostgreSQL availability, which Go already requires to record Requests.

Separate database roles must isolate queue access alongside [ADR 0004](./0004-shared-database-access.md): Go enqueues commands and consumes events; the worker consumes commands, enqueues events, and writes only its own workflow state. Both runtimes share a small table contract for claim leases, attempts, backoff timestamps, dead-letter or terminal failure state, and processed message IDs instead of relying on AMQP routing or a broker management UI.

The JSON Schemas in `contracts/messaging/v1/schemas/` remain the canonical payload contract across both runtimes. Consumers must still validate payloads and check the Commission, analysis run, and input revision before applying an event so repeated or stale deliveries cannot create a second Draft, repeat a Clarification, or overwrite newer work. Transient failures retry with backoff and terminal failures stay recorded for the Designer without blocking manual review or valid business actions.
