# Public Designer Profile, portfolio, Service projection, and slug history specification

This specification defines owner Designer Profile management, public Designer Profile projection, public media upload boundaries, and Service storefront lifecycle states. It also defines retired designer slug history, single-hop alias resolution, and direct public Service presentation for GitHub issue #138 in [Module #73](https://github.com/dipshit-labs/beresin/issues/73). It connects [`schemas/public-storefront.schema.json`](schemas/public-storefront.schema.json) with [`contracts/http/v2/openapi.yaml`](../../http/v2/openapi.yaml), [`contracts/service-authoring/v2/README.md`](../../service-authoring/v2/README.md), and [`contracts/pricing/v2/README.md`](../../pricing/v2/README.md).

## Scope and proof boundary

The conformance suite in `contract.test.mjs` validates fixtures in `conformance-cases.json` against the standalone Draft 2020-12 schemas and the bundled HTTP v2 OpenAPI specification. The reference evaluator in `reference-storefront.mjs` checks slug uniqueness, single-hop alias resolution, and `publicDisplayName` revision cascades. It also checks publication and Intake states, archive immutability, public media scoping, Unicode code-point limits, pricing parity against `contracts/pricing/v2/reference-pricing.mjs`, and anonymous projection redaction.

These checks verify the specification and reference behavior. They do not verify runtime execution in Go, the worker, PostgreSQL, or the web application. This specification does not change HTTP v1 endpoints in [`contracts/http/v1/`](../../http/v1/), private worker operations in [`contracts/http/internal/v2/`](../../http/internal/v2/), or existing Service authoring, pricing, request form, and scheduling contracts.

## Reuse of `getPublicServiceDetail` and `PublicServiceDetail`

Issue #138 reuses `GET /public/designers/{designerSlug}/services/{serviceSlug}` (`getPublicServiceDetail`) and its `PublicServiceDetail` schema from issue #137 and pull request #150. It does not add a second direct Service route or a parallel Service detail projection.

`PublicServiceDetail` keeps all 12 existing required keys and `additionalProperties: false`. It adds four optional properties for storefront presentation:

- `samples` carries up to 50 verified `PublicServiceSample` objects bound to that Service.
- `slugResolution` carries a `PublicServiceSlugResolution` object with `destinationKind: "direct_service"`.
- `intakeStatus` carries the resolved `PublicIntakeStatus` branch.
- `designerProfile` carries a `PublicServiceDesignerSummary` object with `profilePublished`, `profilePath`, `publicDisplayName`, `designerSlug`, and `avatar`.

Those four properties remain optional in OpenAPI so unchanged fixtures from issue #137 and pull request #150 stay valid. Go implementations for Module #73 **MUST** emit all four properties on `getPublicServiceDetail`.

In `schemas/public-storefront.schema.json`, `StorefrontPublicServiceDetailOverlay` validates those four properties on extended `PublicServiceDetail` instances without duplicating the base schema. It omits `additionalProperties: false` so it can validate overlaid `PublicServiceDetail` payloads directly.

## Operations and authorization

Go is the single authority for Designer Profile writes, slug reservation and reclaim, media verification, Service publication, Service archiving, and public projection. Verified `accountSession` cookies supply Workspace authority on every `/workspace/*` route. Every write under `/workspace/*` requires cross-site request forgery protection.

| Method  | Path                                                      | Operation ID                         | Security         | Success status |
| ------- | --------------------------------------------------------- | ------------------------------------ | ---------------- | -------------- |
| `GET`   | `/workspace/profile`                                      | `getWorkspaceProfile`                | `accountSession` | `200`          |
| `PATCH` | `/workspace/profile`                                      | `updateWorkspaceProfile`             | `accountSession` | `200`          |
| `POST`  | `/workspace/profile/media-uploads`                        | `createWorkspaceProfileMediaUpload`  | `accountSession` | `201`          |
| `GET`   | `/workspace/services/{serviceId}/storefront`              | `getWorkspaceServiceStorefront`      | `accountSession` | `200`          |
| `PATCH` | `/workspace/services/{serviceId}/storefront`              | `updateWorkspaceServiceStorefront`   | `accountSession` | `200`          |
| `POST`  | `/workspace/services/{serviceId}/sample-uploads`          | `createWorkspaceServiceSampleUpload` | `accountSession` | `201`          |
| `POST`  | `/workspace/services/{serviceId}/archive`                 | `archiveWorkspaceService`            | `accountSession` | `200`          |
| `GET`   | `/public/designers/{designerSlug}`                        | `getPublicDesignerProfile`           | `[]`             | `200`          |
| `GET`   | `/public/designers/{designerSlug}/services/{serviceSlug}` | `getPublicServiceDetail`             | `[]`             | `200`          |

