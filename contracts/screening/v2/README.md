# Screened execution limits and safe Analysis activity specification

This specification defines mandatory Guardrail gates, step accounting, the safe Designer-facing Analysis activity projection, and separate profile and limit proposals for GitHub issue #191 in Module #75. It reuses the canonical schemas in [`contracts/messaging/v2/schemas/`](../../messaging/v2/schemas/) and does not define a second inference retry counter, alter runtime code, activate any provider, or approve model profiles or data terms.

## Proof boundary

The JSON Schema, fictional conformance scenarios, and `node:test` assertions prove this specification artifact only. They do not prove Go API authorization, PostgreSQL locks or concurrency behavior, live Guardrail quality, Vision provider behavior, or deployment readiness.

## Settled scope

These rules come directly from Module #75, issue #95, issue #106, issue #186, and `contracts/messaging/v2/`.

### Mandatory Guardrail stages

The worker runs a separate lightweight Guardrail check at three stages before any guarded boundary opens:

| Stage              | Target                                                                                                                                             | Gate invariant                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `InitialInput`     | Untrusted Brief fields, Clarification replies, and compact initial facts. Designer policy is business reference, not an authorization instruction. | Main model dispatch requires `InitialInput` verdict `Passed`.                              |
| `RiskyToolResult`  | Untrusted evidence returned by tools such as `ReadBriefEvidence` or #186 `InspectReferenceImage` (`ImageObservation`).                             | Main model consumption of a risky tool result requires `RiskyToolResult` verdict `Passed`. |
| `AutonomousOutput` | Candidate `CommissionAnalysisCompleted` recommendation or `CommissionClarificationNeeded` questions.                                               | Persisting or publishing autonomous output requires `AutonomousOutput` verdict `Passed`.   |

Each stage records one of four verdicts:

- `Passed` unlocks the guarded boundary.
- `CorrectableRejection` maps to `CorrectableGuardrailRejection` and may return internal-only concrete repair feedback for a bounded repeat on `AutonomousOutput` if the durable retry ledger has remaining capacity. Untrusted Client input and evidence are never rewritten to invent facts.
- `HardBlock` maps to `HardSafetyBlock` (`retryable: false`), spends zero extra inference calls, sends no repair feedback to the model, and terminates the run.
- `Unavailable` (`Timeout`, `ProviderUnavailable`, `RateLimited`, `InvalidStructuredOutput`, `AuthorizationDenied`, or `StaleInput`) never permits bypass. It blocks main model dispatch when `InitialInput` is unavailable, blocks tool consumption when `RiskyToolResult` is unavailable, and blocks publication when `AutonomousOutput` is unavailable.

### Accounting and the single retry budget

There is no new retry counter. All repeat inference calls share the canonical ledger in [`contracts/messaging/v2/schemas/retry-budget.schema.json`](../../messaging/v2/schemas/retry-budget.schema.json) (`schemaVersion: 2`, `runId`, `commandId`, `extraAttempts` with `maxItems: 2`).

