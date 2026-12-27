# Coding standards

These standards cover code decisions that automated checks do not settle. The repository configuration defines formatting and other mechanical rules.

## Application boundaries

**Go owns business writes.** The [Proposal handlers](apps/api/internal/httpapi/proposals.go) decode requests and [map failures to API problems](apps/api/internal/httpapi/commissions.go). Keep business rules and transaction boundaries in the Go code that performs the write, as in the [commission store](apps/api/internal/commission/proposals.go), so every caller gets the same checks.

**Render the state and available actions Go returns.** Show success only after Go confirms the change. Preserve session credentials, response status, and the problem body in the [HTTP transport](apps/web/src/lib/api/http-transport.ts) and [Next.js proxy](apps/web/src/app/api/v1/[...path]/route.ts). Keep private responses out of public caches.

**Go saves Requests and Clarification replies without waiting for analysis.** The [worker](apps/agent/src/worker/commission-worker.ts) persists workflow progress and returns structured results. Calculate quotes and Capacity with deterministic code using configured prices, Working Hours, and existing commitments. The model selects tools rather than inferring prices or availability from free text. See [application responsibilities](ARCHITECTURE.md#application-responsibilities) and [agent runtime and tools](ARCHITECTURE.md#agent-runtime-and-tools).

## Decision authority and access

**Use verified sessions to scope private access.** In the [Proposal handlers](apps/api/internal/httpapi/proposals.go), the Designer's session supplies the Workspace. A Guest Client session must match the requested Commission. Use that scope for reads and writes. A route ID identifies the target. Neither the ID nor a matching email grants access. See [authentication and client access](ARCHITECTURE.md#authentication-and-client-access).

**Scope worker tools to the validated job.** Derive the Commission, Workspace, and relevant input revision from the [validated command](apps/agent/src/worker/commission-worker.ts), not from model-supplied selectors. To calculate workload, the [scoped repository](apps/agent/src/db/scoped-repository.ts) can read other Commissions only in the Workspace that owns the scoped Commission. Use both query predicates and [database role grants](database/migrations/00002_agent_role_permissions.sql). The worker consumes commands, enqueues events, and writes its own workflow state. Its access to business data is read-only. See [ADR 0004](docs/adr/0004-shared-database-access.md).

**The Designer authorizes the Proposal Version.** Go saves a recommendation as a private Draft. The worker cannot send a Proposal or reserve Capacity. `SendProposal` checks the exact saved Draft revision the Designer reviewed. A Client creates an Agreement only by accepting the exact, still-valid Proposal Version. Go can validate and deliver one round of Clarification without Designer approval when the Brief lacks essential information. See the [Glossary](GLOSSARY.md) and [ADR 0003](docs/adr/0003-agent-decision-authority.md).

## Live state and atomic effects

**Queue effects and acknowledgments commit together.** Record an incoming message as processed in the same transaction as its durable effect. Insert an outgoing message in the transaction that commits the state change that needs it. For example, [Go analysis](apps/api/internal/commission/analysis.go) saves a new run with its command. The [Go event consumer](apps/api/internal/commission/event_consumer.go) validates the payload and matches its Commission, run, and input revision against live state before applying a result. Duplicate or stale completions cannot create another Draft, repeat a Clarification, or overwrite newer work. See [ADR 0005](docs/adr/0005-postgres-backed-agent-queue.md).

**Claims expire. Replays return the recorded result.** In the [worker command queue](apps/agent/src/queue/command-queue.ts), reclaim expired claims with attempts left and record a terminal outcome when the final claim expires. Only the current lease holder can publish. For an already processed command, the [worker](apps/agent/src/worker/commission-worker.ts) returns the saved status without rerunning the model or requiring the original input to still be current.

**Live Commission state decides competing actions.** Acceptance and replacement compete for the same Commission. Acceptance cannot bind a superseded Proposal Version. It records the Agreement, locks the applicable Hold, and creates the Project in one transaction. A retry returns the existing outcome without creating a second Project. See the [approval lifecycle](ARCHITECTURE.md#human-approval-lifecycle).

**Keep analysis run status separate from the Commission lifecycle and the Project board.** A failed run must not block manual review or any other valid business action. See [failure handling](ARCHITECTURE.md#failure-handling).

## Wire semantics and recovery

**A Workspace patch distinguishes omission, `null`, and `0`.** In [`WorkspacePatch`](contracts/http/v1/schemas/catalog.yaml), omitting `capacitySoftLimit` leaves it unchanged. An explicit `null` disables it. An explicit `0` is invalid. Preserve these distinctions in the [handler](apps/api/internal/httpapi/workspace.go) and [store update](apps/api/internal/catalog/workspace.go).

**Preserve the structured problem fields callers use to recover.** When sending a Proposal requires fresh Capacity confirmation, [Go](apps/api/internal/httpapi/commissions.go) returns `409` with the `capacity_confirmation_required` code and fresh counts in `capacity`, as defined in the [HTTP contract](contracts/http/v1/paths/commissions.yaml). The [web approval action](apps/web/src/features/workspace/inbox/commission-detail-view.tsx) uses all three to show the new counts and require the Designer to confirm them.

**Reuse one schema for data shared by REST and the queue.** The [REST Recommendation](contracts/http/v1/schemas/commissions.yaml) and [completion event](contracts/messaging/v1/schemas/CommissionAnalysisCompleted.schema.json) reference the [same analysis result schema](contracts/messaging/v1/schemas/analysis-result.schema.json) rather than defining the same fields twice.

## Deployment compatibility

**Shared changes must tolerate separate deployments or specify a required rollout order.** Go and the worker can deploy independently under [ADR 0001](docs/adr/0001-independent-agent-runtime.md) and [ADR 0004](docs/adr/0004-shared-database-access.md). At each rollout step, deployed queries must work with the current schema and role grants. Deployed consumers must handle both new messages and messages already queued. For example, an `agent_briefs` migration must let the deployed [Brief reader](apps/agent/src/db/scoped-repository.ts) select `version` under the worker role and get the intended revision.

**Retire API replicas that lack support for storage generations before the first demo generation reset.** Once a generation is active, the trigger rejects demo uploads under legacy or retired prefixes. Drain or reconcile pending cleanup before rolling back [migration `00007`](database/migrations/00007_demo_storage_generations.sql), which removes the cleanup ledger. See the [rollout instructions](ARCHITECTURE.md#authentication-and-client-access).

## Testing

**Assert observable behavior through the affected public interface, changes to test discovery or check configuration must still select the affected test files.**

See the [testing standards](docs/TESTING_STANDARDS.md) for choosing a test boundary, using fakes, and configuring test discovery.

## Frontend design and copy

**Review UI changes in `apps/web` against [DESIGN.md](DESIGN.md), the [frontend standards](docs/FRONTEND_STANDARDS.md), and the installed `better-*` skills (`better-interface`, `better-accessibility`, `better-colors`, `better-layout`, `better-motion`, `better-typography`, `better-ui`, `better-writing`).** Confirm visual craft stays calm and flat two-tone, sample data uses varied Indonesian creative commissions without recycled clichés, SVG or scroll motion respects `prefers-reduced-motion`, and all copy follows active voice, one idea per sentence, sentence case headings, straight quotes, zero em or en dashes, plain words without AI filler or abstract metaphor nouns, casual Bahasa Indonesia voice, and `tabular-nums` Rupiah formatting.
