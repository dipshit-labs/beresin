# Scheduling feasibility, peak Capacity, and confirmation evidence specification

This specification defines deterministic scheduling feasibility, Working Day projection, peak Capacity, alternative search, immutable Citation snapshots, and Proposal send confirmation evidence for GitHub issue #128 in [Module #77](https://github.com/dipshit-labs/beresin/issues/77). It follows the [Team Lead decision](https://github.com/dipshit-labs/beresin/issues/77#issuecomment-8189449511) and connects the authorized HTTP v2 scheduling operations in [`contracts/http/v2/openapi.yaml`](../../http/v2/openapi.yaml), the private worker HTTP v2 scheduling operation in [`contracts/http/internal/v2/openapi.yaml`](../../http/internal/v2/openapi.yaml), and the canonical messaging v2 schemas in [`contracts/messaging/v2/schemas/`](../../messaging/v2/schemas/).

## Scope and proof boundary

[The conformance suite](contract.test.mjs) validates [fixtures](conformance-cases.json) against the bundled HTTP v2, HTTP internal v2, and messaging v2 schemas. A deterministic Node.js reference evaluator verifies every expected date, Working Day count, partial working day list, DST boundary, daily workload count, peak Capacity value, alternative window, confirmation evidence decision, snapshot replay, and worker denial.

These checks verify the specification, not runtime execution in Go, the worker, PostgreSQL, or the web client. This specification does not authorize Go, worker, or web scheduling runtime implementation, Calendar UI authoring, Proposal or Project mutations, automatic Capacity reservation, Intake changes, hourly effort weighting, rush-fee turnaround shortening, or changes to existing accepted HTTP v1 Workspace settings and Proposal send behavior.

## Single Go calculation and operation boundaries

Go is the single authority for every Working Day projection, daily workload count, peak Capacity value, feasible alternative search, immutable `ScheduleCalculation` snapshot, and send confirmation check. Browsers, Draft editors, and the Commission Agent **MUST NOT** implement a second scheduling rule set or supply Workspace schedules, commitments, soft limits, or confirmations on internal worker calls.

All four operations share the same deterministic Go calculation:

1. `POST /workspace/commissions/{commissionId}/schedule-calculations` (`calculateCommissionSchedule`) evaluates a Commission for manual Web use and persists an immutable `ScheduleCalculation` snapshot.
2. `GET /workspace/commissions/{commissionId}/schedule-calculations/{calculationId}` (`getCommissionScheduleCalculation`) returns a stored immutable `ScheduleCalculation` snapshot for Citation inspection and replay even after later schedule changes.
3. `POST /workspace/commissions/{commissionId}/proposals/send-check` (`checkProposalSendCapacity`) checks Proposal send confirmation evidence against the current schedule without mutating any Proposal, Hold, or Project.
4. `POST /internal/v2/analysis-runs/schedule-calculations` (`calculateRunSchedule`) exposes the same calculation to the authenticated Commission Agent worker under [ADR 0006](../../../docs/adr/0006-scoped-go-business-tools.md).

Every response across all four operations **MUST** send `Cache-Control: no-store`. Every internal `401` response **MUST** also send `WWW-Authenticate: Bearer`. Calculation and send-check calls **MUST NOT** mutate Proposals, Holds, or Projects (`commitment: "schedule_evaluation_only"`, `proposalMutated: false`, `holdMutated: false`, `projectMutated: false`).

## Working Day projection and distinct dates

Every schedule calculation uses the Workspace IANA time zone, the Workspace's effective Working Hours, and active Calendar Exceptions. Go **MUST** reject unknown time zones and the non-portable `"Local"` zone with `422 invalid_time_zone`. Working Hours **MUST** contain at least one `WorkingPeriod`. Each period **MUST** satisfy `startTime < endTime` (with `endTime` up to `24:00`), and periods on the same weekday **MUST NOT** overlap. Adjacent periods such as `09:00` to `12:00` and `12:00` to `17:00` are valid. Invalid Working Hours return `422 invalid_working_hours`.

