<div align="center">
  <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logo-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/logo-light.svg" />
      <img alt="Beresin Logo" src="./docs/assets/logo-dark.svg" width="84" height="84" />
    </picture>
</div>

<h1 align="center">Beresin</h1>

<p align="center">
  <img
    src="https://shieldcn.dev/group/github/dipshit-labs/beresin/ci+github/dipshit-labs/beresin/last-commit+github/dipshit-labs/beresin/license.svg?variant=branded&size=xs&font=jetbrains-mono"
    alt="Project Overview"
  />
</p>

<p align="center">
  <strong>Urusannya beres. Fokusmu berkarya.</strong><br />
  Satu tempat untuk menyusun kebutuhan, menyepakati aturan, dan memantau progres proyek dari pesanan masuk hingga selesai.
</p>

<!-- START OF FEATURES -->

- **Commission intake.** A Client submits a Brief through a Designer's public Service page.
- **Private review.** The Commission Agent recommends terms and warns if the count of overlapping active Projects and Holds exceeds the Workspace soft limit. The Designer can edit or ignore the private Draft, which does not reserve Capacity. Rejecting the Request or Draft closes the Commission and retains its history.
- **Explicit approval.** Only the Designer can authorize a Proposal. Only the Client can accept it. Acceptance records the Agreement and opens the Project.
- **Progress and delivery.** The Designer and Client can track milestones and review work. The Project completes when the Client accepts the final delivery.

<!-- END OF FEATURES -->

<img src="https://placehold.co/1600x900?text=Demo+Video+Placeholder" width="100%" alt="Demo video placeholder" />

<!-- START OF PREVIEW -->

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="https://placehold.co/1600x1000?text=Card+1+Image+URL" width="100%" alt="Describe card 1 image for accessibility" />
      <p align="center"><b>Card 1 Title</b><br /><sub>Short 1-line description of card 1</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="https://placehold.co/1600x1000?text=Card+2+Image+URL" width="100%" alt="Describe card 2 image for accessibility" />
      <p align="center"><b>Card 2 Title</b><br /><sub>Short 1-line description of card 2</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="https://placehold.co/1600x1000?text=Card+3+Image+URL" width="100%" alt="Describe card 3 image for accessibility" />
      <p align="center"><b>Card 3 Title</b><br /><sub>Short 1-line description of card 3</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="https://placehold.co/1600x1000?text=Card+4+Image+URL" width="100%" alt="Describe card 4 image for accessibility" />
      <p align="center"><b>Card 4 Title</b><br /><sub>Short 1-line description of card 4</sub></p>
    </td>
  </tr>
</table>

<!-- END OF PREVIEW -->

<p align="center">
    <a href="#try-it-live">Demo</a> •
    <a href="#key-features">Features</a> •
    <a href="#tech-stack">Tech Stack</a> •
    <a href="#getting-started">Getting Started</a> •
    <a href="#documentation">Docs</a> •
    <a href="#license--acknowledgments">License</a>
</p>

---

## Try it live

<!-- Replace with a 1-2 sentence invite explaining where the live deployment is hosted and how quickly a reviewer can try it without installing anything locally. -->

