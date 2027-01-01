# Presets, Service duplication, and conditional form proposal

This draft contract covers issue #196 under Module #89. It specifies copy-by-value Presets, Service duplication, Add-on remapping, and broken-link publication blocking. It separates those items from review proposals for earlier-answer conditions, hidden field handling, and form images.

## Scope and proof boundary

`contract.test.mjs` validates `conformance-cases.json` against Draft 2020-12 schemas and pure evaluators in `presets-rules.mjs`. These checks do not prove Go HTTP routing, PostgreSQL transactions, object storage access control, concurrency races, or browser rendering.

This contract introduces no runtime changes, no shared template marketplace, no public personal Presets, and no automatic inheritance.

## Settled scope

### Canonical identities and shared schemas

This package reuses opaque UUID `Id`, positive integer `Revision`, and RFC 3339 `Instant` from `contracts/messaging/v2/schemas/common.schema.json`. It also reuses `Money` and `ServicePolicyConfiguration` from `contracts/service-authoring/v2/schemas/service-authoring.schema.json`, `LexicalTermsDocument` from `contracts/service-authoring/v2/schemas/lexical-terms.schema.json`, `RequestFormField` bounds from `contracts/request-form/v2/schemas/request-form.schema.json`, and media/slug types from `contracts/public-storefront/v2/schemas/public-storefront.schema.json`.

### Operations

All operations use the `accountSession` cookie and return `Cache-Control: no-store`.

| Method  | Path                                                        | Operation ID             | Success                     |
| ------- | ----------------------------------------------------------- | ------------------------ | --------------------------- |
| `GET`   | `/workspace/presets`                                        | `listPresets`            | `200`                       |
| `GET`   | `/workspace/presets/{presetId}`                             | `getPreset`              | `200`                       |
| `POST`  | `/workspace/presets`                                        | `createPreset`           | `201 PresetRecord`          |
| `PATCH` | `/workspace/presets/{presetId}`                             | `updatePreset`           | `200 PresetRecord`          |
| `POST`  | `/workspace/services/from-preset`                           | `applyPreset`            | `201 CopiedServiceResult`   |
| `POST`  | `/workspace/services/{serviceId}/duplicate`                 | `duplicateService`       | `201 CopiedServiceResult`   |
| `POST`  | `/workspace/services/{serviceId}/request-form/remap-addons` | `remapServiceAddOnLinks` | `200 RemapAddOnLinksResult` |

### Invariants

1. **Copy by value.** `CopyProvenanceRecord` pins `{ sourceKind, sourceId, sourceRevision }` and `{ destinationKind: "service", destinationId, destinationRevision }`, and requires `liveLinked: false`. Editing a Preset or source Service never changes an existing copy.
2. **Scope isolation.** Built-in Presets have `ownerWorkspaceId: null` and reject updates. Personal Presets require a non-null `ownerWorkspaceId` and reject cross-Workspace reads, updates, and applies.
3. **Override preservation.** Copying copies each field of `ServicePolicyConfiguration` verbatim. Override fields stay `service_override`; inherited fields stay `workspace_default`.
4. **No auto-publication and no private Client records.** `CopiedServiceResult` requires `published: false`, `serviceIntakeOpen: false`, and `copiedPrivateRecordCounts` equal to zero for `commissions`, `briefs`, and `clientAttachments`.
5. **ID-only Add-on remapping.** `AddOnMappingEntry` maps `sourceAddOnId` to `destinationAddOnId` by UUID only. Labels and array positions never match Add-ons, including when old and new items share a label with different prices.
6. **Price isolation.** `PresetFormOption` forbids `unitRule`, `amount`, `currency`, `basisPoints`, turnaround increments, and `agentGuidance`.
7. **Publication gate.** Whenever any linked Add-on mapping is unresolved (`no_matching_destination_addon`, `destination_addon_missing`, or `destination_addon_quote_only`), `PublicationGateStatus` sets `canPublish: false`, `canOpenIntake: false`, and `blockedReason: "unresolved_addon_mapping"`.
8. **Mandatory readable labels.** Fields and options keep a non-blank `label` even when an image is attached. Images add context and do not replace labels.

