# Private Draft revisions, send preview, and immutable Proposal Versions

This contract defines owner Draft read, autosave, manual save, stale Draft recovery, read-only send preview, explicit Proposal Version send, immutable Proposal Version read, list, and comparison, Client projection redaction, and the single tentative Hold lifecycle for GitHub issue #190 in [Module #79](https://github.com/dipshit-labs/beresin/issues/79).

Files in this directory:

- `schemas/proposal.schema.json`: standalone JSON Schema Draft 2020-12 definitions.
- `paths.yaml`: modular OpenAPI 3.1 path fragments ready to mount under `paths:` in `contracts/http/v2/openapi.yaml`.
- `conformance-cases.json`: fictional accepted and rejected examples covering Draft, preview, send, confirmations, immutability, privacy, comparison, and Hold lifecycle rules.
- `contract.test.mjs`: executable `node:test` and AJV 2020-12 conformance suite with a deterministic reference evaluator reusing `contracts/pricing/v2/reference-pricing.mjs` and `contracts/service-authoring/v2/lexical.mjs`.

## Settled scope and proof boundary

The conformance suite checks wire schemas, mirrored HTTP v2 definitions, OpenAPI path fragment references, deterministic pricing and Lexical reuse, independent confirmation gates, version immutability, Client projection redaction, and single tentative Hold transitions.

It does not prove Go handler execution, PostgreSQL transactional locking, session cookie authentication, CSRF enforcement, cross-Workspace query isolation, lazy expiry under wall-clock concurrency, or live web UI behavior. Those belong to service and end-to-end tests.

Explicitly out of scope for this contract:

- Client decision endpoints (accept, decline, and request changes) and Project creation belong to M10.
- `POST /workspace/commissions/{commissionId}/proposals/send-check` (`checkProposalSendCapacity`) stays in `contracts/scheduling/v2` and `contracts/http/v2/openapi.yaml`. This contract reuses its `SendConfirmationEvidence` and `ConfirmationInvalidationReason` shapes without adding a duplicate route.
- AI analysis runs, recommendation application, and clarification bypass routes stay in M08 and M13.

## Operations

Every owner endpoint requires the verified `accountSession` cookie and returns `Cache-Control: no-store`. Every write endpoint requires CSRF protection. Foreign or missing Commissions and Proposal Versions return `404 not_found`.

| Method | Path                                                                  | Operation ID              | Success     | Purpose                                                                  |
| ------ | --------------------------------------------------------------------- | ------------------------- | ----------- | ------------------------------------------------------------------------ |
| `GET`  | `/workspace/commissions/{commissionId}/draft`                         | `getCommissionDraft`      | `200`       | Read the Commission's current private Draft and bound Service basis.     |
| `PUT`  | `/workspace/commissions/{commissionId}/draft`                         | `saveCommissionDraft`     | `200`/`201` | Create (`expectedDraftRevision: 0`), autosave, or manually save a Draft. |
| `POST` | `/workspace/commissions/{commissionId}/proposals/preview`             | `previewProposalSend`     | `200`       | Compute the exact read-only send preview for a saved `draftRevision`.    |
| `POST` | `/workspace/commissions/{commissionId}/proposals`                     | `sendProposalVersion`     | `201`       | Explicitly authorize and freeze one saved `draftRevision` as a version.  |
| `GET`  | `/workspace/commissions/{commissionId}/proposals`                     | `listProposalVersions`    | `200`       | List all sent versions in ascending `version` order and `activeHold`.    |
| `GET`  | `/workspace/commissions/{commissionId}/proposals/compare`             | `compareProposalVersions` | `200`       | Compare two sent versions (`fromVersionId`, `toVersionId`).              |
| `GET`  | `/workspace/commissions/{commissionId}/proposals/{proposalVersionId}` | `getProposalVersion`      | `200`       | Read one exact immutable sent version (lazy-expires overdue `Valid`).    |

To integrate `paths.yaml` into `contracts/http/v2/openapi.yaml`, mount its path keys under `paths:`, repoint `../../http/v2/openapi.yaml#/components/...` to `#/components/...`, and repoint `./schemas/proposal.schema.json` to `../../proposal/v2/schemas/proposal.schema.json`.

## Reused contracts and canonical references

