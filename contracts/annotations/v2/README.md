# Versioned Point Annotations and image comparison specification

This specification defines version-bound and image-bound Point Annotation threads, role-safe actor projections, two-version image comparison, non-image fallbacks, and non-blocking Review Request unresolved-pin warnings for GitHub issue #201 in [Module #82](https://github.com/dipshit-labs/beresin/issues/82). It stacks on the #195 `ProjectIdentityBasis` and #198 downstream reference contracts.

## Scope and proof boundary

[`schemas/annotations.schema.json`](schemas/annotations.schema.json) defines the canonical JSON Schema Draft 2020-12 wire types. [`conformance-cases.json`](conformance-cases.json) holds paired accepted and rejected fictional examples. [`contract.test.mjs`](contract.test.mjs) executes AJV 2020 strict validation and invariant checks against those examples.

These checks validate the wire specification and contract invariants only. They do not verify Go HTTP handlers, PostgreSQL transactions, object-storage isolation, browser resize/zoom rendering, or live review flows. This draft does not authorize runtime edits, UI changes, provider activation, Vision analysis, or new product or trust policy.

## Identity basis and immutable references

- **Initial `#195` `ProjectIdentityBasis` (server and Designer only).** Captures `projectId`, `agreementId`, `commissionId`, `workspaceId`, `clientAccountId`, `proposalVersion` (`ProposalVersionRef`), `status: "To Do"`, `createdAt`, `agreementDates` (`{ startDate, deliveryDate } | null`), `convertedFromHoldId` (`UUID | null`), `includedRevisionCount`, `usedRevisions: 0`, `milestones` (`[{ id, label, position, status: "Pending" }]`), and `currentTerms` (`FrozenProposalTermsSnapshot` from `contracts/service-authoring/v2`).
- **Client redaction.** Client-facing views (`ClientWorkVersionAnnotationsView`, `ClientWorkVersionComparisonView`, `ClientThreadActor`) omit `workspaceId`, policy refs (`effectivePolicyRef`, `workspaceDefaultPolicyRef`, `sourcePolicyRef`, `serviceOverridePolicyRevision`), hold IDs (`convertedFromHoldId`, `holdId`), `capacity`, `workSchedule`, `internalNotes`, `draft`, `analysis`, Vision regions, email addresses, storage keys, and signed URLs.
- **Immutable `#198` references.**
  - `WorkVersionRef`: `{ projectId, workVersionId, version }` (UUIDs plus positive integer `version`).
  - `AgreementTermsRef`: `{ projectId, agreementId, termsRevision }` (accepted Change Offers advance `termsRevision` for current terms only and never mutate earlier Work Versions or Point Annotations).
  - `ImageTargetRef`: `{ projectId, workVersionId, version, fileId, fileRevision }` (exact image binding).
  - Thread identity uses `feedbackId` (UUID) with optimistic concurrency via `feedbackRevision` (positive integer starting at `1`) and `projectRevision` (positive integer).
  - Review identity uses `reviewRequestId` (UUID) targeting one exact `WorkVersionRef`.

## Operations

All routes sit under `/api/v2`, require the authenticated `account_session` cookie (CSRF and same-origin enforced on writes), and return `Cache-Control: no-store`. Server derives `actorRole` and `workspaceId` from session and authorization records, never from request payloads.

| Method  | Path                                                                                   | Actors                      | Request / Response schema                                                                                                                | Primary errors                           |
| ------- | -------------------------------------------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `GET`   | `/projects/{projectId}/work-versions/{workVersionId}/annotations`                      | Authorized Designer, Client | Response: `DesignerWorkVersionAnnotationsView` or `ClientWorkVersionAnnotationsView`                                                     | `401`, `403`, `404`                      |
| `POST`  | `/projects/{projectId}/work-versions/{workVersionId}/annotations`                      | Authorized Designer, Client | Request: `CreatePointAnnotationRequest`; Response (`201`): `DesignerAnnotationMutationResponse` or `ClientAnnotationMutationResponse`    | `400`, `401`, `403`, `404`, `409`, `422` |
| `POST`  | `/projects/{projectId}/work-versions/{workVersionId}/annotations/{feedbackId}/replies` | Authorized Designer, Client | Request: `ReplyPointAnnotationRequest`; Response (`201`): `DesignerAnnotationMutationResponse` or `ClientAnnotationMutationResponse`     | `400`, `401`, `403`, `404`, `409`        |
| `PATCH` | `/projects/{projectId}/work-versions/{workVersionId}/annotations/{feedbackId}/status`  | Authorized Designer, Client | Request: `SetPointAnnotationStatusRequest`; Response (`200`): `DesignerAnnotationMutationResponse` or `ClientAnnotationMutationResponse` | `400`, `401`, `403`, `404`, `409`        |
| `GET`   | `/projects/{projectId}/work-versions/compare?leftVersionId={id}&rightVersionId={id}`   | Authorized Designer, Client | Response (`200`): `DesignerWorkVersionComparisonView` or `ClientWorkVersionComparisonView`                                               | `400`, `401`, `403`, `404`, `422`        |
| `GET`   | `/projects/{projectId}/reviews/{reviewRequestId}`                                      | Authorized Designer, Client | Response (`200`): `ReviewReadWithWarnings`                                                                                               | `401`, `403`, `404`                      |
| `POST`  | `/projects/{projectId}/reviews/{reviewRequestId}/approve`                              | Authorized Client           | Request: `ApproveReviewWithWarningRequest`; Response (`200`): `ApproveReviewWithWarningResponse`                                         | `400`, `401`, `403`, `404`, `409`, `422` |

