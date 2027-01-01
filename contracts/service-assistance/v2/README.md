# Service Setup Assistant scoped invocation, evidence, and suggestions

This specification defines private Service Setup Assistant worker invocation, allowed owner sources, destination binding, source read tool access, editable field suggestions with exact evidence, and the Designer review and application boundary for GitHub issue #192 under [Module #87](https://github.com/dipshit-labs/beresin/issues/87). It connects [`schemas/service-assistance.schema.json`](schemas/service-assistance.schema.json) with [`contracts/service-authoring/v2/README.md`](../../service-authoring/v2/README.md), [`contracts/pricing/v2/README.md`](../../pricing/v2/README.md), [`contracts/request-form/v2/schemas/request-form.schema.json`](../../request-form/v2/schemas/request-form.schema.json), and [`contracts/http/internal/v2/openapi.yaml`](../../http/internal/v2/openapi.yaml).

## Scope and proof boundary

[The conformance suite](contract.test.mjs) validates accepted and rejected fixtures in [conformance-cases.json](conformance-cases.json) against Draft 2020-12 JSON Schemas using AJV and a deterministic Node.js reference evaluator. It checks wire shapes, mode and source restrictions, private guidance isolation, citation membership, currency parity, Add-on and Request Form link uniqueness, conflict blocking, stale revision rejection, manual correction, discard isolation, and failure preservation.

These checks verify the specification only. They do not verify runtime authorization in Go, PostgreSQL row locks or transactions, queue delivery, Mastra Guardrail execution, live model providers, or web UI behavior. No existing v1 or v2 contract, route, or runtime file changes in this task.

## Settled scope vs. proposed choices requiring Lead approval

### Settled scope from Modules #74, #75, and #87

- `mode` is `"ServiceSetupAssistant"`, distinct from `"CommissionAgent"` and `"SchedulingAssistant"`.
- `contracts/messaging/v2/` analysis jobs (`AnalyzeCommission`) and events do not establish a Service setup command.
- Go owns authorization, source scoping, catalog validation, optimistic concurrency, revision assignment, and writes.
- The worker authenticates to private HTTPS internal routes with a dedicated per-environment `workerBearer` credential. These routes stay off the public web proxy and `/api/v1` and `/api/v2`.
- Commission data (`Commission`, `Brief`, `ClarificationReply`, `InternalNote`), foreign Workspace records, arbitrary external URLs, and Client content stay outside setup scope.
- Private guidance (`privatePolicyGuidance`, `serviceAgentGuidance`, option `agentGuidance`) stays separate from public terms, pricing rules, and Request Form fields. Setup reads forbid private guidance locators and suggestions forbid copying private guidance into public fields.
- Model suggestions are private and editable. Inference never mutates the catalog, infers approval, publishes a Service, or opens Intake.
- Normal catalog validation runs on explicit Designer save. Storefront publication and Intake opening require separate explicit Designer actions.

### Proposed choices requiring Lead approval

- **Route paths and operation IDs.** The workspace and private worker paths listed in the operations table below are proposals for review, not yet wired into `contracts/http/v2/openapi.yaml` or `contracts/http/internal/v2/openapi.yaml`.
- **Allowed input kinds.** This draft permits `SuppliedMaterial` (persisted owner text blocks), `WorkspaceDefaultPolicy`, and `DestinationServiceSnapshot`. Uploaded PDF, DOCX, and image sources remain deferred until explicitly approved.
- **Exact wire formats.** `InvokeServiceSetupCommand`, `SetupRunInput`, `SetupSourceReadRequest`, `SetupSourceReadResponse`, `ServiceSetupSuggestionResult`, `ApplyServiceSetupRequest`, and `DiscardServiceSetupRequest` await Lead approval.
- **Shared retry budget.** `SetupRetryBudget` mirrors the M06 two-extra-inference-call policy per `setupRunId` with automatic SDK retries disabled. Final step caps, model profile IDs, and provider data terms remain open under Modules #75 and #87.
- **`quote_only` Add-ons during existing-service setup.** This draft forbids `quote_only` option reads via `SetupFieldLocator` and forbids `linkedFormChoice` on `quote_only` suggestions. Lead must confirm whether owner-only editing suggestions may read existing `quote_only` option definitions.
- **Apply endpoint vs. client mapping.** Lead must decide whether `ApplyServiceSetupRequest` becomes a dedicated atomic Go endpoint or whether Web submits reviewed values directly to `createWorkspaceService` and `updateWorkspaceService`.

## Private invocation, sources, and tool access

Go commits an immutable `InvokeServiceSetupCommand` containing `schemaVersion: 2`, `commandId`, `mode: "ServiceSetupAssistant"`, `requestedAt`, and `SetupRunInput`. `SetupRunInput` pins:

