# Private Calendar, scheduling simulation, and approval specification

This specification defines the private Workspace Calendar projections, single-entry reads and edits, read-only scheduling simulations, explicit approval binding, and non-disclosing denials for GitHub issue #189 in [Module #85](https://github.com/dipshit-labs/beresin/issues/85). It reuses [M07 #77 scheduling types](../../scheduling/v2/README.md) with zero duplicate scheduling authority.

## Operations and authorization

Go owns authorization, Calendar projection, simulation, and every write. Verified `accountSession` cookies govern `/workspace/calendar/*` and `/projects/{projectId}/schedule`; every write requires cross-site request forgery protection. Private worker routes under `/internal/v2/scheduling-assistant/*` require `workerBearer`, derive scope from trusted Mastra `RequestContext` under ADR 0006, and expose no write operations.

Every response across all operations sends `Cache-Control: no-store`.

| Method   | Path                                                     | Operation ID                     | Security         | Success | Mutates |
| -------- | -------------------------------------------------------- | -------------------------------- | ---------------- | ------- | ------- |
| `GET`    | `/workspace/calendar`                                    | `getWorkspaceCalendar`           | `accountSession` | `200`   | No      |
| `GET`    | `/workspace/calendar/entries/{entryId}`                  | `getWorkspaceCalendarEntry`      | `accountSession` | `200`   | No      |
| `POST`   | `/workspace/calendar/external-work`                      | `createCalendarExternalWork`     | `accountSession` | `201`   | Yes     |
| `PATCH`  | `/workspace/calendar/external-work/{entryId}`            | `updateCalendarExternalWork`     | `accountSession` | `200`   | Yes     |
| `DELETE` | `/workspace/calendar/external-work/{entryId}`            | `deleteCalendarExternalWork`     | `accountSession` | `200`   | Yes     |
| `POST`   | `/workspace/calendar/unavailable-time`                   | `createCalendarUnavailableTime`  | `accountSession` | `201`   | Yes     |
| `PATCH`  | `/workspace/calendar/unavailable-time/{entryId}`         | `updateCalendarUnavailableTime`  | `accountSession` | `200`   | Yes     |
| `DELETE` | `/workspace/calendar/unavailable-time/{entryId}`         | `deleteCalendarUnavailableTime`  | `accountSession` | `200`   | Yes     |
| `POST`   | `/workspace/calendar/reminders`                          | `createCalendarReminder`         | `accountSession` | `201`   | Yes     |
| `PATCH`  | `/workspace/calendar/reminders/{entryId}`                | `updateCalendarReminder`         | `accountSession` | `200`   | Yes     |
| `DELETE` | `/workspace/calendar/reminders/{entryId}`                | `deleteCalendarReminder`         | `accountSession` | `200`   | Yes     |
| `PATCH`  | `/workspace/calendar/projects/{projectId}/work-schedule` | `rescheduleProjectWork`          | `accountSession` | `200`   | Yes     |
| `POST`   | `/workspace/calendar/simulations`                        | `simulateWorkspaceCalendar`      | `accountSession` | `200`   | No      |
| `POST`   | `/workspace/calendar/simulations/{simulationId}/approve` | `approveCalendarSimulation`      | `accountSession` | `200`   | Yes     |
| `GET`    | `/projects/{projectId}/schedule`                         | `getPublicClientProjectSchedule` | `accountSession` | `200`   | No      |
| `POST`   | `/internal/v2/scheduling-assistant/calendar-view`        | `readAssistantCalendarView`      | `workerBearer`   | `200`   | No      |
| `POST`   | `/internal/v2/scheduling-assistant/simulations`          | `simulateAssistantCalendar`      | `workerBearer`   | `200`   | No      |

`GET /workspace/calendar` accepts `view=month|week|agenda`, `rangeStart`, and `rangeEnd` (inclusive Workspace local dates). Every `DELETE` accepts required query parameters `expectedCalendarRevision` and `expectedEntryRevision` so proxies never strip optimistic concurrency tokens. `PATCH` requests require `expectedCalendarRevision`, `expectedEntryRevision`, and at least one mutable field; revision-only patches return `400 invalid_request`.

When the Mastra worker is unavailable, viewing, simulation, and manual edits under `/workspace/calendar/*` remain fully usable.

## Entry identity, intervals, and revision semantics