`WorkVersionComment` remains whole-version feedback without an image pin. This specification does not replace whole-version comments or Final Delivery acceptance.

## Errors (RFC 9457 `Problem`)

| Status | `code`                         | Meaning and disclosure rule                                                                                                                                                                                                  |
| ------ | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | `invalid_request`              | Malformed JSON, unknown properties, invalid UUIDs, or caller-supplied read-only fields (`workspaceId`, `actorRole`, `feedbackId`, `feedbackRevision`).                                                                       |
| `401`  | `unauthorized`                 | Missing, expired, or revoked `account_session`.                                                                                                                                                                              |
| `403`  | `forbidden`                    | Authenticated Account lacks role permission for the operation (for example, Designer calling Client-only review approve) on an authorized resource.                                                                          |
| `404`  | `resource_not_found`           | Project, Work Version, thread, Review Request, or file does not exist, is unclaimed/pending, is a `service_sample` or `brief_attachment`, or belongs to another Project. Uniform response prevents cross-Project disclosure. |
| `409`  | `feedback_revision_conflict`   | `expectedFeedbackRevision` does not match the current `feedbackRevision`. No write occurs.                                                                                                                                   |
| `409`  | `thread_already_resolved`      | `status: "Resolved"` submitted for an already-`Resolved` thread.                                                                                                                                                             |
| `409`  | `thread_already_open`          | `status: "Open"` submitted for an already-`Open` thread.                                                                                                                                                                     |
| `409`  | `project_completed`            | Write attempted on a `Completed` Project. History stays read-only.                                                                                                                                                           |
| `409`  | `review_not_pending`           | Decision attempted on an already-decided Review Request.                                                                                                                                                                     |
| `422`  | `wrong_version_target`         | `target.projectId`, `target.workVersionId`, or `target.version` mismatches the route's Work Version, or `fileId` belongs to a different Work Version in the same authorized Project.                                         |
| `422`  | `file_not_claimed_in_version`  | `fileId` or `fileRevision` is not currently claimed in the exact Work Version.                                                                                                                                               |
| `422`  | `target_not_annotatable_image` | Target file is a non-image file (such as `application/pdf`).                                                                                                                                                                 |
| `422`  | `invalid_coordinates`          | Non-finite, out-of-range (`< 0` or `> 1`), or region-shaped coordinates.                                                                                                                                                     |
| `422`  | `invalid_comparison_target`    | Comparison omits one version, targets the same `workVersionId` twice, or references an invalid version pair.                                                                                                                 |

## Invariants