Every calculation result publishes `schedulingPolicy` with fixed policy values:

| Field                                 | Value                                                     | Rule                                                                                 |
| ------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `startDayRule`                        | `"proposed_or_agreed_start_inclusive_if_working"`         | Count the proposed or agreed work start as day 1 when that date has working time.    |
| `partialWorkingDayRule`               | `"counts_as_one_working_day_reported_separately"`         | Count any partial working day as 1 Working Day and report it separately.             |
| `feeShortensTurnaround`               | `false`                                                   | Never shorten Estimated Turnaround because a rush fee or other fee applies.          |
| `hourlyWeightingEnabled`              | `false`                                                   | Never require hourly effort estimates or weight jobs by hours.                       |
| `allDayBoundary`                      | `"start_inclusive_end_inclusive"`                         | Local all-day intervals include both start and end dates.                            |
| `timedBoundary`                       | `"start_inclusive_end_exclusive"`                         | Timed intervals and exceptions are start inclusive and end exclusive.                |
| `overnightSplit`                      | `"midnight_workspace_time_zone"`                          | Split overnight timed intervals at local midnight in the Workspace IANA time zone.   |
| `dailyCountRule`                      | `"distinct_items_including_proposed_once_per_local_date"` | Count each distinct qualifying item at most once per local date, including proposed. |
| `softLimitEqualityIsOverload`         | `false`                                                   | Equality with the soft limit is not an overload.                                     |
| `alternativeSearchWindowCalendarDays` | `90`                                                      | Search the next 90 inclusive calendar days in the Workspace IANA time zone.          |
| `maxAlternatives`                     | `3`                                                       | Return at most the first 3 feasible alternatives in the 90-day window.               |

### Start-day inclusion and partial working days

1. **Projection origin.** When `projectionOrigin` is `"proposed_start"`, `projectionStartDate` is `proposedStartDate`. When `projectionOrigin` is `"agreed_start"`, `projectionStartDate` is the agreed Project's current `agreementDates.startDate`, and the request **MUST NOT** supply `proposedStartDate`, `proposedDeliveryDate`, or `draftRevision`. Projection **MUST NOT** start at Request submission or Proposal acceptance.
2. **Day-one inclusion.** Scan forward starting at `projectionStartDate` (not `projectionStartDate + 1`). If `projectionStartDate` has available working time after subtracting Calendar Exceptions, count it as Working Day 1 and set `startDateCountedAsDayOne: true`. If `projectionStartDate` has zero available working time, record it in `skippedUnavailableDates` and set `startDateCountedAsDayOne: false`.
3. **Working Day classification.** On a local date with scheduled Working Hours (`scheduledMs > 0`), subtract all Calendar Exceptions from the day's working periods to compute `availableMs`.
   - If `availableMs === 0`, the date is a `"non_working_day"` and does not count as a Working Day.
   - If `0 < availableMs < scheduledMs`, the date is a `"partial_working_day"`. It counts as 1 Working Day and appears in `turnaround.partialWorkingDates` when counted during projection.
   - If `availableMs === scheduledMs`, the date is a `"full_working_day"` and counts as 1 Working Day.
   - A Calendar Exception outside the day's scheduled Working Hours leaves `availableMs === scheduledMs` and does not make the day partial.
4. **Pricing v2 turnaround alignment.** Accept `estimatedTurnaroundWorkingDays` (`>= 1`) matching Pricing v2 `estimatedTurnaroundWorkingDays` without subtracting Working Days for rush fees (`feeShortensTurnaround: false`). When `quoteRef` is supplied, Go **MUST** verify that the `QuoteCalculation` belongs to the same Workspace and Commission (returning non-disclosing `404 not_found` on authorized Web endpoints and `403 schedule_access_denied` on the internal worker endpoint) and that `estimatedTurnaroundWorkingDays` matches the snapshot's `estimatedTurnaroundWorkingDays`, returning `422 quote_calculation_mismatch` on mismatch.
5. **Bounded projection scan.** If `estimatedTurnaroundWorkingDays` cannot be projected within 3650 calendar days, Go returns `422 turnaround_projection_exceeded`.

