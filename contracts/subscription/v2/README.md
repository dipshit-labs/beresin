# Split schedules, recurring unavailable time, and private Calendar subscription contract v2

This contract specifies the wire shapes, invariants, and error semantics for GitHub issue #193 under [Module #91](https://github.com/dipshit-labs/beresin/issues/91). It extends the upstream private Calendar draft in [Module #85 / #189](../../calendar/v2/) and reuses [Module #77](../../scheduling/v2/) as the single scheduling calculation authority.

## Scope and proof boundary

This directory defines Draft 2020-12 JSON Schemas, fictional conformance fixtures, and executable `node:test` contract tests. It does not implement Go handlers, Web UI, RFC 5545 serialization, external calendar client quirks, or cache infrastructure.

Schema checks verify structural rules, conditional field constraints, allowlist closures, and fixture invariants only. Go authorization, database concurrency, atomic Hold conversion, cache invalidation, and live external client refresh remain backend and integration verification work.

## Upstream alignment

This schema mirrors the following upstream types so tests execute standalone while #189 is still a sibling draft layer. Once #189 merges, shared definitions can link directly to `https://schemas.beresin.example/calendar/v2/calendar.schema.json`:

- `entryId` (UUID), `entryKind` (`project_work | hold | external_work | unavailable_time | reminder`), `entryRevision` (integer >= 1), `calendarRevision` (integer >= 1), `timeZone` (`IanaTimeZone`), `sourceRef` (`{ kind, id, revision }`), `intervals` (`SchedulingInterval[]`, 1 to 31 items), and `updatedAt` (RFC 3339 timestamp).
- Separate deadline markers with `markerId`, `markerKind` (`agreement_delivery | proposal_expiry | preferred_deadline`), `targetEntryId`, `localDate`, optional `occursAt` (required only for `proposal_expiry`), `countsTowardCapacity: false`, and `countsAsWorkingTime: false`.
- `SchedulingInterval` matches `contracts/http/v2/openapi.yaml`: `all_day` (`startDate <= endDate`, both inclusive) and `timed` (`startsAt < endsAt`, start inclusive and end exclusive).

## Authorization boundary

This contract introduces no new authentication authority.

- Workspace management operations require the existing owner session cookie validated independently by Go, plus CSRF and same-origin enforcement on state-changing requests.
- The private Calendar feed URL is a read-only bearer capability scoped to one Workspace projection. It never creates a session, grants writes, changes commitments, or mutates Capacity.
- Public endpoints, Client responses, and Commission Agent or Worker responses must never return `feedUrl`, `subscriptionId`, subscription tokens, or private Work Schedule intervals.

## Operations

| Method and path                                                                             | Auth            | Response                                                               | Cache header                   |
| ------------------------------------------------------------------------------------------- | --------------- | ---------------------------------------------------------------------- | ------------------------------ |
| `PUT /api/v2/workspaces/{workspaceId}/calendar/projects/{projectId}/work-schedule`          | Owner session   | `200 SplitProjectWorkEntry`                                            | `no-store`                     |
| `DELETE /api/v2/workspaces/{workspaceId}/calendar/projects/{projectId}/work-schedule`       | Owner session   | `200 SplitWorkScheduleResetResponse`                                   | `no-store`                     |
| `POST /api/v2/workspaces/{workspaceId}/calendar/unavailable-time/series`                    | Owner session   | `201 RecurringUnavailableTimeEntry`                                    | `no-store`                     |
| `PATCH /api/v2/workspaces/{workspaceId}/calendar/unavailable-time/series/{seriesId}`        | Owner session   | `200 RecurringUnavailableTimeEntry`                                    | `no-store`                     |
| `GET /api/v2/workspaces/{workspaceId}/calendar/unavailable-time/expand?startDate=&endDate=` | Owner session   | `200 RecurrenceExpansionResponse`                                      | `no-store`                     |
| `POST /api/v2/workspaces/{workspaceId}/calendar/subscription`                               | Owner session   | `201 CalendarSubscriptionSecretResponse` (`feedUrl` returned once)     | `no-store`                     |
| `GET /api/v2/workspaces/{workspaceId}/calendar/subscription`                                | Owner session   | `200 CalendarSubscriptionMetadata` (no `feedUrl`)                      | `no-store`                     |
| `POST /api/v2/workspaces/{workspaceId}/calendar/subscription/rotate`                        | Owner session   | `200 CalendarSubscriptionSecretResponse` (new `feedUrl` returned once) | `no-store`                     |
| `POST /api/v2/workspaces/{workspaceId}/calendar/subscription/revoke`                        | Owner session   | `200 CalendarSubscriptionMetadata` (`status: "revoked"`)               | `no-store`                     |
| `GET /api/v2/calendar-feeds/{opaqueToken}`                                                  | Bearer feed URL | `200 CalendarFeedSnapshot` (or serialized `text/calendar`)             | `private, no-store` (proposal) |

