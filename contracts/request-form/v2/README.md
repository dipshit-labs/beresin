# Request Form configuration and Service revision compatibility specification

This specification defines Request Form configuration and Service revision compatibility for GitHub issue #127 in Module #76. It covers integrated cases 1, 2, and 3 under Epic #70. It follows the Team Lead decision on issue #76, comment 8189443010, and preserves the M01.3 auth-return link in comment 8151658440.

## Scope and proof boundary

This directory holds five specification artifacts:

1. `README.md` defines configuration rules, revision compatibility rules, linked Add-on derivation, idempotent replay rules, file limits, and problem codes.
2. [`schemas/request-form.schema.json`](schemas/request-form.schema.json) defines `RequestFormConfiguration` with `$id` `https://schemas.beresin.example/request-form/v2/request-form.schema.json`.
3. [`schemas/revision-compatibility.schema.json`](schemas/revision-compatibility.schema.json) defines `RevisionCompatibilityResult` with `$id` `https://schemas.beresin.example/request-form/v2/revision-compatibility.schema.json`.
4. [`conformance-cases.json`](conformance-cases.json) defines baseline forms, pricing bases, reservations, and a valid five-file submission, plus `invalidRequestFormMutations`, `compatibilityCases`, `submissionCases`, and `materialChangeExpectedKinds`.
5. [`contract.test.mjs`](contract.test.mjs) validates the schemas, the preserved HTTP v2 contract, and reference semantic evaluators against those fixtures.

The schemas and conformance suite prove the specification only. They do not prove runtime enforcement in Go, PostgreSQL, R2 storage, the worker, or the web client.

This task does not change the existing HTTP v2 upload reservation operation or Brief submission operation. It does not add frontend builder UI or storefront code. It does not cover abandoned-upload cleanup. Frontend involvement or review is not required for M05.1. Module #76 still requires integrated runtime evidence on `dev` before closure.

## Preserved HTTP v2 and M01.3 contracts

This specification preserves the published HTTP v2 operations and schemas in [`contracts/http/v2/openapi.yaml`](../../http/v2/openapi.yaml) and the examples in [`contracts/http/v2/examples.json`](../../http/v2/examples.json):

- Operations `createBriefUpload`, `submitBrief`, and `calculatePublicEstimate` keep their paths, request shapes, response shapes, and `Cache-Control: no-store` headers.
- `submitBrief` requires an `accountSession` cookie and one `Idempotency-Key` header matching `IdempotencyKey`, an unprefixed hyphenated RFC 9562 UUIDv4 string of length 36.
- `createBriefUpload` keeps `security: []` so a visitor can upload files before authentication.
- The unchanged request and response schemas are `BriefUploadRequest`, `BriefUploadReservation`, `BriefAttachmentClaim`, `BriefAnswerInput`, `BriefAddOnSelection`, `BriefSubmission`, `BriefReceipt`, `LinkedFormChoiceRef`, `PublicAddOnOption`, `PublicServicePricingBasis`, `AuthorizedServicePricingBasis`, and `Problem`.
- Shared definitions `Id`, `Revision`, and `Instant` come from [`contracts/messaging/v2/schemas/common.schema.json`](../../messaging/v2/schemas/common.schema.json).

For v2 Request Forms, this specification replaces the legacy v1 `BriefQuestion` definition in [`contracts/http/v1/schemas/catalog.yaml`](../../http/v1/schemas/catalog.yaml).

Under the M01.3 auth-return link, preview, sign-in, email verification, and password recovery **MUST** preserve compatible Brief answers and still-valid attachment claims in the Client's Brief draft. Auth-return **MUST NOT** replace unaffected valid attachments. Auth-return **MUST NOT** submit a Brief automatically. Preview creates zero Requests, Designer Inbox entries, claim consumptions, or Analysis Runs. Go denies direct self-Commission attempts with `403 self_commission_not_allowed` even from the Client context of the same Account.

## Request Form configuration rules

A `RequestFormConfiguration` binds to one immutable Service revision through `schemaVersion: 2`, `serviceId`, `serviceRevision`, and `fields`.

- Field identity **MUST** be the stable UUID `fieldId`. Option identity **MUST** be the stable UUID `optionId`. Labels and array positions **MUST NOT** identify fields or options.
- The `fields` array stores explicit presentation order. An empty `fields` array is valid when a Service defines no extra questions.
- Every field and choice option sets `additionalProperties: false`.