### Distinct dates and deadline conflicts

`dates` (`ScheduleDistinctDates`) keeps every date concept separate:

- `evaluatedRange`: `{ startDate, endDate }` evaluated for daily workload (`[proposedStartDate, proposedDeliveryDate ?? projectedDeliveryDate]` for `proposed_start`, or `[agreementDates.startDate, agreementDates.deliveryDate]` for `agreed_start`). If `proposedDeliveryDate < proposedStartDate`, Go returns `422 invalid_date_range`.
- `clientPreferredDeadline`: optional Client preferred deadline from the Brief. It never silently becomes a promised delivery date.
- `proposedStartDate`: present on `proposed_start` and forbidden on `agreed_start`.
- `proposedDeliveryDate`: present on `proposed_start` only when explicitly provided by the caller, and forbidden on `agreed_start`.
- `projectedDeliveryDate`: turnaround-projected completion date from `projectionStartDate`.
- `earliestFeasibleDeliveryDate`: `projectedDeliveryDate` when `!exceedsSoftLimit`, `alternatives.items[0].deliveryDate` when `alternatives.outcome` is `"alternatives_found"`, or `null` when `alternatives.outcome` is `"no_feasible_alternative_in_window"`.
- `agreementDates`: present for an agreed Commission or Project (`{ startDate, deliveryDate }`), and required when `projectionOrigin` is `"agreed_start"`.

`deadlineAssessment` surfaces conflicts explicitly:

| Conflict code                                 | Condition                                                                                                              |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `projected_delivery_after_preferred_deadline` | `clientPreferredDeadline` is present and `projectedDeliveryDate > clientPreferredDeadline`.                            |
| `proposed_delivery_after_preferred_deadline`  | `clientPreferredDeadline` and `proposedDeliveryDate` are present and `proposedDeliveryDate > clientPreferredDeadline`. |
| `proposed_delivery_before_projected_delivery` | `proposedDeliveryDate` is present and `proposedDeliveryDate < projectedDeliveryDate`.                                  |
| `earliest_feasible_after_preferred_deadline`  | `clientPreferredDeadline` is present and `earliestFeasibleDeliveryDate` is `null` or `> clientPreferredDeadline`.      |

`hasDeadlineConflict` is `true` if and only if `conflicts` is non-empty. `preferredDeadlineMetByProjectedDelivery` is present when `clientPreferredDeadline` is present. `preferredDeadlineMetByProposedDelivery` is present when both `clientPreferredDeadline` and `proposedDeliveryDate` are present.

## Interval boundaries and time zone transitions

All intervals convert to local dates in the Workspace IANA time zone:

- **All-day intervals (`kind: "all_day"`).** Require valid calendar dates with `startDate <= endDate`. Both `startDate` and `endDate` are inclusive. When used as a Calendar Exception, an all-day interval spans `[localMidnight(startDate), localMidnight(endDate + 1))` in the Workspace IANA time zone.
- **Timed intervals (`kind: "timed"`).** Require valid RFC 3339 timestamps with `startsAt < endsAt`. The interval is start inclusive and end exclusive (`[startsAt, endsAt)`).
- **Exact midnight end.** A timed interval ending at exact `00:00:00` local midnight on date `D` covers through `D - 1` only and **MUST NOT** count on date `D`.
- **Overnight midnight split.** A timed interval starting before local midnight on `D` and ending after local midnight on `D + 1` splits at local midnight and covers both `D` and `D + 1`.
- **DST transitions.** On a spring-forward 23-hour local day, wall-clock times in the nonexistent gap advance by the pre-transition offset (for example, `2027-03-14 02:30` in `America/New_York` resolves to `07:30Z` / `03:30` EDT). On a fall-back 25-hour local day, repeated wall-clock times resolve to the earlier occurrence. Go implementations **MUST** perform this disambiguation explicitly rather than relying on `time.Date`, which resolves nonexistent spring-forward times backward to the pre-transition local time and does not guarantee the earlier occurrence for repeated fall-back times. A 24-hour elapsed exception starting at midnight on a 25-hour fall-back day ends at `23:00` local time on that same day, leaving `23:00` to `24:00` available if scheduled.