## Proposed choices requiring Team Lead approval

Everything in `schemas/conditional-form-proposal.schema.json` is a review proposal only. None of it is approved implementation scope.

### Bounded earlier-answer conditions

- Each field may define at most one `visibleWhen` condition combining 1 to 5 flat clauses with `all` or `any` logic. No nested groups, scripts, expressions, or regexes are allowed.
- Every clause references a strictly earlier field in `fields` order. Self references, forward references, and cycles are rejected.
- Supported trigger types: `choice` (`option_selected`, `option_not_selected`), `number` (`eq`, `gt`, `gte`, `lt`, `lte`), and `date` (`eq`, `before`, `after`). `text` and `files` fields cannot act as triggers.
- Transitive hiding: if any trigger field of a condition is hidden, the dependent field is also hidden with `reason: "ancestor_hidden"`.

### Hidden answers and charges

- When a field evaluates hidden, `effectiveRequired` is `false`. An omitted answer does not block submission.
- When a field evaluates visible and `required` is `true`, omitting it rejects submission with `missing_required_field`.
- Open policy question: whether the UI clears a hidden answer immediately or retains it in draft memory until submission.
- Proposed Go API rule: a direct submission containing an answer for a hidden field rejects with `hidden_field_answer_rejected`, and a direct submission selecting a hidden linked Add-on rejects with `hidden_addon_not_allowed`. Neither charges for an inapplicable option.

### Unsettled image policies

The following image rules are explicitly not settled and require Team Lead approval before affected work is planned:

- **Image ownership and rights.** `ownershipPolicy` proposes choosing between `copy_object` (duplicating storage bytes per copy) and `shared_workspace_ref` (Workspace-scoped shared reference). Designer rights attestation rules remain open. Cross-Workspace image references are denied.
- **Accessibility.** `altText` and `decorative` remain open: whether every informational and option image requires non-null `altText`, or whether decorative images may set `altText: null` with `decorative: true`.
- **Copied reference lifetime and retention.** `retentionPolicy` proposes choosing between `pin_per_revision`, `ref_counted`, and `retain_until_deleted`. Archive and deletion retention windows remain open.

## Problem codes

| HTTP  | Code                           | Cause                                                            |
| ----- | ------------------------------ | ---------------------------------------------------------------- |
| `400` | `invalid_request`              | Malformed payload, unknown property, or no-op patch              |
| `401` | `unauthorized`                 | Missing or invalid session                                       |
| `403` | `preset_access_denied`         | Cross-Workspace personal Preset access or built-in Preset update |
| `403` | `image_access_denied`          | Image belongs to another Workspace                               |
| `404` | `preset_not_found`             | Preset ID does not exist                                         |
| `409` | `source_revision_conflict`     | `expectedSourceRevision` or `expectedPresetRevision` is stale    |
| `409` | `service_slug_conflict`        | Destination slug already exists in the Workspace                 |
| `422` | `unresolved_addon_mapping`     | Publication or Intake attempted with unresolved Add-on links     |
| `422` | `invalid_addon_remap`          | Remap targets missing or `quote_only` destination Add-on         |
| `422` | `copied_price_forbidden`       | Form option includes copied pricing or `agentGuidance`           |
| `422` | `invalid_condition`            | Forward, cyclic, self, unknown, or type-mismatched condition     |
| `422` | `missing_required_field`       | Visible conditionally required field is omitted                  |
| `422` | `hidden_field_answer_rejected` | Direct submission supplies an answer for a hidden field          |
| `422` | `hidden_addon_not_allowed`     | Direct submission selects a hidden linked Add-on                 |
| `422` | `invalid_image_reference`      | Unsupported MIME type, oversized image, or non-HTTPS URL         |
| `422` | `missing_accessible_label`     | Field or option lacks a non-blank readable `label`               |

## Verification commands

```sh
node --test contracts/presets/v2/contract.test.mjs
node_modules/.bin/oxfmt --check contracts/presets/v2
node_modules/.bin/oxlint --deny-warnings contracts/presets/v2
```
