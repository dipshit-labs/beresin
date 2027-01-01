# Client Dashboard and Designer Inbox read projections (v2)

Read-only HTTP v2 contract for GitHub issue #188 under Module #72, aligned with approved reference #99 (`1dcab2c`) and Module #79. Defines two owner-scoped list reads using the existing `account_session` cookie.

## Scope and proof boundary

This contract defines:

- `schemas/dashboard.schema.json`: JSON Schema Draft 2020-12 wire schemas reusing `messaging/v2`, `service-authoring/v2`, and `public-storefront/v2` definitions.
- `openapi.yaml`: OpenAPI 3.1.0 fragment with the two `GET` read operations.
- `conformance-cases.json`: fictional valid, rejected, and role-isolation fixtures.
- `contract.test.mjs`: `node:test` + AJV 2020-12 strict schema checks and OpenAPI bundle checks.

Excluded from this contract:

- Registration, sign-in, sign-out, session reads, method linking, and return destination resolution (owned by `contracts/http/v2/openapi.yaml` under #71).
- Workspace provisioning, resumable setup, Working Hours, Capacity setup, and first-Service readiness (owned by #187).
- Single-Commission detail reads, Draft autosave, Proposal send/replace, Clarification send/bypass, analysis rerun, Commission close, acceptance, and Project mutations (owned by #79, M08, and M10).
- Service publication and Intake toggles (owned by M03 and M04).

Conformance checks prove schema shape, OpenAPI bundling, leak-free projection rules, and cross-field state invariants. They do not prove live Go authorization, PostgreSQL isolation, cursor signing, concurrency, or browser rendering.

## Operations

All responses send `Cache-Control: no-store`. Board and List layouts in the Designer UI consume the same Inbox read.

| Operation                        | Method and path                     | Auth requirement                                   | Query parameters                                                                                                                                        | Responses                           |
| -------------------------------- | ----------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `listClientDashboardCommissions` | `GET /api/v2/dashboard/commissions` | Valid `account_session`; Workspace optional        | `scope` (`active`, `history`, `all`), `cursor`, `limit`                                                                                                 | `200`, `400`, `401`, default        |
| `listWorkspaceInboxCommissions`  | `GET /api/v2/workspace/inbox`       | Valid `account_session` with `session.workspaceId` | `view` (`action_required`, `waiting_client`, `history`, `all`), `waitingReason` (`all`, `waiting_clarification`, `waiting_proposal`), `cursor`, `limit` | `200`, `400`, `401`, `403`, default |

### Stable destinations

- Client Dashboard items link to `/commissions/{commissionId}` (matching `SafeReturnPath` in `contracts/http/v2/openapi.yaml`). Designer `/workspace/*` links never appear in Client responses.
- Designer Inbox items link to `/workspace/inbox/{commissionId}`. When `project` is non-null (`Agreed` or `Completed`), `project.destinationPath` links to `/workspace/projects/{projectId}`.
- Designer public profile links in Client summaries are included only when `profilePublished` is `true` and reuse `CanonicalProfilePath`. Unpublished profiles return `profilePath: null`.
- Public slugs and opaque IDs are never access grants.

## Projection and isolation invariants

- **Single session, role change, no cross-Account disclosure.** Both endpoints use the existing `account_session` cookie. An Account without a Workspace reads its own Client Dashboard (`200`) and receives uniform `403 workspace_required` on Inbox without counts, IDs, or metadata. A Designer switching to Client Dashboard sees only Commissions where they are the verified Client (`clientAccountId === session.accountId`), never incoming Commissions inside their own Workspace.
- **No email-match linking.** Unverified Guest submissions with a matching email never appear on a Client Dashboard.
- **No caller-supplied scoping.** Unknown query parameters including `accountId`, `clientAccountId`, and `workspaceId` are rejected with `400 invalid_request`.
- **Empty state.** Returns `items: []`, `page.hasMore: false`, `page.nextCursor: null`. Inbox returns all counts as `0`. Never returns `null` for `items`.
- **Pagination.** Uses opaque keyset `cursor` tokens scoped to caller, route, and applied filters. Tampered, expired, malformed, or foreign-Account cursors return `400 invalid_request` with pointer `/cursor`. `hasMore: true` requires non-null `nextCursor`; `hasMore: false` requires `null`. JSON Schema Draft 2020-12 enforces only the global ceiling (`maxItems: 50`); conformance tests enforce `items.length <= page.limit` without unrolling 50 branches.
- **Client redaction.** Client items omit `workspaceId`, `clientAccountId`, `analysis`, `failure`, `draft`, `hold`, `suggestedFollowUpCount`, `serviceRevision`, `newerServiceRevisionAvailable`, `agentGuidance`, `privatePolicyGuidance`, `retiredSlugs`, raw line-item breakdowns, and Account security fields.
- **Safe failure reporting.** Inbox `analysis.failure` reuses `CommissionAnalysisFailed.schema.json#/properties/payload` verbatim (`code`, `safeMessage`, `retryable`). Raw provider errors, stack traces, and Guardrail feedback are forbidden.
- **Service basis visibility.** Inbox items expose `serviceBasis` (`serviceId`, `serviceRevision`, `serviceTitle`, `newerServiceRevisionAvailable`) so Designers see newer Service revisions without silently switching the basis.
- **Inactive history.** Client Dashboard distinguishes `activityState: "active"` (`Open`) from `"history"` (`Agreed`, `Completed`, `Closed`) while keeping `proposal_declined` and `changes_requested` visible against the exact `proposalVersionId` and `version`. Inbox keeps `Agreed`, `Completed`, and `Closed` in `inboxGroup: "history"` with `actionReason: null` and `waitingReason: null`, outside the action queue without discarding history.
- **Distinct waiting reasons.** `waiting_client` requires `waitingReason` to be either `waiting_clarification` (pending Clarification object present, no `Valid` Proposal) or `waiting_proposal` (`Valid` Proposal present, no pending Clarification). `waitingReason` sub-filters other than `all` are rejected outside `view=waiting_client`.
- **Hold consistency.** An `Active` Hold appears only on an `Open` Commission with `waitingReason: "waiting_proposal"` referencing the exact `Valid` `proposalVersionId`. A `Locked` Hold appears only on `Agreed` or `Completed`. `Closed` Commissions allow only `null` or `Released`.
- **Invalidated analysis runs.** When `analysis.invalidated` is `true`, `suggestedFollowUpCount` must be `0` and the run cannot trigger `analysis_failed` or `follow_up_suggested`.
- **Proposal decision mapping.** Read projections preserve HTTP v1 PascalCase values (`Decline`, `RequestChanges`). Producers translate from `contracts/proposal/v2/schemas/proposal.schema.json#/$defs/ProposalDeclineSummary`: `decline` maps to `Decline`, and `request_changes` maps to `RequestChanges` (preserving `note` and `declinedAt`).

## Problem codes

All errors use RFC 9457 `application/problem+json` with `Cache-Control: no-store`.

| HTTP status | Code                 | Trigger                                                                                                                                                                     |
| ----------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`       | `invalid_request`    | Malformed query parameter, unknown scoping parameter (`workspaceId`, `accountId`, `clientAccountId`), `waitingReason` outside `waiting_client`, or invalid/foreign `cursor` |
| `401`       | `unauthorized`       | Missing, invalid, expired, or revoked `account_session` cookie                                                                                                              |
| `403`       | `workspace_required` | Authenticated Account without a personal Designer Workspace calls `GET /api/v2/workspace/inbox`                                                                             |

Single-Commission unauthorized URL reads (`/commissions/{id}` or `/workspace/inbox/{id}`) remain out of scope for this list contract and follow the non-disclosing `404 not_found` rule from `contracts/http/v2/openapi.yaml`.

## Proposed choices requiring Lead approval

These defaults are proposed for review and are not accepted policy:

1. **Default ordering:** `updatedAt DESC, commissionId DESC` for both Dashboard and Inbox lists.
2. **Page size:** Default `limit: 20`, maximum `limit: 50`, opaque URL-safe cursor pattern `^[A-Za-z0-9._~-]+$` (max 512 chars).
3. **Default Client Dashboard scope:** `scope=all` so returning Clients see active work and completed/closed history together without an extra filter click.
4. **Inbox `action_required` precedence when multiple signals exist:** `changes_requested` / `proposal_declined` -> `analysis_failed` -> `follow_up_suggested` -> `draft_ready` -> `proposal_expired` -> `needs_triage`. Also whether `Queued`/`Running` analysis runs sit in `action_required` under `needs_triage` or in a separate indicator.
5. **Unverified email Accounts on Dashboard:** Proposed `200` with `items: []` (matching `getSession` allowing unverified sessions while `submitBrief` blocks unverified Briefs with `403 email_verification_required`).
6. **`InboxCounts` breakdown:** Proposed 7 exact counters (`actionRequired`, `failedAnalyses`, `followUpsSuggested`, `waitingClarification`, `waitingProposal`, `history`, `all`) where `all === actionRequired + waitingClarification + waitingProposal + history`.

## Verification commands

Run from the worktree root:

```sh
node_modules/.bin/oxfmt --check contracts/dashboard/v2
node_modules/.bin/oxlint --deny-warnings contracts/dashboard/v2/contract.test.mjs
node --test contracts/dashboard/v2/contract.test.mjs
```