## Distinct daily workload and exclusions

For every local calendar date in `evaluatedRange` (inclusive), Go counts each distinct qualifying item at most once. Multiple intervals belonging to one item on the same local date count once. Calendar gaps between split periods do not count on gap dates.

| Workload item kind              | Inclusion rule                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Evaluated Commission work       | Counted once (`proposedWorkCount: 1`) on every local date in `evaluatedRange`, including non-working dates.                                                                                                                                                                                                                                                                               |
| Active Project (`project`)      | Count once per covered date. Use private `workSchedule` when present (never unioned with `agreementDates`); otherwise fall back to `agreementDates`. Exclude `Completed` Projects, undated Projects, the Commission's own Project on `agreed_start`, and `replacingItemId`.                                                                                                               |
| Tentative Hold (`hold`)         | Count once per covered date in `[startDate, deliveryDate]` inclusive only when `status === "Active"` and `expiresAt > evaluatedAt`. Exclude `Released`, `Locked`, and expired Holds (`expiresAt <= evaluatedAt`), the Commission's own Hold on replacement, `replacingItemId`, and any Hold converted to a Project (`convertedFromHoldId` or active Project for the same `commissionId`). |
| External work (`external_work`) | Count once per covered local date across `periods`. Exclude `replacingItemId`.                                                                                                                                                                                                                                                                                                            |
| Reminder (`reminder`)           | Always excluded from Capacity counts.                                                                                                                                                                                                                                                                                                                                                     |

On each date in `dailyBreakdown`:

- `totalCount = proposedWorkCount + activeProjectCount + validHoldCount + externalWorkCount`.
- `exceedsSoftLimit = softLimit !== null && totalCount > softLimit`.

Across `dailyBreakdown`:

- `peakCount` is the maximum `totalCount` across all dates in `evaluatedRange` (always `>= 1`).
- `busiestDates` lists every date in `evaluatedRange` where `totalCount === peakCount`, sorted ascending.

### Peak versus range overlap

Peak Capacity measures simultaneous daily overlap rather than range overlap. At soft limit `2`, three sequential Projects on non-overlapping dates plus one proposed Commission spanning all three produce `totalCount: 2` on every occupied date, so `peakCount` is `2` and `exceedsSoftLimit` is `false`. Adding one valid Hold on an occupied date raises that date's `totalCount` to `3`, yielding `peakCount: 3`, `riskState: "over_capacity"`, and `confirmationRequired: true`. Releasing or expiring that Hold returns `peakCount` to `2` with no confirmation gate.

### Hold-to-Project transition without double counting

When a Client accepts a valid Proposal Version, one active Project replaces the Commission's Hold. Even if a snapshot still carries the superseded Hold record alongside the new Project carrying `convertedFromHoldId` (or matching `commissionId`), Go excludes the Hold and counts only the Project. The peak count before and after acceptance stays identical with zero double counting.

## Soft limit, disabled warnings, and 90-day alternative search

The Workspace `capacitySoftLimit` defaults to `2`. Equality (`peakCount === softLimit`) is not an overload. Setting `capacitySoftLimit` to `null` disables warnings:

- `warningsEnabled: false`
- `exceedsSoftLimit: false`
- `riskState: "warnings_disabled"`
- `confirmationRequired: false`
- Calculation numbers remain fully visible, and Proposal send proceeds with no confirmation gate.

### Alternative search bounds

Alternative search anchors in the Workspace IANA time zone:

