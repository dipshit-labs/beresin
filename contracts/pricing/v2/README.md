# Structured Service pricing and Quote calculation specification

This specification defines structured Service pricing and Quote calculations for GitHub issue #122 in Module #74. It connects the public and authorized HTTP v2 pricing operations in [`contracts/http/v2/openapi.yaml`](../../http/v2/openapi.yaml), the private worker HTTP v2 Quote operation in [`contracts/http/internal/v2/openapi.yaml`](../../http/internal/v2/openapi.yaml), and the canonical messaging v2 schemas in [`contracts/messaging/v2/schemas/`](../../messaging/v2/schemas/).

## Scope and proof boundary

This directory contains three specification artifacts:

1. `README.md` specifies Go authority, exact integer arithmetic, quantity bounds, turnaround rules, privacy boundaries, linked-choice rules, policy suggestions, problem codes, and named future runtime owners.
2. `conformance-cases.json` defines positive, projection, rounding, order invariance, revision immutability, policy suggestion, denial, domain rejection, and strict JSON schema rejection cases.
3. `contract.test.mjs` validates fixtures against the bundled HTTP v2, internal HTTP v2, and messaging v2 schemas. It also runs a reference `BigInt` pricing evaluator against expected totals and error codes and checks negative payload mutations.

These artifacts prove the contract specification only. They verify schema validity, exact arithmetic rules, strict privacy boundaries, cross-contract `Citation` alignment, and documented error codes. They do not prove runtime enforcement in Go, the worker, PostgreSQL, or the web client.

Backend review of the examples is pending before closing issue #122. The pull request and issue #122 record the revision, executed commands, and verification results. Separate implementation tasks own the Go calculator, worker tool client, web display, and integrated runtime tests.

## Authority and immutable Service revision basis

Go is the single authority for every price, line amount, subtotal, total, and Working Day total. Browsers, Request Form choices, and the Commission Agent never calculate binding totals and never supply prices, fee overrides, policy prose overrides, or rush surcharges.

Every public estimate evaluates one explicit `serviceRevision` of the target Service. Every authorized Quote evaluates the immutable `serviceRevision` bound to the Commission when the Client submitted the Brief. Later edits to the Service create a new revision and never alter earlier Commission bases:

- On the public path, `POST /public/designers/{designerSlug}/services/{serviceSlug}/estimate`, a stale `serviceRevision` returns `409 service_changed` with no fallback to an older or newer revision.
- On the authorized path, `POST /workspace/commissions/{commissionId}/quote-calculations`, a requested `serviceRevision` that differs from the Commission's bound revision returns `409 service_revision_mismatch`. Go never rebases the Commission onto a newer revision silently. When a newer Service revision exists, Go calculates against the bound revision and sets `newerServiceRevisionAvailable` to `true`.
- On the internal worker path, `POST /internal/v2/analysis-runs/quote-calculations`, Go authenticates the worker Bearer credential. Go then checks exact `RunInput` equality and active fixture generation under a PostgreSQL lock and evaluates `input.serviceRevision`.

Every response across all three operations sends `Cache-Control: no-store`. The internal `401` response also sends `WWW-Authenticate: Bearer`. A Quote result carries `commitment: "quote_not_proposal"` and `catalogMutated: false`. A public estimate carries `commitment: "non_binding_estimate"`. Neither path creates a Proposal, books Capacity, or reserves Agreement Dates.

## Exact integer arithmetic

All monetary and Working Day calculations use exact signed integer arithmetic with no IEEE 754 floating-point steps. The reference evaluator uses `BigInt`, and Go uses checked integer math. Every money amount and Working Day count must remain within `0` through `9007199254740991`, which is `Number.MAX_SAFE_INTEGER`. Any intermediate unit, line, subtotal, total, or Working Day overflow returns `422 pricing_calculation_overflow`.

Every calculation result publishes `pricingBasis` with fixed policy values:

