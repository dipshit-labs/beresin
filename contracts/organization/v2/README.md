# Workspace Organization v2 contract

This contract specifies owner-only Commission search, File Gallery, read-only version navigation, Internal Notes with explicit Agent selection scope, and Workspace Agent preferences for GitHub issue [#202](https://github.com/dipshit-labs/beresin/issues/202) under Module [#90](https://github.com/dipshit-labs/beresin/issues/90).

## Scope and proof boundary

[`schemas/organization.schema.json`](schemas/organization.schema.json) defines strict JSON Schema Draft 2020-12 wire shapes reusing [`contracts/messaging/v2/schemas/common.schema.json`](../../messaging/v2/schemas/common.schema.json) and [`contracts/messaging/v2/schemas/analysis-result.schema.json`](../../messaging/v2/schemas/analysis-result.schema.json). [`conformance-cases.json`](conformance-cases.json) holds fictional accepted and rejected examples. [`contract.test.mjs`](contract.test.mjs) checks schema validity, cross-contract alignment with `messaging/v2` and bundled `http/v2` `Problem`, and static invariant checks.

Separate proof layers:

- **Schema checks (proven here).** Field shapes, strict `additionalProperties: false`, enum allowlists, `VersionedSourceRef` compatibility, `Problem` compatibility, and declarative filter or state rules.
- **Authorization checks (not proven here).** Session cookie verification, CSRF checks, Workspace ownership, cross-Workspace non-disclosure, and file claim checks must be verified in Go integration tests.
- **Concurrency checks (not proven here).** `expectedRevision` optimistic locking, atomic selection revocation on note edit or delete, and PostgreSQL locks must be verified in Go tests.
- **Live behavior (not proven here).** Storage URL signing, Worker Bearer calls, Mastra `RequestContext` enforcement, and browser flows are out of scope for this contract PR.

## Operations

All `/api/v2/workspace/*` routes require `accountSession` bound to a Workspace owner. All writes require CSRF and same-origin protection. Every response across public and internal routes **MUST** include `Cache-Control: no-store`. Internal `401` responses **MUST** also include `WWW-Authenticate: Bearer`.

| Method   | Path                                                                                            | Operation ID                      | Security         | Request / Response                                                    | Success |
| -------- | ----------------------------------------------------------------------------------------------- | --------------------------------- | ---------------- | --------------------------------------------------------------------- | ------- |
| `POST`   | `/api/v2/workspace/commissions/search`                                                          | `searchWorkspaceCommissions`      | `accountSession` | `CommissionSearchRequest` -> `CommissionSearchResponse`               | `200`   |
| `POST`   | `/api/v2/workspace/gallery/query`                                                               | `queryWorkspaceGallery`           | `accountSession` | `GalleryQueryRequest` -> `GalleryListResponse`                        | `200`   |
| `GET`    | `/api/v2/workspace/commissions/{commissionId}/gallery/{fileId}/download`                        | `downloadWorkspaceGalleryFile`    | `accountSession` | Path params -> `GalleryFileDownloadResponse`                          | `200`   |
| `GET`    | `/api/v2/workspace/commissions/{commissionId}/versions/{kind}/{versionNumber}`                  | `readCommissionVersionNavigation` | `accountSession` | Path params + optional `compareTo` -> `VersionNavigationResponse`     | `200`   |
| `GET`    | `/api/v2/workspace/commissions/{commissionId}/internal-notes`                                   | `listCommissionInternalNotes`     | `accountSession` | Optional `includeArchived` -> `InternalNoteListResponse`              | `200`   |
| `POST`   | `/api/v2/workspace/commissions/{commissionId}/internal-notes`                                   | `createCommissionInternalNote`    | `accountSession` | `InternalNoteCreateRequest` -> `InternalNote`                         | `201`   |
| `GET`    | `/api/v2/workspace/commissions/{commissionId}/internal-notes/{noteId}`                          | `getCommissionInternalNote`       | `accountSession` | Path params -> `InternalNote`                                         | `200`   |
| `PATCH`  | `/api/v2/workspace/commissions/{commissionId}/internal-notes/{noteId}`                          | `updateCommissionInternalNote`    | `accountSession` | `InternalNotePatchRequest` -> `InternalNote`                          | `200`   |
| `DELETE` | `/api/v2/workspace/commissions/{commissionId}/internal-notes/{noteId}`                          | `deleteCommissionInternalNote`    | `accountSession` | Query `expectedRevision` -> empty body                                | `204`   |
| `POST`   | `/api/v2/workspace/commissions/{commissionId}/internal-notes/{noteId}/selections`               | `selectInternalNoteForAgent`      | `accountSession` | `InternalNoteSelectionCreateRequest` -> `InternalNoteSelection`       | `201`   |
| `DELETE` | `/api/v2/workspace/commissions/{commissionId}/internal-notes/{noteId}/selections/{selectionId}` | `revokeInternalNoteSelection`     | `accountSession` | Path params -> empty body                                             | `204`   |
| `GET`    | `/api/v2/workspace/settings/agent-preferences`                                                  | `listWorkspaceAgentPreferences`   | `accountSession` | None -> `WorkspaceAgentPreferenceListResponse`                        | `200`   |
| `POST`   | `/api/v2/workspace/settings/agent-preferences`                                                  | `createWorkspaceAgentPreference`  | `accountSession` | `WorkspaceAgentPreferenceCreateRequest` -> `WorkspaceAgentPreference` | `201`   |
| `GET`    | `/api/v2/workspace/settings/agent-preferences/{preferenceId}`                                   | `getWorkspaceAgentPreference`     | `accountSession` | Path params -> `WorkspaceAgentPreference`                             | `200`   |
| `PATCH`  | `/api/v2/workspace/settings/agent-preferences/{preferenceId}`                                   | `updateWorkspaceAgentPreference`  | `accountSession` | `WorkspaceAgentPreferencePatchRequest` -> `WorkspaceAgentPreference`  | `200`   |
| `DELETE` | `/api/v2/workspace/settings/agent-preferences/{preferenceId}`                                   | `deleteWorkspaceAgentPreference`  | `accountSession` | Query `expectedRevision` -> empty body                                | `204`   |
| `POST`   | `/internal/v2/analysis-runs/internal-notes` (proposed)                                          | `readSelectedInternalNoteSource`  | `workerBearer`   | `InternalNoteSourceReadRequest` -> `InternalNoteSourceReadResponse`   | `200`   |

## Settled invariants

1. **Private search and empty state.** Search covers only the caller's Workspace, including past `Completed` and `Closed` Commissions (`isHistorical: true`). `outcome: "no_matches"` with `totalCount: 0` is distinct from load failure (`Problem`). Search results and counts never expose another Workspace, unrelated Clients, or Internal Note text or counts.
2. **Incompatible filters.** `statuses` excluding `Agreed`/`Completed` cannot combine with `projectStatuses`. `projectStatuses` containing `Completed` requires `statuses` to allow `Completed`. `hasActiveProject: true` conflicts with `statuses` excluding `Agreed` or `projectStatuses` restricted to `Completed`. `includeHistorical: false` conflicts with `statuses` restricted to `Completed`/`Closed`. `submittedFrom > submittedTo` returns `422 incompatible_filter_combination`.
3. **File Gallery authorization and origin.** Only claimed, verified, private files (`status = "Claimed"`, `isPublic = false`) tied to the caller's Commissions appear. Unclaimed uploads, public media, storage keys, bucket names, and claim tokens are forbidden. Each item keeps its `origin` (`Brief`, `WorkVersion`, or `FinalDelivery`) and links to the exact source version. When a newer version exists, `isCurrentVersion` is `false` and `materialState` is `"historical"`. Download checks re-run owner and Commission binding on every request.
4. **Read-only version navigation.** Opening an earlier `ProposalVersion` or `WorkVersion` sets `mode: "read_only"` and all four `sideEffects` flags to `false`. It never restores a version, moves comments or Point Annotations, or alters terms. Diff computation delegates to M09 #79 (`proposal_comparison_m09`) and M14 #82 (`work_version_comparison_m14`). `agreementBoundary` keeps the original Agreement distinct from current Project terms and lists accepted Change Offer IDs.
5. **Internal Note isolation and lifecycle.** Notes belong strictly to one Workspace and Commission. `isolation` flags lock notes out of search, Client views, Activity Timeline, and automatic Agent preloading. Reading, editing, and searching notes require no AI inference. Writes require `expectedRevision`. Deletion revokes active selections immediately and causes later owner reads to return `404 not_found`.
6. **Explicit selection scope.** A note reaches the Agent only via an active `InternalNoteSelection` bound to the exact `{ kind: "InternalNote", id, revision }` `VersionedSourceRef`, `workspaceId`, `commissionId`, and `intendedUse` (`analysis_run` with `targetRunId`, or `contextual_conversation` with `targetConversationId`). Selection grants `canPassToAgent: true` only; `canSendToClient`, `canConvertToClientFact`, `autoCarryToOtherCommissions`, and `autoUpgradeRevision` are locked to `false`. Deselected, revoked, deleted, cross-Commission, cross-Workspace, or stale-revision reads return uniform `403 internal_note_access_denied` on the internal worker endpoint.
7. **Workspace Agent preferences.** Persistence requires `originAction: "explicit_settings_save"` via Settings. Implicit sources (`draft_edit`, `brief_inference`, `conversation_history`, `internal_note`, `correction`) cannot create or update saved preferences. Authority flags (`grantsSourceAccess`, `canSendToClient`, `canModifyTerms`, `overridesSelectionScope`) are locked to `false`. Deleting a preference removes it immediately so subsequent `GET` returns `404 not_found` and future runs do not include it.
8. **Revocation on later access.** Revoked sessions fail subsequent requests with `401 unauthorized`. Revoked note selections fail subsequent worker reads with `403 internal_note_access_denied`. Removed preferences fail subsequent owner reads with `404 not_found`.

## Errors

All errors use RFC 9457 `Problem` (`application/problem+json`) with `Cache-Control: no-store`.

| Status | Code                              | Condition                                                                                       |
| ------ | --------------------------------- | ----------------------------------------------------------------------------------------------- |
| `400`  | `invalid_request`                 | Malformed JSON, unknown or read-only field, disallowed search field, or invalid path parameter. |
| `401`  | `unauthorized`                    | Missing, invalid, expired, or revoked `accountSession`.                                         |
| `401`  | `worker_authentication_required`  | Missing, malformed, or revoked internal Bearer credential (`WWW-Authenticate: Bearer`).         |
| `403`  | `forbidden`                       | CSRF failure or authenticated non-owner (for example, Client-only Account) on `/workspace/*`.   |
| `403`  | `internal_note_access_denied`     | Non-disclosing denial for unselected, revoked, deleted, stale-revision, or out-of-scope note.   |
| `404`  | `not_found`                       | Missing, deleted, removed, mismatched-Commission, or foreign Workspace resource or file.        |
| `409`  | `note_revision_conflict`          | `expectedRevision` does not match the current Internal Note `revision`.                         |
| `409`  | `preference_revision_conflict`    | `expectedRevision` does not match the current preference `revision`.                            |
| `409`  | `stale_run_input`                 | Internal worker call targets a superseded, cancelled, completed, or invalidated Analysis Run.   |
| `422`  | `incompatible_filter_combination` | Conflicting search filters or `submittedFrom > submittedTo`.                                    |
| `422`  | `invalid_selection_scope`         | Selection targets an archived or deleted note, mismatched revision, or invalid target ID.       |
| `422`  | `invalid_preference`              | Disallowed origin action, unsupported category, or bound violation.                             |

## Proposed choices requiring Lead approval

The items below are proposals, not settled product or trust decisions:

1. **`briefSummary` in `AllowedSearchField`.** `clientName` and `serviceTitle` match existing Inbox search. Including `briefSummary` requires Lead sign-off on indexing and privacy scope.
2. **Foreign `serviceId` filter response.** Proposal: return `200 no_matches` with `totalCount: 0` instead of `404` so callers cannot probe foreign Service IDs.
3. **Pagination bounds.** Proposal: default `limit` of `25`, maximum `100`, and opaque `cursor` tokens.
4. **Selection lifetime and `expiresAt`.** Proposal: `analysis_run` selections bind to one run; `contextual_conversation` selections persist until explicitly deselected, edited, deleted, or past optional `expiresAt`.
5. **Note edit invalidation.** Proposal: updating a note increments `revision` and leaves prior selections pinned to the older revision so edited text is never exposed without re-selection.
6. **Deleted note storage retention.** Proposal: purge note body and retain only a non-readable tombstone internally to audit revocation timing; owner `GET` returns `404 not_found` and worker reads return `403 internal_note_access_denied`.
7. **Gallery download URL lifetime.** Proposal: 60-second signed HTTPS URL returned only by `downloadWorkspaceGalleryFile` after live owner authorization, never embedded in `queryWorkspaceGallery`.
8. **Preference categories and length caps.** Proposal: allowlist `tone`, `language`, `response_format`, `checklist_default`, and `custom_instruction` with `label` max 120 chars and `instruction` max 2000 chars.
9. **Preference pinning in `RunInput`.** Proposal: decide whether M13 #84 adds `preferenceRefs` to `messaging/v2` `RunInput` or whether Go resolves active Settings preferences at run start. This contract does not modify `RunInput`.
10. **Internal worker endpoint path.** Proposal: mount `readSelectedInternalNoteSource` at `POST /internal/v2/analysis-runs/internal-notes` inside `contracts/http/internal/v2/openapi.yaml` under ADR 0006.

## Verification

```sh
node --test contracts/organization/v2/contract.test.mjs
pnpm exec oxfmt --check contracts/organization/v2
pnpm exec oxlint --deny-warnings contracts/organization/v2
```