Live deployment: **[`https://your-demo-url.example.com`](https://your-demo-url.example.com)**.

| Role                           | Email / Username         | Password          | What to try with this account                                                                                                                |
| ------------------------------ | ------------------------ | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Role 1** _(e.g., Designer)_  | `role1-demo@example.com` | `<demo-password>` | Explain the main actions a reviewer should test as this role (e.g., inspect incoming briefs, review AI-drafted terms, authorize a proposal). |
| **Role 2** _(e.g., Client)_    | `role2-demo@example.com` | `<demo-password>` | Explain the counterpart actions to test as this role (e.g., submit a brief, review and accept a proposal, approve final delivery).           |
| **Public access** _(optional)_ | _No sign-in required_    | —                 | Link to a public entry point (e.g., `/services/<sample-slug>`) and explain what can be viewed without logging in.                            |

> [!NOTE]
> Explain what sample/seeded data already exists in the demo environment, how often the database resets (if applicable), and any demo-only limits (such as capped AI requests or disabled destructive actions).

## Key features

<!-- Use 2-4 focused subsections to expand on the highlight bullets in the header. Keep each subsection scannable: a 1-sentence framing line followed by bold-lead bullets describing concrete behavior, safeguards, or edge cases. -->

### Feature pillar 1 — _Core workflow entry_

<!-- 1-sentence summary of the primary user problem this pillar solves. -->

- **Capability name.** Explain what the user inputs or triggers here, how the interface guides them, and what structured data gets created.
- **Validation or smart behavior.** Explain any automatic checks, AI assistance, or guardrails that run behind the scenes (e.g., summarizing requirements, detecting conflicts, or warning about limits).
- **Edge-case handling.** Briefly state what happens when something is rejected, incomplete, or edited so reviewers see the system is well thought out.

### Feature pillar 2 — _Decision & approval flow_

<!-- 1-sentence summary of how decisions, permissions, or human-in-the-loop controls work. -->

- **Explicit authority.** Explain who is allowed to perform each critical action and what the system prevents (e.g., AI drafts stay private until a human approves).
- **State transitions.** Summarize the key lifecycle stages from initial request to confirmed agreement, noting what gets locked or recorded at each step.
- **Auditability.** Mention what history, timestamps, or versioned records are preserved for transparency.

### Feature pillar 3 — _Execution & delivery_

<!-- 1-sentence summary of what happens after approval until completion. -->

- **Progress visibility.** Describe how both sides track milestones, status updates, or revisions in one place.
- **File & feedback loop.** Explain how deliverables are uploaded, reviewed, and accepted or sent back for changes.
- **Completion state.** Clarify what marks a project as finished and what summary or archive remains available afterward.

## Tech stack

<!-- Summarize every major layer of the project. State the concrete technology, version (if relevant), and why it is used. -->

| Layer                   | Technology                                                                            | Role                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **Frontend**            | _Framework, UI library, styling (e.g., Next.js, React, Tailwind CSS)_                 | Explain which user-facing apps or portals this layer serves.                                  |
| **Backend API**         | _Language & framework (e.g., Go, HTTP router, auth middleware)_                       | Explain core responsibilities: access control, business rules, persistence, and job dispatch. |
| **AI / Worker**         | _Runtime, agent framework, LLM provider (e.g., TypeScript, Mastra, Claude)_           | Explain what background or AI tasks the worker executes and its authority boundaries.         |
| **Database**            | _Primary datastore & migration tool (e.g., PostgreSQL)_                               | Explain what domain entities are stored and which service owns database access.               |
| **Messaging & Storage** | _Queue/broker & object storage (e.g., RabbitMQ, S3-compatible storage)_               | Explain how async events move between services and where uploaded files live.                 |
| **Dev & CI Tooling**    | _Package manager, task runner, linters/formatters (e.g., pnpm, just, GitHub Actions)_ | Explain what automates local setup, contract checks, and CI validation.                       |

For system boundaries, data ownership, and end-to-end architecture, see [ARCHITECTURE.md](ARCHITECTURE.md).

## Getting started

### System prerequisites

<!-- List required runtimes, tools, minimum versions, and where versions are pinned in the repo. -->

- **Git, Node.js, and pnpm** — note the required versions and link to where they are declared (e.g., [`package.json`](package.json)).
- **Backend runtime & task runner** — note the required Go version (e.g., [`apps/api/go.mod`](apps/api/go.mod)), `just`, and any required linters such as `golangci-lint`.
- **Backing services** _(if needed)_ — note whether Docker / Docker Compose or local PostgreSQL, RabbitMQ, and S3-compatible storage are required.

### Environment variables

<!-- Explain where the template file lives (e.g., `.env.example`) and keep only the variables a developer actually needs to set. -->

Copy the environment template and fill in the required values:

```sh
# Replace with the actual path(s) to your .env template file(s)
cp .env.example .env
```

```dotenv
# Web — public frontend and backend API URLs
APP_URL="http://localhost:3000"
API_URL="http://localhost:8080"

# API — database, message broker, and optional object storage
DATABASE_URL="postgres://<user>:<password>@localhost:5432/<db_name>"
RABBITMQ_URL="amqp://<user>:<password>@localhost:5672/"
STORAGE_BUCKET="<optional-bucket-name>"

# Agent — LLM provider API key (explain where to obtain one)
LLM_API_KEY="<paste-provider-api-key>"
```

### Installation & running

<!-- Provide copy-pasteable commands from a fresh clone to a running local environment, noting what URL each service opens on. -->

```sh
# 1. Clone the repository
git clone https://github.com/dipshit-labs/beresin.git
cd beresin

# 2. Install dependencies across all workspaces / modules
# Replace with your actual setup command (e.g., `just setup` or `pnpm install`)
<setup-command>

# 3. Start local backing services (database, queue, storage) if required
# Replace or remove if no external services are needed yet
<infra-up-command>

# 4. Run migrations and optional demo seed data
<migrate-and-seed-command>

# 5. Start the application services
<dev-start-command>
```

Once running, list the local endpoints a developer should open:

- **Web app:** `http://localhost:<web-port>` _(explain what appears on first load)_
- **Backend API:** `http://localhost:<api-port>` _(e.g., health check or API docs path)_
- **Optional local tools:** `http://localhost:<tool-port>` _(e.g., RabbitMQ management UI or mail/storage inspector, if used)_

#### Quick run with Docker _(optional)_

<!-- Include this subsection if you ship a `docker-compose.yml` for one-command local evaluation; otherwise remove it. -->

```sh
# Explain what a single Compose command starts and which port to open afterward
docker compose up --build
```

### Development & verification

<!-- List the handful of everyday commands judges or contributors can run to verify the repo passes formatting, linting, type checks, and tests. -->

| Command           | What it does                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| `<dev-command>`   | Explain what services or watchers this starts for day-to-day development.                       |
| `<check-command>` | Explain the full verification suite (formatting, linting, type checks, contract checks, tests). |
| `<test-command>`  | Explain how to run unit or integration tests across workspaces.                                 |
| `<build-command>` | Explain how to produce a production build for verification.                                     |

## Documentation

<!-- Link to deeper repository documentation so the README stays concise while reviewers can drill into design decisions. -->

- **[Architecture](ARCHITECTURE.md)** — Explain what this document covers (applications, boundaries, data ownership, and core workflows).
- **[Glossary](GLOSSARY.md)** — Explain the canonical domain terms defined here so code, docs, and UI share one vocabulary.
- **[Architecture Decision Records](docs/adr/)** — Point to the key technical decisions recorded in ADRs (runtime choices, messaging, authority boundaries, etc.).
- **[Testing Standards](docs/TESTING_STANDARDS.md)** — Summarize what testing expectations and verification guidelines live here.
- **[Contributing](CONTRIBUTING.md)** — Point contributors to branch naming, commit conventions, and review workflow.

## License & acknowledgments

### Acknowledgments

Beresin was built for the Software Development track at Tech League 2026, hosted by GDG on Campus IPB University.

| Member                   | Role                 | Profile            |
| ------------------------ | -------------------- | ------------------ |
| Farid Firdaus            | Frontend             | `@<github-handle>` |
| Muhammad Noval Supriyadi | Backend              | `@<github-handle>` |
| Rahadian Fahri Faizani   | AI engineering       | `@<github-handle>` |
| Sorensi Davilla          | Product and research | `@<github-handle>` |

<!-- Optional: add a 1-line credit for key open-source tools, libraries, or design inspirations used in the project. -->

### License

Copyright (C) 2026 Farid Firdaus, Muhammad Noval Supriyadi, Rahadian Fahri Faizani, and Sorensi Davilla.

Beresin is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (`AGPL-3.0-or-later`).

The software license does not grant permission to use the Beresin name or logo to imply official endorsement of or affiliation with a third-party hosted service.
