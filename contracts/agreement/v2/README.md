# Private Commission access and exact Proposal decisions

This specification defines the M10.1 contract for GitHub issue #195 under Module #80. It covers Account-scoped private Commission reads, private file authorization, isolated legacy access rules, exact-version Proposal decisions, atomic Agreement and initial Project creation, and Hold conversion metadata.

It does not define subsequent Project writes such as Milestone edits, Work Versions, Comments, Point Annotations, Review Requests, Change Offers, or Final Delivery acceptance.

## Upstream references

- `ProposalVersionRef`: `{ kind: "ProposalVersion", proposalId, proposalVersionId, commissionId, version }` from #190. Valid for Client decision only while status is `Valid` and current database time is strictly before `expiresAt`.
- `FrozenProposalTermsSnapshot`: authoritative immutable snapshot from [`contracts/service-authoring/v2/schemas/service-authoring.schema.json`](../../service-authoring/v2/schemas/service-authoring.schema.json).
- `PublicResolvedLexicalTermsDocument`: public-safe Lexical terms shape from [`contracts/service-authoring/v2/schemas/lexical-terms.schema.json`](../../service-authoring/v2/schemas/lexical-terms.schema.json), reused inside `ClientTermsProjection` to omit `sourcePolicyRef`.
- `HoldStatus`: `Active`, `Locked`, `Released`, aligned with [`contracts/http/v2/openapi.yaml`](../../http/v2/openapi.yaml), `00001_mvp_schema.sql`, and #190 after coordination.
- `ProposalVersionStatus`: `Valid`, `Superseded`, `Expired`, `Declined`, `Accepted`, `Closed`, aligned with v1 SQL PascalCase values and #190 after coordination.
- `ProjectStatus`: `To Do`, `In Progress`, `In Review`, `Completed`, from [`contracts/http/v2/openapi.yaml`](../../http/v2/openapi.yaml).
- `MilestoneStatus`: `Pending`, `In Progress`, `Done`, from `00001_mvp_schema.sql`.
- `HoldSummary`: `{ holdId, proposalVersionId, status, startDate, deliveryDate, expiresAt }` for dated offers, or `null` for undated offers. Server and Designer only.

## Operations

All responses send `Cache-Control: no-store` and `Vary: Cookie` on authenticated routes. No private JSON listing contains raw storage keys, upload claim tokens, or presigned download URLs.

1. `GET /api/v2/commissions/{commissionId}` returns `PrivateCommissionClientView` to the verified owning Client Account. Stable Client URL is `/commissions/{commissionId}`.
2. `GET /api/v2/workspace/commissions/{commissionId}` returns `PrivateCommissionDesignerView` to the owning Workspace Designer. Stable Designer URL is `/workspace/inbox/{commissionId}`.
3. `GET /api/v2/commissions/{commissionId}/files/{fileId}/download` returns `PrivateFileDownloadGrant` (`Cache-Control: no-store`, `contentDisposition: "attachment"`, HTTPS URL, short TTL) to either the verified owning Client Account or the owning Workspace Designer after verifying that `fileId` belongs to `commissionId`.
4. `POST /api/v2/commissions/{commissionId}/proposal-versions/{proposalVersionId}/accept` accepts `AcceptProposalRequest` from the verified owning Client Account. Returns `ClientProposalAcceptanceResult` (`200`) on commit or same-version replay.
5. `POST /api/v2/commissions/{commissionId}/proposal-versions/{proposalVersionId}/decline` accepts `DeclineProposalRequest` (`decision: "Decline"` or `"RequestChanges"`, with required non-blank `note` of 1 to 1000 characters for `"RequestChanges"`) from the verified owning Client Account. Returns `ProposalDeclineResult` (`200`).

## Authorization and privacy invariants

