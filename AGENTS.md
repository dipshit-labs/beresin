# Beresin contributor guide

This repository contains the competition plan and contracts, not a runnable app.

Use the [contribution guide](CONTRIBUTING.md) to choose the repository procedure for writing specs, splitting tickets, implementing changes, addressing feedback, reviewing code or publishing a pull request.

- **Behavior and acceptance tests.** Read the [product and user-flow specification](https://github.com/dipshit-labs/beresin/issues/16).
- **Domain terms.** Use the [glossary](GLOSSARY.md). For terminology or ADR edits, see the [domain docs guide](docs/agents/domain.md).
- **System boundaries, ownership, integration and deployment.** Read the relevant sections of [Architecture](ARCHITECTURE.md).
- **Browser and Go.** Use the [browser API contract](contracts/browser.openapi.yaml) for designer and client requests.
- **Go and the agent.** Use the [agent API contract](contracts/agent.openapi.yaml) for assessment and approved operations.
- **Agent database reads.** Use the [assessment input contract](contracts/assessment-input.yaml) for task-scoped service settings and workload.
- **Shared types.** Use the [domain schemas](contracts/domain.yaml) for values shared across interfaces.
- **Issue tracking and triage.** See the [issue tracker guide](docs/agents/issue-tracker.md) and [triage labels](docs/agents/triage-labels.md) for `dipshit-labs/beresin`.