| Field             | Value                | Rule                                                                             |
| ----------------- | -------------------- | -------------------------------------------------------------------------------- |
| `roundingMode`    | `"half_up_per_unit"` | Round each percentage unit amount half up once, then multiply by `quantity`.     |
| `percentageBase`  | `"base_price_only"`  | Apply every percentage rule to `basePrice.amount` only.                          |
| `compounding`     | `false`              | Never apply a percentage rule to `basePrice` plus another Add-on or custom item. |
| `feeAdjustsDates` | `false`              | Never subtract or shorten Working Days because a fee was added.                  |

The exact formulas for one line are:

1. For a fixed rule where `kind` is `"fixed"`, `resolvedUnitAmount = unitRule.unitAmount.amount`.
2. For a percentage rule where `kind` is `"percentage"`, `resolvedUnitAmount = floor((basePrice.amount * unitRule.basisPoints + 5000) / 10000)`. Exact half units round up once per unit.
3. For the line amount, `lineAmount = resolvedUnitAmount * quantity`.
4. For additional Working Days, when `additionalTurnaround.enabled` is `false`, both `additionalWorkingDaysPerUnit` and `additionalWorkingDays` are `0`. When `additionalTurnaround.enabled` is `true`, `additionalWorkingDaysPerUnit = additionalTurnaround.workingDaysPerUnit` and `additionalWorkingDays = additionalWorkingDaysPerUnit * quantity`.

Rounding per unit differs from rounding the line total. For `basePrice = IDR 50005`, `basisPoints = 1000`, and `quantity = 2`, per-unit rounding produces unit `5001`, line `10002`, and total `60007`. Line-total rounding would produce line `10001` and total `60006`, which fails this contract. For `basePrice = IDR 5`, `basisPoints = 1000`, and `quantity = 2`, per-unit rounding produces unit `1`, line `2`, and total `7`, whereas line-total rounding would produce line `1` and total `6`.

The totals are order invariant:

- `addOnsSubtotal` is the sum of all `addOnLines[].lineAmount`.
- `customItemsSubtotal` is `0` on the public path and the sum of all `customItems[].lineAmount` on the authorized path.
- `totalAmount = basePrice.amount + addOnsSubtotal + customItemsSubtotal`.
- `additionalWorkingDays` is the sum of `addOnLines[].additionalWorkingDays` plus `customItems[].additionalWorkingDays`.
- `estimatedTurnaroundWorkingDays = baseEstimatedTurnaroundWorkingDays + additionalWorkingDays`.

Go emits `addOnLines` in canonical Service catalog order, sorted by group order and then option order inside the bound Service revision. Two requests carrying the same selected options in `[A, B]` and `[B, A]` order produce identical `addOnLines`, subtotals, `totalAmount`, `additionalWorkingDays`, and `estimatedTurnaroundWorkingDays`. All monetary fields on one calculation share the Service Workspace currency. Go enforces catalog currency equality before publishing a Service. Any mismatch on authorized or internal Quote calculations returns `422 currency_mismatch`.

## Quantities, groups, linked choices, and turnaround rules

Every Add-on option defines `defaultQuantity: 1` and `maxQuantity >= 1`. A Service catalog revision **MUST** keep `groupId`, `addOnId`, and `linkedFormChoice` unique across groups and options.

- Each explicit standalone selection in `BriefAddOnSelection` **MUST** include an integer `quantity` between `1` and `9007199254740991`. Omitted, zero, negative, or unsafe quantities fail wire validation. Go rejects `quantity > maxQuantity` with `422 addon_quantity_exceeds_maximum`.
- A Request Form choice linked through `linkedFormChoice` with `fieldId` and `optionId` derives its Add-on with `selectionSource: "linked_choice"` and `quantity: 1`.
- An option selected explicitly without a linked choice carries `selectionSource: "standalone"` and omits `linkedFormChoice`.
- Each group with `required: true` needs at least one selected option, whether standalone or linked. Otherwise Go returns `422 missing_required_addon_group`.
- A group with `selectionMode: "single"` permits at most one distinct option from that group. Multiple distinct options return `422 conflicting_addon_selection`.
- Exact duplicate array entries in `selections`, `answers`, or `customItems` fail `uniqueItems: true` wire validation and return `400 invalid_request`. Repeating an `addOnId` with a differing `quantity`, or repeating a `customItems[].itemId` with differing fields, returns `422 duplicate_addon_selection`.
- Supplying an explicit standalone selection for an `addOnId` already derived from a linked Request Form choice returns `422 duplicate_linked_addon_selection`. Two linked Request Form choices deriving the same `addOnId` also return `422 duplicate_linked_addon_selection`. This closes the double-charging path tracked in issue #76.
- A disabled `additionalTurnaround` rule with `enabled: false` forbids `workingDaysPerUnit` and adds `0` Working Days. A paid fee with disabled turnaround produces zero date reduction and sets `feeAdjustsDates: false`.
- An enabled `additionalTurnaround` rule with `enabled: true` requires `workingDaysPerUnit >= 1` and yields `additionalWorkingDaysPerUnit >= 1` and `additionalWorkingDays >= 1`.