- Authentication is separate from ownership. Unauthenticated requests return `401 unauthorized`. Authenticated requests with unverified email return `403 email_verification_required`.
- Every read, write, and file download checks ownership against live Commission state in Go. Knowing a Commission URL, Proposal Version ID, file ID, or matching email address never grants access.
- Unrelated verified Accounts receive non-disclosing `404 not_found` on Commission reads, file downloads, and mutations. Unattached files and cross-Commission file IDs also return `404 not_found`, even for an otherwise authorized caller.
- The Workspace Designer cannot accept, decline, or request changes on a Commission they own. Wrong-role decision attempts by the Workspace owner return `403 client_role_required`.
- Switching `activeView` between `client` and `designer` never widens access. A dual-role Account that owns Workspace A and is the Client on a Commission in Workspace B cannot open Workspace B's Commission in the Designer view (`404 not_found`) and cannot decide a Commission in Workspace A belonging to another Client (`403 client_role_required`).
- Client projections (`PrivateCommissionClientView`, `ClientProposalVersionView`, `ClientAgreementView`, `ClientInitialProjectView`, `ClientTermsProjection`, `LegacyClientTermsProjection`, `ClientProposalAcceptanceResult`) omit `workspaceId`, `hold`, `holdId`, `convertedFromHoldId`, `capacity`, `capacitySoftLimit`, `workSchedule`, `externalWork`, `internalNotes`, `draft`, `draftRevision`, `analysisRuns`, `agentGuidance`, `privatePolicyGuidance`, `effectivePolicyRef`, `sourcePolicyRef`, `fieldSources`, `termsDocument`, `claimToken`, and `storageKey`.

## Isolated legacy access and preserved history

- v2 endpoints never accept legacy v1 Guest session cookies or magic-link URLs (`guestTokenAccepted: false`, returning `401 unauthorized` if no valid v2 Account session is present).
- Legacy v1 Guest-session Commissions stay isolated under `legacyAccess.origin: "v1_isolated_legacy"` with `clientBound: false`. Matching email addresses never claim or bind an isolated legacy record.
- The owning Workspace Designer can read historical v1 records in their Workspace without granting Client authority.
- A verified Client Account can read a historical v1 Commission only after an explicit Lead-approved cutover binding (`legacyAccess.origin: "v1_explicit_cutover"`). Preserved Proposal history, declines, Agreement, and initial Project remain readable after binding, using `LegacyClientTermsProjection` for v1 Proposal Version rows so fields absent in v1 remain `null` instead of being fabricated.

## Atomic Proposal decisions and concurrency

All decision operations run in one PostgreSQL transaction serialized on the Commission row lock, Proposal Version row lock, Hold row lock (when dated), and database clock `now`.

1. Path `{commissionId}` and `{proposalVersionId}` must equal `body.proposalVersion.commissionId` and `body.proposalVersion.proposalVersionId`, otherwise return `400 invalid_request`.
2. Re-verify owning verified Client Account authority on the locked Commission, then lock the requested Proposal Version and compare the complete `body.proposalVersion` reference (`kind`, `commissionId`, `proposalVersionId`, `proposalId`, and `version`) against the locked Proposal Version. Return `400 invalid_request` if any field differs.
3. Lazy-expire any `Valid` Proposal Version where `expiresAt <= now`, marking it `Expired` and releasing its `Active` Hold before rejecting with `409 proposal_version_expired`. Exact equality (`now === expiresAt`) is expired.
4. For `accept`, if the exact requested `proposalVersionId` is already `Accepted` and the Commission is `Agreed`, return the exact stored `Agreement` and initial `Project` (`200`) with zero duplicate writes. A different (losing or superseded) `proposalVersionId` on an `Agreed` Commission returns `409 commission_not_open` and never replays the winner.
5. Reject `Superseded`, `Expired`, and `Declined` versions with `409` without redirecting to a replacement version. Off-platform chats and PDFs never create an Agreement.
6. For `Decline` and `RequestChanges`, set status to `Declined`, record `decline` metadata (preserving `note` for `RequestChanges`), release any `Active` Hold for that version, keep Commission `Open`, and create no Agreement or Project.
7. For `accept` on a dated offer (`agreementDates !== null`), lock and update the single matching `Active` Hold (`commissionId`, `proposalVersionId`, `startDate`, `deliveryDate`, `expiresAt > now`) to `Locked`. If zero rows update, roll back with `409 proposal_version_not_actionable`.
8. For `accept` on an undated offer (`agreementDates === null`), require `convertedFromHoldId: null` and `hold: null`.
9. In the same transaction, insert one immutable `AgreementRecord` (preserving original `FrozenProposalTermsSnapshot`), insert one initial `ProjectIdentityBasis` (`status: "To Do"`, `usedRevisions: 0`, ordered `Pending` milestones, `currentTerms` initially equal to `agreement.terms`), mark the Proposal Version `Accepted`, and mark the Commission `Agreed`.

### Serialized race outcomes