1. **Exact version and image binding.** Every Point Annotation binds immutably to `{ projectId, workVersionId, version, fileId, fileRevision }`. No thread migrates when a newer Work Version or a similarly named file (`fileName`) arrives.
2. **Coordinate basis and resize stability.** `PointCoordinates` uses `{ kind: "Point", x, y }` with finite `x, y` in `[0, 1]`. Coordinates are normalized against `exif_applied_display_dimensions` with `(0, 0)` at top-left and `(1, 1)` at bottom-right. Clients project `(x, y)` onto the rendered image content box (excluding container letterboxing), preserving the visual spot across resizing and zoom.
3. **Distinction from Vision regions.** `FileRegion` in `contracts/messaging/v2/schemas/analysis-result.schema.json` is a private AI `Citation` bounding box (`left`, `top`, `right`, `bottom`, optional `page`) over Brief/reference attachments. Point Annotations reject `FileRegion` fields and `kind: "FileRegion"` (`additionalProperties: false`).
4. **Non-image fallback.** Supported image MIME types are `image/png`, `image/jpeg`, and `image/webp`. Non-image files (`application/pdf`) set `isAnnotatableImage: false`, `pinningAllowed: false`, and `fallbackKind: "file_download_and_version_comment"`.
5. **History and competing writes.** Replies append without deleting prior entries. Each accepted reply, resolve, or reopen increments `feedbackRevision` by `1` and records the acting role projection in `replies` or `statusHistory`. Competing writes with a stale `expectedFeedbackRevision` fail with `409 feedback_revision_conflict`. Completed Projects are strictly read-only.
6. **Comparison isolation.** Comparing two Work Versions sets `threadsReassigned: false`. Each pane returns only threads whose `target` matches that pane's exact `WorkVersionRef` and files. An image with no matching threads displays no pins from another image or version. Synchronized pan/zoom enables only when both paired files are annotatable images (`synchronizedPanZoomAllowed: true`).
7. **Review warning and revision accounting.** An open Review Request covers one exact `WorkVersionRef`. Uploading a newer Work Version sets `newerVersionExists: true` without closing or retargeting the open review. Unresolved Point Annotations on the reviewed version emit `ReviewUnresolvedPinWarning` with `blocksApproval: false` and `spendsRevision: false`. Approving with unresolved pins succeeds (`status: "Approved"`), leaves `usedRevisions` unchanged (`revisionDelta: 0`), and sets `finalDeliveryAccepted: false` (never `Completed`). Creating, replying, resolving, reopening, comparing, and uploading files never change review state or spend a revision. Only an explicit Client `"requestChanges"` decision on an open Review Request in `#198` increments `usedRevisions`.
8. **Role-safe actor projections.** `DesignerThreadActor` exposes `actorRole`, `accountId`, `displayName`, and optional `workspaceId` (for `actorRole: "designer"` only). `ClientThreadActor` exposes only `actorRole`, `displayName`, and `isCurrentActor`.

## Unresolved proposals for Lead review

These defaults are draft proposals only and do not authorize product or trust policy changes:

1. **Client actor `accountId` visibility.** Draft omits `accountId` from `ClientThreadActor` to avoid exposing internal counterparty IDs. Confirm whether Client projections should remain `{ actorRole, displayName, isCurrentActor }` or include `accountId`.
2. **Approval warning acknowledgement flag.** Draft makes `acknowledgeUnresolvedPins` optional on `ApproveReviewWithWarningRequest` and never blocks approval if omitted. Confirm whether the server should require `acknowledgeUnresolvedPins: true` when `unresolvedCount > 0`.
3. **Default comparison pairing heuristic.** Draft allows `matchBasis: "same_filename"` or `"explicit_selection"`. Confirm whether auto-pairing by filename should be enabled by default or restricted to explicit user selection.
4. **Aspect-ratio tolerance for synchronized pan/zoom.** Draft declares `aspect_ratio_mismatch` as a `ComparisonDisabledReason` without locking a numeric ratio threshold. Confirm the acceptable aspect-ratio delta.
5. **EXIF orientation handling.** Draft assumes `exif_applied_display_dimensions` with recorded `exifOrientation` (`1..8`). Confirm whether uploaded images keep EXIF orientation metadata or are normalized/stripped during promotion.
6. **Non-image MIME expansion.** Draft matches `database/migrations/00001_mvp_schema.sql` (`application/pdf` as the sole non-image file type). Any additional MIME types require an upload-policy decision.
7. **`Idempotency-Key` on annotation mutations.** Draft leaves retry deduplication policy to the HTTP v2 standard rather than adding annotation-specific idempotency storage. Confirm whether `POST` annotation/reply writes require `Idempotency-Key`.

## Verification commands and gaps

Run from the `beresin-c201` worktree root:

```sh
node --test contracts/annotations/v2/contract.test.mjs
./node_modules/.bin/oxfmt --check contracts/annotations/v2
./node_modules/.bin/oxlint --deny-warnings contracts/annotations/v2/contract.test.mjs
```

**Explicitly separate from schema checks:** authorization enforcement across real sessions and Accounts, non-disclosing `404` checks against private storage, PostgreSQL concurrency/row-locking races for `feedbackRevision`, upload MIME sniffing and EXIF decoding, responsive browser resize/zoom checks, and live review-warning acceptance flows remain backend/frontend/integration verification scope (as specified in #82 and `docs/TESTING_STANDARDS.md`).
