# Analysis evidence projection and Clarification lifecycle specification

This specification defines authorized Designer and redacted Client projections, Citation inspection, Clarification round lifecycle, explicit reruns, and private worker Citation verification for GitHub issue #194 in [Module #78](https://github.com/dipshit-labs/beresin/issues/78). It reuses canonical types from [`contracts/messaging/v2/schemas/`](../../messaging/v2/schemas/), [`contracts/service-authoring/v2/schemas/service-authoring.schema.json`](../../service-authoring/v2/schemas/service-authoring.schema.json), and [`contracts/http/internal/v2/openapi.yaml`](../../http/internal/v2/openapi.yaml) without modifying them.

## Scope and proof boundary

[`contract.test.mjs`](contract.test.mjs) validates [`conformance-cases.json`](conformance-cases.json) against [`schemas/clarification.schema.json`](schemas/clarification.schema.json) and canonical messaging v2 schemas using AJV Draft 2020-12 strict mode. Cross-field checks verify projection redaction, attribution, partial reply sets, single pending round, fresh reply runs, Citation snapshot parity, and region ordering.

These checks verify specification shape and invariants only. They do not verify PostgreSQL transactions, HTTP authorization, concurrent reply races, or live model interpretation. Runtime verification targets remain:

- `apps/agent/src/mastra/agents/model-adapter.test.ts` (model decision boundary, keyword forcing/veto removal, live semantic evidence)
- `apps/api/internal/httpapi/analysis_test.go` (PostgreSQL round lifecycle, stale reply rejection, bypass/close, late event ignoring)
- `apps/web/e2e/03-ambiguous-clarification-capacity-hold.spec.ts` (Designer and Client projection views and Citation inspection)

## Settled scope vs. proposals for Team Lead approval

### Settled scope

- Immutable `RunInput`, fresh `runId` and `commandId` per reply (no resume), and exact ordered `replies` (`contracts/messaging/v2/`).
- At most one autonomous round from `CommissionAgent`, which ends that run; at most one pending round per Commission; unlimited later Designer rounds.
- Exact `SourceRef`, `Citation`, `Field`, `Block`, `FileRegion`, and `CalculationLine` definitions from `analysis-result.schema.json`.
- `Fact`, `Calculation`, and `Suggestion` authority split. Policy-only fees stay out of Quote totals until the Designer confirms a custom item.
- `CommissionServiceBasisRecord` preserving `submittedBasis` and `activeBasis` with explicit Designer rebase only (`service-authoring.schema.json`).
- Shared two-extra-inference-call retry budget (`retry-budget.schema.json`). Denials authorize zero inference retries.
- Proposal send and manual Draft edits remain decoupled from inference.

### Proposals requiring Team Lead approval

All items below are draft proposals and are not yet accepted product or API decisions:

1. Exact HTTP v2 route paths, HTTP methods, and `operationId` values in the Operations table.
2. Requiring explicit `bypass` or `close` before sending a replacement Designer round (`409 clarification_already_pending`), rather than auto-bypassing inside `POST /clarifications`.
3. Adding `POST /internal/v2/analysis-runs/evidence-verification` for worker batch Citation verification, instead of verifying solely in the Go event consumer.
4. Persisting `unansweredQuestionIds` on answered rounds instead of computing the complement on read.
5. Storing bounded `verifiedSnapshot` values at verification time so superseded Citations stay readable without re-resolving mutable storage.
6. Adding `policyOnlyFeeSuggestions` and `requiredActions` as sidecar projection fields on `DesignerAnalysisResultProjection` while keeping `analysis-result.schema.json` unchanged.
7. Exposing `offeredRightsDifference` on `ClientClarificationProjection` with `requiresSecondCheckbox: false` (shared boundary with M09).
8. Storing an optional private Designer `reason` on bypass and close dispositions, omitted from Client views.
9. Allowing a Designer round before an unused autonomous round by tracking `autonomousRoundUsed` instead of pinning the autonomous round to `roundNumber: 1`.

## Concrete operations