Shared definitions in [`schemas/request-form.schema.json`](schemas/request-form.schema.json) are `NonBlankLabel`, `NonBlankDescription`, `NonBlankHint`, `CalendarDate`, `AllowedAttachmentContentType`, `LinkedFormChoiceRef`, `RequestFormChoiceOption`, and `RequestFormField`. Text labels have length 1 through 200 and require at least one non-whitespace character. Descriptions have length 1 through 1000 and require at least one non-whitespace character. Placeholder and help hints have length 1 through 200 and require at least one non-whitespace character. Those bounds, text `minLength` and `maxLength` up to 10000, and multiple-choice `minSelections` and `maxSelections` up to 100 are M05.1 contract limits, not OpenAPI `BriefAnswerInput` limits.

### Six field variants

`RequestFormField` is a `oneOf` over six mutually exclusive object schemas:

| Schema variant                   | `answerType` | `selectionMode` | Required presentation or constraint keys                                              | Optional presentation and constraint keys                                                                                                                                      |
| -------------------------------- | ------------ | --------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `TextRequestFormField`           | `"text"`     | Not used        | `presentation.textStyle` is `"short_text"` or `"long_text"`                           | `presentation.placeholder`, `constraints.minLength` and `constraints.maxLength` from 1 through 10000                                                                           |
| `SingleChoiceRequestFormField`   | `"choice"`   | `"single"`      | `options` with at least 1 `RequestFormChoiceOption`                                   | `presentation.placeholder`, `presentation.helpText`                                                                                                                            |
| `MultipleChoiceRequestFormField` | `"choice"`   | `"multiple"`    | `options` with at least 1 `RequestFormChoiceOption`                                   | `presentation.helpText`, `constraints.minSelections` and `constraints.maxSelections` from 1 through 100                                                                        |
| `NumberRequestFormField`         | `"number"`   | Not used        | None beyond base field keys                                                           | `presentation.placeholder`, `presentation.unitLabel`, `constraints.min`, `constraints.max`, `constraints.integerOnly`                                                          |
| `DateRequestFormField`           | `"date"`     | Not used        | None beyond base field keys                                                           | `presentation.placeholder`, `constraints.minDate` and `constraints.maxDate` as `CalendarDate`                                                                                  |
| `FilesRequestFormField`          | `"files"`    | Not used        | `constraints.maxFiles`, `constraints.allowedContentTypes`, `constraints.maxSizeBytes` | `presentation.helpText`; `maxFiles` is 1 through 5, `allowedContentTypes` holds 1 through 4 unique `AllowedAttachmentContentType` values, `maxSizeBytes` is 1 through 10000000 |

Both `short_text` and `long_text` values for `presentation.textStyle` map to the HTTP v2 `text` answer type in `BriefAnswerInput`. Every variant requires `fieldId`, `answerType`, `label`, and `required`, and allows optional `description`.

### Excluded core fields and pricing isolation

Each configurable field inside `fields` allows optional `description` helper text. Core Brief identity and system fields **MUST** stay outside configurable `fields`. The schema rejects the core Brief `description`, `preferredDeadline`, `budget`, Client Account email or identity fields, `serviceRevision`, and general `attachments` claims inside `fields`. On `RequestFormConfiguration`, `serviceRevision` is a required root property, not a field inside `fields`.

Request Form fields and choice options **MUST NOT** copy prices, currency codes, amounts, basis points, unit rules, or turnaround increments. A choice option **MAY** set `linkedAddOnId` only. That ID **MUST** pair one-to-one with a `client_selectable` `PublicAddOnOption.linkedFormChoice` value whose `fieldId` and `optionId` match the choice option. A Request Form **MUST NOT** link to an unknown `addOnId` or to a private `quote_only` option.

### Uniqueness and bounds rules

Validation of a `RequestFormConfiguration` paired with a `PublicServicePricingBasis` enforces these invariants:

- Every `fieldId` **MUST** be unique across `fields`.
- Every `optionId` **MUST** be unique within its choice field.
- Every `linkedAddOnId` **MUST** be unique across all choice options in the Request Form.
- Every `linkedAddOnId` **MUST** match one `client_selectable` option in `PublicServicePricingBasis` whose `linkedFormChoice` equals `{ fieldId, optionId }`, and every `linkedFormChoice` in the pricing basis **MUST** point back to a choice option with that `linkedAddOnId`.
- Text constraints **MUST** satisfy `minLength <= maxLength`.
- Multiple choice constraints **MUST** satisfy `minSelections <= maxSelections <= options.length`.
- Number constraints **MUST** satisfy `min <= max`.
- Date constraints **MUST** satisfy `minDate <= maxDate`.

## Service revision compatibility rules

[`schemas/revision-compatibility.schema.json`](schemas/revision-compatibility.schema.json) defines `RevisionCompatibilityResult` with `schemaVersion: 2`, `serviceId`, `previousServiceRevision`, `currentServiceRevision`, `intakeOpen`, `materialChanges`, `answers`, `attachments`, `derivedLinkedAddOns`, `missingRequiredFieldIds`, and `reconfirmation`.

Shared definitions are `IdempotencyKey`, `AttachmentReservationRecord`, `MaterialChangeKind`, `MaterialServiceChange`, `AnswerRetentionReason`, `RetainedAnswerValue`, `AnswerCompatibilityDecision`, `AttachmentRetentionReason`, `AttachmentCompatibilityDecision`, `DerivedLinkedAddOn`, and `ReconfirmationRequirement`.

Compatibility evaluation **MUST** match answers strictly by `fieldId` and choice options strictly by `optionId`. It **MUST NOT** remap a removed field or option by label or array position.

`MaterialChangeKind` records `field_removed`, `field_added_required`, `field_required_tightened`, `field_type_changed`, `field_constraints_changed`, `field_label_or_description_changed`, `choice_option_removed`, `choice_option_label_changed`, `linked_addon_changed`, and `pricing_changed`.

### Answer retention matrix

Each `AnswerCompatibilityDecision` records `fieldId`, `answerType`, `disposition`, and `reason`. When `disposition` is `"retained"`, `reason` **MUST** be `"compatible"`, `retainedValue` **MUST** match `answerType`, and `removedOptionIds` **MUST** be absent. When `disposition` is `"dropped"`, the decision **MUST** omit `retainedValue` and `reason` **MUST NOT** be `"compatible"`. `removedOptionIds` is allowed only on dropped `choice` decisions and is required when `reason` is `"option_removed"`. `droppedFileIds` is allowed only on `files` decisions. `reason: "all_field_attachments_invalid"` is allowed only on `files` decisions. `missingRequiredFieldIds` lists every required field in the current form that lacks a retained compatible answer.

| Revision change or answer condition                                                                | Disposition | `reason`                        | Extra fields or retained value rule                                                                  |
| -------------------------------------------------------------------------------------------------- | ----------- | ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Field absent from current form                                                                     | `dropped`   | `field_removed`                 | None                                                                                                 |
| Field changed `answerType` or choice `selectionMode`                                               | `dropped`   | `field_type_changed`            | None                                                                                                 |
| Text `short_text` and `long_text` swap, relabel, description edit, or reorder within length bounds | `retained`  | `compatible`                    | Keeps full text value                                                                                |
| Text violates `minLength` or `maxLength`                                                           | `dropped`   | `constraint_incompatible`       | None                                                                                                 |
| Single or multiple choice with any selected option removed                                         | `dropped`   | `option_removed`                | Records `removedOptionIds`                                                                           |
| Single or multiple choice with all selected options present and valid cardinality                  | `retained`  | `compatible`                    | Keeps selected option IDs                                                                            |
| Single or multiple choice with all selected options present but invalid cardinality or bounds      | `dropped`   | `constraint_incompatible`       | None                                                                                                 |
| Number passes `integerOnly`, `min`, and `max`                                                      | `retained`  | `compatible`                    | Keeps numeric value                                                                                  |
| Number violates `integerOnly`, `min`, or `max`                                                     | `dropped`   | `constraint_incompatible`       | None                                                                                                 |
| Date passes `minDate` and `maxDate`                                                                | `retained`  | `compatible`                    | Keeps calendar date string                                                                           |
| Date violates `minDate` or `maxDate`                                                               | `dropped`   | `constraint_incompatible`       | None                                                                                                 |
| Files answer has 1 through `maxFiles` valid retained `fileId` values bound to that field           | `retained`  | `compatible`                    | Keeps surviving valid `fileId` values and records `droppedFileIds` when the evaluator drops any file |
| Files answer has zero surviving valid `fileId` values                                              | `dropped`   | `all_field_attachments_invalid` | Records `droppedFileIds`                                                                             |
| Files answer has more surviving valid `fileId` values than current `maxFiles`                      | `dropped`   | `constraint_incompatible`       | Records `droppedFileIds` when the evaluator also drops any invalid file                              |