- `entryId` (`Id`, UUID) is stable across month, week, and agenda views, single-entry reads and edits, and downstream subscriptions.
- `entryKind` is one of `project_work`, `hold`, `external_work`, `unavailable_time`, or `reminder`.
- `entryRevision` (`Revision`, integer `>= 1`) increments monotonically on each mutation of that entry.
- `sourceRef` pairs `{ kind, id, revision }` with the single authoritative record (`Project`, `Hold`, `ExternalWork`, `CalendarException`, or `Reminder`).
- `calendarRevision` (`Revision`) versions the Workspace scheduling basis across views, simulations, and approvals.
- `intervals` reuses `SchedulingInterval` from `contracts/http/v2/openapi.yaml`: inclusive `all_day` date ranges (`startDate <= endDate`) or start-inclusive, end-exclusive `timed` intervals (`startsAt < endsAt`) evaluated in the Workspace `IanaTimeZone` with DST disambiguation and no midnight spillover.
- `projectedLocalDates` lists sorted unique Workspace local dates covered by `intervals` inside the queried range so every view displays identical day coverage.
- `deadlineMarkers` (`agreement_delivery`, `proposal_expiry`, `preferred_deadline`) stay separate from `entries` and set `countsTowardCapacity: false` and `countsAsWorkingTime: false`.

## Projection allowlists and privacy boundaries

| Audience             | Schema                                                                   | Allowed data                                                                                                                                                                                                                              | Excluded data                                                                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace owner      | `OwnerCalendarView`, `OwnerCalendarEntryDetail`                          | All five entry kinds, `sourceRef`, `title`, `note`, `clientDisplayLabel`, `commissionId`, `proposalVersionId`, `agreementDates`, `navigation`, `deadlineMarkers`, `undatedProjects`, `dailyCapacity`.                                     | Other Workspaces, expired/released/locked/converted Holds, Completed Projects.                                                                                                                                                                        |
| Scheduling Assistant | `SchedulingAssistantCalendarView`, `SchedulingAssistantSimulationResult` | `entryId`, `entryKind` (no `reminder`), `entryRevision`, `intervals`, `projectedLocalDates`, workload flags, `mutableBySuggestion`, `agreement_delivery` and `proposal_expiry` markers, `undatedProjectCount`, aggregate `dailyCapacity`. | `clientDisplayLabel`, `title`, `note`, `label`, `commissionId`, `proposalVersionId`, `projectId`, `navigation`, `sourceRef`, `agreementDates`, `preferred_deadline`, `reminder` entries, Briefs, Internal Notes, `targetId`, `scheduleCalculationId`. |
| Client               | `PublicClientProjectScheduleView`                                        | Own `projectId`, `commissionId`, `projectStatus`, `timeZone`, `agreementDates` (or `null`), `currentTermsRevision`, `updatedAt`.                                                                                                          | Private `workSchedule`, other Clients, Holds, external work, unavailable time, reminders, `workspaceId`, `calendarRevision`, `capacitySoftLimit`.                                                                                                     |
| Commission Agent     | M07 `AuthorizedScheduleCalculationResult`                                | Redacted Commission feasibility calculation only.                                                                                                                                                                                         | Entire Workspace Calendar projection and private entry records.                                                                                                                                                                                       |

## Reconciliation and workload invariants

- **Month, week, and agenda alignment.** All three views evaluate the same authoritative records against `timeZone` and `evaluatedAt` and emit identical `entryId`, `entryRevision`, `intervals`, and `projectedLocalDates`.
- **Single source of scheduling truth.** Daily counts match M07 #77: `totalCount = activeProjectCount + validHoldCount + externalWorkCount`, counting each distinct item at most once per date. Equality with `capacitySoftLimit` does not exceed the limit.
- **Entry effects.** `project_work`, `hold`, and `external_work` set `countsTowardCapacity: true`. `unavailable_time` sets `constrainsWorkingHours: true` and `countsTowardCapacity: false`. `reminder` sets both to `false`.
- **One-off settings consistency.** `unavailable_time` uses `sourceRef.kind: "CalendarException"` with `sourceRef.id === entryId` and `settingsConsistent: true`. Editing it updates the same underlying exception record seen in Workspace settings with no duplicate copy.
- **Holds and Projects.** Only `Active` Holds with `expiresAt > evaluatedAt` appear in `entries`. Expired, `Released`, `Locked`, and converted Holds are excluded. Accepting a Proposal Version replaces the Hold with one `project_work` entry carrying `convertedFromHoldId` with zero double counting. Active `project_work` uses private `workSchedule` exclusively when present, otherwise `agreementDates` (never unioned).
- **Undated Projects.** Active Projects with no dates never receive invented dates; they appear in `undatedProjects` pointing to `project_tracker`.
- **Preserved promises.** Private Calendar edits, reschedules, simulations, and approvals set `agreementDatesMutated: false`, `proposalVersionsMutated: false`, and `holdsMutated: false`. Changing promised dates requires an accepted Change Offer under M10 #80.

## Simulation and explicit approval

`simulateWorkspaceCalendar` and `simulateAssistantCalendar` always return `mutated: false`, `requiresExplicitApproval: true`, `basisDigest`, `changeSetDigest`, `calendarRevision`, `expiresAt`, before/after `dailyCapacity`, and `affectedRisks` computed by M07 #77. Assistant simulations accept only `AssistantProposedChange` (interval edits on existing non-Hold entries; no free-text titles, notes, creates, or deletes).

