<div align="center">
  <h1>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/wordmark-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/wordmark-light.svg" />
      <img alt="Beresin" src="./docs/assets/wordmark-dark.svg" height="40" />
    </picture>
  </h1>
  <p>Urusannya beres. Fokusmu berkarya.</p>
  <p>
    <img src="https://shieldcn.dev/group/github/dipshit-labs/beresin/ci+github/dipshit-labs/beresin/last-commit+github/dipshit-labs/beresin/license.svg?variant=branded&size=xs&font=jetbrains-mono" alt="Project Overview" />
  </p>
  <p>
    <samp>
      <a href="#features">features</a>
      •
      <a href="#setup">setup</a>
      •
      <a href="#usage">usage</a>
      •
      <a href="#demo-credentials">demo credentials</a>
      •
      <a href="#design-docs">design docs</a>
    </samp>
  </p>
</div>

Aplikasi Pemesanan dan Manajemen Komisi Berbasis Agen AI untuk Industri Kreatif.

Satu tempat untuk menyusun kebutuhan, menyepakati aturan, dan memantau progres proyek dari pesanan masuk hingga selesai.

## Features

The repository contains starter applications. The commission workflow below is planned and cannot be used yet.

- **Commission intake.** A Client submits a Brief through a Designer's public Service page.
- **Private review.** The Commission Agent recommends terms and warns if the count of overlapping active Projects and Holds exceeds the Workspace soft limit. The Designer can edit or ignore the private Draft, which does not reserve Capacity. Rejecting the Request or Draft closes the Commission and retains its history.
- **Explicit approval.** Only the Designer can authorize a Proposal. Only the Client can accept it. Acceptance records the Agreement and opens the Project.
- **Progress and delivery.** The Designer and Client can track milestones and review work. The Project completes when the Client accepts the final delivery.

## Tech stack

| Layer              | Current code                                                   | Planned role                                                                     |
| ------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Web                | [Next.js, React, and Tailwind CSS starter](apps/web/)          | Public Service pages, private Client portal, and Designer Workspace.             |
| API                | [Go entry point without an HTTP server](apps/api/)             | REST API for access control, commission rules, and worker communication.         |
| Agent              | [TypeScript entry point without a worker runtime](apps/agent/) | Mastra worker that uses Claude to review Briefs and recommend terms.             |
| Data and messaging | No integrations yet                                            | PostgreSQL for data, RabbitMQ for messages, and S3-compatible storage for files. |

## Setup

### Prerequisites

- Git, Node.js 24, and pnpm 12.29.0 or later in the 12.x series. The Node.js and pnpm requirements are declared in [`package.json`](package.json).
- `just` and Go 1.27 for the full setup. The Go version is declared in [`apps/api/go.mod`](apps/api/go.mod).
- `golangci-lint` on your `PATH` to run `just check`.

### Environment variables

The current starter requires no application environment variables, database, message broker, or API keys. You do not need a `.env` file.

### Getting started

Clone the repository and run the setup from its root:

```sh
git clone https://github.com/dipshit-labs/beresin.git
cd beresin
just setup
just dev-web
```

`just setup` installs pnpm dependencies and downloads Go modules. `just dev-web` starts the web app at [http://localhost:3000](http://localhost:3000).

For web-only development without `just` or Go, run these commands from the repository root:

```sh
pnpm install
pnpm --filter web run dev
```

To check the repository, run `just check` from the root. It generates Next.js types before the TypeScript checks, runs formatting and lint checks, and runs the Go checks, including `golangci-lint`.

## Usage

**Available now.** Start the web app and open [http://localhost:3000](http://localhost:3000). The Next.js starter page appears without a sign-in. There is no commission form yet.

**Planned example.** A Client requests a poster and specifies the dimensions, budget, and delivery date in a Brief. The Commission Agent recommends terms and reports any Capacity warning. The Designer reviews the Draft and authorizes a Proposal. Once the Client accepts the Proposal, both can track the work in the Project. The Client accepts the final poster to complete the Project.

## Demo credentials

No public deployment or demo credentials are available. The local web starter requires no account.

## Design docs

- [Architecture](ARCHITECTURE.md) describes the planned applications, data ownership, and approval flow.
- [Glossary](GLOSSARY.md) defines Commission, Brief, Proposal, and other project terms.
- [Architecture decision records](docs/adr/) explain the worker runtime, messaging, decision authority, and database access boundaries.
- [Contributing](CONTRIBUTING.md) describes branch, commit, and review practices.

## Acknowledgements

Beresin was built for the Software Development track at Tech League 2026, hosted by GDG on Campus IPB University.

- Farid Firdaus: frontend.
- Muhammad Noval Supriyadi: backend.
- Rahadian Fahri Faizani: AI engineering.
- Sorensi Davilla: product and research.

## License

Copyright (C) 2026 Farid Firdaus, Muhammad Noval Supriyadi, Rahadian Fahri Faizani, and Sorensi Davilla.

Beresin is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (`AGPL-3.0-or-later`).

The software license does not grant permission to use the Beresin name or logo to imply official endorsement of or affiliation with a third-party hosted service.
