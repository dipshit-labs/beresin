# Testing standards

## Contract-only changes

Treat the published schema as the source of truth for what a contract accepts. When a contract changes, update its affected fixtures in place and run `pnpm contracts:check`:

- REST: Lint the OpenAPI document and compile the bundled schema components to verify that references resolve in the published bundle.
- RabbitMQ: Run the existing schema validator against the message fixtures and check the existing message sequences.

For important cases that lint and fixtures do not cover, use focused, disposable payloads to verify what the affected schema accepts and rejects. Reserve runtime behavioral tests for changes to runtime behavior.

When REST and RabbitMQ publish the same data, reference the canonical schema instead of copying field definitions. If parallel edits touch shared fields, agree on the canonical schema and who will edit it before drafting.
