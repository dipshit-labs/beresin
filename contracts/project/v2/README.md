# Project progress, review, manual Change Offers, and Final Delivery specification (v2 draft)

This draft specifies the Account-scoped Project lifecycle for GitHub issue #198 in Module #80. It consumes the initial `ProjectIdentityBasis` handoff from #195 and reuses canonical v2 definitions for identifiers, revisions, timestamps, dates, `Money`, `QuoteCalculationRef`, `FrozenProposalTermsSnapshot`, and `PublicResolvedLexicalTermsDocument`.

This directory is a review draft. It does not alter `contracts/http/v2/openapi.yaml`, existing v1 runtime contracts, database migrations, Go handlers, or web UI code.

## Scope and proof boundary

| Layer                                         | Covered in this draft                                          | Verified by                                                            |
| --------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Wire shapes and strict redaction              | JSON Schema Draft 2020-12 in `schemas/project.schema.json`     | `node --test contracts/project/v2/contract.test.mjs`                   |
| State-transition and history fixtures         | Paired accepted/rejected scenarios in `conformance-cases.json` | Cross-fixture assertions in `contract.test.mjs`                        |
| Authorization, role switching, non-disclosure | Documented operation and problem rules                         | Future Go API integration tests under M10                              |
| Atomicity, locking, stale races, replay       | Documented transaction and lock rules                          | Future PostgreSQL integration tests under M10                          |
| Private storage promotion and signed download | Documented upload/download rules                               | Future storage + HTTP integration tests under M10                      |
| Live two-account browser journey              | Out of scope for this draft                                    | Future Playwright spec extending `02-clear-brief-to-completed.spec.ts` |

Point Annotation and multi-file comparison belong to M14. Assisted feedback and AI-drafted Change Offers belong to M16. Calendar mechanics and live notifications belong to their respective modules.

## Upstream handoff and downstream references

### Initial handoff from #195 (`ProjectIdentityBasis`)

When the owning verified Client Account accepts a valid Proposal Version in #195, Go creates one `AgreementSnapshot` and one `ProjectIdentityBasis` atomically with any Hold conversion:

- `projectId`, `agreementId`, `commissionId`, `clientAccountId`: UUID (`common.schema.json#/$defs/Id`).
- `proposalVersion`: `ProposalVersionRef` (`{ kind: "ProposalVersion", proposalId, proposalVersionId, commissionId, version }`, matching #195).
- `status`: `'To Do'`.
- `createdAt`: RFC 3339 timestamp (`common.schema.json#/$defs/Instant`).
- `agreementDates`: `{ startDate, deliveryDate } | null` (`AgreementDateRange` in the Service Workspace IANA time zone).
- `convertedFromHoldId`: `null` whenever `agreementDates` is `null`; holds the locked Hold UUID when a dated Proposal converted a Hold.
- `includedRevisionCount`: integer `0..999` (`service-authoring.schema.json#/$defs/IncludedRevisionCount`).
- `usedRevisions`: `0`.
- `milestones`: ordered array of `{ id, label, position, status: 'Pending' }` with dense positions `0..N-1`.
- `currentTerms`: `FrozenProposalTermsSnapshot` (server/Designer view).

### Fixed #198 downstream references

All identifiers use UUIDs (`Id`). All revision and version counters use positive integers `1..9007199254740991` (`Revision`): `version`, `fileRevision`, `termsRevision`, `feedbackRevision`, and `projectRevision`.

| Schema             | Fields                                                        | Mutability                                               |
| ------------------ | ------------------------------------------------------------- | -------------------------------------------------------- |
| `WorkVersionRef`   | `{ projectId, workVersionId, version }`                       | Immutable                                                |
| `ProjectTermsRef`  | `{ projectId, agreementId, termsRevision }`                   | Immutable (`termsRevision: 1` is the original Agreement) |
| `ProjectImageRef`  | `{ projectId, workVersionId, version, fileId, fileRevision }` | Immutable reference for specific images (M14 extensions) |
| `ReviewRequestRef` | `{ projectId, reviewRequestId, workVersionId, version }`      | Immutable                                                |
| `ChangeOfferRef`   | `{ projectId, changeOfferId, baseTermsRevision }`             | Immutable                                                |
| `FeedbackRef`      | `{ feedbackId, feedbackRevision }`                            | Immutable                                                |

## Client redaction rules

`ClientProjectView` and `ClientAgreementSnapshot` enforce `additionalProperties: false` and omit:

- `workspaceId`
- `convertedFromHoldId`
- `effectivePolicyRef` and `resolvedTerms.sourcePolicyRef` (Client reads `ClientTermsSnapshot` with `PublicResolvedLexicalTermsDocument`)
- `capacity`, `workSchedule`, `internalNotes`, `draft`, and `analysis`
- Private storage keys, upload claim tokens, and signed download URLs inside `ProjectFile`

## Operations

All endpoints use `/api/v2`, require an authenticated Account session (`account_session`), and return `Cache-Control: no-store`. Role switching never widens authority; Go checks owning Designer Workspace or owning verified Client Account on every read, write, and file download.

| Operation                  | Method and path                                                                                                                                           | Actor              | Key behavior and status codes                                                                                                                                                                                                                                                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `listDesignerProjects`     | `GET /designer/projects`                                                                                                                                  | Designer           | Lists dated and undated Projects across all 4 statuses (`To Do`, `In Progress`, `In Review`, `Completed`). `200`, `401`.                                                                                                                                                                                        |
| `getDesignerProject`       | `GET /designer/projects/{projectId}`                                                                                                                      | Designer           | Returns `DesignerProjectView`. `200`, `401`, `404`.                                                                                                                                                                                                                                                             |
| `getClientProject`         | `GET /commissions/{commissionId}/project`                                                                                                                 | Client             | Returns `ClientProjectView`. `200`, `401`, `404`.                                                                                                                                                                                                                                                               |
| `getDesignerAgreement`     | `GET /designer/projects/{projectId}/agreement`                                                                                                            | Designer           | Returns immutable `DesignerAgreementSnapshot`. `200`, `401`, `404`.                                                                                                                                                                                                                                             |
| `getClientAgreement`       | `GET /commissions/{commissionId}/agreement`                                                                                                               | Client             | Returns immutable `ClientAgreementSnapshot`. `200`, `401`, `404`.                                                                                                                                                                                                                                               |
| `getProjectFileDownload`   | `GET /projects/{projectId}/files/{fileId}/download`                                                                                                       | Designer or Client | Returns short-lived `ProjectFileDownload` after verifying ownership and claimed `project_file` membership. Never exposes storage keys. `200`, `401`, `404`.                                                                                                                                                     |
| `updateProjectStatus`      | `PATCH /designer/projects/{projectId}`                                                                                                                    | Designer           | Sets `To Do`, `In Progress`, or `In Review` only. Rejects `Completed` (`400`/`422`). Rejects leaving `In Review` while a Final Delivery is `Pending` (`409 final_delivery_pending`). Rejects `agreementDates` edits. `200`, `401`, `404`, `409`.                                                                |
| `updateMilestoneStatus`    | `PATCH /designer/projects/{projectId}/milestones/{milestoneId}`                                                                                           | Designer           | Sets `Pending`, `In Progress`, or `Done` on an active Project. `200`, `401`, `404`, `409`.                                                                                                                                                                                                                      |
| `reorderMilestones`        | `PUT /designer/projects/{projectId}/milestones/order`                                                                                                     | Designer           | Replaces ordering using all Project milestone IDs exactly once, assigning positions `0..N-1` while keeping IDs and statuses. `200`, `401`, `404`, `409`, `422 invalid_milestone_order`.                                                                                                                         |
| `reserveProjectUpload`     | `POST /designer/projects/{projectId}/uploads`                                                                                                             | Designer           | Reserves one private `project_file` upload (`image/png`, `image/jpeg`, `image/webp`, `application/pdf`, `1..10000000` bytes). Returns `ProjectUploadReservation`. `201`, `401`, `404`, `409`, `422`.                                                                                                            |
| `createWorkVersion`        | `POST /designer/projects/{projectId}/work-versions`                                                                                                       | Designer           | Publishes note and/or 1..5 unique claimed files with monotonic `version` and `fileRevision: 1`. Does not replace a pending Review Request, spend a revision, or complete the Project. `201`, `401`, `404`, `409`, `422 invalid_file_upload`.                                                                    |
| `createWorkVersionComment` | `POST /designer/projects/{projectId}/work-versions/{workVersionId}/comments` or `POST /commissions/{commissionId}/work-versions/{workVersionId}/comments` | Designer or Client | Appends a comment bound to `WorkVersionRef`. Does not spend a revision or complete the Project. `201`, `401`, `403`, `404`, `409`.                                                                                                                                                                              |
| `createReviewRequest`      | `POST /designer/projects/{projectId}/work-versions/{workVersionId}/reviews`                                                                               | Designer           | Opens a formal whole-version Review Request for `WorkVersionRef`. Fails if another review is `Pending` (`409 review_already_pending`). `201`, `401`, `404`, `409`.                                                                                                                                              |
| `replaceReviewRequest`     | `POST /designer/projects/{projectId}/reviews/{reviewRequestId}/replace`                                                                                   | Designer           | Explicitly closes an open `Pending` Review Request as `Replaced` (setting `replacedAt`, `replacedByReviewRequestId`) and opens a new `Pending` request for `{ targetWorkVersionId, targetVersion }`. Spends 0 revisions and preserves history. `201`, `401`, `404`, `409`.                                      |
| `decideReviewRequest`      | `POST /commissions/{commissionId}/reviews/{reviewRequestId}/decision`                                                                                     | Client             | Approves or requests changes on the exact `Pending` request with non-blank `note`. Only `requestChanges` increments `usedRevisions` once by 1. Sets `revisionLimitReached: usedRevisions >= includedRevisionCount` as a non-blocking warning. Never completes the Project. `200`, `401`, `403`, `404`, `409`.   |
| `sendChangeOffer`          | `POST /designer/projects/{projectId}/change-offers`                                                                                                       | Designer           | Sends a manual Change Offer against `baseTermsRevision` matching current `termsRevision`. Optional `quoteRef` attaches a `QuoteCalculationRef` without requiring AI inference. At most one `Pending` offer per Project. `201`, `401`, `404`, `409`, `422`.                                                      |
| `decideChangeOffer`        | `POST /commissions/{commissionId}/change-offers/{changeOfferId}/decision`                                                                                 | Client             | Accepts or declines the exact `Pending` offer. `decline` changes no terms. `accept` increments `termsRevision`, appends a `TermsHistoryEntry`, and updates `currentTerms` and `agreementDates` without altering the original Agreement. `200`, `401`, `403`, `404`, `409`.                                      |
| `submitFinalDelivery`      | `POST /designer/projects/{projectId}/final-delivery`                                                                                                      | Designer           | Submits 1..5 unique claimed files with monotonic `deliveryNumber` and sets Project status to `In Review`. Rejects if another delivery is `Pending`. Does not spend a revision or complete the Project. `201`, `401`, `404`, `409`, `422`.                                                                       |
| `returnFinalDelivery`      | `POST /commissions/{commissionId}/final-delivery/{deliveryId}/return`                                                                                     | Client             | Returns the current `Pending` delivery as `Returned` with `returnedAt` and `returnNote`. Spends 0 revisions and keeps Project active. `200`, `401`, `403`, `404`, `409 final_delivery_not_current`.                                                                                                             |
| `acceptFinalDelivery`      | `POST /commissions/{commissionId}/final-delivery/accept`                                                                                                  | Client             | Accepts the exact current `Pending` `deliveryId`, completing both Project and Commission atomically. Replaying the already-accepted `deliveryId` returns `200` with the same completed outcome; any stale or returned `deliveryId` returns `409 final_delivery_not_current`. `200`, `401`, `403`, `404`, `409`. |

## Problem codes

Error responses return RFC 9457 `application/problem+json` matching `ProjectProblem` (`type`, `title`, `status`, `code`, optional `detail`, optional `errors`).

| Status | `code`                       | Trigger                                                                                    |
| ------ | ---------------------------- | ------------------------------------------------------------------------------------------ |
| `400`  | `invalid_request`            | Malformed JSON, unknown field, or disallowed status value such as `Completed`.             |
| `401`  | `unauthorized`               | Missing, expired, or revoked Account session.                                              |
| `403`  | `forbidden`                  | Authenticated Account lacks role authority for a route action.                             |
| `404`  | `not_found`                  | Missing resource or cross-Account/cross-Workspace non-disclosing denial.                   |
| `409`  | `project_completed`          | Mutation attempted on a `Completed` Project or non-`Agreed` Commission.                    |
| `409`  | `stale_project_revision`     | `expectedProjectRevision` does not match current `projectRevision`.                        |
| `409`  | `review_already_pending`     | `createReviewRequest` called while another Review Request is `Pending`.                    |
| `409`  | `review_not_pending`         | Decision or replacement attempted on an `Approved` or `Changes Requested` review.          |
| `409`  | `review_replaced`            | Decision or replacement attempted on a `Replaced` review.                                  |
| `409`  | `change_offer_pending`       | `sendChangeOffer` called while another Change Offer is `Pending`.                          |
| `409`  | `change_offer_not_pending`   | Decision attempted on an already-decided Change Offer.                                     |
| `409`  | `stale_terms_revision`       | `baseTermsRevision` or `expectedTermsRevision` does not match current `termsRevision`.     |
| `409`  | `final_delivery_pending`     | Second Final Delivery submitted or status moved out of `In Review` while one is `Pending`. |
| `409`  | `final_delivery_not_current` | Return or accept targets a missing, `Returned`, or superseded `deliveryId`.                |
| `422`  | `invalid_milestone_order`    | Reorder list omits, duplicates, or includes foreign milestone IDs.                         |
| `422`  | `invalid_file_upload`        | Unclaimed, wrong-Project, duplicate, or invalid content/size upload.                       |
| `422`  | `invalid_field`              | Business validation failure such as `deliveryDate < startDate` or currency mismatch.       |
| `503`  | `storage_unavailable`        | Private object storage unavailable during upload promotion or download signing.            |

## Invariants

1. **Identity and locking.** Follow `Workspace -> Commission` lock ordering before reading or updating Project status, version numbers, `projectRevision`, `termsRevision`, `usedRevisions`, Review Requests, Change Offers, or Final Deliveries.
2. **Exact revision accounting.** Only a Client `requestChanges` decision on a `Pending` Review Request increments `usedRevisions`, exactly once (`consumesRevision: true`). Work Version uploads, comments, Point Annotations, review replacement, review approval, Change Offer decisions, Final Delivery return, and final acceptance spend `0` revisions. Reaching `includedRevisionCount` sets `revisionLimitReached: true` as a warning without blocking further requests.
3. **No silent review replacement.** Publishing a newer Work Version never closes or redirects a `Pending` Review Request. Only `replaceReviewRequest` closes the prior request (`Replaced`) and opens the replacement while preserving history.
4. **Immutable Agreement and terms history.** Original `AgreementSnapshot` never changes after #195 acceptance. `termsRevision: 1` records the initial Agreement terms. Only an accepted Change Offer increments `termsRevision`, appends a `TermsHistoryEntry`, and updates `currentTerms` and `agreementDates`. Tracker status and Work Schedule edits never alter `agreementDates`.
5. **Separated Final Delivery and completion.** Final Delivery is distinct from Work Versions and formal progress reviews. Only owning Client acceptance of the current `Pending` `deliveryId` moves both Project and Commission to `Completed`. Once `Completed`, reads remain authorized and all writes return `409 project_completed`, except that replaying `acceptFinalDelivery` with the already-accepted `deliveryId` returns `200` with the same completed outcome.
6. **File boundaries.** Each submission attaches at most 5 distinct private files (`<= 10,000,000` bytes; PNG, JPEG, WebP, or PDF). Unclaimed uploads never appear in reads or downloads. Read payloads never expose storage keys, claim tokens, or signed URLs.
7. **Authorization isolation.** A URL, file ID, or matching email never grants access. Unrelated Accounts cannot read or mutate the Commission, Project, Agreement, or private files. Switching Designer and Client views inside one Account never widens access.

## Unresolved proposals for Lead review

These defaults are proposals pending explicit Team Lead approval before M10 implementation:

1. **Project status after `returnFinalDelivery`.** This draft leaves the Project active and suggests returning it from `In Review` to `In Progress` so the Designer can resubmit. Confirm `In Progress` versus keeping `In Review`.
2. **Return note requirement.** This draft requires a non-blank `note` on `returnFinalDelivery`, matching `DecideReviewRequest`. Confirm whether an empty/optional note should be allowed.
3. **Change Offer editable fields.** Beyond v1 (`amount`, `scope`, `deliveryDate`), this draft allows `offeredTotal` (`Money`), `scope`, `agreementDates` (`startDate` and `deliveryDate`, or `null`), `includedRevisionCount`, `offeredUsageRights`, and optional `quoteRef`. Confirm whether `startDate`, `includedRevisionCount`, and `offeredUsageRights` belong in v2 manual Change Offers.
4. **Automatic `In Review` on `createReviewRequest`.** Current Go v1 code changes status to `In Review` on `SubmitFinalDelivery` but not on `RequestProjectReview`. Confirm whether `createReviewRequest` should leave Project status unchanged or set `In Review`.
5. **Pending Review Request cardinality.** This draft proposes at most one `Pending` Review Request per Project to make explicit replacement unambiguous. Confirm whether multiple concurrent pending reviews on different Work Versions should be forbidden or allowed.
6. **Designer Change Offer withdrawal.** Not present in #80 or Go v1. Confirm whether Designers may withdraw a `Pending` Change Offer without Client decline.
7. **`expectedProjectRevision` enforcement.** Optional in this draft to stay compatible with sequential clients; confirm whether mutations should require `expectedProjectRevision` or `If-Match`.
8. **`fileRevision` progression.** Claimed uploads are immutable (`fileRevision: 1`, new `fileId` per upload). `fileRevision > 1` is reserved for any future in-place file replacement contract.
9. **Non-disclosure status uniformity.** Existing Go v1 tests expect `404` on foreign file downloads and `403` on foreign comments. Confirm a uniform `404` vs `403` policy across all v2 cross-Account denials.
10. **`FeedbackRef` ownership.** `{ feedbackId, feedbackRevision }` is reserved here as a fixed reference; M14 and M16 own Point Annotation and assisted feedback payloads.

## Verification commands

```sh
node --test contracts/project/v2/contract.test.mjs
./node_modules/.bin/oxlint --fix --deny-warnings contracts/project/v2/contract.test.mjs
./node_modules/.bin/oxfmt --check contracts/project/v2
```
