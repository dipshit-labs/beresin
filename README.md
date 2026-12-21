# Beresin

Beresin is a project for freelance designers to assess client requests, agree on terms, and deliver commissioned work. The planned Commission Agent recommends terms for the Designer to review. Only the Designer can authorize a Proposal, and only the Client can accept it.

## Repository status

The repository contains starter applications, not a working commission workflow.

| Path         | Current code                                  | Planned role                                                                      |
| ------------ | --------------------------------------------- | --------------------------------------------------------------------------------- |
| `apps/web`   | Next.js starter page                          | Public Service pages, the private Client portal, and the Designer's Workspace.    |
| `apps/api`   | Go entry point with no HTTP server            | REST API for access control, commission rules, and communication with the worker. |
| `apps/agent` | TypeScript entry point with no worker runtime | Mastra worker that uses Claude to review Briefs and recommend terms.              |

PostgreSQL, RabbitMQ, and S3-compatible file storage are part of the target architecture. The starter applications do not use them yet.

## Local checks

The root `package.json` declares Node.js 24 and pnpm 12.29.0 or later in the 12.x series. Run these commands from the repository root:

```sh
pnpm install
pnpm --filter web exec next typegen
pnpm run check
```

`check` runs the formatting check, lint, and TypeScript checks. It does not check the Go module. To open the web starter locally, run `pnpm run dev` in `apps/web`.

## Design docs

- [Architecture](ARCHITECTURE.md) describes the planned applications, data ownership, and approval flow.
- [Glossary](GLOSSARY.md) defines Commission, Brief, Proposal, and other project terms.
- [Architecture decision records](docs/adr/) explain the worker runtime, messaging, decision authority, and database access boundaries.