- **Draft basis (`DraftBasisRef`)**: `{ commissionId, draftRevision }`. There is no separate `draftId` because each Commission has at most one private Draft. Initial creation sends `expectedDraftRevision: 0`; saved Drafts and downstream references always carry `draftRevision >= 1`.
- **Proposal version ref (`ProposalVersionRef`)**: `{ kind: "ProposalVersion", proposalId, proposalVersionId, commissionId, version }`. Consumed by M10 Agreement and Hold binding.
- **Terms basis (`ProposalTermsBasisRef`)**: `{ serviceId, serviceRevision, effectivePolicyRef, quoteRef?, scheduleRef? }`. Reuses `ServicePolicySourceRef` from `service-authoring/v2` and `QuoteCalculationRef` / `ScheduleCalculationRef` narrowed from `messaging/v2` `CalculationRef`.
- **Frozen terms snapshot (`termsSnapshot`)**: verbatim `FrozenProposalTermsSnapshot` from `contracts/service-authoring/v2/schemas/service-authoring.schema.json#/$defs/FrozenProposalTermsSnapshot`, keyed 1:1 by `proposalVersionId`.
- **Pricing**: Draft accepts only `addOnSelections` and designer-confirmed commission-only `customItems` (`confirmedByDesigner: true`, `catalogMutation: "none"`). Client-supplied totals, unit prices, and rush-fee date reductions are rejected. Go computes `pricingSnapshot` under `PricingCalculationPolicy` (`half_up_per_unit`, `base_price_only`, `compounding: false`, `feeAdjustsDates: false`).
- **Lexical terms**: Draft `termsDocument` accepts `LexicalTermsDocument` or `null` (inherit bound Service revision). Owner views return `ResolvedLexicalTermsDocument`. Client projections return `PublicResolvedLexicalTermsDocument` (omits `sourcePolicyRef`).
- **Capacity evidence**: Reuses `SendConfirmationEvidence` and `OverCapacityConfirmationEvidence` from `contracts/scheduling/v2` and `contracts/http/v2/openapi.yaml`. `contract.test.mjs` verifies deep structural equality of all mirrored pricing and scheduling definitions against `contracts/http/v2/openapi.yaml`.

## Core invariants

1. **Draft autosave and stale recovery.** Incomplete nullable fields (`scope`, `includedRevisionCount`, `offeredUsageRights`, `startDate`, `deliveryDate`, `dateFlexibility`) are valid during autosave. Conflicting saves return `409 stale_draft` with `currentDraft` so the editor keeps unsaved local input for recovery without overwriting server state.
2. **No send from unsaved edits or implied consent.** `previewProposalSend` and `sendProposalVersion` accept an explicit saved `draftRevision` and `expectedServiceRevision` with `additionalProperties: false`, rejecting inline unsaved terms. `sendProposalVersion` requires `confirmSend: true`.
3. **Read-only preview.** `previewProposalSend` always emits `commitment: "preview_not_offer"`, `proposalMutated: false`, and `holdMutated: false`.
4. **Zero inference dependency.** Saving, previewing, and sending never require an `analysisRunId`, AI recommendation, or advisory check. All operations succeed when analysis is absent, failed, bypassed, or pending.
5. **Independent Capacity and Usage Rights confirmations.**
   - Capacity confirmation applies only to dated offers where `softLimit !== null` and `peakCount > softLimit` (`riskState: "over_capacity"`). Equality (`peakCount === softLimit`) is `within_capacity` and requires no confirmation. Null `softLimit` is `warnings_disabled`.
   - Usage Rights confirmation applies whenever `riskState` is `differs_from_intended_use`.
   - Confirming one gate never satisfies the other. If either gate is missing or invalidated, Go returns `409` with both current `capacityEvidence` and `usageRightsEvidence`, creating no Proposal Version and no Hold.
   - Submitting `confirmedOverCapacity: false` or `confirmedRightsDifference: false` fails schema validation (`400 invalid_request`).
6. **Immutability and comparison.** Editing the Draft or publishing a new Service revision never mutates any sent Proposal Version, its `termsSnapshot`, `pricingSnapshot`, `offerTerms`, or `clientProjection`. Comparing two sent versions leaves inactive versions readable with `actionable: false`.
7. **Client projection privacy.** `ClientProposalVersionProjection` and `ClientProposalPreviewProjection` omit `workspaceId`, `effectivePolicyRef`, `sourcePolicyRef`, `serviceId`, `draftRevision`, `analysisRunId`, `privatePolicyGuidance`, `agentGuidance`, `serviceAgentGuidance`, `citations`, `policySuggestions`, `undocumentedConditions`, `internalNote`, confirmations, Capacity evidence, and `termsDocument`. `resolvedTerms` uses `PublicResolvedLexicalTermsDocument` (which omits `sourcePolicyRef`, while keeping `serviceRevision` per `service-authoring/v2`). When `lineItemDetailVisibility` is `total_only`, `visibleLineItems` is omitted. Usage Rights mismatch disclosures set `requiresSeparateClientCheckbox: false`.
8. **Single tentative Hold lifecycle.**
   - At most one `Active` Hold exists per Commission, bound to its single current `Valid` dated Proposal Version.
   - Sending a new dated version supersedes the prior `Valid` version (`status: "Superseded"`, `actionable: false`) and atomically replaces the Hold dates and expiry.
   - Sending an undated version supersedes the prior `Valid` version and releases any active Hold (`hold: null`).
   - Expiring a `Valid` version transitions it to `Expired` (`actionable: false`) and releases its Hold.
   - A declined version (`Declined`, read-only summary from M10) leaves its Hold `Released`. An accepted version (`Accepted`, owned by M10) locks its Hold (`Locked`).

