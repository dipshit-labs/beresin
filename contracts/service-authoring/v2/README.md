# Service authoring, effective policy, and versioned terms specification

This specification defines Workspace default policy management, authorized Service authoring, versioned Lexical terms documents, dynamic field resolution, per-field policy inheritance and overrides, immutable Service revisions, and public Service detail redaction for GitHub issue #137 in [Module #74](https://github.com/dipshit-labs/beresin/issues/74). It connects the canonical JSON Schemas in [`schemas/lexical-terms.schema.json`](schemas/lexical-terms.schema.json) and [`schemas/service-authoring.schema.json`](schemas/service-authoring.schema.json) with the HTTP v2 contract in [`contracts/http/v2/openapi.yaml`](../../http/v2/openapi.yaml), the pricing rules in [`contracts/pricing/v2/README.md`](../../pricing/v2/README.md), the Request Form contract in [`contracts/request-form/v2/schemas/request-form.schema.json`](../../request-form/v2/schemas/request-form.schema.json), and the Citation contract in [`contracts/messaging/v2/schemas/analysis-result.schema.json`](../../messaging/v2/schemas/analysis-result.schema.json).

## Scope and proof boundary

[The conformance suite](contract.test.mjs) validates [fixtures](conformance-cases.json) against the standalone Draft 2020-12 schemas, the bundled HTTP v2 OpenAPI specification, the Request Form schema, and the messaging v2 Citation schema. A deterministic Node.js reference evaluator checks Workspace policy edits, `publicDesignerName` updates, per-field inheritance and overrides, Lexical node and dynamic-field validation, exact ISO 4217 minor-unit formatting, monotonic revision increments, Commission basis rebasing, frozen Proposal Version snapshots, bidirectional linked-choice pairing, catalog currency and identifier uniqueness, Request Form constraint bounds, checked `BigInt` overflow bounds, public redaction, and policy-only charge suggestions.

These checks verify the specification, not runtime execution in Go, the worker, PostgreSQL, or the web application. This specification does not modify HTTP v1 endpoints in [`contracts/http/v1/`](../../http/v1/), private worker operations in [`contracts/http/internal/v2/`](../../http/internal/v2/), or existing preserved HTTP v2 intake, pricing, and scheduling operations.

### Shared contract boundaries

`ServiceRevisionRef`, `CommissionServiceBasisRecord`, and `FrozenProposalTermsSnapshot` are published in [`service-authoring.schema.json`](schemas/service-authoring.schema.json) and exposed as OpenAPI components for downstream M05 Commission intake and M09 Proposal workflows; Commission rebase and Proposal send endpoints remain outside issue #137. `getPublicServiceDetail` and `PublicServiceDetail` define the direct public Service read contract consumed by M03.1 in [issue #138](https://github.com/dipshit-labs/beresin/issues/138) without modifying existing intake or estimate routes. Issue #138 reuses this projection without adding a second Service projection. Publication and slug behavior remain outside issue #137 in issue #138.

## Authorization, operations, and failure isolation

Go is the single authority for Workspace default policy writes, Service authoring writes, effective policy resolution, dynamic field formatting, revision assignment, and public projection. Callers **MUST NOT** assign or hold `serviceRevision` or `policyRevision`. Verified `accountSession` cookies supply Workspace authority on every `/workspace/*` route. A route parameter alone **MUST NOT** grant access to a Service or revision.

| Method  | Path                                                          | Operation ID                   | Security         | Success status |
| ------- | ------------------------------------------------------------- | ------------------------------ | ---------------- | -------------- |
| `GET`   | `/workspace/default-policy`                                   | `getWorkspaceDefaultPolicy`    | `accountSession` | `200`          |
| `PATCH` | `/workspace/default-policy`                                   | `updateWorkspaceDefaultPolicy` | `accountSession` | `200`          |
| `GET`   | `/workspace/services`                                         | `listWorkspaceServices`        | `accountSession` | `200`          |
| `POST`  | `/workspace/services`                                         | `createWorkspaceService`       | `accountSession` | `201`          |
| `GET`   | `/workspace/services/{serviceId}`                             | `getWorkspaceService`          | `accountSession` | `200`          |
| `PATCH` | `/workspace/services/{serviceId}`                             | `updateWorkspaceService`       | `accountSession` | `200`          |
| `GET`   | `/workspace/services/{serviceId}/revisions/{serviceRevision}` | `getWorkspaceServiceRevision`  | `accountSession` | `200`          |
| `GET`   | `/public/designers/{designerSlug}/services/{serviceSlug}`     | `getPublicServiceDetail`       | `[]`             | `200`          |