All error responses return RFC 9457 `Problem` JSON with `Cache-Control: no-store`.

## Invariants

### Split Work Schedule and distinct deadline

- A Project has one private Work Schedule (`entryKind: "project_work"`, `sourceRef.kind: "Project"`). Its `intervals` array holds 1 to 31 separate `SchedulingInterval` periods.
- Adding, moving, or removing periods does not change `agreementDates` or the Client projection (`ClientProjectScheduleProjection`).
- Removing the private Work Schedule returns `SplitProjectWorkEntry` with `intervalSource: "agreement_dates"` when Agreement Dates exist so M07 #77 falls back to `agreementDates`. When no Agreement Dates exist, it returns `UndatedProjectWorkResetReceipt` (`intervalSource: "undated"`, empty `intervals` and `projectedLocalDates`, `agreementDates: null`, and `navigation.target: "project_tracker"`) so the Project becomes tracker-only without invented dates.
- Projects without Agreement Dates return `agreementDates: null` in `SplitProjectWorkEntry` (requiring `intervalSource: "work_schedule"`) and `ClientProjectScheduleProjection`.
- M07 #77 counts a Project at most once on each local date covered by at least one interval, even when two intervals share a date. Gaps between intervals are not counted.
- Promised delivery (`agreement_delivery`), Proposal expiry (`proposal_expiry`), and preferred deadline (`preferred_deadline`) stay in separate `DeadlineMarker` records with `countsTowardCapacity: false` and `countsAsWorkingTime: false`.
- Writes check `expectedCalendarRevision` and `expectedEntryRevision` and fail with `409 calendar_revision_conflict` on stale state.

### Recurring unavailable time and bounded expansion

- Each `RecurringUnavailableTimeEntry` uses `entryKind: "unavailable_time"` and `sourceRef.kind: "CalendarException"`.
- Rules specify `frequency` (`daily`, `weekly`, or `monthly`), `interval` (1 to 52), `startDate` in Workspace `timeZone`, optional `untilDate` or `maxOccurrences` (mutually exclusive, capped at 400), and either an `all_day` or timed local `window`.
- `weekly` requires `daysOfWeek` and forbids `dayOfMonth`. `monthly` requires `dayOfMonth` and forbids `daysOfWeek`. `daily` forbids both.
- Edit scopes:
  - `this_occurrence` requires `occurrenceDate` and `action: "skip" | "override"`. Overrides require `overrideInterval`. Skips forbid it. Titles are series-level and forbidden on `this_occurrence`.
  - `this_and_following` requires `anchorDate`, `action: "update_rule"`, and a replacement `rule`. An optional `title` renames only the successor series.
  - `all_occurrences` requires `action: "update_rule"` and a replacement `rule`. An optional `title` renames the series. `preservePriorOverrides` controls whether prior per-occurrence exceptions stay attached.
- Expansion resolves only inside the requested local date range `[startDate, endDate]`.
- Overlapping recurring occurrences and one-off Calendar Exceptions are unioned per local date before subtracting from Working Hours. Time is never subtracted twice.
- A day with remaining Working Hours stays `countsAsWorkingDay: true` (`availability: "partial"`). A day reduced to zero Working Hours becomes `countsAsWorkingDay: false` (`availability: "full_unavailable"`).
- Editing or removing a recurrence refreshes affected work and feasibility through M07 #77 without automatically moving any work period or Agreement Date.