- `workspaceId` and `setupRunId`
- `destination`: `{ kind: "new_service" }` or `{ kind: "existing_service", serviceId, boundServiceRevision }`
- `policyRevision` and Workspace `currency`
- `selectedSources`: 1 to 20 unique `SetupSourceRef` entries (`SuppliedMaterial`, `WorkspaceDefaultPolicy`, or `DestinationServiceSnapshot`), each with exact `id` and `revision`

`SetupRunInput` forbids `commissionId`, `briefVersion`, `replies`, `autonomousRoundAvailable`, raw source text, session data, URLs, and credentials. Identifiers never grant access on their own.

The worker derives `commandId`, `mode`, and `input` from trusted Mastra `RequestContext`, never from model arguments or thread IDs. On every `readSetupSource` call, Go checks in order:

1. Worker Bearer credential (`401 worker_authentication_required` with `WWW-Authenticate: Bearer`).
2. Strict wire shape (`400 invalid_request`; rejects `CommissionAgent`, `SchedulingAssistant`, `fallbackToLatest`, caller-supplied `quote`, unknown properties, and schema-disallowed locator paths before locator checking).
3. Immutable binding and Workspace scope (`403 setup_access_denied` non-disclosing on foreign Workspace, mismatched `commandId` or `setupRunId`, wrong mode, mismatched `destination`, unpermitted source kind, or wrong source `revision`).
4. Active run freshness (`409 stale_setup_run` when superseded, cancelled, completed, failed, or discarded).
5. Locator allowlist (`422 invalid_setup_source_locator` for schema-valid locators that are missing, out-of-bounds, or target forbidden fields such as `privatePolicyGuidance`, `serviceAgentGuidance`, `agentGuidance`, `quote_only`, credentials, or tokens).

All denials across `400`, `401`, `403`, `409`, and `422` are non-disclosing and authorize zero inference retries.

### Proposed operations

| Surface   | Method | Path                                                 | Operation ID             | Security         | Success |
| --------- | ------ | ---------------------------------------------------- | ------------------------ | ---------------- | ------- |
| Workspace | `POST` | `/workspace/service-setup/runs`                      | `startServiceSetupRun`   | `accountSession` | `202`   |
| Workspace | `GET`  | `/workspace/service-setup/runs/{setupRunId}`         | `getServiceSetupRun`     | `accountSession` | `200`   |
| Workspace | `POST` | `/workspace/service-setup/runs/{setupRunId}/apply`   | `applyServiceSetupDraft` | `accountSession` | `200`   |
| Workspace | `POST` | `/workspace/service-setup/runs/{setupRunId}/discard` | `discardServiceSetupRun` | `accountSession` | `200`   |
| Internal  | `POST` | `/internal/v2/setup-runs/source-evidence`            | `readSetupSource`        | `workerBearer`   | `200`   |
| Internal  | `POST` | `/internal/v2/setup-runs/suggestions`                | `submitSetupSuggestions` | `workerBearer`   | `200`   |

Every response sends `Cache-Control: no-store`. Internal `401` responses also send `WWW-Authenticate: Bearer`.

## Suggestion artifact, evidence, and privacy invariants

`ServiceSetupSuggestionResult` is an immutable private model proposal separate from Designer decisions. It always carries `proposalStatus: "private_review_required"`, `mutatesCatalog: false`, `publishesService: false`, and `opensIntake: false`. It forbids approval fields (`approved`, `approvedBy`, `approvedAt`), `serviceIntakeOpen`, and private guidance fields.

- **Target fields.** Only `name`, `summary`, `basePrice`, `baseEstimatedTurnaroundWorkingDays`, `includedRevisionCount`, `offeredUsageRights`, `termsDocument`, `addOnGroups`, and `requestFormConfig` may appear.
- **States.** Each `FieldSuggestion` has `status` of `proposed` (typed `proposedValue` plus at least 1 exact citation), `conflict` (no `proposedValue`, at least 2 citations showing the contradiction), `missing` (no `proposedValue`), or `unsupported` (no `proposedValue`, at least 1 citation).
- **Evidence binding.** Every `SetupEvidenceCitation.source` must match an exact entry in `input.selectedSources` at the same `revision`.
- **Cross-field unresolved items.** `UnresolvedSetupItem` records fees without amounts, prose-only rules, or commercial-use examples. It forbids `amount`, `price`, and `unitRule` fields and never treats a commercial-use example as a universal price or required Usage Rights category.
- **Pricing and Request Form separation.** Fixed Add-on prices and `basePrice` must match `input.currency`. `groupId`, `addOnId`, `linkedFormChoice`, and `linkedAddOnId` must be unique. Request Form choice options link to an Add-on by `linkedAddOnId` at most once and forbid copied price or turnaround fields. `quote_only` Add-ons forbid `linkedFormChoice`.
- **Private guidance isolation.** Public suggestions (`name`, `summary`, `offeredUsageRights`, `termsDocument`, `addOnGroups`, `requestFormConfig`) must not copy private guidance text.
- **Optionality.** Optional suggestions (`optional: true`) stay optional and never block apply when discarded.
- **Safe tool activity.** `toolActivity` records `toolName`, `origin` (`model_selected`, `application_preload`, or `deterministic_validation`), `outcome`, and optional `errorCode` without raw arguments, prompts, source contents, URLs, credentials, or hidden reasoning.