Applying a simulation requires `POST /workspace/calendar/simulations/{simulationId}/approve` with `confirmed: true`, `expectedCalendarRevision`, `expectedEntryRevisions`, and exact `reviewedBasis` (`simulationId`, `basisDigest`, `changeSetDigest`). Go rechecks live state atomically. Any revision mismatch, changed input basis or change set, expired simulation, changed Hold state, completed Project, or altered risk returns `409 stale_approval` with `invalidationReasons`, `currentCalendarRevision`, and `requiresRecompute: true`, mutating zero rows.

## Problem codes

| Status | Code                             | Condition                                                                                                                                        |
| ------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `400`  | `invalid_request`                | Malformed JSON, unknown/read-only field, revision-only patch, invalid request payload `mode`, or disallowed Assistant change kind.               |
| `401`  | `unauthorized`                   | Missing, invalid, expired, or revoked `accountSession`.                                                                                          |
| `401`  | `worker_authentication_required` | Missing or invalid `workerBearer` credential (`WWW-Authenticate: Bearer`).                                                                       |
| `403`  | `forbidden`                      | CSRF failure or missing Workspace authority.                                                                                                     |
| `403`  | `calendar_access_denied`         | Non-disclosing internal denial (`CalendarAccessDeniedProblem`) for cross-Workspace, persisted session mode mismatch, or invalid session binding. |
| `404`  | `not_found`                      | Entry, Project, or simulation absent from caller's Workspace (non-disclosing).                                                                   |
| `409`  | `calendar_revision_conflict`     | `expectedCalendarRevision` differs from live `calendarRevision`.                                                                                 |
| `409`  | `entry_revision_conflict`        | `expectedEntryRevision` differs from live `entryRevision`.                                                                                       |
| `409`  | `stale_approval`                 | Simulation approval basis is stale; requires recompute and renewed review.                                                                       |
| `409`  | `project_not_schedulable`        | Target Project is `Completed` or closed to private rescheduling.                                                                                 |
| `409`  | `hold_not_mutable`               | Attempt to edit or delete a Hold through Calendar write endpoints.                                                                               |
| `409`  | `capacity_confirmation_required` | Proposed edit raises peak workload above enabled soft limit when confirmation gating applies.                                                    |
| `422`  | `invalid_date_range`             | `rangeEnd < rangeStart` or `endDate < startDate`.                                                                                                |
| `422`  | `invalid_calendar_interval`      | `endsAt <= startsAt` or malformed interval list.                                                                                                 |
| `422`  | `invalid_time_zone`              | Unknown IANA time zone or `"Local"`.                                                                                                             |
| `422`  | `range_limit_exceeded`           | Requested range exceeds the maximum allowed window.                                                                                              |
| `503`  | `service_unavailable`            | Temporary backend or database outage.                                                                                                            |

## Proposed choices for review (not yet settled)

These defaults are proposals requiring Team Lead or Backend sign-off before implementation:

1. **Backend storage choice for `unavailable_time` and `calendarRevision`.** Reuse the existing Workspace `calendarExceptions` table with stable UUID primary keys, `title`, `note`, and `revision` columns (adding `all_day` interval support alongside timed exceptions), or project a shared view table backed by it. Maintain a monotonic `calendar_revision` column on the Workspace row incremented inside the transaction of every scheduling-relevant write (Projects, Holds, `external_work`, `calendarExceptions`, `workingHours`, `capacitySoftLimit`).
2. **Backend storage choice for simulations.** Store short-lived simulation snapshots in PostgreSQL (with `expiresAt`, `basisDigest`, `changeSetDigest`, and `changes`) so `approveCalendarSimulation` stays atomic across API replicas without client-supplied mutation payloads.
3. **Lead approval on default bounds.** `range` window cap of `93` inclusive calendar days, `SchedulingIntervals` max `31` intervals per entry, `CalendarSimulationRequest` max `20` changes, and simulation TTL of `30` minutes.
4. **Lead approval on Assistant scope.** Restrict `AssistantProposedChange` to interval-only updates on existing `project_work`, `external_work`, and `unavailable_time` entries (no model-invented creates, deletes, titles, or notes), and omit `reminder` entries and `preferred_deadline` markers from `SchedulingAssistantCalendarView`.
5. **Lead approval on over-capacity gating during private edits.** Decide whether `confirmOverCapacity` on `ApproveCalendarSimulationRequest` blocks with `409 capacity_confirmation_required` when peak workload exceeds `capacitySoftLimit`, or remains purely advisory on private Work Schedule changes (distinct from the mandatory M09/M07 Proposal send gate).

## Proof boundary and verification

This contract covers wire schemas, allowlists, invariants, and conformance examples only. It does not implement Go handlers, database migrations, worker tools, or UI, and does not prove live authorization, transactional concurrency, DST runtime execution, or integrated M15 acceptance.

```sh
node --test contracts/calendar/v2/contract.test.mjs
./node_modules/.bin/oxfmt --check contracts/calendar/v2
./node_modules/.bin/oxlint --deny-warnings contracts/calendar/v2
```