Every response across all eight operations **MUST** send `Cache-Control: no-store`. `listWorkspaceServices` **MUST** return `items: []` when the Workspace has no Services, never `null`.

Patch contracts distinguish omission, `null`, and `0`:

- Omitting a mutable field leaves its existing value unchanged.
- Passing explicit `null` for `privatePolicyGuidance` or `serviceAgentGuidance` clears that field to `null`.
- Passing `includedRevisionCount: 0` is a valid zero-revision policy value.
- Passing an empty patch `{}`, a patch containing only `expectedPolicyRevision` or `expectedServiceRevision`, unknown properties, caller-supplied read-only properties (such as `serviceId` or `serviceRevision`), or `null` on non-nullable fields (such as `policyConfiguration: null`) **MUST** return `400 invalid_request` without mutating state.

Go **MUST** validate Workspace scope, optimistic concurrency checks, Lexical terms, policy rules, catalog currency, identifier uniqueness, Request Form bounds, and linked-choice parity before mutating any persisted record:

1. **Foreign Workspace isolation.** Any read or write targeting a `serviceId` or Workspace outside the authenticated caller's Workspace **MUST** return a non-disclosing `404 not_found` and leave the target Service's effective policy, `serviceRevision`, and public estimate total unchanged.
2. **Invalid owner edit isolation.** Any owner edit on `updateWorkspaceDefaultPolicy`, `createWorkspaceService`, or `updateWorkspaceService` that violates Lexical, dynamic field, policy configuration, currency, uniqueness, Request Form bound, or linked-choice rules **MUST** validate all affected candidate snapshots against actual candidate values before mutating state, return `422` with structured `errors[].pointer` entries pointing to the offending property, and leave `policyRevision`, effective policy, `serviceRevision`, and public estimate totals unchanged.
3. **Archived Service immutability.** Archived Services remain readable through owner `GET` operations, return `404 not_found` on `getPublicServiceDetail`, and reject `updateWorkspaceService` with `409 service_archived`.

### Mapping between `400 invalid_request` and domain `422` errors

Malformed JSON, invalid path parameters (`serviceId`, `serviceRevision`, `designerSlug`, `serviceSlug`), empty patches, `expected*Revision`-only patches, unknown properties, caller-supplied read-only properties (such as `serviceId` or `serviceRevision`), and `null` on non-nullable fields (such as `policyConfiguration: null`) return `400 invalid_request`. Domain-specific authoring violations return `422` with structured JSON Pointers (`invalid_terms_document`, `unsupported_dynamic_field`, `unsupported_lexical_node`, `invalid_policy_configuration`, `invalid_linked_form_choice`, `currency_mismatch`) even when the canonical JSON Schema also rejects the payload shape, so the Designer editor can target exact fields during recovery. Schema-level Lexical violations **MUST** still report the offending property pointer (for example `/root/children/0/children/0/text`, `/root/indent`, or `/root/children/0/blockId`) rather than falling back to `/root`.

## Versioned Lexical terms and dynamic field allowlist

Service terms and Workspace default terms **MUST** persist as versioned Lexical JSON documents (`schemaVersion: 1`, `editor: "lexical"`) conforming to [`lexical-terms.schema.json`](schemas/lexical-terms.schema.json).

### Restricted node allowlist

Only these Lexical node types are permitted:

| Node type   | Allowed shape and restrictions                                                                                                                                                                                                                                                                                                                             |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `root`      | `version: 1`, `format: ""`, `indent: 0`, 1 to 200 block children.                                                                                                                                                                                                                                                                                          |
| `paragraph` | `version: 1`, unique UUID `blockId`, `indent` 0 to 4, 1 to 200 inline children.                                                                                                                                                                                                                                                                            |
| `heading`   | `version: 1`, unique UUID `blockId`, `tag` restricted to `h2`, `h3`, or `h4`, 1 to 100 inline children.                                                                                                                                                                                                                                                    |
| `list`      | `version: 1`, `listType: "bullet"` with `tag: "ul"` and `start: 1`, or `listType: "number"` with `tag: "ol"` and `start` between `1` and `9007199254740991`. Children must be `listitem` nodes.                                                                                                                                                            |
| `listitem`  | `version: 1`, unique UUID `blockId`, `value` between `1` and `9007199254740991`, 1 to 200 inline children. Valid only inside a `list`.                                                                                                                                                                                                                     |
| `text`      | `version: 1`, `style: ""`, `detail: 0`, `mode: "normal"`, `format` restricted to bold (`1`), italic (`2`), and underline (`8`) bitmask combinations (`0, 1, 2, 3, 8, 9, 10, 11`).                                                                                                                                                                          |
| `linebreak` | `version: 1`, no extra properties.                                                                                                                                                                                                                                                                                                                         |
| `link`      | `version: 1`, safe `https://` URL with valid hostname and no userinfo or whitespace, `rel` of `"noopener noreferrer"` or `"noreferrer"`, `target` of `"_blank"` or `null`, optional `title` (`null` or non-blank string up to 200 chars without expressions), children restricted to `text` or `dynamic-field` (nested links are forbidden).               |
| `link`      | `version: 1`, safe `https://` URL with valid hostname and no userinfo or whitespace, `rel` of `"noopener noreferrer"` or `"noreferrer"`, `target` of `"_blank"` or `null`, optional `title` (`null` or non-blank string up to 200 Unicode code points without expressions), children restricted to `text` or `dynamic-field` (nested links are forbidden). |

Go **MUST** enforce all of these Lexical invariants:

- Reject every other node type, including `script`, `html`, `code`, `image`, `table`, `iframe`, and `quote`, and any misplaced node such as nested `link` or `listitem` outside `list`, with `422 unsupported_lexical_node` pointing to the offending node.
- Reject duplicate `blockId` values within one document, non-empty `style` CSS, disallowed `format` bitmasks, non-`https://` URLs (`javascript:`, `http:`, `data:`), hostless URLs (`https:///`), URLs carrying credentials (`https://user:pass@example.com`), blank or expression-bearing `link.title`, and invalid `listType`/`tag`/`start`/`indent`/`direction`/`target` values with `422 invalid_terms_document` pointing to the offending property.
- Reject raw template expressions (`{{...}}`, `${...}`, `<?`, `<%...%>`, `{%...%}`) inside single `text` nodes and across contiguous rendered literal text spanning adjacent `text` nodes, inline formatting, and inline `link` boundaries (for example, text `"$"` followed by a link whose text is `"{basePrice * 0.9}"`), without interpreting resolved dynamic-field values as expressions, with `422 invalid_terms_document`.
- Validate resolved `renderedPlainText` across every affected candidate snapshot against actual candidate values before mutating any Workspace or Service row (never previewing dynamic tokens as 1-character placeholders). Reject documents whose resolved `renderedPlainText` is blank after trimming (such as a linebreak-only paragraph) or exceeds 40,000 Unicode code points with `422 invalid_terms_document`. All published string length bounds (including `SafeTextString`, `SafeLinkTitle`, policy strings, and `renderedPlainText`) count Unicode code points matching JSON Schema Draft 2020-12, not UTF-16 code units.

### Exact five dynamic fields and ISO 4217 formatting

Dynamic tokens **MUST** use only these five keys:

| Dynamic field key                | Authoritative source                                   | Canonical display format                                                                    |
| -------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `serviceName`                    | Service `name` at the bound `serviceRevision`          | Exact Service `name` string                                                                 |
| `basePrice`                      | Service `basePrice` (`Money`) at the bound revision    | Exact ISO 4217 minor-unit formatting using `BigInt` arithmetic (no floating-point rounding) |
| `estimatedTurnaroundWorkingDays` | Service `baseEstimatedTurnaroundWorkingDays`           | `<N> Working Day` for `1`, `<N> Working Days` otherwise                                     |
| `includedRevisionCount`          | Effective policy `includedRevisionCount`               | Decimal integer string, for example `0`, `2`, or `3`                                        |
| `publicDesignerName`             | Snapshotted `publicDesignerName` at the bound revision | Exact public Designer name                                                                  |

`basePrice` formatting **MUST** apply the currency's authoritative ISO 4217 minor-unit exponent (not ICU display precision) using exact integer or `BigInt` division and modulo arithmetic, with the explicit `IDR` whole-rupiah override:

- 0-decimal currencies (for example `IDR` via whole-rupiah override and `JPY`) format as `<CURRENCY> <grouped integer>`, such as `IDR 500,000` for `amount: 500000`.
- 2-decimal currencies (for example `USD`, `EUR`, `SGD`, and `GBP`) format as `<CURRENCY> <grouped whole>.<2 fractional digits>`, such as `USD 500.00` for `amount: 50000` and `USD 150.50` for `amount: 15050`.
- 3-decimal currencies (for example `KWD`, `BHD`, `OMR`, and `IQD`) format as `<CURRENCY> <grouped whole>.<3 fractional digits>`, such as `KWD 500.000` for `amount: 500000` and `IQD 500.000` for `amount: 500000`.
- 4-decimal currencies (for example `CLF` and `UYW`) format as `<CURRENCY> <grouped whole>.<4 fractional digits>`.
- Non-currency `N.A.` ISO 4217 codes (such as `XAU`, `XAG`, `XTS`, and `XXX`) and unknown `^[A-Z]{3}$` codes **MUST** be rejected explicitly (returning `422 invalid_terms_document` during terms resolution) rather than defaulting to 2 decimals.

Any unknown dynamic field key (such as `discount`, `rushFee`, `commercialMultiplier`, `harga_dasar`, or `agentGuidance`) or any attached literal value or expression **MUST** return `422 unsupported_dynamic_field`.

Resolution replaces each `dynamic-field` node with a `resolved-dynamic-field` node carrying `field` and `renderedText`, preserves every `blockId` unchanged for Citation stability, records all five strings in `resolvedFieldValues`, and produces `renderedPlainText`. Authorized snapshots use `ResolvedLexicalTermsDocument` (which carries `sourcePolicyRef`), while public projections use `PublicResolvedLexicalTermsDocument` (which omits `sourcePolicyRef`).

## Per-field inheritance, explicit overrides, and revision immutability

`ServicePolicyConfiguration` defines four independent policy fields: `includedRevisionCount`, `offeredUsageRights`, `termsDocument`, and `privatePolicyGuidance`. Each field uses either `{ mode: "inherit" }` (`workspace_default`) or `{ mode: "override", value }` (`service_override`).

### Canonical `effectivePolicyRef` and `serviceOverridePolicyRevision`

- Every Service revision has a canonical `effectivePolicyRef` of `{ kind: "ServicePolicy", id: <serviceId>, revision: serviceRevision }`, matching the Service identity expected by `apps/api/internal/commission/analysis_v2.go`, `contracts/pricing/v2/conformance-cases.json`, and `contracts/handoff/v2/example-handoff.json`, and distinct from `workspaceDefaultPolicyRef.id`. Inheriting Services **MUST NOT** reuse `workspaceDefaultPolicyRef` as `effectivePolicyRef`, because two Services inheriting the same Workspace `termsDocument` resolve different `serviceName`, `basePrice`, and `estimatedTurnaroundWorkingDays` values.
- On `AuthorizedEffectivePolicy`, `serviceOverridePolicyRevision` **MUST** be `null` if and only if all four `fieldSources` are `"workspace_default"`, and **MUST** be a positive `Revision` (starting at `1` on the first revision that includes any override, and incrementing whenever an override changes) whenever at least one field source is `"service_override"`.

### Revision advancement and immutability rules