Go is the single authority for authorization, state transitions, evidence verification, Quote and schedule calculations, and redaction. Every response sends `Cache-Control: no-store`. Internal worker `401` responses also send `WWW-Authenticate: Bearer`.

| Method | Path                                                                                   | Operation ID                        | Security         | Request schema                        | Success response                           |
| ------ | -------------------------------------------------------------------------------------- | ----------------------------------- | ---------------- | ------------------------------------- | ------------------------------------------ |
| `GET`  | `/api/v2/workspace/commissions/{commissionId}/analysis`                                | `getDesignerCommissionAnalysis`     | `accountSession` | none                                  | `200 DesignerAnalysisProjection`           |
| `GET`  | `/api/v2/commissions/{commissionId}/clarifications`                                    | `getClientCommissionClarifications` | `accountSession` | none                                  | `200 ClientClarificationProjection`        |
| `GET`  | `/api/v2/workspace/commissions/{commissionId}/citations/{citationId}`                  | `getCitationEvidence`               | `accountSession` | none                                  | `200 CitationInspectionResponse`           |
| `POST` | `/api/v2/workspace/commissions/{commissionId}/clarifications`                          | `sendDesignerClarificationRound`    | `accountSession` | `SendDesignerClarificationRequest`    | `201 ClarificationRoundRecord`             |
| `POST` | `/api/v2/commissions/{commissionId}/clarifications/{clarificationId}/replies`          | `submitClarificationReply`          | `accountSession` | `SubmitClarificationReplyRequest`     | `202 ClarificationReplyAcceptedResponse`   |
| `POST` | `/api/v2/workspace/commissions/{commissionId}/clarifications/{clarificationId}/bypass` | `bypassClarificationRound`          | `accountSession` | `BypassClarificationRequest`          | `200 ClarificationRoundRecord`             |
| `POST` | `/api/v2/workspace/commissions/{commissionId}/clarifications/{clarificationId}/close`  | `closeClarificationRound`           | `accountSession` | `CloseClarificationRequest`           | `200 ClarificationRoundRecord`             |
| `POST` | `/api/v2/workspace/commissions/{commissionId}/analysis-runs`                           | `rerunCommissionAnalysisV2`         | `accountSession` | `RerunAnalysisRequest`                | `202 AnalysisRunSummary`                   |
| `POST` | `/internal/v2/analysis-runs/evidence-verification`                                     | `verifyAnalysisEvidence`            | `workerBearer`   | `InternalEvidenceVerificationRequest` | `200 InternalEvidenceVerificationResponse` |

Existing private worker endpoints remain canonical in [`contracts/http/internal/v2/openapi.yaml`](../../http/internal/v2/openapi.yaml): `readBriefEvidence`, `calculateRunQuote`, and `calculateRunSchedule`.

## Core invariants

### Evidence, attribution, and Service basis

- Every `Fact` (`authority: "grounded_fact"`) and `Calculation` (`authority: "deterministic_calculation"`) requires at least one verified Citation. Advice without evidence stays a `Suggestion` (`authority: "advice_only"`).
- `DesignerInstruction` and `InternalNote`, including off-platform information recorded by the Designer, always carry `attribution.actor: "designer"`, never `"client"`.
- Later text does not automatically supersede an earlier statement. `explicitCorrection` marks an intentional correction only, and a correction is not acceptance or Client consent.
- Reruns keep `serviceBasis.activeBasis` unless the Designer passes `rebaseToServiceRevision`. Mismatched `expectedServiceRevision` returns `409 service_revision_mismatch`.
- Superseded versioned sources set `verificationStatus: "historical_superseded"`, `sourceFreshness: "superseded"`, `latestSourceRevision > source.revision`, `reanalysisRecommended: true`, and `historicalPreserved: true`.
- `Block` snapshots preserve the full `passage` containing the exact `quote`. `FileRegion` snapshots use normalized `[0, 1]` bounds with `left < right` and `top < bottom`, omitting `page` for images and using 1-based `page` for PDFs. No signed storage URLs or credentials enter any projection or snapshot.

### Clarification lifecycle and late results