### Time zone and DST boundaries

- All dates and wall-clock rules resolve in the Workspace IANA `timeZone`.
- All-day intervals include both `startDate` and `endDate` (`[localMidnight(startDate), localMidnight(endDate + 1))`).
- Timed intervals include `startsAt` and exclude `endsAt`. An exact `00:00:00` local end on date `D` does not count on date `D`.
- Overnight timed intervals split at local midnight across DST boundaries.
- On spring-forward days (23 local hours, for example `America/New_York` `2027-03-14`), a nonexistent local time advances by the pre-transition offset (`dstAdjustment: "spring_forward_shifted"`), matching #77.
- On fall-back days (25 local hours for 1-hour shifts such as `America/New_York` `2027-11-07`, or 26 local hours / 1,560 elapsed minutes for 2-hour shifts such as `Antarctica/Troll` `2027-10-31`), a repeated local time resolves to the first (DST) occurrence (`dstAdjustment: "fall_back_first_offset"`), matching #77.

### Private subscription feed allowlist, identity, and lifecycle

- Every feed event carries a `title` starting with `[Beresin] `. Entries never fall back to anonymous titles.
- Strict `additionalProperties: false` allowlists apply to `CalendarFeedSnapshot`, `FeedWorkEvent`, and `FeedDeadlineMarkerEvent`.
- Feed events must omit raw Briefs, Internal Notes, private file access URLs, signed URLs, client contact details, Account emails, unrelated Workspaces, `convertedFromHoldId`, and subscription secrets.
- `FeedWorkEvent` maps entry kinds to read-only status and transparency:
  - `hold`: `status: "tentative"`, `transparency: "opaque"`, `all_day` interval only.
  - `project_work`, `external_work`, `unavailable_time`: `status: "confirmed"`, `transparency: "opaque"`.
  - `reminder`: `status: "confirmed"`, `transparency: "transparent"`.
- `FeedDeadlineMarkerEvent` carries `transparency: "transparent"`, `countsTowardCapacity: false`, and `countsAsWorkingTime: false`. `occursAt` is required only for `proposal_expiry`.
- Recurring `unavailable_time` series project as separate concrete occurrences inside the feed `range`. Skipped occurrences are omitted, and overridden occurrences emit their replacement `interval` while keeping the original `occurrenceDate`.
- Event identity (`eventUid`) is deterministic so updates replace rather than duplicate events on subscriber refresh:
  - Work and one-off calendar entries (including non-recurring `unavailable_time`): `<entryId>.p<intervalIndex>@beresin.calendar`.
  - Recurring `unavailable_time` occurrences: `<entryId>.occ-<occurrenceDate>@beresin.calendar`, where `<occurrenceDate>` is the original scheduled local date (`YYYY-MM-DD`) in the Workspace `timeZone`, not an override's moved start date or time.
  - Deadline markers: `marker-<markerId>@beresin.calendar`.
- Updating an entry or overriding a recurring occurrence keeps `eventUid`, increments `sequence`, and advances `lastModified`. For recurring series, a shared revision change alone does not advance an unaffected occurrence's `sequence` or `lastModified`.
- Expired, released, or locked Holds disappear from the active feed snapshot.
- When a Proposal Version is accepted, the superseded Hold disappears and the new Project appears with its own `entryId`. The feed never emits both as active simultaneously.
- Feed reads never create commitments, alter Capacity, or modify the Calendar.
- Non-GET/HEAD requests on `/api/v2/calendar-feeds/{opaqueToken}` return `405 method_not_allowed`.

### Revocation and metadata hygiene

- `POST .../subscription` and `POST .../subscription/rotate` are the only responses allowed to include `feedUrl` (`returnedOnce: true`).
- Store only a keyed hash or SHA-256 digest of the bearer token on the server.
- `GET .../subscription` returns `CalendarSubscriptionMetadata` with no `feedUrl` or token.
- Rotating atomically increments `tokenVersion` and invalidates the prior URL.
- Revoking is idempotent, transitions `status` to `"revoked"`, sets `revokedAt`, leaves the owner's Workspace Calendar usable, and cannot erase copies an external client already loaded.
- Fetching an unknown, rotated, or revoked URL returns `404 subscription_not_found` with `Cache-Control: no-store` and no Calendar data, including through the normal cache path.