### Attachment claim retention matrix

Evaluation checks each submitted claim against its `AttachmentReservationRecord` at timestamp `now`. `declaredSizeBytes` stays between 1 and 10,000,000 bytes, while `actualSizeBytes` accepts any non-negative integer so evaluation can represent zero-byte or over-limit observed uploads. Each `AttachmentCompatibilityDecision` records `fileId`, optional `fieldId`, `disposition`, `reason`, and `requiresReupload`. When `disposition` is `"retained"`, `reason` **MUST** be `"valid"` and `requiresReupload` **MUST** be `false`. When `disposition` is `"dropped"`, `reason` **MUST NOT** be `"valid"`. For dropped decisions, `AttachmentCompatibilityDecision` sets `requiresReupload` to `false` for `field_removed`, `field_type_changed`, and `total_limit_exceeded`. It sets `requiresReupload` to `true` for `claim_expired`, `invalid_claim_token`, `claim_already_used`, `upload_incomplete`, `metadata_mismatch`, `scope_mismatch`, and `constraint_incompatible`. It accepts either boolean value for `duplicate_file_id` so `requiresReupload` can mirror the first occurrence of that `fileId`.

A file ID alone is not proof and **MUST NOT** claim a file. Applications **MUST NOT** put `claimToken` or signed PUT URLs in application URLs or links, logs, public projections, Agent input, or `AttachmentCompatibilityDecision`. On `AttachmentCompatibilityDecision`, `additionalProperties: false` blocks extra fields at schema validation time.

| Check                                                                                              | Disposition when failing | `reason`                  | `requiresReupload` rule                                                             |
| -------------------------------------------------------------------------------------------------- | ------------------------ | ------------------------- | ----------------------------------------------------------------------------------- |
| Claim token matches `reservation.claimToken`                                                       | `dropped`                | `invalid_claim_token`     | `true`                                                                              |
| `reservation.workspaceId` and `reservation.serviceId` match target, and optional `fieldId` matches | `dropped`                | `scope_mismatch`          | `true`                                                                              |
| Claim has not been consumed, so `consumed === false`                                               | `dropped`                | `claim_already_used`      | `true`                                                                              |
| Upload completed, so `uploadCompleted === true`                                                    | `dropped`                | `upload_incomplete`       | `true`                                                                              |
| Field-bound `fieldId` still exists in current form                                                 | `dropped`                | `field_removed`           | `false` because the form no longer requests the file; takes precedence over expiry  |
| Field-bound `fieldId` still has `answerType: "files"`                                              | `dropped`                | `field_type_changed`      | `false` because the field no longer accepts files; takes precedence over expiry     |
| Claim window unexpired, so `now < claimExpiresAt`                                                  | `dropped`                | `claim_expired`           | `true`                                                                              |
| Actual MIME type and byte size match declared metadata                                             | `dropped`                | `metadata_mismatch`       | `true`                                                                              |
| `fileId` appears once across the Brief                                                             | `dropped`                | `duplicate_file_id`       | Mirrors the first occurrence of that `fileId`, `false` when the first copy is valid |
| Content type and byte size satisfy field constraints or global 4-MIME and 10,000,000-byte limits   | `dropped`                | `constraint_incompatible` | `true` because the Client must replace the file                                     |
| Total retained attachments do not exceed 5                                                         | `dropped`                | `total_limit_exceeded`    | `false`                                                                             |

The 30-minute single-use claim window is independent of the signed PUT URL expiry. When `uploadCompleted === true` and `putUrlExpiresAt <= now < claimExpiresAt`, the attachment **MUST** stay `retained` with `reason: "valid"` and `requiresReupload: false`. An expired PUT URL prevents starting another PUT upload. It does not invalidate an already-completed upload whose claim window is still open.

