# Contributing to Beresin

## Branches

Create a short-lived branch from the latest `main`. Use a lowercase description with hyphens. Include the issue number when there is one, for example `feature/27-contact-form`, `fix/42-duplicate-submit` or `chore/update-dependencies`.

Push to your branch, not directly to `main`. Never rewrite shared history.

## Commits

Keep each commit focused on one logical change. Use [Conventional Commits](https://www.conventionalcommits.org/), for example `fix(web): prevent duplicate form submissions`. Explain why in the body if the subject alone is unclear. Keep unrelated formatting and refactors separate.

## Pull requests

Open a pull request against `main`. Use a Conventional Commit title and append the issue number when applicable, for example `fix(web): prevent duplicate form submissions (#42)`.

- Explain what changed and why.
- List the checks you ran, their results and anything you could not verify.
- Include before and after screenshots for visible changes.
- Use `Closes #42` if merging completes the issue. Use `Refs #42` for partial work.

## Review and merge

Ask someone else to review your changes. See the [coding standards](CODING_STANDARDS.md) for what reviewers check. Reviewers should distinguish required fixes from optional suggestions. Push revisions to the same branch and request another review when ready.

Use **Squash and merge** after approval, once checks pass on the latest commit and all discussions are resolved.

## Privacy

Keep credentials, private conversations and real client data out of commits, issues, pull requests and screenshots. Use fictional examples.