1. **Workspace default policy edits.** Updating at least one changed mutable field on the Workspace default policy increments `policyRevision` by 1. A no-op patch that supplies values identical to the current Workspace default policy (including an unchanged `publicDesignerName`) **MUST** return `200`, leave `policyRevision` and all Service revisions unchanged, and return `advancedInheritingServiceIds: []`. Every non-archived Service in that Workspace that inherits at least one changed field **MUST** advance `serviceRevision` by 1 and recompute its effective policy and `resolvedTerms`.
2. **Override survival.** Every field set to `override` on an inheriting Service **MUST** remain untouched when the Workspace default policy changes. When an inheriting Service overrides `termsDocument` while inheriting `includedRevisionCount`, updating Workspace default `includedRevisionCount` and `termsDocument` preserves the Service's custom `termsDocument` prose while re-resolving its `includedRevisionCount` dynamic field to the new Workspace value.
3. **All-override isolation.** A non-archived Service whose `policyConfiguration` overrides every changed Workspace default policy field **MUST NOT** change its effective policy or advance `serviceRevision`, and **MUST NOT** appear in `advancedInheritingServiceIds`.
4. **`publicDesignerName` revision and snapshot semantics.** Because `publicDesignerName` is in the five-field allowlist, updating the Workspace's `publicDesignerName` to a different value **MUST** advance `serviceRevision` by 1 on every non-archived Service in that Workspace (even when a Service overrides all four policy fields) and re-resolve `resolvedTerms` in the new revision snapshot. An unchanged `publicDesignerName` is a no-op and does not advance revisions. Every Service revision snapshot stores `publicDesignerName`, and `getPublicServiceDetail` **MUST** serve `publicDesignerName` from that immutable snapshot rather than reading mutable live Workspace state. Archived Services, historical revisions, bound Commissions, and frozen Proposal Versions retain their snapshotted `publicDesignerName`.
5. **Historical revision immutability.** Editing a Service creates a new immutable revision (`serviceRevision + 1`) and never mutates earlier revision snapshots returned by `getWorkspaceServiceRevision`.
6. **Commission binding and explicit rebase.** A Commission records `submittedBasis` (immutable forever) and `activeBasis`. Subsequent Workspace default edits, `publicDesignerName` updates, or Service edits set `rebaseAvailable: true` and update `latestServiceRevision` without altering `submittedBasis` or `activeBasis`. Authorized Quotes validate both `serviceId` and `serviceRevision` against the Commission's active bound basis (mismatch in either returns `409 service_revision_mismatch`, matching `apps/api/internal/pricing/calculate.go`), while valid Quotes against the active older revision report `newerServiceRevisionAvailable: true`. Only an explicit Designer rebase advances `activeBasis` to the latest revision and appends a `CommissionServiceBasisRebaseEntry` with `rebasedByActor: "designer"`. Rebasing when already on the latest revision is a no-op and appends no history entry.
7. **Frozen Proposal Version snapshots.** Sending a Proposal Version freezes `FrozenProposalTermsSnapshot` with `serviceRevision`, `effectivePolicyRef`, `includedRevisionCount`, `offeredUsageRights`, `resolvedTerms`, `offeredTotal`, and turnaround days (allowing `1..9007199254740991`, matching `BaseTurnaroundWorkingDays`). Later Workspace default edits, `publicDesignerName` updates, Service edits, and Commission Draft rebases **MUST NOT** mutate any sent Proposal Version snapshot.

## Alignment with `database/migrations/00014_service_revision.sql` and Backend rollout delta

This specification preserves the monotonic revision invariant established in [`database/migrations/00014_service_revision.sql`](../../../database/migrations/00014_service_revision.sql): `serviceRevision` starts at `1`, increments monotonically within `1..9007199254740991`, and cannot be supplied, held, or decremented by callers.

Because `00014_service_revision.sql` and [`00001_mvp_schema.sql`](../../../database/migrations/00001_mvp_schema.sql) reflect the MVP coarse `policy_source` (`workspaceDefault` or `serviceSpecific`) column and single live row, Backend rollout for Module #74 requires a follow-on database migration (explicitly outside issue #137 scope) to cover five deltas:

1. Replace the coarse `policy_source` column with per-field inheritance tracking across all four `ServicePolicyConfiguration` fields (`includedRevisionCount`, `offeredUsageRights`, `termsDocument`, `privatePolicyGuidance`).
2. Extend Workspace update triggers so changes to `offeredUsageRights`, `privatePolicyGuidance`, and `publicDesignerName` advance inheriting or active Services according to the rules above, filtering `WHERE archived_at IS NULL`.
3. Ensure archiving a Service sets `archived_at` without triggering an unintended `serviceRevision` increment (or isolates archive metadata from the revision-bumping update trigger).
4. Persist immutable `(service_id, service_revision)` snapshots (including `publicDesignerName`, effective policy, resolved terms, pricing basis, and Request Form configuration) to serve `getWorkspaceServiceRevision` and bound Commissions.
5. Maintain `workspaces`-before-`services` row lock ordering whenever Workspace updates cascade to active Services.

## Pricing link parity, catalog validation, public redaction, and policy-only charge suggestions

### Catalog currency, identifier uniqueness, Request Form bounds, and overflow safety

Go enforces these catalog invariants on `createWorkspaceService` and `updateWorkspaceService` before mutating any row:

- **Request Form constraint bounds.** Text fields require `minLength <= maxLength`. Multiple-choice fields require `minSelections <= maxSelections <= options.length` and `minSelections <= options.length` even when `maxSelections` is omitted (matching `contracts/request-form/v2/contract.test.mjs`). Number fields require finite `min` and `max`, `min <= max`, and a non-empty integer range (`Math.ceil(min) <= Math.floor(max)`) when `integerOnly: true` with both bounds supplied. Date fields require valid calendar dates `minDate` and `maxDate` with `minDate <= maxDate`. Every `files` field requires `constraints` (`maxFiles`, `allowedContentTypes`, `maxSizeBytes`) regardless of `required`; when `required: true`, submission requires at least one valid retained attachment claim bound to that `fieldId` and at most `maxFiles` surviving valid files.
- **Catalog identifier uniqueness.** Every `groupId` and every `addOnId` **MUST** be unique across `addOnGroups`. Every `fieldId` **MUST** be unique across `requestFormConfig.fields`, and every `optionId` **MUST** be unique within its choice field.
- **Request Form constraint bounds.** Text fields require `minLength <= maxLength`, multiple-choice fields require `minSelections <= maxSelections <= options.length`, number fields require `min <= max`, and date fields require `minDate <= maxDate`.
- **Bidirectional linked-choice parity without copied prices.** Every `linkedAddOnId` on a Request Form option **MUST** reference an existing `client_selectable` Add-on option whose `linkedFormChoice` equals `{ fieldId, optionId }`, and every `linkedFormChoice` on an Add-on option **MUST** point back to a choice option carrying that `linkedAddOnId`. Orphan links, duplicate links, links targeting `quote_only` options, and any copied price, currency, basis points, or turnaround property on Request Form options fail with `422 invalid_linked_form_choice`.
- **Checked `BigInt` overflow bounds.** Pricing evaluators **MUST** reject intermediate percentage products and rounding numerators (`baseAmountBig * BigInt(basisPoints) + 5000n > 9007199254740991n`), as well as line, subtotal, total, or Working Day values exceeding `9007199254740991`, with `422 pricing_calculation_overflow`.

### Public projection redaction and estimate parity

`PublicServiceDetail` exposes only public Service fields, `PublicServicePricingBasis`, `PublicEffectivePolicy`, and `PublicRequestFormConfiguration`. Matching [`contracts/pricing/v2/README.md`](../../pricing/v2/README.md), public projections **MUST** omit:

- `workspaceId`
- `effectivePolicyRef` and `sourcePolicyRef` (`PublicEffectivePolicy` contains only `includedRevisionCount`, `offeredUsageRights`, and `PublicResolvedLexicalTermsDocument`)
- `quote_only` Add-on options and groups that contain only `quote_only` options
- option-level `agentGuidance` and Service-level `serviceAgentGuidance`
- `privatePolicyGuidance`, raw `termsDocument`, `fieldSources`, `workspaceDefaultPolicyRef`, and `serviceOverridePolicyRevision`