- Accept versus Accept (same version): winner creates one Agreement, one Project, and one Hold lock; loser replays the identical outcome (`200`, `200`).
- Accept versus Send replacement: if Accept wins, Send returns `409 commission_not_open`; if Send wins, Accept returns `409 proposal_version_superseded`.
- Decline versus RequestChanges (same version): first commits `Declined` and releases Hold (`200`); second returns `409 proposal_version_declined`.

## Downstream Project identity basis

M10.2 and later Project contracts consume:

- `AgreementRef`: `{ kind: "Agreement", agreementId, commissionId, proposalId, proposalVersionId, version }`.
- `ProjectIdentityBasis`: `{ projectId, agreementId, commissionId, workspaceId, clientAccountId, proposalVersion, status: "To Do", createdAt, agreementDates, convertedFromHoldId, includedRevisionCount, usedRevisions: 0, milestones, currentTerms }`.
- `convertedFromHoldId` is non-null if and only if `agreementDates` is non-null.
- `AgreementRecord.terms` stays immutable after acceptance. `ProjectIdentityBasis.currentTerms` starts equal to `AgreementRecord.terms` and diverges only through future accepted Change Offers (outside #195).

## Error codes

| Status | Code                              | When returned                                                                                                                                                                                 |
| ------ | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `invalid_request`                 | Malformed body, unknown fields, path and body mismatch, or body `ProposalVersionRef` mismatch against the locked Proposal Version                                                             |
| 401    | `unauthorized`                    | Missing or invalid v2 Account session, or legacy Guest cookie only                                                                                                                            |
| 403    | `email_verification_required`     | Authenticated Account email is not verified                                                                                                                                                   |
| 403    | `client_role_required`            | Owning Workspace Designer calls a Client decision endpoint without Client ownership                                                                                                           |
| 404    | `not_found`                       | Unknown Commission, unrelated Account, role-switch scope mismatch, unattached file, or cross-Commission file                                                                                  |
| 409    | `commission_not_open`             | Decision on non-`Open` Commission (including losing version on an `Agreed` Commission)                                                                                                        |
| 409    | `proposal_version_superseded`     | Decision on a replaced Proposal Version (no redirect)                                                                                                                                         |
| 409    | `proposal_version_expired`        | Decision when status is `Expired`, or when a `Valid` (actionable) version has `now >= expiresAt` (lazy expiry committed). Replaying an already `Accepted` version returns `200` after expiry. |
| 409    | `proposal_version_declined`       | Decision on a previously declined or `RequestChanges` version                                                                                                                                 |
| 409    | `proposal_version_not_actionable` | Dated acceptance whose matching `Active` Hold is missing or expired (rolled back)                                                                                                             |
| 501    | `out_of_scope_project_write`      | Contract boundary marker for subsequent Project writes excluded from M10.1                                                                                                                    |

## Proposals for Lead review

1. Requiring `proposalVersion: ProposalVersionRef` in the `accept` request body (v1 Go accepts an empty body and reads only the URL `{proposalVersionId}`).
2. Returning `403 client_role_required` (instead of `404 not_found`) when the owning Workspace Designer calls a Client decision endpoint on their own Commission.
3. Returning distinct `409` codes (`proposal_version_superseded`, `proposal_version_expired`, `proposal_version_declined`, `proposal_version_not_actionable`) instead of a single generic `409` problem code.
4. Keeping `ProposalVersionStatus` value `Closed` alongside the five v1 SQL values (`Valid`, `Superseded`, `Expired`, `Declined`, `Accepted`), matching #190.
5. Exact Account-binding mechanism for explicit v1-to-v2 legacy Commission cutover (deferred to Lead cutover plan; no automatic email or link claim is permitted).

## Proof boundary

`node --test contracts/agreement/v2/contract.test.mjs` verifies JSON Schema Draft 2020-12 validity against `agreement.schema.json`, `service-authoring.schema.json`, `lexical-terms.schema.json`, and `messaging/v2/schemas/*.schema.json`, Client projection privacy, and deterministic reference evaluation of the conformance matrix in `conformance-cases.json`.

These checks do not execute Go HTTP handlers, session cookies, PostgreSQL row locks, R2 signed downloads, browser role switching, or `TestProposalAcceptanceIsAtomicWithReplacement`. Integrated runtime evidence belongs to follow-on implementation PRs under #80.