Every response across all nine operations **MUST** include `Cache-Control: no-store`.

Patch requests on `updateWorkspaceProfile` and `updateWorkspaceServiceStorefront` distinguish omission, `null`, and invalid empty patches:

- Omitted mutable properties keep their current value.
- Omitted `altText` on a re-attached avatar, portfolio item, or Service sample preserves its existing `altText`. First attachment defaults omitted `altText` to `null`.
- Passing `avatar: null`, `biography: null`, `publicLocation: null`, `publicTimezone: null`, `caption: null`, or `altText: null` clears that optional field.
- Cleared or unset `publicLocation` and `publicTimezone` fields are omitted from `OwnerWorkspaceProfile` and `PublicDesignerProfile` instead of returned as `null`.
- Passing `{}`, a patch with only `expectedProfileRevision`, or a patch with only `expectedServiceRevision` **MUST** return `400 invalid_request` without mutating state.
- Passing unknown properties, caller-supplied read-only fields such as `workspaceId`, `profileRevision`, `serviceRevision`, or `retiredSlugs`, or `null` on non-nullable fields **MUST** return `400 invalid_request`.

## Explicit Designer Profile fields and projection boundaries

The Designer authors public Designer Profile fields explicitly on the Workspace. The API **MUST NOT** fall back to Account email, Account legal name, OAuth subject, or other Account security data when constructing `OwnerWorkspaceProfile`, `PublicDesignerProfile`, or `PublicServiceDetail`.

`publicLocation` and `publicTimezone` are separately optional, independently editable, explicitly public-only nonblank string fields with no format restriction or maximum length bound. Neither field inherits from or infers values from private Account data or Workspace scheduling settings. Editing `publicTimezone` does not change Workspace scheduling settings. Neither field is added to `PublicServiceDetail` or `PublicServiceDesignerSummary`.

| Category                       | Owner projection (`OwnerWorkspaceProfile`, `OwnerServiceStorefrontState`)   | Anonymous projection (`PublicDesignerProfile`, `PublicServiceDetail`)       |
| ------------------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Identity and revision metadata | `workspaceId`, `profileRevision`, `serviceRevision`, `updatedAt`            | Omitted except `serviceId` and `serviceRevision` on Service records         |
| Slug history                   | Current `designerSlug`, `canonicalProfilePath`, and `retiredSlugs`          | Current `designerSlug` and `slugResolution` only; `retiredSlugs` omitted    |
| Publication state              | `published`, `lifecycleState`, `archivedAt`                                 | Omitted; unpublished or archived records return `404 not_found`             |
| Media metadata                 | `mediaId` or `sampleId`, file fields, `url`, `altText`, `attachedAt`        | File fields, `url`, `altText`, and identifier; `attachedAt` omitted         |
| Portfolio ordering and stamps  | `itemId`, `title`, `caption`, `media`, `position`, `createdAt`, `updatedAt` | `itemId`, `title`, `caption`, and `media` in saved order                    |
| Intake state                   | `workspaceIntakeOpen`, `serviceIntakeOpen`, and `intakeStatus` or `null`    | `workspaceIntakeOpen`, `serviceIntakeOpen`, and `intakeStatus`              |
| Policy and terms               | Managed through Service authoring operations                                | `effectivePolicy` or `effectivePolicySummary` only                          |
| Public location and timezone   | Optional non-null `publicLocation` and `publicTimezone`, omitted when unset | Optional non-null `publicLocation` and `publicTimezone`, omitted when unset |

Anonymous responses **MUST** omit every private field listed below:

- Account security fields, including email, legal name, password hashes, OAuth subjects, and authentication methods.
- Internal `quote_only` add-on options and groups that contain only `quote_only` options.
- Option-level `agentGuidance`, `serviceAgentGuidance`, and `privatePolicyGuidance`.
- Private identifiers, including `workspaceId`, `profileRevision`, `retiredSlugs`, `published`, `lifecycleState`, `archivedAt`, `workspaceDefaultPolicyRef`, and `serviceOverridePolicyRevision`.
- Raw `termsDocument` and policy provenance fields, including `effectivePolicyRef`, `sourcePolicyRef`, and `fieldSources`.
- Private files, including unattached uploads, pending uploads, Commission files, Brief attachments, and Work Version files.

## Canonical URL and slug history resolution

Every Workspace owns a permanent global namespace of slugs across all Workspaces, including unpublished Workspaces. The uniqueness check covers both current `designerSlug` values and every slug in `retiredSlugs`. Alias history covers `designerSlug` renames only. Service-level `serviceSlug` alias history is outside M03.1 scope.

1. **Rename and alias retention.** Updating `designerSlug` to a free slug appends the previous slug and its `retiredAt` timestamp to the owning Workspace's `retiredSlugs` list. It increments `profileRevision` by 1 and leaves `workspaceId`, `serviceId`, `serviceSlug`, and `serviceRevision` unchanged.
2. **Chained renames resolve in one hop.** After `demo-studio` changes to `studio-nadia` and then to `nadia-karya`, a request to `/public/designers/demo-studio` or `/public/designers/demo-studio/services/ilustrasi-avatar` resolves directly to `nadia-karya` in one hop. The response sets `resolvedViaAlias: true`, `requestedDesignerSlug: "demo-studio"`, `canonicalDesignerSlug: "nadia-karya"`, and the canonical path.
3. **Poster QR direct Service route.** The original poster QR URL `/designers/demo-studio/services/ilustrasi-avatar` resolves directly through `getPublicServiceDetail` to `canonicalPath: "/designers/nadia-karya/services/ilustrasi-avatar"` with `destinationKind: "direct_service"`. The route **MUST NOT** redirect visitors to sign-in or to the generic Designer Profile page.
4. **Cross-Workspace collision rejection.** If another Workspace tries to claim either a current slug or a retired alias owned by someone else, `updateWorkspaceProfile` **MUST** return `409 designer_slug_conflict` with error pointer `/designerSlug` and leave both Workspaces unchanged. The API **MUST NOT** reassign an alias to another Workspace.
5. **Same-owner no-op and reclaim.** Submitting the Workspace's own current slug with no other changed fields returns `200` as a no-op with `profileRevision` and `retiredSlugs` unchanged. Submitting one of the Workspace's own retired slugs moves the current slug into `retiredSlugs`, removes the reclaimed slug from `retiredSlugs`, sets the reclaimed slug as `designerSlug`, and increments `profileRevision` by 1.

## Alignment of `publicDisplayName` with `publicDesignerName`

`publicDisplayName` on `OwnerWorkspaceProfile` and `PublicDesignerProfile` syncs in both directions with `publicDesignerName` from issue #137 through the shared `workspaces.public_display_name` column.

- Changing `publicDisplayName` or `publicDesignerName` validates all non-archived Services in the Workspace against their candidate resolved terms before writing any row. If any candidate exceeds the 40,000-code-point limit or fails terms validation, the API returns `422 invalid_terms_document` and rolls back the entire update.
- When validation passes, the update increments `serviceRevision` by 1 on every non-archived Service in the Workspace and updates `resolvedTerms.resolvedFieldValues.publicDesignerName` in each new Service revision snapshot.
- `getPublicServiceDetail` reads `publicDesignerName` from the immutable Service revision snapshot, not from mutable Workspace state.
- Archived Services, historical Service revisions, bound Commissions (`submittedBasis` and `activeBasis`), and frozen Proposal Version snapshots keep their earlier `publicDesignerName`.
- Submitting the same `publicDisplayName` or changing only `designerSlug` does not advance any `serviceRevision`.

## Publication, Intake, and archive lifecycle

Publication, Workspace Intake, Service Intake, and Archive are four separate states.