`field_removed` and `field_type_changed` take precedence over `claim_expired` and set `requiresReupload: false`, because the form no longer requests that file. Unaffected valid files **MUST** survive when another attachment claim expires with `claim_expired` and `requiresReupload: true`, or when the Designer removes another contextual file field and evaluation drops its attachment with `field_removed`.

### Reconfirmation and closed Intake

`ReconfirmationRequirement` sets `explicitConfirmationRequired`, `requiresFreshIdempotencyKey`, `blockedByClosedIntake`, and optional `previousIdempotencyKey`.

- `RevisionCompatibilityResult` requires `explicitConfirmationRequired` and `requiresFreshIdempotencyKey` to be `true` when `materialChanges` has at least one item, and `false` when `materialChanges` is empty.
- Checking that a reconfirmation uses a fresh UUIDv4 `Idempotency-Key` distinct from `previousIdempotencyKey` is a caller and reconfirmation-contract precondition after `409 service_changed`. Uncommitted rejected keys do not trigger `409 idempotency_key_conflict`.
- A submission whose `serviceRevision` differs from the current public Service revision **MUST** return `409 service_changed` with no silent rebase.
- Reconfirmation **MUST NOT** bypass closed Intake. When either Workspace Intake or Service Intake is closed, `blockedByClosedIntake` is `true` and a new submission **MUST** return `409 intake_closed`.

### Exact idempotent replay

Each idempotency binding is scoped to the tuple of `accountId`, `serviceId`, and `idempotencyKey`. Comparison parses both JSON submission bodies. Object key order does not matter. Array order and array values do matter.

After checking current Account session and access rules, an exact replay **MUST** return the original `201 BriefReceipt` even when Intake later closed, `serviceRevision` later changed, or the server later consumed or expired attachment claims. An exact replay **MUST NOT** create another Commission, reclaim attachments, enqueue another Analysis Run, or reset the retry budget.

- A different parsed body under the same committed `accountId`, `serviceId`, and `idempotencyKey` **MUST** return `409 idempotency_key_conflict`. Reserve `409 idempotency_key_conflict` strictly for committed receipt scope conflicts.
- Another Account **MUST NOT** recover an earlier Account's `BriefReceipt` by supplying the same `serviceId` and `idempotencyKey`.

## Linked Add-on derivation and duplicate rejection

This specification preserves the pricing and duplicate rules in [`contracts/pricing/v2/README.md`](../../pricing/v2/README.md). Go remains the only authority for pricing and Working Day totals.

- Each validated choice option with `linkedAddOnId` derives one `DerivedLinkedAddOn` with `selectionSource: "linked_choice"`, `quantity: 1`, and `linkedFormChoice` set to `{ fieldId, optionId }`.
- Exact duplicate array entries in `answers`, `selections`, or `attachments` fail `uniqueItems: true` wire validation and return `400 invalid_request`.
- Repeating a standalone `addOnId` in `selections` with a differing `quantity` returns `422 duplicate_addon_selection`.
- Two linked choices deriving the same `addOnId`, or an explicit standalone `selections` entry repeating a derived linked `addOnId`, return `422 duplicate_linked_addon_selection`.
- Unknown or private `quote_only` Add-on IDs return the same non-disclosing `422 invalid_addon_selection`.
- A standalone `quantity` above `maxQuantity` returns `422 addon_quantity_exceeds_maximum`.
- A required public Add-on group with zero selected options, whether standalone or linked, returns `422 missing_required_addon_group`.
- More than one distinct option in a `single` Add-on group returns `422 conflicting_addon_selection`.

## Preserved file limits and problem codes

### Preserved file limits

| Limit                                    | Value                                                                                              |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Maximum files per Brief                  | 5 total across general attachments and contextual file fields combined                             |
| Minimum and maximum file size            | 1 through 10,000,000 bytes                                                                         |
| Allowed MIME types                       | `image/png`, `image/jpeg`, `image/webp`, `application/pdf`                                         |
| Claim window                             | 30 minutes from reservation, single-use, independent of signed PUT expiry                          |
| Claims consumed on failed submission     | 0                                                                                                  |
| Field-bound and general claim separation | General claims cannot satisfy a file field; field-bound claims must appear in their field's answer |

### Problem codes

