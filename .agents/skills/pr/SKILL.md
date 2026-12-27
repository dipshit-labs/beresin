---
name: pr
description: Prepare, publish, or update a GitHub pull request for Beresin. Use for PR drafts, publication, and updates after changes.
---

# Pull requests

Read [Contributing](../../../CONTRIBUTING.md) and the [PR template](../../../.github/PULL_REQUEST_TEMPLATE.md). Explain the changed behavior and why. Match the amount of evidence to the change.

## Prepare

1. Inspect the working tree, commits, branch, and remotes. Find any existing PR for the source repository and branch. Confirm the intended base and head. A work PR targets `dev` from a work branch. The final `dev` to `main` PR uses the accepted `dev` as its head. Review the merge base diff against the base and identify the exact head revision the PR will show. For a copy-only update, use the published head. For a text draft that includes uncommitted work, label that scope separately.
2. Read the diff and trace the changed behavior to its callers. Flag unrelated commits or intended changes missing from the proposed head. Leave code and commit changes to implementation. Read any related issue and identify which acceptance criteria the PR addresses. An issue is not required.
3. Gather the results of focused checks for the proposed head. Record the revision, exact commands or manual steps, observed results, and gaps. Run relevant checks if authorized. For visible changes, follow [Visual evidence](references/visual-evidence.md).
4. Use a Conventional Commit title. Append the issue number only when applicable. Fill the PR template with the [body guidance](references/pr-body.md). For a request to draft text only, return the title, body, and any evidence gaps. Do not push, upload, post, or change PR status. Creating a draft on GitHub is publication.

## Publish when authorized

1. Confirm that the target and remote head still match what you reviewed. Push only the intended commits to the work branch. Never push directly to `dev` or `main` or rewrite shared history. For a description-only update or the final `dev` to `main` PR, use the published head without pushing.
2. Edit the existing PR with `gh pr edit <pr> --title "..." --body-file <file>` and preserve unrelated author text and settings. If there is no matching PR, use `gh pr create --base dev --head <work-branch> --title "..." --body-file <file>` for work. Use `--base main --head dev` for the final `dev` to `main` PR. Open a GitHub draft with `--draft` if requested or if a new PR is not ready for review. Report missing checks and evidence explicitly. Leave an existing PR's status unchanged unless the user authorizes a change.
3. Verify the published title, base, head revision, issue links, and rendered evidence. If publication or attachment fails, check what GitHub saved before retrying.

## Review

Check mergeability and `gh pr checks` for the current head. Identify pending, failing, absent, or inaccessible checks. Inspect available failure logs and report the specific failure and revision. After revisions, update the verification evidence and request another review on the same PR when authorized.

Follow the shared [review and merge rules](../../../CONTRIBUTING.md#review-and-merge). When authorized and ready, request review with `gh pr edit <pr> --add-reviewer <login>`. Report the PR URL, head revision, and any remaining checks, conflicts, or review work. Leave approval and merge to humans. After a merge, use the [issue closure rules](../../../docs/agents/issue-tracker.md#closing-product-issues) when authorized to update the tracker.

## Credit

Evidence by change type and disclosure of human review are adapted from Hugo Richard's [What my pull requests look like now](https://hugorcd.com/writing/what-my-pull-requests-look-like-now).