For identical public selections against the same `serviceRevision` that are valid on both paths, with no `quote_only` options or confirmed custom items added, the public estimate total computed from `PublicServiceDetail.pricingBasis` **MUST** equal the authorized Quote total computed from `AuthorizedServicePricingBasis`. The public estimate ignores required groups that contain only `quote_only` options. The authorized Quote **MUST** still satisfy those groups and returns `422 missing_required_addon_group` when no option from such a group is selected.

Selection evaluation reuses the `contracts/pricing/v2` guards: `quantity <= maxQuantity` (`422 addon_quantity_exceeds_maximum`), no repeated standalone `addOnId` (`422 duplicate_addon_selection`, exact duplicate entries `400 invalid_request`), no duplicate linked derivation or standalone-plus-linked overlap (`422 duplicate_linked_addon_selection`), required groups (`422 missing_required_addon_group`), and single-choice conflicts (`422 conflicting_addon_selection`).

### Policy-only charge suggestions and Citation alignment

Unstructured fee notes in `termsDocument` (such as a rush-delivery clause on a citable `blockId`) or in `privatePolicyGuidance` may produce a `PolicyChargeSuggestion` carrying a `ServicePolicy` Citation validated against [`analysis-result.schema.json`](../../messaging/v2/schemas/analysis-result.schema.json).

- A policy-only charge enters an authorized Quote total only when the Designer explicitly confirms a Commission-specific `ConfirmedCustomQuoteItemInput` with `confirmedByDesigner: true` and `catalogMutation: "none"` (evaluators must not synthesize `confirmedByDesigner: true`). Custom items enforce unique `itemId` values (`422 duplicate_addon_selection`) and reconcile against `policySuggestions` (known `suggestionId`, at most one item per `sourceSuggestionId`, dismissed suggestions cannot link to a custom item, and confirmed suggestions must match `confirmedItemId`, matching `contracts/pricing/v2/contract.test.mjs`).
- Confirming a Commission-specific custom Quote item **MUST NOT** mutate the Service catalog or advance `serviceRevision`.
- Block Citations against `effectivePolicyRef` **MUST** reference a `blockId` present in `resolvedTerms.root`, and Field Citations against `effectivePolicyRef` **MUST** resolve to a non-empty scalar value on `AuthorizedEffectivePolicy` (such as `/privatePolicyGuidance` or `/includedRevisionCount`).

## Schema bundling and loader notes

1. **Request Form OpenAPI mirrors.** [`contracts/request-form/v2/schemas/request-form.schema.json`](../../request-form/v2/schemas/request-form.schema.json) uses absolute `https://schemas.beresin.example/messaging/v2/common.schema.json` references locked by its conformance suite. Redocly CLI (`no-unresolved-refs: error` in [`contracts/http/redocly.yaml`](../../http/redocly.yaml)) cannot fetch non-routable HTTPS URLs during local bundling. [`contracts/http/v2/openapi.yaml`](../../http/v2/openapi.yaml) mirrors the 10 Request Form schemas structurally using local `#/components/schemas/{Id,Revision,Date}` references, and [`contract.test.mjs`](contract.test.mjs) locks exact normalized deep equality and cross-validation across all six field variants.
2. **`Money` Redocly deduplication parity.** [`service-authoring.schema.json`](schemas/service-authoring.schema.json) keeps `$defs/Money` structurally identical (including descriptions) to preserved `contracts/http/v2/openapi.yaml#/components/schemas/Money` so Redocly deduplicates them into one `Money` component under `--component-renaming-conflicts-severity=error`. [`contract.test.mjs`](contract.test.mjs) locks them with `assert.deepStrictEqual`.
3. **Standalone Draft 2020-12 loader dual registration.** [`lexical-terms.schema.json`](schemas/lexical-terms.schema.json) and [`service-authoring.schema.json`](schemas/service-authoring.schema.json) declare `$id` URIs without `/schemas/` while referencing `../../../messaging/v2/schemas/{common,analysis-result}.schema.json` for local Redocly resolution. Standalone Draft 2020-12 validators (such as Ajv or Go JSON Schema loaders) **MUST** register `common.schema.json` and `analysis-result.schema.json` under both their declared `$id` and the `https://schemas.beresin.example/messaging/v2/schemas/<file>` alias URI.