Every error response uses RFC 9457 `Problem` with `Cache-Control: no-store`. `contracts/http/v2/openapi.yaml` line 98 and `contracts/http/v2/examples.json` lines 1504 through 1511 use `401 unauthorized`, although `components/responses/Unauthorized` does not constrain `code`.

When a submission contains both expired claims and other invalid claims, return top-level `422 invalid_attachment_claim`, point each expired entry at `/attachments/<index>/claimToken` with `"Upload this attachment again."`, and point each other invalid entry at `/attachments/<index>`.

`422 missing_required_field` and `422 invalid_field_answer` are proposed M05.1 problem codes not yet published in `contracts/http/v2/openapi.yaml`. Because `Problem.errors[].pointer` targets present request body values, `missing_required_field` omits `errors` unless Backend defines a separate convention.

| Status | Code                                     | Pointer                            | Condition                                                                                                          |
| ------ | ---------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `400`  | `invalid_idempotency_key`                | Omitted                            | Missing, repeated, or malformed `Idempotency-Key` header                                                           |
| `400`  | `invalid_request`                        | Omitted or affected body path      | Malformed JSON, schema failure, `uniqueItems` duplicate, 6 or more attachments, or injected price or identity      |
| `401`  | `unauthorized`                           | Omitted                            | Missing, invalid, expired, or revoked Account session                                                              |
| `403`  | `email_verification_required`            | Omitted                            | Authenticated Account email is not verified                                                                        |
| `403`  | `self_commission_not_allowed`            | Omitted                            | Designer attempts to submit a Brief to their own Workspace, including from the Client context of that Account      |
| `409`  | `intake_closed`                          | Omitted                            | Workspace Intake or Service Intake is closed, including on reconfirmation                                          |
| `409`  | `service_changed`                        | Omitted                            | Submitted `serviceRevision` does not match the current public Service revision                                     |
| `409`  | `idempotency_key_conflict`               | Omitted                            | Committed receipt scope conflict for the same `accountId`, `serviceId`, and `idempotencyKey` with a different body |
| `422`  | `attachment_claim_expired`               | `/attachments/<index>/claimToken`  | Matching valid claim whose 30-minute claim window has elapsed and no other claim failure occurred                  |
| `422`  | `invalid_attachment_claim`               | `/attachments/<index>`             | Invalid token, wrong scope or field, consumed, incomplete, mismatch, repeated file ID, or mixed with expiry        |
| `422`  | `missing_required_field`, proposed M05.1 | Omitted                            | Required field in the effective Request Form lacks a valid answer                                                  |
| `422`  | `invalid_field_answer`, proposed M05.1   | Omitted or affected answer path    | Unknown `fieldId`, duplicate `fieldId`, type mismatch, unknown `optionId`, or constraint violation                 |
| `422`  | `duplicate_addon_selection`              | Omitted or affected selection path | Standalone `selections` repeats an `addOnId` with a differing `quantity`                                           |
| `422`  | `duplicate_linked_addon_selection`       | Omitted or affected selection path | Two linked choices derive the same `addOnId`, or `selections` repeats a derived linked `addOnId`                   |
| `422`  | `invalid_addon_selection`                | Omitted or affected selection path | Unknown Add-on ID or private `quote_only` Add-on ID on the public path                                             |
| `422`  | `addon_quantity_exceeds_maximum`         | Omitted or affected selection path | Standalone `quantity` exceeds the option's `maxQuantity`                                                           |
| `422`  | `missing_required_addon_group`           | Omitted                            | Required public Add-on group has no standalone or linked selection                                                 |
| `422`  | `conflicting_addon_selection`            | Omitted or affected selection path | More than one distinct option selected in a `single` Add-on group                                                  |

## Verification and Go regression continuity

Run the Request Form conformance suite directly or through the repository contract gate:

```sh
pnpm contracts:request-form
pnpm contracts:check
```

Existing Go regression tests in [`apps/api/internal/httpapi/brief_intake_test.go`](../../../apps/api/internal/httpapi/brief_intake_test.go) stay the runtime continuity reference for follow-on Module #76 work:

- `TestBriefIntakeQueuesAnalysisAtomically`
- `TestBriefSubmissionKeyRecoversReceipt`
- `TestBriefAttachmentsAndInboxKeepWorkspaceAndCommissionScope`
