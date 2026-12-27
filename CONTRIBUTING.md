# Contributing to Beresin

## Branches

Create a short-lived work branch from the latest `dev`. Use a lowercase description with hyphens. Include the issue number when there is one, for example `feature/27-contact-form`, `fix/42-duplicate-submit` or `chore/update-dependencies`.

Push to your work branch. Update `dev` and `main` through pull requests. Never rewrite shared history.

## Commits

Keep each commit focused on one logical change. Use [Conventional Commits](https://www.conventionalcommits.org/), for example `fix(web): prevent duplicate form submissions`. Explain why in the body if the subject alone is unclear. Keep unrelated formatting and refactors separate.

## Pull requests

Open work PRs against `dev`. The final `dev` to `main` PR uses the accepted `dev` as its head and `main` as its base. Use a Conventional Commit title and append the issue number when applicable, for example `fix(web): prevent duplicate form submissions (#42)`.

- Explain what changed and why.
- List the checks you ran, their results and anything you could not verify.
- Include before and after screenshots for visible changes.
- Use `Refs #42` for related issues, including when a work PR completes a Task. Use `Refs` in the final `dev` to `main` PR as well. Follow the [issue closure rules](docs/agents/issue-tracker.md#closing-product-issues) instead of closing issues through PR keywords.

Use the [PR template](.github/PULL_REQUEST_TEMPLATE.md) for verification, intent, and AI disclosure.

## Review and merge

Ask an independent human reviewer to review the PR. See the [coding standards](CODING_STANDARDS.md) for what reviewers check. Reviewers should distinguish required fixes from optional suggestions. Push revisions to the same branch and request another review when ready. An agent review, a review request, and silence do not count as human approval.

A human merges after approval, once checks pass on the latest commit and all discussions are resolved. Use **Squash and merge** for work PRs. Use a merge commit for the final `dev` to `main` PR so `main` records the accepted `dev` history.

## Privacy

Keep credentials, private conversations and real client data out of commits, issues, pull requests and screenshots. Use fictional examples.
