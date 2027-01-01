# Scope change assistance and manual Change Offer handoff specification

This draft contract covers GitHub issue #203 under parent Module #86. It defines private feedback analysis, cited scope-change findings, editable private Change Offer suggestions, explicit manual handoff, and the Client-redacted manual Change Offer lifecycle.

## Scope and proof boundary

Artifacts in this folder:

1. `README.md` lists operations, authorization rules, staleness boundaries, error codes, invariants, and open proposals for Lead review.
2. `schemas/scope-change.schema.json` defines strict Draft 2020-12 schemas that `$ref` canonical definitions in `contracts/messaging/v2/schemas/` and `contracts/service-authoring/v2/schemas/`.
3. `conformance-cases.json` provides fictional paired valid and rejected examples covering #203 acceptance cases.
4. `contract.test.mjs` validates the schemas and examples with AJV 2020-12 strict mode and `node:test`.

Schema checks prove wire shape, required conditional fields, and Client projection redaction only. They do not prove Go authorization, PostgreSQL concurrency or locking, queue replay, or live worker inference. Separate runtime tests under Module #86 and Module #10 verify those behaviors.

## Canonical reused references

- From #195: `ProjectIdentityBasis` binds `projectId`, `agreementId`, `commissionId`, `workspaceId` (server and Designer only), `clientAccountId`, `proposalVersion` (`ProposalVersionRef`), `status`, `createdAt`, `agreementDates` (`{ startDate, deliveryDate } | null`), `convertedFromHoldId`, `includedRevisionCount`, `usedRevisions`, `milestones`, and `currentTerms` (`FrozenProposalTermsSnapshot`).
- From #198: immutable triples `{ projectId, workVersionId, version }` (`WorkVersionRef`) and `{ projectId, agreementId, termsRevision }` (`EffectiveTermsBasisRef`), plus `{ projectId, workVersionId, version, fileId, fileRevision }` (`WorkVersionFileRef`) for pinned images. Positive integers (`Revision`) govern `version`, `fileRevision`, `termsRevision`, `feedbackRevision`, and `projectRevision`.
- From `contracts/messaging/v2/schemas/`: `Id`, `Text`, `Instant`, `NonnegativeInteger`, `Revision`, `RetryableFailureCode`, `CalculationRef`, `CalculationLine`, `Field`, `Block`, and `FileRegion`.
- From `contracts/service-authoring/v2/schemas/service-authoring.schema.json`: `Money`, `IncludedRevisionCount`, and `FrozenProposalTermsSnapshot`.
- From `apps/api/internal/commission/project_change_offers.go`: `ProposedTermsDiff` mirrors `ChangeOfferTerms` (`amount`, `scope`, `deliveryDate`) using v2 `Money` and calendar `Date`.
- From `docs/adr/0006-scoped-go-business-tools.md`: the worker reads feedback and terms through authenticated internal Go HTTP endpoints using trusted Mastra `RequestContext`, never model-supplied tenant identifiers.

## Operations and transports

All HTTP responses send `Cache-Control: no-store`. Internal `401` responses also send `WWW-Authenticate: Bearer`.

| Surface          | Operation                                  | Actor and auth                         | Request / command schema             | Response / event schema                                                                     |
| ---------------- | ------------------------------------------ | -------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------- |
| Queue command    | Start private feedback analysis            | Go enqueue transaction                 | `AnalyzeProjectFeedbackCommand`      | `ScopeAnalysisStartedEvent`, `ScopeAnalysisCompletedEvent`, or `ScopeAnalysisFailedEvent`   |
| Internal HTTP v2 | Read scoped feedback or terms evidence     | Worker (`workerBearer`, private HTTPS) | `ProjectFeedbackEvidenceReadRequest` | `ProjectFeedbackEvidenceReadResponse`                                                       |
| Designer HTTP v2 | Edit private Change Offer suggestion       | Owning Designer (`accountSession`)     | `EditPrivateSuggestionRequest`       | `PrivateChangeOfferSuggestion`                                                              |
| Designer HTTP v2 | Discard private Change Offer suggestion    | Owning Designer (`accountSession`)     | `DiscardPrivateSuggestionRequest`    | `PrivateChangeOfferSuggestion`                                                              |
| Designer HTTP v2 | Hand off reviewed suggestion to form draft | Owning Designer (`accountSession`)     | `ManualChangeOfferHandoffRequest`    | `ManualChangeOfferHandoffResult` (`offerSent: false`, `requiresExplicitDesignerSend: true`) |
| Designer HTTP v2 | Send manual Change Offer                   | Owning Designer (`accountSession`)     | `ManualChangeOfferSendRequest`       | `DesignerChangeOfferView`                                                                   |
| Client HTTP v2   | Read pending or historical Change Offer    | Owning Client (`accountSession`)       | Project and offer path IDs           | `ClientChangeOfferView`                                                                     |
| Client HTTP v2   | Accept or decline exact pending offer      | Owning Client (`accountSession`)       | `ClientChangeOfferDecisionRequest`   | `ChangeOfferDecisionResult`                                                                 |