## Problem codes

| HTTP status | Code                         | Condition                                                                |
| ----------- | ---------------------------- | ------------------------------------------------------------------------ |
| `400`       | `invalid_interval`           | Inverted date range, `endsAt <= startsAt`, or invalid local time window. |
| `400`       | `invalid_recurrence`         | Invalid recurrence fields or scope mismatch.                             |
| `400`       | `expansion_range_exceeded`   | Requested expansion window exceeds 366 inclusive calendar days.          |
| `401`       | `unauthorized`               | Missing or invalid owner session on a management endpoint.               |
| `403`       | `forbidden`                  | Authenticated Account does not own the target Workspace.                 |
| `403`       | `cross_origin_forbidden`     | CSRF or same-origin check failed on a state-changing endpoint.           |
| `404`       | `calendar_not_found`         | Workspace or target entry does not exist for this owner.                 |
| `404`       | `subscription_not_found`     | Unknown, rotated, or revoked feed bearer token.                          |
| `405`       | `method_not_allowed`         | Non-read method sent to the read-only feed endpoint.                     |
| `409`       | `calendar_revision_conflict` | `expectedCalendarRevision` or `expectedEntryRevision` is stale.          |

## Proposals for Lead review

The following defaults are proposed for Team Lead confirmation before backend and frontend implementation starts:

1. **Expansion bounds.** Cap recurrence expansion queries at `366` inclusive calendar days and `400` expanded occurrences per response (`truncated: true` if capped), with `RecurrenceRule.interval` capped at `52`.
2. **Monthly day overflow.** For `monthly` rules with `dayOfMonth` 29, 30, or 31 in shorter months, propose skipping months that lack that date rather than clamping to month end.
3. **Split event UID scheme.** Use `<entryId>.p<intervalIndex>@beresin.calendar` for split Work Schedule intervals and one-off entries, `<entryId>.occ-<occurrenceDate>@beresin.calendar` for recurring `unavailable_time` occurrences, and `marker-<markerId>@beresin.calendar` for deadline markers. Evaluate whether stable per-interval UUIDs are preferable if individual intervals are frequently inserted or reordered.
4. **Hold removal representation.** Omit expired, released, and locked Holds from the active feed snapshot rather than emitting `STATUS:CANCELLED` tombstones.
5. **Feed token endpoint status.** Return a uniform `404 subscription_not_found` for unknown, rotated, and revoked bearer tokens (rather than `410`) to avoid distinguishing revoked URLs from nonexistent tokens.
6. **Feed caching policy.** Send `Cache-Control: private, no-store` on active and error feed responses so intermediary caches cannot replay revoked data. Backend owns any server-side projection cache keyed by token digest and `calendarRevision`.
7. **Token rotation behavior.** Keep `subscriptionId` stable on rotation and increment `tokenVersion`, invalidating the old token atomically.
8. **Foreign Workspace denial.** Choose uniformly between `403 forbidden` and non-disclosing `404 calendar_not_found` to match existing M15 #189 policy.
9. **Creation idempotency.** Calling `POST .../subscription` while an active subscription exists should fail or require explicit `/rotate` so callers cannot silently invalidate an active URL.
10. **RFC 5545 serialization.** Leave iCalendar `VCALENDAR`/`VEVENT` encoding, `VTIMEZONE` generation, and external client polling compatibility to Backend.

## Verification

Install repository dependencies first (`pnpm install`), then run the focused contract suite:

```sh
node --test contracts/subscription/v2/contract.test.mjs
```

Format and lint checks use the worktree binaries:

```sh
node_modules/.bin/oxfmt --check contracts/subscription/v2
node_modules/.bin/oxlint --deny-warnings contracts/subscription/v2/contract.test.mjs
```
