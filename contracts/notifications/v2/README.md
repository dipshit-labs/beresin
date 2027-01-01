# Authorized live events, timeline, and notification recovery (v2 draft)

Draft specification for [M18.1 #199](https://github.com/dipshit-labs/beresin/issues/199) under [Module #88](https://github.com/dipshit-labs/beresin/issues/88). Defines committed Activity Timeline events, durable in-app Notifications, cursor catch-up, role-by-event visibility, read state, and recovery semantics.

No services, UI, providers, or shared contracts change in this task. All runtime authorization, PostgreSQL transaction ordering, and live transport behavior remain unimplemented until approved consumer tasks run.

## Settled scope vs. Lead-approval proposals

### Settled scope (from #88, #71, #79, #80, `GLOSSARY.md`, `ARCHITECTURE.md`, `http/v2`, `messaging/v2`)

- **Two distinct concepts:** ordered **Activity Timeline** (committed Commission and Project business history) and durable **In-App Notifications** (recipient-scoped, grouped by thread, classified as `action`, `attention`, or `activity`).
- **Role-scoped authorization:** `designer` (Workspace owner) and `client` (owning verified Client Account) see only events authorized for their role and Commission. An Account acting as Designer in one Workspace and Client in another never combines private role projections.
- **No private leaks:** exclude Conversation History, tool diagnostics, raw prompts, hidden reasoning, Internal Notes, private Citations, hidden Quote detail, raw provider errors, Guardrail feedback, stack traces, session tokens, emails, and unrelated work from Client projections.
- **Authoritative Go state:** emit only after committed Go transactions. Delayed or repeated deliveries cannot duplicate entries, reopen closed actions, target a newer offer or review, or overwrite unsaved local input.
- **Graceful degradation:** manual Commission and Project reads and decisions work without live transport. No outbound email, external messaging, presence tracking, or Agent authority to amend business state.
- **HTTP boundary conventions:** `account_session` cookie, `Cache-Control: no-store`, `Vary: Cookie`, CSRF and same-origin checks on writes, RFC 9457 `Problem` bodies, UUID `Id`, ISO 8601 UTC `Instant`, and `Revision` / `NonnegativeInteger` from [`contracts/messaging/v2/schemas/common.schema.json`](../../messaging/v2/schemas/common.schema.json).

### Proposed choices requiring Team Lead approval

| Area                  | Proposal                                                                                                                                                                                                           | Alternative considered                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Transport             | Server-Sent Events (`text/event-stream`) at `GET /api/v2/events/stream` paired with HTTP cursor catch-up (`GET /api/v2/events`).                                                                                   | WebSockets (more proxy complexity; mutations stay CSRF-protected HTTP writes). |
| Internal fan-out      | PostgreSQL `LISTEN/NOTIFY` wake-up over committed transactional outbox rows (matching ADR-0005).                                                                                                                   | External broker (unnecessary for current deployment).                          |
| Heartbeat and backoff | `25s` heartbeat (`heartbeat` frame); exponential backoff `1s` to `30s` with jitter; `Last-Event-ID` mirrors `?afterCursor=`.                                                                                       | Fixed polling interval (higher load, slower UX).                               |
| Cursor encoding       | Opaque base64url MAC-signed cursor binding `{ accountId, roleScope, workspaceId?, sequence, issuedAt }`.                                                                                                           | Timestamp cursor (unsafe when concurrent commits share timestamps).            |
| Retention windows     | Timeline: lifetime of Commission/Project. Notifications: `90` days after read and resolved; open `action` items never auto-expire. Replay cursor log: `7` days or `10000` events per scope (whichever is smaller). | Shorter replay window (more `410 cursor_expired` resyncs).                     |
| Thread grouping       | Group all pre-agreement Commission and post-agreement Project notifications under `commission:{commissionId}`.                                                                                                     | Split threads after Project creation.                                          |
| Coalescing            | Coalesce repeated unread `activity` items of the same `eventType` in a thread (`coalescedCount >= 1`). Never coalesce `action` or `attention` items (`coalescedCount === 1`).                                      | No coalescing (noisier Milestone/comment updates).                             |
| Destination format    | Reuse `SafeReturnPath` routes (`/commissions/{commissionId}`, `/workspace/inbox/{commissionId}`, `/workspace/projects/{projectId}`) with optional `#anchor` fragment and no query tokens.                          | Query-parameter deep links.                                                    |
| Role scope selection  | Caller passes explicit `roleScope` (`client` or `designer`) plus `workspaceId` for `designer`; switching context closes the active stream and clears cached state.                                                 | Combined cross-role stream (risks leaking private projections).                |

## Proposed operations (`/api/v2`)

Every endpoint enforces `account_session`, returns `Cache-Control: no-store` and `Vary: Cookie`, and rechecks authorization before emitting data. Writes enforce CSRF and same-origin protection.

| Method and path                                                                        | Schema (`schemas/notifications.schema.json`)                                                    | Notes                                                                                                   |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `GET /events/stream?roleScope=&workspaceId=&afterCursor=`                              | `StreamFrame` (`activity`, `notification`, `resync_required`, `scope_invalidated`, `heartbeat`) | Proposed SSE stream. Also accepts `Last-Event-ID`.                                                      |
| `GET /events?roleScope=&workspaceId=&afterCursor=&commissionId=&limit=`                | `EventCatchUpResponse`                                                                          | Ordered catch-up; returns `410 cursor_expired` (`CursorExpiredProblem`) when cursor predates retention. |
| `GET /commissions/{commissionId}/timeline?roleScope=&workspaceId=&afterCursor=&limit=` | `TimelineResponse`                                                                              | Committed Activity Timeline for one Commission (and its Project).                                       |
| `GET /notifications?roleScope=&workspaceId=&afterCursor=&limit=`                       | `NotificationsListResponse`                                                                     | Grouped durable in-app notifications with unread and open-action counts.                                |
| `POST /notifications/{notificationId}/read`                                            | `MarkNotificationReadRequest` -> `MarkReadResponse`                                             | Monotonic read mark (`markAs: "read"`). Does not resolve an open `action`.                              |
| `POST /notifications/threads/read`                                                     | `MarkThreadReadRequest` -> `MarkReadResponse`                                                   | Marks items up to `upToSequence` in one thread read.                                                    |
| `POST /notifications/read-all`                                                         | `MarkAllReadRequest` -> `MarkReadResponse`                                                      | Marks items up to `upToSequence` in the active scope read.                                              |

## Event identity, ordering, catch-up, and scope changes

- **Stable identity:** each committed event receives a UUID `eventId` and a per-scope strictly monotonic `sequence` (`NonnegativeInteger`). Consumers deduplicate by `eventId` and reject mutated duplicates.
- **Replay after resolution:** re-delivering an earlier `proposal.sent`, `review.requested`, or `final_delivery.submitted` event keeps the existing `resolved` status and `resolvedOutcome` and never targets a newer version, review, or delivery.
- **Old cursor recovery:** cursors outside the proposed `7`-day / `10000`-event replay window return `410 cursor_expired` with `resyncRequired: true` and `snapshotCursor`. The client reloads the authoritative timeline and notification list, then resumes streaming from `snapshotCursor`.
- **Unsaved input protection:** events carry `conflictProtection` (`preserve_unsaved_input` or `reconcile_only`). Reconnects and live updates surface changed server revisions without overwriting dirty drafts or forms.
- **Scope invalidation:** sign-out (`signed_out`), session revocation such as password reset (`session_revoked`), role switch (`role_switched`), and lost access (`access_revoked`) send `scope_invalidated` with `clearCachedState: true`, terminate the stream, and clear cached events and notifications. Subsequent reads return `401 unauthorized` or `404 not_found`.

## Read state, grouping, and excluded private activity

- **Orthogonal read and resolution:** `read` / `readAt` tracks whether the user viewed the notification. `resolution` (`open` or `resolved` with `outcome`, `resolvedAt`, `resolvedByEventId`) tracks the underlying business item. Marking read never closes an open `action`.
- **Excluded (never emitted to shared timeline or Client notifications):** Draft autosaves, private Conversation History, tool summaries, Quote calculations, Schedule calculations, Work Schedule edits, Internal Notes, and raw Agent diagnostics.

## Role-by-event visibility table

Unrelated Accounts are denied on every event (`404 not_found`). Private `analysis.*` events are Designer-only and carry no raw prompts, findings, Citations, or provider errors. `work_version.comment_added` and `point_annotation.changed` apply where M14 #82 is available.

| `eventType`                  | Category       | Actor role           | Designer                                  | Client               | Target kind            | Resolution triggers                                                                                                                    |
| ---------------------------- | -------------- | -------------------- | ----------------------------------------- | -------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `brief.submitted`            | intake         | `client`             | visible (`attention`)                     | visible (`activity`) | `brief`                | —                                                                                                                                      |
| `analysis.started`           | analysis       | `system`             | visible (`activity`)                      | hidden               | `analysis_run`         | —                                                                                                                                      |
| `analysis.completed`         | analysis       | `system`             | visible (`activity`)                      | hidden               | `analysis_run`         | —                                                                                                                                      |
| `analysis.failed`            | analysis       | `system`             | visible (`attention`, safe `failureCode`) | hidden               | `analysis_run`         | `analysis.started`, `proposal.sent`, `commission.closed`                                                                               |
| `clarification.sent`         | clarification  | `designer`, `system` | visible (`activity`)                      | visible (`action`)   | `clarification`        | `clarification.replied`, `clarification.bypassed`, `commission.closed`                                                                 |
| `clarification.replied`      | clarification  | `client`             | visible (`attention`)                     | visible (`activity`) | `clarification`        | —                                                                                                                                      |
| `clarification.bypassed`     | clarification  | `designer`           | visible (`activity`)                      | visible (`activity`) | `clarification`        | —                                                                                                                                      |
| `proposal.sent`              | proposal       | `designer`           | visible (`activity`)                      | visible (`action`)   | `proposal_version`     | `proposal.accepted`, `proposal.declined`, `proposal.changes_requested`, `proposal.superseded`, `proposal.expired`, `commission.closed` |
| `proposal.superseded`        | proposal       | `designer`           | visible (`activity`)                      | visible (`activity`) | `proposal_version`     | —                                                                                                                                      |
| `proposal.expired`           | proposal       | `system`             | visible (`attention`)                     | visible (`activity`) | `proposal_version`     | —                                                                                                                                      |
| `proposal.declined`          | proposal       | `client`             | visible (`attention`)                     | visible (`activity`) | `proposal_version`     | —                                                                                                                                      |
| `proposal.changes_requested` | proposal       | `client`             | visible (`attention`)                     | visible (`activity`) | `proposal_version`     | —                                                                                                                                      |
| `proposal.accepted`          | proposal       | `client`             | visible (`attention`)                     | visible (`activity`) | `agreement`            | —                                                                                                                                      |
| `commission.closed`          | commission     | `designer`           | visible (`activity`)                      | visible (`activity`) | `commission`           | —                                                                                                                                      |
| `project.milestone_updated`  | project        | `designer`           | visible (`activity`)                      | visible (`activity`) | `milestone`            | —                                                                                                                                      |
| `work_version.published`     | project        | `designer`           | visible (`activity`)                      | visible (`activity`) | `work_version`         | —                                                                                                                                      |
| `work_version.comment_added` | project        | `designer`, `client` | visible (`activity`)                      | visible (`activity`) | `work_version_comment` | —                                                                                                                                      |
| `point_annotation.changed`   | project        | `designer`, `client` | visible (`activity`)                      | visible (`activity`) | `point_annotation`     | —                                                                                                                                      |
| `review.requested`           | review         | `designer`           | visible (`activity`)                      | visible (`action`)   | `review_request`       | `review.approved`, `review.changes_requested`, `review.replaced`                                                                       |
| `review.replaced`            | review         | `designer`           | visible (`activity`)                      | visible (`activity`) | `review_request`       | —                                                                                                                                      |
| `review.approved`            | review         | `client`             | visible (`attention`)                     | visible (`activity`) | `review_request`       | —                                                                                                                                      |
| `review.changes_requested`   | review         | `client`             | visible (`attention`)                     | visible (`activity`) | `review_request`       | —                                                                                                                                      |
| `change_offer.sent`          | change_offer   | `designer`           | visible (`activity`)                      | visible (`action`)   | `change_offer`         | `change_offer.accepted`, `change_offer.declined`, `change_offer.expired`, `change_offer.superseded`                                    |
| `change_offer.superseded`    | change_offer   | `designer`           | visible (`activity`)                      | visible (`activity`) | `change_offer`         | —                                                                                                                                      |
| `change_offer.expired`       | change_offer   | `system`             | visible (`attention`)                     | visible (`activity`) | `change_offer`         | —                                                                                                                                      |
| `change_offer.declined`      | change_offer   | `client`             | visible (`attention`)                     | visible (`activity`) | `change_offer`         | —                                                                                                                                      |
| `change_offer.accepted`      | change_offer   | `client`             | visible (`attention`)                     | visible (`activity`) | `change_offer`         | —                                                                                                                                      |
| `final_delivery.submitted`   | final_delivery | `designer`           | visible (`activity`)                      | visible (`action`)   | `final_delivery`       | `final_delivery.returned`, `final_delivery.accepted`, `final_delivery.superseded`                                                      |
| `final_delivery.superseded`  | final_delivery | `designer`           | visible (`activity`)                      | visible (`activity`) | `final_delivery`       | —                                                                                                                                      |
| `final_delivery.returned`    | final_delivery | `client`             | visible (`attention`)                     | visible (`activity`) | `final_delivery`       | —                                                                                                                                      |
| `final_delivery.accepted`    | final_delivery | `client`             | visible (`attention`)                     | visible (`activity`) | `final_delivery`       | —                                                                                                                                      |

`AnalysisFailureCode` mirrors the 12 safe codes in [`CommissionAnalysisFailed.schema.json`](../../messaging/v2/schemas/CommissionAnalysisFailed.schema.json).

## Problem codes

| Status | `code`                   | Condition                                                                          |
| ------ | ------------------------ | ---------------------------------------------------------------------------------- |
| `400`  | `bad_request`            | Malformed request body or query parameter.                                         |
| `400`  | `invalid_cursor`         | Malformed or tampered cursor token.                                                |
| `401`  | `unauthorized`           | Missing, expired, or revoked `account_session`.                                    |
| `403`  | `forbidden`              | Caller lacks the requested Workspace role or permission.                           |
| `403`  | `scope_mismatch`         | Cursor or request belongs to another Account, role, or Workspace.                  |
| `403`  | `cross_origin_forbidden` | State-changing write failed CSRF / same-origin check.                              |
| `404`  | `not_found`              | Non-disclosing denial for missing or inaccessible Commission/Notification.         |
| `410`  | `cursor_expired`         | Cursor older than retention window (`CursorExpiredProblem` with `snapshotCursor`). |
| `429`  | `rate_limited`           | Stream or catch-up rate limit exceeded.                                            |
| `503`  | `service_unavailable`    | Live event fan-out unavailable; normal REST reads and decisions still work.        |

## Verification boundary

- **Schema and conformance checks (this PR):** `node --test contracts/notifications/v2/contract.test.mjs` verifies strict Draft 2020-12 compilation, parity with `messaging/v2` failure codes, role-by-event matrix coverage, accepted and rejected payloads, leak scanning, catch-up ordering, duplicate dedup, replay-after-resolution, and thread aggregates.
- **Not proven here:** PostgreSQL transactional outbox ordering, real SSE/proxy delivery, session revocation races, concurrent read-state updates, authorization enforcement on real routes, and Playwright two-account live browser flows.