| `workspaceIntakeOpen` | `serviceIntakeOpen` | `submissionAvailable` | `unavailableReason`       |
| --------------------- | ------------------- | --------------------- | ------------------------- |
| `true`                | `true`              | `true`                | `null`                    |
| `false`               | `true`              | `false`               | `workspace_intake_closed` |
| `true`                | `false`             | `false`               | `service_intake_closed`   |
| `false`               | `false`             | `false`               | `both_intakes_closed`     |

- Closed Workspace Intake or Service Intake keeps published Designer Profiles and published Services visible with HTTP `200` and `submissionAvailable: false`.
- An unpublished Designer Profile returns `404 not_found` on `getPublicDesignerProfile` for both its current slug and its retired aliases. A Service with `published: true` in that same Workspace stays reachable at `getPublicServiceDetail` with HTTP `200`, `designerProfile.profilePublished: false`, `designerProfile.profilePath: null`, and `designerProfile.avatar: null`.
- An unpublished Service returns `404 not_found` on `getPublicServiceDetail` for both its current URL and retired alias URLs. It does not appear in `PublicDesignerProfile.services`.
- `archiveWorkspaceService` is idempotent. It sets `lifecycleState: "archived"`, `published: false`, `intakeStatus: null`, and `archivedAt`. It keeps the `serviceIntakeOpen` boolean as audit state and never reports `submissionAvailable: true`. It removes the Service from `PublicDesignerProfile.services` and makes `getPublicServiceDetail` return `404 not_found` for both current and alias URLs. It rejects `updateWorkspaceServiceStorefront` and `createWorkspaceServiceSampleUpload` with `409 service_archived`. It keeps `serviceRevision`, owner `GET` reads, private Commissions, historical Service revisions, and frozen Proposal Version snapshots unchanged.

## Public media upload and attachment boundaries

Avatar uploads, portfolio media uploads, and Service sample uploads accept only completed, verified `image/png`, `image/jpeg`, or `image/webp` files between 1 byte and 10,000,000 bytes. File names **MUST** reject path separators, control characters, `.`, and `..`, including whitespace-padded `.` and `..`.

- `createWorkspaceProfileMediaUpload` binds each upload to its owning Workspace and to `purpose: "avatar"` or `purpose: "portfolio"`.
- `createWorkspaceServiceSampleUpload` binds each upload to its owning Workspace and to one specific non-archived `serviceId`.
- Omitted `altText` on a re-attached avatar, portfolio item, or Service sample preserves its existing `altText`. First attachment defaults omitted `altText` to `null`. Explicit `altText: null` clears it.
- Attaching a pending upload, an unverified upload, a private Commission or Brief file, a foreign Workspace upload, an upload with the wrong `purpose`, or a sample upload from another Service **MUST** return `422 invalid_public_media` without disclosing foreign records.
- Maximum counts are 10 entries in `publicLinks`, 24 entries in `portfolio`, and 50 entries in `samples`. Duplicate `linkId`, `itemId`, `mediaId`, or `sampleId` values fail validation with `422 invalid_profile_configuration` or `422 invalid_public_media`.

## Unicode code-point string bounds

All published string length bounds (`PublicDisplayName`, `PortfolioItemTitle`, `CatalogServiceName`, `CatalogServiceSummaryText`, `NullablePublicBiography`, `NullablePortfolioCaption`, `PublicLinkLabel`, `PublicHttpsUrl`, `PublicImageFileName`, `NullablePublicAltText`, and `offeredUsageRights`) count Unicode code points to match JSON Schema Draft 2020-12. Implementations **MUST NOT** measure UTF-16 code units or UTF-8 bytes for these limits.

## Backend rollout delta

Backend database migrations and runtime handlers are outside issue #138 scope. Rollout for Module #73 requires these schema and transaction changes:

1. Add a `workspace_slug_aliases` table with a globally unique index covering all current and retired designer slugs.
2. Share `workspaces.public_display_name` as the single backing column for both `publicDisplayName` and `publicDesignerName`.
3. Add `workspaces.profile_published`, `workspaces.profile_revision`, `workspaces.biography`, `workspaces.public_location`, `workspaces.public_timezone`, `workspaces.avatar_media_id`, and `workspaces.public_links` columns.
4. Add `services.published` separate from `services.intake_open` and `services.archived_at`.
5. Add `profile_media` and `portfolio_items` tables scoped to `workspace_id`, plus Service sample attachment storage scoped to `service_id`.
6. Lock `workspaces` rows before `services` rows whenever a Designer Profile update cascades `publicDisplayName` changes to non-archived Services.
7. Keep `archived_at` updates isolated from triggers that increment `service_revision`.

