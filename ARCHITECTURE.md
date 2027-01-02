# Beresin architecture

## System overview

Beresin helps individual freelance Designers assess Requests and deliver commissioned work. The Commission Agent recommends terms. The Designer decides what to offer, and the Client decides whether to accept. Neither decision depends on a running model.

The [target architecture](#target-architecture) describes planned decisions. The [existing architecture](#existing-architecture) describes the current system and operational notes. The current schemas, fixtures, and runtime govern the system. See the [glossary](GLOSSARY.md) for domain terms and the [product research](docs/research/beresin-product-and-agent.md) for the original rationale.

## Target architecture

The [HTTP contract](contracts/http/v2/openapi.yaml) and [messaging contracts](contracts/messaging/v2/) define the planned implementation. Keep the existing stack isolated until the coordinated cutover. Preserve public Service links. Drain old jobs on their original contract or keep that stack isolated. Never reinterpret an old job as a command under the new contract.

### Applications and agent roles

Next.js remains the browser application. Go owns business state, permissions, pricing, scheduling, and approvals. One independently deployable TypeScript worker uses Mastra for three roles: the Commission Agent analyzes one Commission, the Scheduling Assistant works within one Workspace, and the Service Setup Assistant helps the Designer configure Services. Use Mastra's native agent, tool, and guardrail APIs first. Run inference in the worker with provider profiles, independent of Go. Run one agent per task by default. The roles do not delegate to one another by default.

### Business access and model decisions

The worker has no direct SQL access to business data in the target architecture. Its tools call [authenticated internal Go HTTP endpoints](docs/adr/0006-scoped-go-business-tools.md) for scoped data, prices, turnaround, and Capacity. The worker sets trusted scope in Mastra's `RequestContext` from the validated invocation. Go verifies the caller and scope. Model-supplied identifiers cannot establish or expand scope.

The model interprets the Brief, decides which facts need Clarification, and composes the recommendation. Use guardrails on inputs, outputs, and risky tool calls. A keyword veto or a deterministic renderer must not replace the model's semantic judgment. Go checks citations against evidence available to the run and validates proposed effects before applying them. Keep input references and relevant tool records as evidence for Designer review, without exposing private model reasoning. The [Designer still authorizes exact Proposal terms and the Client still accepts the exact valid Proposal Version](docs/adr/0003-agent-decision-authority.md).

### Durable analysis and Clarification

Keep the [PostgreSQL command and event queue](docs/adr/0005-postgres-backed-agent-queue.md). Go validates and delivers at most one autonomous Clarification round per Commission. Only the Designer may send further rounds. Each reply starts a fresh Analysis Run linked to the Commission and the triggering reply. The run uses immutable references to the original Brief and the replies in order, including the triggering reply. Keep the context once and pass references instead of copying it into each command or run. A reply never resumes an earlier run.

Go checks the current run, input references, and business state before applying an event. Duplicate or stale events cannot send a Clarification, create a Draft, or overwrite Designer work. The worker authorizes at most two extra inference calls per Analysis Run across provider retries, Mastra repairs and queue redeliveries. Disable implicit SDK retries. Persist the charge before dispatch, including when the provider outcome is unknown. Ordinary new steps and initial Guardrail passes are not retries. Never retry stale work, denied access or hard safety rejections. A failed model call does not block valid manual actions.

### Intake and demo

Go requires a verified Client Account when a Client submits a Request. Link sign-in methods only after the person proves ownership of both. A matching email address is not proof. A Designer cannot submit a Request to their own Workspace. The demo runs the real application in a separate deployment with separate data and storage. A shared Workspace in the live deployment is not the demo boundary.

## Existing architecture

The architecture and contracts below describe the current system. The worker reads scoped PostgreSQL business data, and a Client's Clarification reply resumes the existing analysis run. The operational settings below are for the current deployable stack.

### Architecture diagram

```mermaid
flowchart LR
    User[Designer or Client] --> Web[Next.js web application]
    Web -->|REST| Go[Go backend]
    Go -->|Enqueue commands| Queue[(PostgreSQL queue tables)]
    Queue -->|Claim commands| Worker[Mastra worker]
    Worker -->|Enqueue events| Queue
    Queue -->|Claim events| Go
    Go -->|Read and write| Data[(PostgreSQL business data)]
    Worker -->|Scoped reads| Data
    Worker -->|Read and write| State[(PostgreSQL workflow state)]
    Worker -->|Model requests| Claude[Claude]
    Go -->|Manage file access| Files[(Cloudflare R2)]
```

### Application responsibilities

| Application                   | Responsibility                                                                                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web, Next.js and TypeScript   | Render public Service pages, the private Client portal and the Designer's Workspace. Fetch current state and available actions from Go, including after a page reload.                                  |
| Backend, Go                   | Serve REST requests, enforce permissions and business rules, enqueue commands and consume worker events. Return after recording a Request and its pending analysis command, without waiting for Claude. |
| Worker, TypeScript and Mastra | Run the Commission Agent with Claude, execute tools, persist workflow progress and return structured results. No browser-facing endpoint is required.                                                   |

The [independent runtime](docs/adr/0001-independent-agent-runtime.md) lets the team develop the worker without a running Go API. The two applications still share message contracts and a database read interface.

### Domain modules and ownership

Go is a modular monolith. These modules divide responsibilities within one application, not separate deployments.

| Module                | Owns                                                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Identity and access   | Designer identity (email and password), verified guest access, optional Client Accounts and authorization for private resources.          |
| Workspace and catalog | One personal Workspace per Designer, Intake controls, Services, Add-ons and the choice of a shared or Service-specific policy.            |
| Commission intake     | Requests, original Briefs and Clarification replies. The short form combines common fields with up to three Service-specific questions.   |
| Scheduling            | Working Hours, exceptions, workload, Capacity checks and Holds. Closing Intake stops new Requests without interrupting existing Projects. |
| Offers                | Private Drafts, Proposal Versions, Agreements and Change Offers.                                                                          |
| Projects and delivery | Milestones, progress, work versions, comments, point annotations, review decisions and final acceptance.                                  |

The Inbox and Project Tracker are views of the same Workspace before and after an Agreement. A Commission keeps its identity through negotiation and Project completion. New work after completion starts a new Commission.

### Database access boundaries

The three PostgreSQL stores in the diagram are logical divisions of one database. Go owns all business writes, enqueues commands, and consumes events. The worker consumes commands, enqueues events, and writes only its own workflow state, including checkpoints. Separate database permissions enforce these boundaries ([ADR 0004](docs/adr/0004-shared-database-access.md), [ADR 0005](docs/adr/0005-postgres-backed-agent-queue.md)).

[Scoped reads](docs/adr/0004-shared-database-access.md) give tools only the records needed for the current Commission, including relevant workload in its Workspace. Derive scope from the validated job, never from identifiers suggested by Claude. The model cannot run arbitrary SQL. Changes to shared reads must remain compatible with both applications during deployment.

### Agent runtime and tools

The model selects tools to read the Brief, Service Policy, structured prices, and Capacity. Inputs cover text and file metadata without image analysis. Deterministic code calculates recommended terms using Designer-set prices and turnaround in a single Workspace currency (default IDR). The model does not infer charges or availability from free text. Show the Designer relevant tool calls, summarized results, and warnings, not private model reasoning. The web application polls every two seconds while an analysis run is queued or running.

If essential Brief details are missing, the worker can request one round of Clarification. Go validates and delivers the questions without Designer approval. If the reply leaves gaps, the worker includes them in its recommendation. The Designer may bypass a pending Clarification at any time, and stale analysis results cannot overwrite Designer actions. A manual re-run starts a new analysis run without overwriting an edited Draft. The worker cannot negotiate, send a Proposal, or reserve Capacity. Go validates the recommendation and saves it as a private Draft, even if Capacity is full.

### Asynchronous messaging

Go sends commands and the worker returns events through [PostgreSQL queue tables](docs/adr/0005-postgres-backed-agent-queue.md) using `FOR UPDATE SKIP LOCKED` and optional `LISTEN/NOTIFY`. For example, Go enqueues `AnalyzeCommission` after recording a Request. If the worker emits `CommissionClarificationNeeded`, it records where to resume. Go enqueues `ResumeCommissionAnalysis` after recording the Client's reply. The worker eventually emits `CommissionAnalysisCompleted` with its recommendation.

A manual re-run starts a new run. If it uses a saved Clarification reply, the command and events identify the same reply revision. The [analysis result schema](contracts/messaging/v1/schemas/analysis-result.schema.json) defines the result fields for both the completion event and the REST recommendation. The REST response includes the run ID but omits the queue envelope.

Because the queue lives in PostgreSQL, each producer inserts outgoing messages in the same transaction as the state changes that require them, without a separate outbox publisher process. Consumers mark deliveries processed only in the same transaction that commits their durable effects.

The Go API polls the event queue and sweeps expired Proposal Versions while serving HTTP. Package the canonical schemas at `contracts/messaging/v1/schemas` alongside the repository database directory. Set `AGENT_EVENT_SCHEMAS_DIR` when deploying the schemas elsewhere.

### Human approval lifecycle

Analysis completion means the Draft is ready for review, not that anyone has accepted its terms. [Designer authority](docs/adr/0003-agent-decision-authority.md) applies even when the Client and Designer have already negotiated by direct message.

The Capacity check counts distinct existing active Projects and active Holds. Each counts once if its window shares at least one Workspace local date with the proposed window. Both windows include their start and end dates. Exclude the proposed work and the Commission's Hold if sending would replace it. Warn only when the count is strictly greater than the soft limit, which defaults to two. An equal count does not warn. A null limit disables the warning and confirmation.

1. **Review.** The Designer can edit or ignore the private Draft. Beresin retains the original AI recommendation as a read-only snapshot. The Designer sees any advisory Capacity warning and a turnaround projection based on Working Hours and exceptions. A Draft does not reserve Capacity or replace an outstanding Proposal Version. Before an Agreement, rejecting the Request or Draft closes the Commission and retains its history for audit. Go invalidates any still-valid Proposal Version and releases its Hold.
2. **Authorize and send.** Go checks the Designer's authority and the exact terms they reviewed. Before sending a Proposal Version with a promised date, Go rechecks Capacity and Hold validity. If the overlap count exceeds the soft limit, the Designer must explicitly confirm before sending. Sending supersedes any previous valid Proposal Version. For a dated version, the same transaction creates or updates the Commission's single Hold. Each Proposal Version defaults to a 72-hour validity window. The Designer can edit it before sending. Sending does not resume Claude.
3. **Accept or decline.** Go verifies the Client's access and the exact, still-valid Proposal Version. In one PostgreSQL transaction it records the Agreement, locks the applicable Hold and creates the Project in _To Do_ with its milestones. Concurrent replacement and acceptance cannot both succeed for the old version. Repeated acceptance returns the same outcome without duplicating work. If a Proposal Version expires, Go releases its Hold without closing the Commission. The Client may also decline or request changes with a short note, which releases the Hold for Designer review.
4. **Deliver.** Projects use four fixed statuses: _To Do_, _In Progress_, _In Review_, and _Completed_. Routine progress needs no approval. A formal review request concerns one work version; _Request changes_ increments used revisions and warns at the included limit without blocking goodwill revisions. Changes to scope, cost or dates require a manual Change Offer (at most one pending per Project), and existing terms apply until the Client accepts it. Only Client acceptance of the final delivery completes the Project, never upload or silence.

Keep execution, business, and board statuses separate: agent runs (`Queued`, `Running`, `WaitingClarification`, `Completed`, `Failed`), Commission lifecycle (`Open`, `Agreed`, `Completed`, `Closed`), and Project status (`To Do`, `In Progress`, `In Review`, `Completed`).

### Authentication and client access

A Designer signs in with email and password (HTTP-only session cookie) to manage their own Workspace. A Guest Client can submit a Brief without a Client Account and verifies their identity through a single-use magic link (15-minute TTL) sent by minimal transactional email. Redeeming the link sets a Commission-scoped HTTP-only session cookie. The private URL stays the same after an Agreement and does not itself grant access.

Set `WEB_BASE_URL` to the public HTTPS web origin. A verification email points to `/commissions/{commissionId}#token=…`. The web page reads the fragment and POSTs the token to the verification endpoint so the token stays out of HTTP request URLs. Set `EMAIL_FROM` and either `RESEND_API_KEY` or `SMTP_ADDR` with optional `SMTP_USER` and `SMTP_PASSWORD`. SMTP uses STARTTLS or implicit TLS on port 465. For local development, set `SMTP_ADDR=127.0.0.1:1025` for Mailpit, or set `EMAIL_LOG_LINKS=true` with a loopback web origin to log the link locally. Live Brief submission requires a configured sender. The API reserves delivery capacity before accepting the Brief and dispatches the email after the transaction commits. Clients can request a fresh link after one minute if delivery fails.

Deploy the Guest verification and resend page from [issue #16](https://github.com/dipshit-labs/beresin/issues/16) before opening live Intake. The Brief form can recover a lost receipt by retrying the same submission with its original `Idempotency-Key`. The API stores the key with the Request and returns the same Commission URL on retries, which also lets the Guest request a replacement link. Receipt recovery across separate requests requires that key.

Go checks ownership and access separately from authentication. A Commission belongs to the Designer's Workspace. An optional Client Account can manage Commissions only after the Client verifies access to each one. A matching email address does not link a Request or Commission to an account.

The poster QR preview opens the public demo Service page without login. The demo launcher offers Designer and Client entry points backed by one shared pre-seeded demo Workspace isolated from live Commissions and files. Demo account credentials cannot be changed or deleted. The demo Workspace resets automatically every 24 hours (with a manual reset option), and demo mode shows a helper banner for Guest Client verification links.

Apply [migration `00019`](database/migrations/00019_designer_slug_ownership.sql) before deploying an API that resolves Designer slug aliases. The resolver joins each current or retired slug to its original Workspace, then matches a direct Service within that Workspace. The namespace includes unpublished Workspaces. Keep the migration applied during API binary rollback so future deployments retain all reservations. Once any Designer slug has been renamed, roll back only to an alias-aware API build. If an older build is unavoidable, retired Designer URLs (including the printed poster URL if the demo slug was renamed) return `404` for public Services, Brief intake, and uploads because older builds match only `workspaces.designer_slug`; set `DEMO_AUTO_RESET=false` and avoid manual demo resets until an alias-aware API is restored, because older demo seeds write `designer_slug = 'demo-studio'` on conflict, which reclaims that slug through the trigger, increments `profile_revision`, and leaves the canonical demo slug reverted after redeployment.

The API checks the persisted demo reset deadline at startup and every minute unless `DEMO_AUTO_RESET=false`. The portable Compose setup disables scheduled resets. Set `DEMO_OPERATOR_TOKEN` to enable an operator to call `POST /api/v1/demo/reset` with a bearer credential. The same PostgreSQL lock protects manual and scheduled resets across replicas. Reseeding atomically assigns a fresh storage generation and queues the retired generation for deletion. If a manual reset commits the database reseed while immediate R2 cleanup fails, the endpoint returns `202 Accepted` (`{"resetCommitted": true, "storageCleanupPending": true}`) instead of an error; cleanup retries automatically every minute and can also be resumed manually with `POST /api/v1/demo/reset?cleanupOnly=true` without reseeding. Once a demo storage generation is active, a PostgreSQL trigger on `file_uploads` rejects demo uploads under legacy or retired prefixes, and operators should still finish retiring pre-generation API replicas before the first generation reset. Before rolling back migration `00007`, drain or reconcile `demo_storage_cleanup`; the down migration refuses to drop the ledger while pending rows remain. Cleanup sweeps retired prefixes again after the signed upload URLs expire. Keep the expiry rule for `staging/` on both buckets to expire abandoned uploads.

### File storage

Beresin uses Cloudflare R2 from the start (both production and a dedicated dev bucket) via its S3-compatible API (`aws-sdk-go-v2/service/s3`) and generic environment variables, replacing MinIO after `minio/minio` was archived in April 2026. Uploads accept PNG, JPG, WebP, and PDF files up to 10 MB each and up to five files per Brief or work version. PostgreSQL records file metadata and associates each file with its Service, Request, or Project work version. For private files, the proposed upload and download flow uses short-lived URLs issued by Go after an access check. Public work samples can appear on the public Commission page. Brief attachments, work versions, and final deliveries remain private.

For Service samples, keep the R2 bucket private and set `STORAGE_PUBLIC_BASE_URL` to a media origin that serves only keys under `public/`. Disable direct [public bucket access](https://developers.cloudflare.com/r2/buckets/public-buckets/) so the media origin controls anonymous reads and uploads under `staging/` require signed access. The API copies a validated sample to `public/` before committing the catalog update. If the update fails, the copied object can remain accessible at its direct URL until cleanup succeeds. Detaching a sample removes it from the catalog and triggers a best-effort object deletion. A shared URL may still work if deletion fails or a cached response remains. Archiving a Service removes it from public discovery and retains its samples.

Set `STORAGE_PRIVATE_BUCKET` to a separate R2 bucket with public access disabled and grant the existing `STORAGE_*` credentials access to it. Allow browser PUTs from the web origin in that bucket's CORS policy and expire objects under `staging/` via its lifecycle policy. Brief submission links a private copy after checking the uploaded content type and length. The API issues two-minute download links after verifying the current session and attachment ownership. Private objects use a Workspace-specific prefix so the demo reset can target its own objects.

Apply the [public storefront migration](database/migrations/00020_public_service_storefront.sql) and the [Brief upload claim migration](database/migrations/00022_brief_upload_claims.sql) before enabling v2 Brief upload reservations. The reservation uses the current Service publication state and can bind a file to a Request Form field. Keep the claim migration applied during API binary rollback to preserve existing field bindings.

An interrupted submission can leave an unreferenced copy under `private/commissions/` or `private/projects/`. The staging lifecycle cannot delete those copies. Storage reconciliation must check committed file references before deleting older private objects. Use the demo reset endpoint for storage cleanup on an existing demo Workspace. The seed command initializes database fixtures.

### Failure handling

Messages identify the Commission, analysis run, and input revision. Consumers record processed message IDs with their changes and check the current state before applying a result. A duplicate or stale delivery cannot create a second Draft, repeat a Clarification, or overwrite newer work.

If the worker or the model provider is unavailable, saved Requests, replies, and queued commands remain durable in PostgreSQL and resume when dependencies recover. If PostgreSQL itself is unavailable, Go cannot record new Requests or serve persisted state. Retry transient failures with backoff. Record terminal failures for the Designer without blocking manual review or valid business actions. Next.js shows pending or failed analysis separately from the saved Request. A browser that cannot reach Go must not show an unconfirmed action as complete.

### Deployment topology

Dokploy deploys three application containers on one VPS: Next.js, Go and the worker. Route public HTTPS traffic only to the web application and REST API. Keep the worker and PostgreSQL on a private network. The worker needs outbound access to Claude, and Go needs outbound access to Cloudflare R2 and the email provider. Keep model credentials out of the browser and database credentials separate per application.

Persist PostgreSQL data outside container lifetimes. A single VPS remains a shared failure point, so keep recoverable PostgreSQL backups off the host. File storage lives off-host in Cloudflare R2.

The portable Compose stack uses one database selected by `POSTGRES_DB`. The migration and role reconciliation jobs use the database owner. The API and seed command use `beresin_api` with `API_DB_PASSWORD`, and the Agent uses `beresin_agent` with `AGENT_DB_PASSWORD`. After changing a runtime password, run `docker compose` with the same `-f` options used to start the stack and `up -d --wait` to reconcile the role on the existing volume. Production Compose requires `ANTHROPIC_API_KEY` before the Agent can start. The local demo override allows the stub when the key is absent.

The private Brief evidence endpoint is opt-in. Apply migration `00013` before enabling it. Go binds a separate HTTPS listener with `INTERNAL_API_ADDR` (a private or loopback IP and port), `INTERNAL_API_TLS_CERT_FILE`, and `INTERNAL_API_TLS_KEY_FILE`. Set `INTERNAL_API_DEPLOYMENT` to the deployment in the queue generation table and provision a dedicated `INTERNAL_API_WORKER_TOKEN` per environment. Keep the listener on the service network and out of the public proxy. With all five settings unset, Go starts only its public API.

To enable the listener in Compose, provide `INTERNAL_API_DEPLOYMENT` and `INTERNAL_API_WORKER_TOKEN` to Compose, and set `INTERNAL_API_TLS_CERT_SOURCE` and `INTERNAL_API_TLS_KEY_SOURCE` to absolute host paths. The certificate must cover the `brief-evidence` DNS name, and Go's non-root container user must be able to read both mounted files. Clients on the evidence network use `https://brief-evidence:8443` and must trust the certificate's issuing CA. Run from the repository root:

```sh
docker compose -f infra/compose/compose.production.yaml \
  -f infra/compose/compose.brief-evidence.yaml up -d --build --wait
```

Once enabled, keep both Compose files in every subsequent `up` command, including runtime password rotation. The [override](infra/compose/compose.brief-evidence.yaml) attaches only the API and Agent to the internal evidence network. It binds Go to the API's static address on that network and leaves port `8443` unpublished. If the subnet overlaps an existing network, update the subnet, `ipv4_address`, and `INTERNAL_API_ADDR` together. Keep the public proxy on the public API's `8080` listener.

The first Go evidence reader allows the Brief's preferred deadline, budget, and description. It can also return the description as one persisted text block. It resolves these values from an immutable Brief revision snapshot and rejects description text containing `://`, protocol-relative links, `www.` links, `/api/v1/` or `/api/v2/` paths, or text matching upload-claim or credential patterns. Migration `00013` refuses rollback while committed v2 invocations still reference Brief evidence.

### Technology stack

| Layer                 | Choice                                                                                                                                                                              | Notes                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Web (`apps/web`)      | Next.js 16, React 19, TypeScript, Tailwind CSS v4, `@base-ui/react`, `openapi-typescript` + `openapi-fetch`, `@tanstack/react-query`, `@tanstack/react-form`, `zod`, `lucide-react` | Custom design system over Base UI headless primitives. TanStack Query handles 2-second analysis polling.    |
| API (`apps/api`)      | Go 1.27, `chi` v5 (or stdlib `http.ServeMux`), `oapi-codegen`, `pgx/v5`, `sqlc`, `goose`, `log/slog`, `aws-sdk-go-v2/service/s3`                                                    | OpenAPI-first REST server, typed SQL, `goose` migrations, Argon2id passwords, and DB-backed sessions.       |
| Worker (`apps/agent`) | TypeScript, Mastra, Anthropic Claude (Mastra model router), `pg`, `kysely`, AJV / Zod                                                                                               | Scoped PostgreSQL reads, workflow checkpoints, and structured recommendation output.                        |
| Data and queue        | PostgreSQL (`FOR UPDATE SKIP LOCKED` + optional `LISTEN/NOTIFY`)                                                                                                                    | Single datastore for business data, command and event queue tables, and worker workflow state.              |
| Storage and email     | Cloudflare R2 (dedicated dev bucket locally), Resend behind an interface (Mailpit locally)                                                                                          | S3-compatible presigned URLs and minimal magic-link transactional email.                                    |
| Testing               | Vitest + Testing Library (`apps/web`), Vitest (`apps/agent`), `node:test` (`contracts/messaging/v1`), Go `testing` + `httptest` + `testify/require` + real PostgreSQL, Playwright   | `go test -race ./...` in CI with a PostgreSQL service container; no SQL mocks for transactional invariants. |
| Tooling               | `pnpm`, `just`, `oxfmt`, `oxlint`, `golangci-lint`, GitHub Actions, Dokploy                                                                                                         | Monorepo checks, contract validation, formatting, linting, and single-VPS deployment.                       |

### Local development environment

The monorepo separates `apps/web`, `apps/api` and `apps/agent`. The [OpenAPI contract](contracts/http/v1/openapi.yaml) defines the REST API under `/api/v1`. The [message schemas](contracts/messaging/v1/schemas/) define version 1 commands and events. Use the [example payloads](contracts/messaging/v1/fixtures/) to exercise the clear Brief, Clarification pause and resume, and terminal failure flows without starting the apps. Run `pnpm contracts:check` to validate both contracts and the message examples. CI runs the same check on pushes and pull requests.

Use Docker Compose for local PostgreSQL and Mailpit. Apply the `goose` migrations and load a fictional Workspace with Services and existing Projects. Use a dedicated Cloudflare R2 dev bucket when testing uploads.

- **Web:** build against the REST contract. Use Go for end-to-end checks of private access and approvals.
- **Worker:** publish a sample analysis command and inspect the returned event without starting Go. Exercise both a complete Brief and one with unclear usage rights and overlapping deadlines.
- **Backend:** consume sample result events without calling Claude. Replay a result and deliver an older revision after a Designer edit. Neither should change the reviewed terms.