## Problem codes

Every error response uses RFC 9457 `Problem` with `Cache-Control: no-store`.

| Status | Code                           | Operations                                                                         | Condition                                                                                                                                                                                                                                                                                                                       |
| ------ | ------------------------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | `invalid_request`              | Write and parameterized read operations                                            | Malformed JSON, empty or revision-only patch body, unknown or read-only fields, non-nullable `null` values, or invalid UUID, slug, or revision path parameter.                                                                                                                                                                  |
| `401`  | `unauthorized`                 | All `/workspace/*` operations                                                      | Missing, invalid, expired, or revoked Account session.                                                                                                                                                                                                                                                                          |
| `403`  | `forbidden`                    | All `/workspace/*` operations                                                      | Cross-site request forgery failure or caller lacks Workspace authority.                                                                                                                                                                                                                                                         |
| `404`  | `not_found`                    | All eight operations                                                               | Workspace, Service, or revision does not exist, belongs to a foreign Workspace, or is archived on the public read route.                                                                                                                                                                                                        |
| `409`  | `service_archived`             | `updateWorkspaceService`                                                           | Target Service is archived.                                                                                                                                                                                                                                                                                                     |
| `409`  | `service_revision_conflict`    | `updateWorkspaceService`                                                           | `expectedServiceRevision` does not match the Service's current `serviceRevision`.                                                                                                                                                                                                                                               |
| `409`  | `policy_revision_conflict`     | `updateWorkspaceDefaultPolicy`                                                     | `expectedPolicyRevision` does not match the Workspace default policy's current `policyRevision`.                                                                                                                                                                                                                                |
| `409`  | `service_slug_conflict`        | `createWorkspaceService`, `updateWorkspaceService`                                 | Target `slug` is already assigned to another Service in the same Workspace.                                                                                                                                                                                                                                                     |
| `422`  | `currency_mismatch`            | `createWorkspaceService`, `updateWorkspaceService`                                 | `basePrice.currency` or a fixed Add-on `unitRule.unitAmount.currency` differs from the Workspace currency.                                                                                                                                                                                                                      |
| `422`  | `invalid_terms_document`       | `updateWorkspaceDefaultPolicy`, `createWorkspaceService`, `updateWorkspaceService` | Raw or split template expression (including across inline formatting or link boundaries), unsafe link URL or title, disallowed heading tag, CSS style, format bit, blank or oversized text (in Unicode code points against actual candidate values), invalid or `N.A.` currency code during formatting, or duplicate `blockId`. |
| `422`  | `unsupported_dynamic_field`    | `updateWorkspaceDefaultPolicy`, `createWorkspaceService`, `updateWorkspaceService` | Unknown `dynamic-field` key or forbidden literal value or expression property on a `dynamic-field` node.                                                                                                                                                                                                                        |
| `422`  | `unsupported_lexical_node`     | `updateWorkspaceDefaultPolicy`, `createWorkspaceService`, `updateWorkspaceService` | Unsupported Lexical node type or disallowed node placement such as nested links or `listitem` outside `list`.                                                                                                                                                                                                                   |
| `422`  | `invalid_policy_configuration` | `updateWorkspaceDefaultPolicy`, `createWorkspaceService`, `updateWorkspaceService` | Invalid policy field value such as negative `includedRevisionCount`, blank text, or value attached to an `inherit` rule.                                                                                                                                                                                                        |
| `422`  | `invalid_linked_form_choice`   | `createWorkspaceService`, `updateWorkspaceService`                                 | Orphan or duplicate link, link to a `quote_only` Add-on, duplicate catalog/form IDs, invalid Request Form bounds, or copied price/turnaround keys.                                                                                                                                                                              |

## Verification commands

Run the Service authoring conformance suite directly or through the repository contract gate:

```sh
pnpm contracts:service-authoring
pnpm contracts:check
```
