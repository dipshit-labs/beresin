# Private Commission conversation, selected sources, and proposed grouped Draft edits

This contract specifies [M13.1 #197](https://github.com/dipshit-labs/beresin/issues/197) under [Module #84](https://github.com/dipshit-labs/beresin/issues/84). It defines wire schemas and conformance rules for single-Commission private conversations, explicit source selection, Working Context compaction summaries, advisory consistency checks, and proposed grouped Draft edits anchored to an exact saved Draft revision.

## Scope and proof boundary

This directory contains four artifacts:

1. `README.md` defines operations, record separation, invariants, errors, settled scope, and proposed choices awaiting Team Lead approval.
2. `schemas/conversation.schema.json` defines JSON Schema 2020-12 wire shapes referencing `contracts/messaging/v2/schemas/common.schema.json` and `contracts/messaging/v2/schemas/analysis-result.schema.json` directly.
3. `conformance-cases.json` provides fictional valid and rejected cases covering all #197 and #84 scenarios.
4. `contract.test.mjs` validates fixtures against the JSON Schema, messaging v2 schemas, HTTP v2 `Problem` shape, and cross-field conformance invariants using `node:test` and AJV.

These checks prove contract validity only. They do not prove Go authorization enforcement, PostgreSQL transactional locking or autosave races, worker execution, live model providers, or UI behavior. No runtime services, UI, `contracts/http/v2/openapi.yaml`, `contracts/messaging/v2/`, or `package.json` change in this task.

## Separation of records

Five categories stay strictly separate:

| Category                                   | Contract representation                                                                                                 | Client visible              | Business record or approval                              |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------------------------------------- |
| Private Conversation History               | `ConversationTurn` (`recordKind: "private_conversation_history"`)                                                       | No (`clientVisible: false`) | No (`isBusinessRecord: false`, `isApproval: false`)      |
| Selected authorized context                | `ContextBinding` and `SourceSelectionItem`                                                                              | No                          | No. IDs never grant access.                              |
| Working Context summaries                  | `WorkingContextSummary` (`recordKind: "working_context_summary"`)                                                       | No (`clientVisible: false`) | No. Never deletes history or evidence.                   |
| Proposed grouped edits and advisory checks | `ProposedEditBatch`, `AdvisoryConsistencyCheck`                                                                         | No (`clientVisible: false`) | No. Arrival never mutates the Draft or sends a Proposal. |
| Durable business records                   | Commission, Brief, Internal Note, `QuoteCalculation`, `ScheduleCalculation`, Draft, Proposal Version, Activity Timeline | Projected by M09 #79        | Yes. Owned by Go only.                                   |

Designer corrections and off-platform accounts keep `authorKind: "Designer"` and `origin: "designer_correction"` or `"designer_off_platform_account"`. Model outputs keep `authorKind: "CommissionAgent"` with `profileBinding`. Findings reuse canonical `messaging/v2` `Finding`: `Fact` and `Calculation` require citations (`Calculation` includes a `CalculationRef`), while `Suggestion` does not require a citation for professional advice.

## Exact Draft basis without cloning #190

Every conversation turn, proposal batch, compare result, decision request, and advisory check anchors to `DraftBasis`:

- `commissionId`: Commission UUID
- `draftRevision`: 1-based saved Draft `Revision`

This matches `contracts/proposal/v2` `DraftBasisRef` (no separate `draftId`), `messaging/v2` `RunInput` (`commissionId` and optional `draftRevision`), and the current Go store (`apps/api/internal/commission/draft.go`). It intentionally omits Draft term bodies, pricing totals, confirmation flags, and Proposal Version fields owned by #190.

`ProposedEditGroup.changeGroup` references canonical `messaging/v2` `ChangeGroup` (`changeGroupId`, `dependsOn`, `terms` with `summary`, `scope`, `usageRights`). Dependent custom Quote item confirmation and recalculated total suggestions remain an open Team Lead extension proposal rather than duplicating #190 fields here.

## Proposed operations

All operations are single-Commission Designer operations scoped by the authenticated session cookie and route `commissionId`. Every response sets `Cache-Control: no-store`. None can send Client messages or accept a Proposal. When an action starts an Analysis Run, it uses the existing `AnalyzeCommission` command, events, and retry budget in `contracts/messaging/v2/`.

| Proposed HTTP operation                                                                                          | Request / Response schemas                                             | Behavior                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /workspace/commissions/{commissionId}/conversation`                                                         | `GetConversationResponse`                                              | Returns private history, active summary, `currentDraftBasis`, `availableSources`, `editBatches`, `advisoryChecks`, and `profileAssumptions`.                    |
| `POST /workspace/commissions/{commissionId}/conversation/messages`                                               | `PostConversationMessageRequest` / `PostConversationMessageResponse`   | Appends a Designer turn with explicit `selectedSources` and `instructionRefs`. Optionally starts a new Analysis Run via `messaging/v2`. Never writes the Draft. |
| `PUT /workspace/commissions/{commissionId}/conversation/selected-sources`                                        | `UpdateSelectedSourcesRequest` / `UpdateSelectedSourcesResponse`       | Updates selected authorized source revisions for future turns and reruns. Internal Notes require explicit Designer selection.                                   |
| `GET /workspace/commissions/{commissionId}/conversation/edit-batches/{batchId}/compare`                          | `CompareProposedEditsResponse`                                         | Compares a proposed batch against `currentDraftBasis` without mutating the Draft. Flags `Fresh` or `Stale` and `changedContextKinds`.                           |
| `POST /workspace/commissions/{commissionId}/conversation/edit-batches/{batchId}/decisions`                       | `DecideProposedEditGroupsRequest` / `DecideProposedEditGroupsResponse` | Atomically applies accepted groups and records rejected groups against `expectedDraftBasis === basedOnDraftBasis === currentDraftBasis`.                        |
| `POST /workspace/commissions/{commissionId}/conversation/advisory-checks/{checkId}/findings/{findingId}/dismiss` | `DismissAdvisoryFindingRequest` / `DismissAdvisoryFindingResponse`     | Dismisses an advisory finding. Does not satisfy M09 #79 deterministic checks or required confirmations.                                                         |

## Invariants

1. **Single-Commission authority.** Scope comes from the authenticated session and route `commissionId`, never from a model argument, body `workspaceId`, or borrowed `threadId`/`conversationId`. Foreign or Client callers receive uniform non-disclosing `403` or `404`.
2. **Explicit source authorization.** Go verifies every `selectedSources` and `instructionRefs` entry against the Commission, Workspace, and exact revision on every read, turn, and rerun. Revoked or foreign sources fail with `403 source_access_denied` and never fall back to the latest revision. `InternalNote` sources are excluded unless explicitly selected (`selectedByDesigner: true`).
3. **Compaction preserves history and evidence.** `WorkingContextSummary` references `compactedFromSequence`, `compactedThroughSequence`, and `compactedTurnIds`. `originalHistoryDeleted` and `originalEvidenceDeleted` are always `false`. `preservedCitations` stay tied to their original source revisions while `currentContextBinding` carries fresh facts separately. Future turns and reruns must exclude summary content derived from any source that is no longer eligible, including a deselected or revoked `InternalNote` or a revoked source revision. Excluding that content from model context never deletes private history or preserved citations.
4. **Atomic grouped edits and exact revision check.** Accepting a group requires including every unapplied transitive `dependsOn` group within the same batch (`422 incomplete_dependency_closure` otherwise). Dependency cycles are rejected (`422 dependency_cycle_invalid`). Accepting and rejecting the same group fails with `409 conflicting_group_decision`. Accepting against a moved Draft revision fails with `409 stale_draft_revision` without overwrite, silent merge, or partial application.
5. **No implicit approval, sending, or overwrite.** Agent result arrival sets `draftMutatedOnArrival: false`, `proposalSent: false`, `clientVisible: false`, and `approvalGranted: false`. Accepting a group mutates only the private Draft (`proposalSent: false`, `capacityReserved: false`, `approvalGranted: false`).
6. **Non-blocking advisory check and manual fallback.** `AdvisoryConsistencyCheck` sets `advisory: true`, `blocksManualSave: false`, `blocksValidSend: false`, `satisfiesRequiredConfirmation: false`, and `manualContinuationAllowed: true`. Unavailable or failed inference returns safe failure codes without raw provider errors or stack traces, leaving manual Draft editing, autosave, and valid sends unblocked.
7. **Idempotent replay.** Replaying a mutation with the same `idempotencyKey` and identical payload returns the recorded outcome (`replayed: true`) with zero duplicate turns, Draft increments, or inference calls. Reusing an `idempotencyKey` with a different payload fails with `409 idempotency_key_conflict`.
8. **Client projection isolation.** `ClientCommissionProjection` forbids `conversationId`, `turns`, `activeSummary`, `selectedSources`, Internal Notes, hidden reasoning, `editBatches`, and `advisoryChecks`.

## Errors

Error responses reuse the RFC 9457 `Problem` shape from `contracts/http/v2/openapi.yaml` (`type`, `title`, `status`, `code`, optional `detail` and `errors`).

| HTTP status | `code`                           | Meaning                                                                                              |
| ----------- | -------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `403`       | `conversation_access_denied`     | Client, wrong Designer, wrong Workspace, or borrowed thread ID.                                      |
| `403`       | `source_access_denied`           | Uniform non-disclosing denial for revoked or foreign source references.                              |
| `403`       | `internal_note_not_selected`     | Attempted read or citation of an unselected Internal Note.                                           |
| `403`       | `client_send_forbidden`          | Conversation or Agent path attempted to send Client-facing content.                                  |
| `404`       | `conversation_not_found`         | Commission conversation does not exist inside the caller's Workspace.                                |
| `409`       | `stale_draft_revision`           | Draft moved ahead of `expectedDraftBasis` or `basedOnDraftBasis`. Compare and refresh or regenerate. |
| `409`       | `stale_edit_group`               | Target group is already decided, stale, or superseded.                                               |
| `409`       | `context_changed`                | Brief, Service, selected sources, or replies changed since the referenced run or turn.               |
| `409`       | `conflicting_group_decision`     | Same group both accepted and rejected, or accepting a dependent of a rejected group.                 |
| `409`       | `idempotency_key_conflict`       | `idempotencyKey` reused with a different request payload.                                            |
| `422`       | `incomplete_dependency_closure`  | Partial accept omits an unapplied transitive `dependsOn` group.                                      |
| `422`       | `dependency_cycle_invalid`       | Proposed edit batch contains a cycle in `dependsOn`.                                                 |
| `422`       | `invalid_change_group_reference` | Duplicate or unknown group ID, or `dependsOn` pointing outside the batch.                            |
| `503`       | `inference_unavailable`          | Inference unavailable. Safe failure; manual Draft save and send remain allowed.                      |

## Settled scope vs proposed choices requiring Team Lead approval

### Settled inputs reused unchanged

- Single-Commission scope, Go authority, and private vs Client separation from #84, `ARCHITECTURE.md`, and `GLOSSARY.md`.
- `Id`, `Revision`, `Instant`, `Text`, `RunInput`, `SourceRef`, `Citation`, `Finding`, `ChangeGroup`, and retry accounting from `contracts/messaging/v2/`.
- `Problem` RFC 9457 shape and `Cache-Control: no-store` from `contracts/http/v2/openapi.yaml`.
- Non-disclosing denial pattern from `contracts/http/internal/v2/openapi.yaml` and `contracts/handoff/v2/`.
- No autonomous Client send, no Draft overwrite, and mandatory M09 #79 confirmations before sending.

### Proposed choices awaiting Team Lead approval

- **Profile IDs and defaults.** `ProfileBinding` models separate `Conversation`, `Summarization`, and `ConsistencyCheck` profile slots. Fictional IDs such as `proposed:conversation-default-v1` carry `approvalStatus: "proposed_unapproved"`. Lead approves actual profile IDs, model choices, and whether `ConsistencyCheck` shares the `Conversation` profile.
- **Compaction and history policy.** Trigger threshold, summary invalidation mechanism (for example, re-summarizing or omitting an ineligible summary at context assembly while always excluding content derived from deselected or revoked sources under invariant 3), append-only vs editable/deletable turns, export/deletion behavior, and retention window (including M20 ownership boundary).
- **HTTP route registration.** Exact paths under `contracts/http/v2/openapi.yaml` (not edited in this PR) and pagination defaults for `turns`.
- **Advisory dismissal scope.** Whether a dismissed finding stays dismissed across later Draft revisions or reopens when affected Draft terms change (proposed: tied to `draftBasis`).
- **Extending `messaging/v2` `ChangeGroup.terms`.** Current canonical `ChangeGroup.terms` supports `summary`, `scope`, and `usageRights` only. Confirming a custom Quote item and recalculated total together requires an approved `messaging/v2` extension referencing #190 Draft term fields and `CalculationRef`.
- **Reject cascade rule.** Whether rejecting a dependency automatically marks dependents `BlockedByDependency` (proposed here) or requires listing all dependents in `rejectGroupIds`.
- **Selection record alignment with #202.** `SourceSelectionItem` carries an optional `selectionId` compatible with `contracts/organization/v2` (`#202`). Aligning `selectionState: "unselected"` vs `"deselected"` and whether `RunInput` carries `preferenceRefs` remain open Lead decisions.
- **Bounds and idempotency retention.** Max `selectedSources` per request, turn text length limits, and `idempotencyKey` retention window.

## Verification

```sh
pnpm exec oxfmt --check contracts/conversation/v2
pnpm exec oxlint --deny-warnings contracts/conversation/v2
node --test contracts/conversation/v2/contract.test.mjs
```