## Errors

| Status | Code                                    | Meaning                                                                                                  |
| ------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `400`  | `invalid_request`                       | Malformed payload, inline unsaved terms on preview/send, unknown field, or `false` confirmation boolean. |
| `401`  | `unauthorized`                          | Missing or invalid `accountSession` cookie.                                                              |
| `403`  | `cross_origin_forbidden`                | Failed CSRF or origin verification on a write route.                                                     |
| `404`  | `not_found`                             | Commission, Draft, or Proposal Version does not exist or belongs to another Workspace.                   |
| `409`  | `commission_not_open`                   | Write attempted on a Commission that is no longer Open.                                                  |
| `409`  | `stale_draft`                           | `expectedDraftRevision` or `draftRevision` does not match live Draft; returns `currentDraft`.            |
| `409`  | `service_revision_mismatch`             | `expectedServiceRevision` does not match the Commission's bound Service revision.                        |
| `409`  | `capacity_confirmation_required`        | Dated offer exceeds enabled soft limit and `capacityConfirmation` was omitted.                           |
| `409`  | `capacity_confirmation_invalidated`     | Submitted Capacity evidence differs from current state; includes `capacityInvalidationReasons`.          |
| `409`  | `usage_rights_confirmation_required`    | Offered Usage Rights differ from Intended Use and `usageRightsConfirmation` was omitted.                 |
| `409`  | `usage_rights_confirmation_invalidated` | Submitted Usage Rights evidence differs from current state; includes `usageRightsInvalidationReasons`.   |
| `422`  | `incomplete_draft_terms`                | Send attempted while required material Draft fields remain `null` or empty.                              |
| `422`  | `invalid_date_range`                    | Dated offer has `deliveryDate < startDate`.                                                              |
| `422`  | `currency_mismatch`                     | Draft currency or line item currency differs from Workspace currency.                                    |
| `422`  | `invalid_terms_document`                | Lexical document fails node, structure, or dynamic field validation.                                     |

## Canonical status spelling (aligned with HTTP v2 and v1 SQL)

`ProposalHoldStatus` mirrors `HoldStatus` in `contracts/http/v2/openapi.yaml` and existing v1 SQL (`apps/api/internal/commission/proposals.go`):

- `ProposalHoldStatus`: `Active`, `Locked`, `Released`.
- `ProposalVersionStatus`: `Valid`, `Superseded`, `Expired`, `Declined`, `Accepted`, `Closed` (`Closed` is proposed, see below).

## Proposed choices requiring Team Lead approval

The items below are not settled by issue #79 or #190 and require Team Lead review before implementation:

1. **Commission-close status value.** Adding `Closed` to `ProposalVersionStatus` versus reusing `Expired` or `Superseded` when a Commission closes.
2. **`validityHours` maximum.** Bounding `validityHours` at `8760` (one year) versus allowing any positive hour count fitting a representable year `<= 9999` as in v1 `proposals.go`.
3. **Usage Rights mismatch detection rule.** Defining how Go computes `differs_from_intended_use` from free-text `offeredUsageRights` (`1..500` chars from `service-authoring/v2`) and Brief `intendedUse`. Options are normalized text matching, structured usage categories, or an explicit Designer classification flag.
4. **Requiring `expectedServiceRevision` on preview and send.** Requiring `expectedServiceRevision` in addition to `draftRevision` so concurrent Service rebases fail with `409 service_revision_mismatch`.
5. **`saveKind` on Draft saves.** Accepting `saveKind: "autosave" | "manual"` on `saveCommissionDraft` for UI/telemetry distinction versus omitting it.
6. **Client `total_only` redaction scope.** Hiding both `addOnLines` and `customItems` breakdowns when `lineItemDetailVisibility` is `total_only` while keeping `offeredTotal` and all material terms visible.
7. **`dateFlexibility` optionality on undated offers.** Allowing `dateFlexibility` to be `null` or omitted on sent undated offers versus requiring a non-blank value.
8. **Client read-only route path.** Leaving Client read route integration to M10 (proposed path: `GET /commissions/{commissionId}/proposals/{proposalVersionId}` returning `ClientProposalVersionProjection`).