- `evaluatedLocalDate` is the local calendar date of `evaluatedAt` in the Workspace IANA time zone.
- `searchWindowStartDate = max(evaluatedLocalDate, evaluatedRange.startDate)`.
- `searchWindowEndDate = addCalendarDays(searchWindowStartDate, 89)`, spanning exactly 90 inclusive calendar days (`searchWindowCalendarDays: 90`).

Search outcomes follow `riskState`:

1. When `riskState` is `"within_capacity"` or `"warnings_disabled"`, `alternatives.outcome` is `"not_required"`, `alternatives.items` is `[]`, and `dates.earliestFeasibleDeliveryDate` equals `turnaround.projectedDeliveryDate`.
2. When `riskState` is `"over_capacity"`, Go scans every calendar date `candidateStart` in `[searchWindowStartDate, searchWindowEndDate]` in ascending order. For each `candidateStart` that is a Working Day (`full_working_day` or `partial_working_day`), Go projects `candidateDelivery` using `estimatedTurnaroundWorkingDays`, without clamping `candidateDelivery` to `searchWindowEndDate` so long turnarounds do not shrink the 90-day start window. Go excludes the exact evaluated window (`candidateStart === evaluatedRange.startDate && candidateDelivery === evaluatedRange.endDate`), computes daily peak Capacity over `[candidateStart, candidateDelivery]`, and collects the first 3 windows where `peakCount <= softLimit`.
   - If 1 to 3 feasible windows exist, `alternatives.outcome` is `"alternatives_found"`, `alternatives.items` contains those 1 to 3 windows, and `dates.earliestFeasibleDeliveryDate` equals `alternatives.items[0].deliveryDate`.
   - If zero feasible windows exist within the 90-day start window, `alternatives.outcome` is `"no_feasible_alternative_in_window"`, `alternatives.items` is `[]`, and `dates.earliestFeasibleDeliveryDate` is `null`.

## Send confirmation evidence and invalidation

`POST /workspace/commissions/{commissionId}/proposals/send-check` binds explicit over-capacity confirmation to `SendConfirmationEvidence`:

- `draftRevision`
- `proposedStartDate`
- `proposedDeliveryDate`
- `peakCount`
- `busiestDates`
- `softLimit`
- `riskState`

Go evaluates send-check requests in this order:

1. If the Commission is not Open, return `409 commission_not_open` with no confirmation evidence fields.
2. If `request.draftRevision` does not match the Commission's current saved Draft revision, return `409 stale_draft` with no confirmation evidence fields.
3. Compute the current schedule calculation and build `currentEvidence` from `request.draftRevision`, `proposedStartDate`, `proposedDeliveryDate`, and the freshly computed `capacity`.
4. If the caller omits `confirmation`:
   - When `riskState === "warnings_disabled"`, return `200` with `sendPermitted: true` and `confirmationGate: "warnings_disabled"`.
   - When `riskState === "within_capacity"`, return `200` with `sendPermitted: true` and `confirmationGate: "not_required"`.
   - When `riskState === "over_capacity"`, return `409 capacity_confirmation_required` with `currentEvidence` and `calculation` (and omit `invalidationReasons`).
5. If the caller supplies `confirmation`:
   - Compare every field of `confirmation.evidence` against `currentEvidence` and collect every mismatch in `invalidationReasons`:
     - `draft_revision_changed` when `evidence.draftRevision !== currentEvidence.draftRevision`
     - `proposed_dates_changed` when `evidence.proposedStartDate !== currentEvidence.proposedStartDate` or `evidence.proposedDeliveryDate !== currentEvidence.proposedDeliveryDate`
     - `peak_count_changed` when `evidence.peakCount !== currentEvidence.peakCount`
     - `busiest_dates_changed` when `evidence.busiestDates` differs from `currentEvidence.busiestDates`
     - `soft_limit_changed` when `evidence.softLimit !== currentEvidence.softLimit`
     - `risk_state_changed` when `evidence.riskState !== currentEvidence.riskState`
   - If `invalidationReasons` is non-empty, return `409 capacity_confirmation_invalidated` with `currentEvidence`, `calculation`, and `invalidationReasons`.
   - If all fields match and `riskState === "over_capacity"`, return `200` with `sendPermitted: true` and `confirmationGate: "confirmed"`.