## Application, stale-edit, discard, and failure boundary

The Designer explicitly accepts, edits, or discards suggestions through `ApplyServiceSetupRequest` with `publishIntent: false` and `intakeIntent: false`, or discards the set through `DiscardServiceSetupRequest`.

1. **No implicit approval or direct accept of unresolved items.** Decisions cannot `accept` a `conflict`, `missing`, or `unsupported` suggestion (`422 invalid_suggestion_decision`). Every `blocksApply: true` unresolved item requires an explicit `edit` decision or `manualOverrides` entry on an affected field (`422 unresolved_setup_conflict`).
2. **Stale edit protection.** For `existing_service` destinations, if `destination.boundServiceRevision` differs from the current Service revision, Go returns `409 service_changed` and preserves the newer manual Service state. If `expectedPolicyRevision` differs from the current Workspace policy revision, Go returns `409 policy_changed`.
3. **Discard isolation.** `DiscardServiceSetupRequest` marks the setup run `discarded` and leaves the Service revision, policy revision, public read, and Quote calculation unchanged. Applying a `discarded` run returns `409 stale_setup_run`.
4. **Provider or Guardrail failure isolation.** A failed setup run (`Timeout`, `ProviderUnavailable`, `RateLimited`, `GuardrailBlocked`, `GuardrailUnavailable`, `RetryExhausted`) leaves existing manual Service edits untouched and never blocks a normal manual catalog save.
5. **Public projection isolation.** Before an explicit Designer draft save and a separate explicit storefront publication action, `getPublicServiceDetail` and Quote calculations remain unchanged.

## Error codes

| Status | Code                              | Condition                                                                                        | Retry inference |
| ------ | --------------------------------- | ------------------------------------------------------------------------------------------------ | --------------- |
| `400`  | `invalid_request`                 | Wire schema failure, wrong mode, forbidden properties, `fallbackToLatest`, or caller `quote`.    | No              |
| `401`  | `worker_authentication_required`  | Missing, malformed, revoked, or cross-environment internal worker Bearer credential.             | No              |
| `403`  | `setup_access_denied`             | Non-disclosing denial for foreign Workspace, wrong binding, wrong source revision, or bad scope. | No              |
| `404`  | `not_found`                       | Non-disclosing owner lookup miss for a `setupRunId` or `suggestionSetId`.                        | No              |
| `409`  | `stale_setup_run`                 | Setup run is superseded, cancelled, completed, failed, or discarded.                             | No              |
| `409`  | `service_changed`                 | Existing Service revision changed since setup binding. Preserves newer manual edits.             | No              |
| `409`  | `policy_changed`                  | Workspace default policy revision changed since setup binding or review.                         | No              |
| `422`  | `invalid_setup_source_locator`    | Missing, out-of-bounds, or forbidden locator including private guidance fields.                  | No              |
| `422`  | `private_guidance_copy_forbidden` | Public suggestion text copies private guidance.                                                  | No              |
| `422`  | `currency_mismatch`               | Suggested `basePrice` or fixed Add-on currency differs from `input.currency`.                    | No              |
| `422`  | `invalid_linked_form_choice`      | Duplicate `linkedAddOnId`, mismatched `linkedFormChoice`, or `quote_only` link.                  | No              |
| `422`  | `invalid_suggestion_decision`     | Direct `accept` of a `conflict`, `missing`, or `unsupported` suggestion, or mismatched target.   | No              |
| `422`  | `unresolved_setup_conflict`       | Blocking conflict or unresolved item left without manual correction or override on apply.        | No              |
| `503`  | `service_unavailable`             | Go API or database temporarily unavailable. Does not spend or reset the retry budget.            | Budget-gated    |

## Downstream identity and basis shapes

Downstream Web, Go, and AI consumers reference these opaque UUID and revision bindings:

- `setupRunId` (`Id`), `commandId` (`Id`), `suggestionSetId` (`Id`), `suggestionId` (`Id`), `itemId` (`Id`)
- `destination`: `{ kind: "new_service" }` or `{ kind: "existing_service", serviceId, boundServiceRevision }`
- `policyRevision` (`Revision`), `currency` (`CurrencyCode`)
- `selectedSources[]`: `{ kind, id, revision }` where `kind` is `SuppliedMaterial`, `WorkspaceDefaultPolicy`, or `DestinationServiceSnapshot`
- `proposalStatus: "private_review_required"`, `mutatesCatalog: false`, `publishesService: false`, `opensIntake: false`