## Role, authorization, and staleness boundaries

Go enforces checks in order on every call:

1. Authenticate caller (session cookie for Web routes, dedicated environment Bearer token for internal worker routes).
2. Validate strict wire shape and reject unknown properties, missing required fields, or read-only overrides with `400 invalid_request`.
3. Verify immutable ownership and binding:
   - Designer calls require Workspace ownership of `projectId`.
   - Client calls require `clientAccountId` ownership of `projectId`.
   - Worker calls verify `commandId`, `input.runId`, `workspaceId`, `commissionId`, `projectId`, `agreementId`, ordered `feedbackSources`, ordered `selectedInternalNoteRefs`, and exact `effectiveTermsBasis`.
   - Cross-Project, cross-Workspace, wrong-role, or unauthorized source references return non-disclosing `403 scope_access_denied` (or `404 not_found` on public-facing Web routes) without revealing whether foreign records exist.
4. Verify freshness without falling back to latest versions:
   - If `effectiveTermsBasis` or `projectRevision` changed, reject with `409 stale_basis` (or `StaleInput` on the worker event).
   - If any bound `feedbackRevision` or `fileRevision` changed, reject with `409 stale_feedback_evidence`.
   - If a suggestion was already marked stale or superseded, reject edits and handoff with `409 stale_suggestion`.
   - If `expectedManualEditRevision` does not match, reject with `409 manual_edit_conflict`.
5. Validate locators and calculations:
   - Reject out-of-bounds or wrong-kind locators (such as `FileRegion` on a text comment) with `422 invalid_evidence_locator`.
   - Require `quoteRef` (`QuoteCalculation`) when an AI suggestion sets `proposedDiff.amount` and `scheduleRef` (`ScheduleCalculation`) when it sets `proposedDiff.deliveryDate`. Return `422 calculation_required` otherwise.

## Errors

All errors use RFC 9457 `Problem` (`type`, `title`, `status`, `code`, optional `detail` and `errors[]` JSON Pointers).

| Status | Code                             | Meaning                                                                     |
| ------ | -------------------------------- | --------------------------------------------------------------------------- |
| `400`  | `invalid_request`                | Malformed payload, empty edit patch, or forbidden property.                 |
| `401`  | `unauthorized`                   | Missing, expired, or invalid Web Account session.                           |
| `401`  | `worker_authentication_required` | Missing or invalid internal worker Bearer credential.                       |
| `403`  | `forbidden`                      | Authenticated Account lacks role authority for this action.                 |
| `403`  | `scope_access_denied`            | Non-disclosing denial for cross-Project, foreign, or unbound sources.       |
| `404`  | `not_found`                      | Non-disclosing missing record within caller scope.                          |
| `409`  | `stale_basis`                    | `effectiveTermsBasis` or `projectRevision` no longer matches current state. |
| `409`  | `stale_feedback_evidence`        | Bound feedback or file revision changed after analysis started.             |
| `409`  | `stale_suggestion`               | Suggestion is already `Stale` or `Discarded`.                               |
| `409`  | `stale_run_input`                | Bound Analysis Run is no longer active.                                     |
| `409`  | `manual_edit_conflict`           | `expectedManualEditRevision` does not match persisted suggestion revision.  |
| `409`  | `change_offer_pending`           | Another Change Offer is already pending on the Project.                     |
| `409`  | `change_offer_not_pending`       | Target Change Offer was already accepted, declined, or superseded.          |
| `422`  | `invalid_evidence_locator`       | Locator does not resolve against the bound source revision.                 |
| `422`  | `currency_mismatch`              | Proposed `Money.currency` differs from Workspace or Project currency.       |
| `422`  | `invalid_date_range`             | Proposed `deliveryDate` precedes the Project start date.                    |
| `422`  | `calculation_required`           | AI suggestion includes `amount` or `deliveryDate` without Go calc ref.      |
| `422`  | `quote_calculation_mismatch`     | `quoteRef` belongs to a different scope or does not match proposed amount.  |
| `422`  | `schedule_calculation_mismatch`  | `scheduleRef` belongs to a different scope or date calculation.             |
| `503`  | `inference_unavailable`          | Model provider unavailable. Manual Change Offer send remains available.     |
| `503`  | `screening_blocked`              | Required screening failed or blocked. Manual send remains available.        |
| `503`  | `service_unavailable`            | Temporary dependency outage. Manual workflow remains available.             |