When a Hold is released or expires and peak Capacity returns to or below the soft limit, sending without `confirmation` succeeds immediately (`200`, `confirmationGate: "not_required"`). Resubmitting an outdated `confirmation` returns `409 capacity_confirmation_invalidated` with `risk_state_changed` (plus any changed `peak_count_changed` or `busiest_dates_changed`).

## Snapshot immutability, redaction, Citation alignment, and worker denials

### Snapshot immutability and redaction

Every calculation persists an immutable `ScheduleCalculation` snapshot (`snapshotImmutable: true`, `redactedForCommissionOnly: true`). Subsequent changes to Working Hours, Calendar Exceptions, Holds, Projects, or `capacitySoftLimit` create new calculations when requested and **MUST NOT** alter earlier snapshots returned by `GET /workspace/commissions/{commissionId}/schedule-calculations/{calculationId}`.

Both Web responses and internal worker responses expose redacted feasibility for the current Commission only. `AuthorizedScheduleCalculationResult` contains aggregate daily counts (`proposedWorkCount`, `activeProjectCount`, `validHoldCount`, `externalWorkCount`, `totalCount`) and date summaries only. It **MUST NOT** expose other Clients' names, identities, Commission IDs, Project IDs, Hold IDs, titles, private Work Schedules, or notes.

### Messaging v2 Citation alignment

`AuthorizedScheduleCalculationResult.scheduleRef` carries `{ kind: "ScheduleCalculation", id: calculationId }`, matching `CalculationRef` in [`contracts/messaging/v2/schemas/analysis-result.schema.json`](../../messaging/v2/schemas/analysis-result.schema.json). Findings of kind `"Calculation"` cite values in the immutable snapshot through `CalculationLine` JSON pointers such as:

- `"/capacity/peakCount"`
- `"/capacity/busiestDates"`
- `"/capacity/riskState"`
- `"/capacity/softLimit"`
- `"/capacity/dailyBreakdown/0/totalCount"`
- `"/dates/projectedDeliveryDate"`
- `"/dates/earliestFeasibleDeliveryDate"`
- `"/turnaround/estimatedTurnaroundWorkingDays"`
- `"/turnaround/partialWorkingDaysCount"`
- `"/alternatives/outcome"`

### Internal worker authentication and non-disclosing denials

`POST /internal/v2/analysis-runs/schedule-calculations` enforces checks in order:

1. Validate the dedicated per-environment Bearer credential. Reject missing, malformed, revoked, cookie-based, or cross-environment credentials with `401 worker_authentication_required` and `WWW-Authenticate: Bearer`.
2. Validate `InternalScheduleCalculationRequest` wire shape (`schemaVersion: 2`, `mode: "CommissionAgent"`, `projectionOrigin: "proposed_start"`, no model-supplied Workspace settings, workload items, soft limits, `replacingItemId`, or confirmations). Return `400 invalid_request` on failure.
3. Verify committed `AnalyzeCommission` invocation binding for `commandId`, `input.runId`, persisted mode `CommissionAgent`, Workspace and Commission ownership, full ordered `RunInput` equality, and optional `quoteRef` ownership. Return uniform non-disclosing `403 schedule_access_denied` for any mismatch, cross-Workspace attempt, foreign Commission, wrong mode, or unauthorized `quoteRef`.
4. Verify that `input.runId` is active and that the committed `RunInput` and active fixture generation have not been superseded or invalidated. Return non-disclosing `409 stale_run_input` when stale.
5. Run the single deterministic Go scheduling calculation and return redacted `AuthorizedScheduleCalculationResult` (`200`).

