# 0002. Asynchronous agent messaging

- Status: Superseded by [0005. PostgreSQL-backed agent queue](./0005-postgres-backed-agent-queue.md)
- Date: 2026-12-22

## Context

Direct HTTP calls between Go and the Commission Agent would require the receiving service to be available when the caller makes the request. Go needs to accept Requests and Clarification replies without waiting for the agent or Claude.

## Decision

Send commands from Go to the Commission Agent through RabbitMQ and return events through RabbitMQ. On each side, make pending publication durable as part of committing any state change that requires a message, and acknowledge incoming messages only after their processing is durable.

## Consequences

Go can return after durably recording a Request and the pending analysis command. Analysis results arrive separately, and the team must operate RabbitMQ and handle delayed, repeated, or stale deliveries.

Producers must be able to publish pending messages after a restart or broker outage. This requirement does not prescribe an outbox implementation. Consumers must identify the Commission, analysis run, and input revision and check current state before applying an event. Repeated or stale deliveries must not create a second Draft, repeat a Clarification, or overwrite newer work.

Retry transient failures with backoff and record terminal failures for the Designer. Saved Requests and Clarification replies remain available, and failed analysis must not block manual review or valid business actions.