## Public and authorized privacy boundary

The public projection, `PublicServicePricingBasis` and `PublicEstimateResult`, exposes only `client_selectable` options. It omits every `quote_only` option, omits any group that contains only `quote_only` options, and omits `agentGuidance` and `effectivePolicyRef`.

A public estimate request that submits an unknown option ID or a private `quote_only` option ID receives the same non-disclosing `422 invalid_addon_selection` response. The response never reveals whether the ID exists or belongs to a `quote_only` option.

The authorized projection, `AuthorizedServicePricingBasis` and `AuthorizedQuoteCalculationResult`, includes both `client_selectable` and `quote_only` options, optional `agentGuidance`, and optional `effectivePolicyRef`. A `quote_only` option cannot define `linkedFormChoice`, because Clients cannot trigger private options from the public Request Form.

## Intended Use, policy prose, and cited suggestions

The optional `intendedUse` field describes how the Client plans to use the work. It never triggers a fee, multiplier, category discount, or turnaround adjustment. Two requests that differ only in `intendedUse` produce identical amounts and Working Days. Free-form Service Policy prose or Brief text also never alters `totalAmount` automatically.

When the Brief mentions a condition outside the Service's structured rules, the authorized result records an `UndocumentedPricingCondition` with at least one `Citation`. It carries no fee or amount fields and leaves `totalAmount` unchanged.

When Service Policy prose suggests a charge that is not yet part of the structured catalog, Go records a `PolicyChargeSuggestion` with:

- `includedInTotal: false` across all three statuses: `pending_confirmation`, `confirmed`, and `dismissed`.
- At least one `Citation`, including at least one `ServicePolicy` source reference.
- `confirmedItemId` omitted when `status` is `pending_confirmation` or `dismissed`, and required when `status` is `confirmed`.

Before Designer confirmation, `customItems` is empty and `totalAmount` excludes the suggestion. After Designer confirmation, the authorized request passes a `ConfirmedCustomQuoteItemInput` with `confirmedByDesigner: true`, `catalogMutation: "none"`, and `sourceSuggestionId`. Go adds a `ConfirmedCustomQuoteItemLine` with `scope: "commission_only"`, `catalogMutation: "none"`, and `confirmedByDesigner: true`. Go updates `customItemsSubtotal` and `totalAmount`. Go also transitions `policySuggestions[].status` to `"confirmed"` with `confirmedItemId` while keeping `includedInTotal: false`, `catalogMutated: false`, and `serviceRevision` unchanged.

The internal worker request, `InternalQuoteCalculationRequest`, forbids `customItems`. The Commission Agent cannot confirm custom charges on its own.

## Problem codes

