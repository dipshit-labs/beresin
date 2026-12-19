# Contributing to Beresin

## 1. Issues and ownership

Find or open an [issue](https://github.com/dipshit-labs/beresin/issues) before writing code. A bug or maintenance task can stand alone. For a new feature, start with [feature planning](#2-feature-planning).

1. Pick an open, unassigned `task` or `bug` with no open blockers. Check the latest comments, branches and pull requests for work already in progress. `ready-for-agent` means the work is fully specified. `ready-for-human` means it needs a person to do it.
2. Assign yourself and leave a short comment with your approach and branch. Check that nobody else claimed the same work before you start.
3. If you share a ticket, agree on who will verify the combined change. That person stays assigned. Each contributor comments once with their part.

> I'll handle retries on `fix/42-registration-retry`. I'll reuse the existing Registration and check that refreshing the page shows only one booking. The retry button is separate.

Resume on the same branch. If you hand off the work, leave the branch name and remaining steps on the issue.

## 2. Feature planning

The team lead adds a [Feature Brief](.github/ISSUE_TEMPLATE/feature-brief.md) under the [product specification](https://github.com/dipshit-labs/beresin/issues/16), orders the briefs by priority and assigns one owner per feature. The owner coordinates the spec, not necessarily all the coding.

If you own a `needs-spec` brief, agree on the scope, expected behavior and how to verify it. Update the same issue and replace `needs-spec` with `spec`. Create child tickets for independently testable changes and link their blockers.

Before relying on a shared contract, ask the affected people to comment on the spec. Include who owns each part, the first interaction to test together, a passing example and a failure case.

- Frontend and backend review the browser API.
- Backend and AI review agent operations and assessment inputs.
- All three review shared values and scheduling rules.
- Product checks visible outcomes with the affected engineers.

State what you agree to or what needs to change. Silence is not approval. Work that does not depend on the decision can continue.

## 3. Branches

Create a short-lived branch from the latest `main`. Include the implementation ticket number, for example `feature/27-inquiry-form`, `fix/42-registration-retry` or `chore/53-update-dependencies`. Never push directly to `main` or rewrite shared history.

## 4. Commits

Keep each commit focused on one logical change. Use [Conventional Commits](https://www.conventionalcommits.org/), for example `fix(api): prevent duplicate registration on retry`. Explain why in the body when the subject alone isn't enough. Keep unrelated formatting and refactors separate.

## 5. Development and testing

Run `just setup` to install workspace and Go dependencies. Run `just` to list the available commands in the [justfile](justfile).

- Start the services you need with `just dev-web`, `just dev-api` or `just dev-agent`.
- Run `just ts-check` for the TypeScript workspaces, `just api-check` for Go or `just contracts-lint` for the API contracts. `just check` runs all three.
- Add or update tests for changed behavior. For a bug, show that the same steps reproduce the failure before the fix and pass afterward.

## 6. Pull requests

Use a Conventional Commit title ending with the implementation ticket number, for example `fix(api): prevent duplicate registration on retry (#42)`.

Fill in the [pull request template](.github/PULL_REQUEST_TEMPLATE.md). Explain what changed and why, list the checks you ran and their results, and call out anything unverified. Include before and after screenshots for visible changes. Note any deployment prerequisites and disclose AI assistance if used.

Use `Closes #42` only when merging completes the ticket. Use `Refs #42` for partial work. If several pull requests share a ticket, the integration owner verifies the combined behavior against the acceptance criteria and posts the results before closing it.

## 7. Review and merge

Request review from an independent engineer and involve the [owners](.github/CODEOWNERS) of affected contracts. Frontend and backend independently review sensitive changes by the team lead.

Reviewers should distinguish required fixes from optional suggestions. Authors should answer each thread, explain disagreements and request another review after pushing changes to the same branch.

Only people can approve and merge pull requests. Use **Squash and merge** once the required reviews are in, applicable checks pass on the latest commit and all discussions are resolved.

## 8. Security and privacy

Keep credentials, private conversations and real client data out of the repository, issues, logs and screenshots. Use fictional examples. If you expose a secret, notify the maintainer privately and rotate it immediately.

## 9. Documentation

Update the [README](README.md) when setup or usage changes. Keep the [architecture](ARCHITECTURE.md), [glossary](GLOSSARY.md) and [contracts](contracts/) in sync with changes to system boundaries, domain terms and interfaces.