## Invariants

1. **Effective terms comparison.** Feedback analysis binds to `EffectiveTermsBasisRef` (reflecting accepted Change Offers), not only the original Agreement. `TermsCitation.role` distinguishes `EffectiveCurrentTerms` from `OriginalAgreement`.
2. **Evidence-backed findings.** `InScope` and `OutOfScope` findings require both a `FeedbackCitation` and a `TermsCitation`. `Uncertain` findings and `UnresolvedFact` statements require `requiresHumanDecision: true` and non-null `designerDecisionNeeded`. `Contradiction` requires at least two citations.
3. **No invented fees or dates.** `PrivateChangeOfferSuggestion` sets `calculationAuthority: "go_deterministic_required"`. Price diffs require `quoteRef`; delivery date diffs require `scheduleRef`. Scope-only suggestions may omit both.
4. **Zero autonomous effects.** `ScopeAnalysisResult.autonomousEffects` fixes `termsChanged`, `revisionSpent`, `offerSent`, `projectCompleted`, and `feedbackRejected` to `false`.
5. **Separate handoff and manual send.** `ManualChangeOfferHandoffResult` returns prefilled draft terms only (`offerSent: false`, `requiresExplicitDesignerSend: true`). `ManualChangeOfferSendRequest` forbids `citations`, `findings`, `selectedInternalNoteRefs`, and private draft payloads.
6. **Client redaction.** `ClientProjectIdentityView` and `ClientChangeOfferView` forbid `workspaceId`, `sourceSuggestionId`, `decidedByAccountId`, `convertedFromHoldId`, `policyRefs`, `capacity`, `workSchedule`, `internalNotes`, `draft`, `analysis`, `citations`, `findings`, `contradictions`, and `unknowns`.
7. **Accept-only terms mutation.** `Decline` sets `appliedTermsDelta: false` and `resultingTermsBasis: null`, leaving `currentTermsBasis` and `effectiveAgreementDates` unchanged. `Accept` sets `appliedTermsDelta: true`, increments `termsRevision` by 1, updates `effectiveAgreementDates` when `deliveryDate` changes, and leaves `originalAgreementTermsBasis` immutable.
8. **Manual fallback on failure.** Every `ScopeAnalysisFailedEvent` fixes `manualWorkflowAvailable: true`. Non-retryable codes (`StaleInput`, `AuthorizationDenied`, `HardSafetyBlock`, `RetryExhausted`, `InputUnavailable`, `ToolFailed`, `WorkflowFailed`) require `retryable: false`. `ManualChangeOfferSendRequest` succeeds with or without `sourceSuggestionId`.

## Unresolved proposals for Lead review

1. **`FeedbackSummary` suggestion restriction.** This draft sets `suggestions.maxItems: 0` when `mode` is `"FeedbackSummary"`. Lead should confirm whether summaries must strictly prohibit suggestions or may return an optional empty-by-default list.
2. **Revision count changes in `ProposedTermsDiff`.** Go's `ChangeOfferTerms` currently supports `amount`, `scope`, and `deliveryDate` only. Extending `ProposedTermsDiff` with `includedRevisionCount` deltas awaits a product decision under #86/#198.
3. **Exact HTTP route paths.** Concrete URL paths for private suggestion CRUD and manual handoff should be aligned with the final #198 Project route table during OpenAPI integration.
4. **Retention of `Stale` and `Discarded` suggestions.** This draft keeps stale suggestions readable with `staleReason` for Designer inspection; retention limits and cleanup timing remain open.
5. **Multi-image Point Annotation pages.** `FileRegion` inherits optional 1-based `page` from `messaging/v2`; image annotations omit `page`. Confirm whether PDF attachments in Work Versions allow Point Annotations under M14 #82.