Every internal denial across `400`, `401`, `403`, `409`, and `422` is non-disclosing and authorizes zero inference retries. Temporary outages return `503 service_unavailable` without spending or resetting the inference retry budget.

## Problem codes

| Endpoint                                       | Status | Code                                | Condition                                                                                                                         |
| ---------------------------------------------- | ------ | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Authorized schedule and send-check             | `400`  | `invalid_request`                   | Malformed JSON, schema violation, or forbidden origin-specific fields.                                                            |
| Authorized schedule, snapshot, and send-check  | `401`  | `unauthorized`                      | Missing, invalid, expired, or revoked Account session.                                                                            |
| Authorized schedule, snapshot, and send-check  | `403`  | `forbidden`                         | CSRF failure or caller lacks Workspace authority.                                                                                 |
| Authorized schedule, snapshot, and send-check  | `404`  | `not_found`                         | Commission, `ScheduleCalculation` snapshot, or referenced `QuoteCalculation` does not exist in caller's Workspace and Commission. |
| Authorized schedule                            | `409`  | `commission_not_schedulable`        | Commission lacks required scheduling state, such as `agreementDates` for `agreed_start`.                                          |
| Authorized schedule                            | `409`  | `draft_revision_mismatch`           | Requested `draftRevision` does not match the Commission's current Draft revision.                                                 |
| Proposal send-check                            | `409`  | `commission_not_open`               | Commission is no longer Open.                                                                                                     |
| Proposal send-check                            | `409`  | `stale_draft`                       | Requested `draftRevision` does not match the live saved Draft revision.                                                           |
| Proposal send-check                            | `409`  | `capacity_confirmation_required`    | Over-capacity send attempted without explicit confirmation evidence.                                                              |
| Proposal send-check                            | `409`  | `capacity_confirmation_invalidated` | Submitted confirmation evidence does not match current Draft revision, proposed dates, or risk state.                             |
| Internal worker schedule                       | `401`  | `worker_authentication_required`    | Missing, invalid, revoked, or cross-environment Bearer credential (`WWW-Authenticate: Bearer`).                                   |
| Internal worker schedule                       | `403`  | `schedule_access_denied`            | Cross-Workspace access, foreign Commission, wrong mode, mismatched `RunInput`, or foreign `quoteRef`.                             |
| Internal worker schedule                       | `409`  | `stale_run_input`                   | Inactive run, superseded `RunInput`, or retired deployment or fixture generation.                                                 |
| Internal worker schedule                       | `400`  | `invalid_request`                   | Malformed JSON, wrong `mode`, or forbidden worker request fields.                                                                 |
| Authorized, send-check, and internal           | `422`  | `invalid_date_range`                | `proposedDeliveryDate < proposedStartDate` or invalid calendar date interval.                                                     |
| Authorized, send-check, and internal           | `422`  | `invalid_time_zone`                 | Unknown IANA time zone or `"Local"`.                                                                                              |
| Authorized, send-check, and internal           | `422`  | `invalid_working_hours`             | Empty Working Hours, `endTime <= startTime`, or overlapping periods on one weekday.                                               |
| Authorized, send-check, and internal           | `422`  | `invalid_calendar_exception`        | Calendar Exception with `endsAt <= startsAt` or `endDate < startDate`.                                                            |
| Authorized, send-check, and internal           | `422`  | `turnaround_projection_exceeded`    | Turnaround cannot be projected within 3650 calendar days.                                                                         |
| Authorized, send-check, and internal           | `422`  | `quote_calculation_mismatch`        | `estimatedTurnaroundWorkingDays` does not match the referenced `QuoteCalculation` snapshot.                                       |
| Authorized, snapshot, send-check, and internal | `503`  | `service_unavailable`               | Temporary backend or database outage. Zero inference retries spent or reset.                                                      |

## Verification commands

Run the scheduling conformance suite directly or through the repository contract gate:

```sh
pnpm contracts:scheduling
pnpm contracts:check
```