- `roundNumber` increases strictly per Commission. At most one round is `pending`.
- A `commission_agent` round binds `originRunId` and `originCommandId`. After an autonomous round is sent, further runs return private `suggestedQuestions` (`visibility: "private_until_sent"`).
- Partial replies are valid (`1 <= answers.length <= questions.length`). Omitted questions appear in `unansweredQuestionIds` and are never treated as inferred answers.
- Submitting a reply to the exact pending `clarificationId` records `replyRevision`, starts a fresh Analysis Run with new `runId` and `commandId`, binds exact `orderedCommittedReplies`, sets `autonomousRoundAvailable: false`, and returns a redacted `ClarificationReplyAcceptedResponse` to the Client (`reanalysisQueued: true`, no run input or Designer metadata).
- Submitting against an already answered, bypassed, or closed round returns `409 clarification_not_pending` and adds no reply or job.
- Bypass and close preserve the original round in history with immutable `disposition`. Bypassing before replacement links `replacedByClarificationId` to the later round.
- Late events from superseded or non-current `runId` values are ignored and cannot overwrite Draft edits, send another autonomous round, or reopen a Closed Commission.

### Fees, required actions, and redaction

- `PolicyOnlyFeeSuggestion` always sets `includedInQuoteTotal: false` and `requiresDesignerCustomItemConfirmation: true`. `documented_policy_fee` cites a `ServicePolicy` source. `undocumented_fee_issue` omits `suggestedAmount`.
- `RequiredActionItem` (`advisoryOnly: false`, `impliesClientConsent: false`) separates concrete business requirements (`conflicting_mandatory_dates`, `usage_rights_mismatch`, `capacity_warning`, `explicit_term_resolution`) from advisory `Suggestion` items. M09 owns enforcement and explicit send confirmation.
- `ClientClarificationProjection` exposes only sent rounds, Client answers, unanswered IDs, safe ended timestamps, and optional `offeredRightsDifference` (`requiresSecondCheckbox: false`). It rejects findings, Citations, `suggestedQuestions`, `changeGroups`, Designer reasons, origins, Service basis refs, and run metadata.
- Proposal send and manual Draft edits stay usable while analysis is pending, bypassed, closed, or failed (`proposalSendCoupledToInference: false`).

## Error model

All errors return RFC 9457 `Problem` bodies (`type`, `title`, `status`, `code`, optional `detail` and `errors[]` with JSON Pointers).

| Status | Problem codes                                                                                                                                                                                       | Rule                                                                                                                        |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `400`  | `invalid_request`                                                                                                                                                                                   | Malformed body, unknown field, or wire schema failure.                                                                      |
| `401`  | `unauthorized`, `worker_authentication_required`                                                                                                                                                    | Missing or invalid session or worker Bearer credential.                                                                     |
| `403`  | `evidence_access_denied`, `forbidden`                                                                                                                                                               | Non-disclosing denial for wrong invocation binding, mode, or authority.                                                     |
| `404`  | `not_found`                                                                                                                                                                                         | Non-disclosing denial for foreign Workspace, Commission, Clarification, or Citation.                                        |
| `409`  | `commission_not_open`, `clarification_already_pending`, `clarification_not_pending`, `autonomous_round_exhausted`, `run_in_progress`, `stale_run_input`, `stale_draft`, `service_revision_mismatch` | Lifecycle, concurrency, stale form, or silent rebase conflict.                                                              |
| `422`  | `invalid_clarification_answer`, `invalid_clarification_question`, `invalid_citation`, `invalid_evidence_locator`, `disallowed_source_attribution`                                                   | Domain or Citation verification failure with structured `errors[].pointer`. Citation reasons use `CitationRejectionReason`. |
| `503`  | `service_unavailable`                                                                                                                                                                               | Temporary outage. Does not spend or reset the inference retry budget.                                                       |

## Verification commands

```sh
./node_modules/.bin/oxfmt --check contracts/clarification/v2
./node_modules/.bin/oxlint --deny-warnings contracts/clarification/v2
node --test contracts/clarification/v2/contract.test.mjs
```