| Endpoint                         | Status | Code                               | Condition                                                                    |
| -------------------------------- | ------ | ---------------------------------- | ---------------------------------------------------------------------------- |
| Public estimate                  | `409`  | `service_changed`                  | Requested `serviceRevision` does not match the current public Service.       |
| Authorized Quote                 | `409`  | `service_revision_mismatch`        | Requested `serviceRevision` does not match the Commission's bound revision.  |
| Internal worker Quote            | `401`  | `worker_authentication_required`   | Missing, invalid, revoked, or cross-environment Bearer credential.           |
| Internal worker Quote            | `403`  | `pricing_access_denied`            | Mismatched `commandId` or `RunInput`, wrong mode, or unauthorized scope.     |
| Internal worker Quote            | `409`  | `stale_run_input`                  | Inactive run, superseded `RunInput`, or retired deployment or generation.    |
| Internal worker Quote            | `400`  | `invalid_request`                  | Malformed JSON, `uniqueItems` failure, wrong `mode`, or `customItems` sent.  |
| Internal worker Quote            | `503`  | `service_unavailable`              | Temporary backend or database outage. Zero retries spent or reset.           |
| Public, authorized, and internal | `422`  | `missing_required_addon_group`     | Required Add-on group has no selected option.                                |
| Public, authorized, and internal | `422`  | `addon_quantity_exceeds_maximum`   | Explicit selection `quantity` exceeds the option's `maxQuantity`.            |
| Public, authorized, and internal | `422`  | `duplicate_addon_selection`        | Differing-quantity `addOnId` or `customItems[].itemId` repeats in a request. |
| Public, authorized, and internal | `422`  | `duplicate_linked_addon_selection` | Selection or second linked choice repeats a linked Request Form Add-on.      |
| Public, authorized, and internal | `422`  | `conflicting_addon_selection`      | Single-selection group receives more than one distinct option.               |
| Public, authorized, and internal | `422`  | `invalid_addon_selection`          | Unknown ID, or private `quote_only` ID submitted on the public path.         |
| Public, authorized, and internal | `422`  | `pricing_calculation_overflow`     | Unit, line, subtotal, total, or Working Day calculation exceeds safe bounds. |
| Authorized and internal          | `422`  | `currency_mismatch`                | Money currency does not match the Service Workspace currency.                |

All internal worker denials spend zero inference retries and return uniform, non-disclosing RFC 9457 problem bodies.

## Messaging v2 Citation alignment

Findings of kind `Calculation` in `CommissionAnalysisCompleted` cite `QuoteCalculation` snapshots through `CalculationLine` pointers such as `"/totalAmount"`, matching `contracts/messaging/v2/fixtures/fresh-reply.json`. Valid JSON pointers into `AuthorizedQuoteCalculationResult` also include `"/addOnsSubtotal"`, `"/customItemsSubtotal"`, `"/estimatedTurnaroundWorkingDays"`, and line pointers such as `"/addOnLines/0/lineAmount"`.

## Named future runtime owners

| Responsibility                                        | Track    | Target packages and entry points                                                                                                                                              |
| ----------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Go authoritative pricing calculator and catalog basis | Backend  | New pricing calculator package under `apps/api/internal/catalog/` or `apps/api/internal/commission/`, called from `apps/api/internal/commission/intake.go` and Quote handlers |
| Public estimate and authorized Quote HTTP handlers    | Backend  | `apps/api/internal/httpapi/public.go`, `apps/api/internal/httpapi/commissions.go`, and `apps/api/internal/httpapi/router.go`                                                  |
| Internal worker Quote endpoint and generation lock    | Backend  | Dedicated internal handler in `apps/api/internal/httpapi/` wired off public proxy paths in `apps/api/cmd/root.go`, delegating to `apps/api/internal/commission/`              |
| Worker scoped Quote tool client                       | AI       | Scoped client and tool alongside `apps/agent/src/v2/brief-evidence-client.ts` and `apps/agent/src/v2/brief-evidence-tool.ts`, bound to trusted `RequestContext`               |
| Web estimate and Quote display                        | Frontend | Public Brief intake under `apps/web/src/features/brief/` and Workspace Quote view under `apps/web/src/features/workspace/`, displaying Go-computed figures only               |
| Integrated runtime verification                       | All      | Go unit and HTTP tests in `apps/api/internal/httpapi/`, worker tests in `apps/agent/src/v2/`, and Backend review of this specification before closing issue #122              |

## Verification commands

Run the pricing conformance suite directly or through the repository contract gate:

```sh
pnpm contracts:pricing
pnpm contracts:check
```