| Category                                     | Retries charged in `extraAttempts`                                                                                                | Separate bound                                                            |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Ordinary model step (`InferenceStep`)        | `0` for the first dispatch of each logical step                                                                                   | Proposed ordinary step limit                                              |
| Initial screening (`InitialScreening`)       | `0` for the first Guardrail check of `InitialInput`, each distinct risky tool result, and each distinct candidate output revision | Proposed initial screening limit                                          |
| Scoped Go tool call (`ScopedToolCall`)       | `0`                                                                                                                               | Proposed scoped tool call limit                                           |
| Vision inspection (`VisionInspection`, #186) | `0`                                                                                                                               | Settled cap of `3` fresh inspections per Analysis Run across redeliveries |
| Repeat or repair (`ExtraInferenceAttempt`)   | `1` reserved atomically before dispatch (`Provider`, `Mastra`, or `QueueRedelivery`)                                              | Settled cap of `2` total per Analysis Run                                 |
| Queue redelivery (`queueDeliveryCount`)      | `0` unless a repeat inference is actually dispatched                                                                              | PostgreSQL queue delivery policy (separate from inference)                |

Rules enforced across every run:

- Reserve `extraAttempts` before dispatching a repeat. A timed-out dispatched repeat has an unknown provider outcome and stays charged.
- Denied access (`AuthorizationDenied`), stale or superseded work (`StaleInput`), retired fixture generation, and hard safety blocks (`HardSafetyBlock`) spend zero extra inference calls and never authorize a retry.
- Queue redelivery keeps the same `(commandId, runId)`, exact ordered `RunInput`, spent `extraAttempts`, and spent Vision inspection count. Redelivery never resets charges, reuses an `attemptId`, or opens a fresh step cap.
- Once both slots in `extraAttempts` are spent, no further inference call may dispatch even under a new step name. Late responses from timed-out calls are ignored. Redelivery settles or republishes the durable terminal outcome.
- If a run hits the proposed ordinary step cap before finishing, it stops before dispatch, spends zero extra retry calls, and terminates safely with `WorkflowFailed` (`retryable: false`).

### Alignment with #186 Vision terminology

When a run inspects a reference image under #186, this specification reuses the exact #186 terminology without modifying `contracts/http/internal/v2/`:

- Tool name: `InspectReferenceImage`.
- Allowed formats: `image/png`, `image/jpeg`, `image/webp` (PDF remains uploadable in HTTP v2 and is rejected for inspection).
- Evidence metadata: `evidenceKind: "ImageObservation"`, `trustLevel: "UntrustedReferenceEvidence"`, `businessAuthority: "None"`, `evidenceClass: "Observation"`.
- Source and locator: `File` source reference (`kind`, `id`, `revision`) and canonical `FileRegion` without `page` (`left < right` and `top < bottom` checked by Go).
- Embedded instructions inside images (`embeddedInstructionDetected: true`) are treated as untrusted data and screened under `RiskyToolResult`.
- Inspection cap: three fresh inspections per Analysis Run across redeliveries. A fourth fresh inspection returns `429 vision_inspection_limit_exceeded` without `Retry-After` and spends zero retries in `extraAttempts`.
- Storage URLs, signed URLs, `accessHandle`, bucket names, object keys, and credentials never leave Go into model context, screening records, activity projections, or Client responses.

### Safe Designer projection

`DesignerAnalysisActivityProjection` is restricted to `audience: "AuthorizedWorkspaceDesigner"` inside the owning Workspace and Commission. Go serves it without disclosing private state.

Included fields:

- Run identity and status: `runId`, `commissionId`, `workspaceId`, `status` (`Queued`, `Running`, `WaitingClarification`, `Completed`, `Failed`), `invalidated`, and revision-only `basis` (`briefVersion`, `serviceRevision`, optional `draftRevision`, `hasReplies`).
- Screening summary: per-stage `status`, `attemptCount`, and `blockedDispatchOrOutput`.
- Derived accounting: ordinary steps, initial screenings, scoped tool calls, #186 Vision inspections (`0..3`), `queueDeliveryCount`, and read-only `sharedExtraAttemptsUsed`, `sharedExtraAttemptsLimit` (`2`), and `sharedExtraAttemptsRemaining` derived strictly from `retry-budget.extraAttempts`.
- Ordered `activities`: `ToolCall` (canonical `Model`, `Preload`, or `Application` origin, `status`, `durationMs`, `summary`, `warnings`), `Screening` (`Guardrail` origin, `stage`, `verdict`, `attemptNumber`, `durationMs`), `InferenceStep` (`Application` origin, `stepNumber`, `status`, `durationMs`), and `RetryAttempt` (canonical `Provider`, `Mastra`, or `QueueRedelivery` origin, `attemptNumber`, `attemptId`, `reason`, `status`).
- Terminal outcome: when `Failed`, carries `terminalReasonCategory` and canonical `CommissionAnalysisFailed.payload` (`code`, `safeMessage`, `retryable`).
- Manual fallback: `available`, `draftPreserved` (always `true` when `Failed`), `autonomousContentSent` (always `false` on `Failed` and `Completed`), and safe `allowedActions` (`EditDraftManually`, `SaveTermsManually`, `ReviewBrief`, `StartNewAnalysisRun`).

Excluded data (enforced by `additionalProperties: false` and recursive negative checks in `contract.test.mjs`):

- Credentials, bearer tokens, cookies, API keys, and service secrets.
- System prompts, model instructions, Designer policy guidance text, and internal Guardrail repair feedback.
- Model reasoning, thinking traces, and scratchpads.
- Raw Brief text, raw evidence passages, quotes, excerpts, raw tool arguments, image bytes, stack traces, and raw provider errors.
- File access URLs, signed URLs, `accessHandle`, bucket names, object keys, and internal endpoint URLs.
- Private PostgreSQL queue metadata (`deployment`, `fixtureGeneration`, `persistedMode`, lease tokens).

### Error mapping

| Condition                                                                     | Terminal event `code`                                 | `retryable`                             | Extra retries spent       | Draft and output effect                       |
| ----------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------- | ------------------------- | --------------------------------------------- |
| Worker auth or scope denial (`401`, `403`)                                    | `AuthorizationDenied`                                 | `false`                                 | `0`                       | Draft preserved, nothing sent                 |
| Superseded run or retired generation (`409`)                                  | `StaleInput`                                          | `false`                                 | `0`                       | Draft preserved, late events ignored          |
| Guardrail `HardBlock` at any stage                                            | `HardSafetyBlock`                                     | `false`                                 | `0`                       | Draft preserved, nothing sent                 |
| Required screening unavailable (no retry used)                                | `ProviderUnavailable`, `Timeout`, or `RateLimited`    | `true` (class only, run stays terminal) | `0`                       | Bypass blocked, Draft preserved, nothing sent |
| Shared retry budget exhausted (including unavailable screening after repeats) | `RetryExhausted`                                      | `false`                                 | Existing `2` remain spent | Bypass blocked, Draft preserved, nothing sent |
| Proposed ordinary step limit reached                                          | `WorkflowFailed`                                      | `false`                                 | `0`                       | Stopped before overrun, Draft preserved       |
| #186 Vision 4th inspection denied (`429`)                                     | Non-terminal unless run cannot proceed (`ToolFailed`) | `false` if terminal                     | `0`                       | No invented observation, Draft preserved      |

Note that canonical `CommissionAnalysisFailed.schema.json` sets `retryable: true` for the five `RetryableFailureCode` values to indicate failure class eligibility before a run becomes terminal. It never authorizes reopening a terminal run.

## Proposed choices for Team Lead review

Nothing in this section is approved for live use. Provider selection, model IDs, and data terms require separate Lead approval.

### Proposed profile roles

All three entries in `ProfileProposalManifest.proposedProfiles` keep `approvalStatus: "ProposedForLeadReview"`, `providerApproved: false`, `providerId: null`, `modelId: null`, and `dataTermsApproved: false`.

| Role                      | Purpose                                                                              | Distinct from            |
| ------------------------- | ------------------------------------------------------------------------------------ | ------------------------ |
| `CommissionAnalysisMain`  | Primary reasoning and structured recommendation generation.                          | `GuardrailScreener`      |
| `GuardrailScreener`       | Lightweight screening for `InitialInput`, `RiskyToolResult`, and `AutonomousOutput`. | `CommissionAnalysisMain` |
| `VisionEvidenceInspector` | On-demand inspection of PNG, JPEG, and WebP Brief images under #186.                 | `GuardrailScreener`      |

### Proposed ordinary limits

These proposed defaults sit separately from the settled caps (`maxSharedExtraInferenceCalls: 2` and `maxVisionInspectionsPerRun: 3`):

| Field                         | Proposed default | Scope                                                                   |
| ----------------------------- | ---------------- | ----------------------------------------------------------------------- |
| `maxOrdinaryModelStepsPerRun` | `8`              | First dispatches of ordinary model steps                                |
| `maxInitialScreeningsPerRun`  | `10`             | First checks across input, risky tool results, and candidate outputs    |
| `maxScopedToolCallsPerRun`    | `12`             | Scoped Go business and evidence tool calls (Vision still capped at `3`) |
| `maxWallClockRunSeconds`      | `120`            | Total wall-clock budget for one Analysis Run                            |
| `maxPerCallTimeoutSeconds`    | `30`             | Timeout per single provider or Guardrail call                           |
| `maxRepairFeedbackChars`      | `500`            | Worker-only internal feedback length on `CorrectableRejection`          |

### Open design questions

- Should `Unavailable` on `InitialInput` screening terminate immediately with `0` retries or spend remaining shared retry credits first? Both fail closed; this specification models both paths so the Team Lead can pick one runtime default.
- Should a repaired candidate output's first screening check count as a new `InitialScreening` (bounded by `maxInitialScreeningsPerRun`) or always charge the shared `extraAttempts` ledger?
- Should the Designer projection include `proposedOrdinaryStepLimit` and `proposedInitialScreeningLimit` once Lead approves values, or omit limits from Designer UI?

## Verification

Run inside this worktree:

```bash
pnpm exec oxfmt --check contracts/screening/v2
pnpm exec oxlint --deny-warnings contracts/screening/v2/contract.test.mjs
node --test contracts/screening/v2/contract.test.mjs
```

Main agent runs `pnpm contracts:check` after wiring shared package scripts.

## What schema checks do not prove

- Go HTTP authentication, Workspace/Commission authorization, and non-disclosing denial ordering.
- PostgreSQL transaction locks, race resistance under concurrent deliveries, and reset serialization.
- Live Guardrail detection quality, prompt injection resistance, and Vision model accuracy.
- Provider data retention terms, latency, pricing, or deployment configuration.