## Schema bundling and standalone loader notes

1. **Single `Slug` definition.** `contracts/http/v2/openapi.yaml#/components/schemas/Slug` references [`schemas/public-storefront.schema.json#/$defs/Slug`](schemas/public-storefront.schema.json) directly, with no `description`. Both OpenAPI and the standalone schema share one `Slug` definition without renaming conflicts.
2. **Standalone Draft 2020-12 loader dual registration.** `public-storefront.schema.json` uses relative `$ref` paths (`../../../messaging/v2/schemas/common.schema.json` and `../../../service-authoring/v2/schemas/service-authoring.schema.json`) for local Redocly resolution. Those schemas and their transitive references in `service-authoring.schema.json` declare `$id` URIs without `/schemas/`. Standalone Draft 2020-12 validators **MUST** register `common.schema.json`, `analysis-result.schema.json`, `lexical-terms.schema.json`, and `service-authoring.schema.json` under both their declared `$id` and their `https://schemas.beresin.example/.../schemas/<file>` alias URI.

## Problem codes

Every error response uses RFC 9457 `Problem` with `Cache-Control: no-store`.

| Status | Code                            | Operations                                                                                                                              | Condition                                                                                                                                    |
| ------ | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | `invalid_request`               | Write and parameterized read operations                                                                                                 | Malformed JSON, empty or revision-only patch, unknown or read-only field, non-nullable `null`, or invalid path value.                        |
| `401`  | `unauthorized`                  | All `/workspace/*` operations                                                                                                           | Missing, invalid, expired, or revoked Account session.                                                                                       |
| `403`  | `forbidden`                     | All `/workspace/*` operations                                                                                                           | Cross-site request forgery check failed or caller lacks Workspace authority.                                                                 |
| `404`  | `not_found`                     | All nine operations                                                                                                                     | Record does not exist, belongs to a foreign Workspace, or is unpublished or archived on a public route.                                      |
| `409`  | `designer_slug_conflict`        | `updateWorkspaceProfile`                                                                                                                | Target `designerSlug` matches another Workspace's current slug or retired alias.                                                             |
| `409`  | `profile_revision_conflict`     | `updateWorkspaceProfile`                                                                                                                | `expectedProfileRevision` does not match the Workspace's current `profileRevision`.                                                          |
| `409`  | `service_revision_conflict`     | `updateWorkspaceServiceStorefront`                                                                                                      | `expectedServiceRevision` does not match the Service's current `serviceRevision`.                                                            |
| `409`  | `service_archived`              | `updateWorkspaceServiceStorefront`, `createWorkspaceServiceSampleUpload`                                                                | Target Service is archived.                                                                                                                  |
| `409`  | `revision_exhausted`            | `updateWorkspaceProfile`                                                                                                                | A required `profileRevision` or `serviceRevision` increment would exceed `9007199254740991`.                                                 |
| `422`  | `invalid_profile_configuration` | `updateWorkspaceProfile`                                                                                                                | Invalid link URL scheme, blank string, duplicate link or portfolio identifier, or string or array bound violation.                           |
| `422`  | `invalid_public_media`          | `updateWorkspaceProfile`, `createWorkspaceProfileMediaUpload`, `updateWorkspaceServiceStorefront`, `createWorkspaceServiceSampleUpload` | Unsupported content type, invalid file name, oversized upload, unverified upload, wrong scope or purpose, or duplicate media identifier.     |
| `422`  | `invalid_terms_document`        | `updateWorkspaceProfile`                                                                                                                | Updating `publicDisplayName` causes a non-archived Service's candidate resolved terms to fail terms validation or exceed 40,000 code points. |

## Verification commands

Run the public storefront conformance suite directly or run the full repository contract gate:

```sh
pnpm contracts:public-storefront
pnpm contracts:check
```
