---
name: pr
description: Prepare, open or update a GitHub pull request with a ticket-linked Conventional Commits title, an evidence-based body and before/after screenshots for UI changes. Use for requests to draft a description, publish a branch for review or refresh a PR after changes.
---

# Create or update a pull request

Open a PR that a reviewer can understand from the body alone. Explain the changed behavior and why, not the list of changed files. Keep the body proportional to the change: a one-line fix gets a few sentences, a cross-module feature gets tables and diagrams.

Distinguish drafting text from publishing. For a draft, use the available diff, notes and evidence. Report gaps without pushing, uploading, posting, or changing PR status. Creating a draft on GitHub is a write and needs publication authorization.

## Workflow

1. Inspect `git status`, the current branch, remotes and default branch. Find the project's contribution rules and PR template. Read the implementation ticket, discussion and relevant parent spec. Confirm which acceptance criteria belong to this PR.
2. Find any open PR for the source repository and branch. Confirm its target before pushing. Compute the merge base against the target branch and record the exact `base...head` range the PR publishes. For a stacked branch, target its unmerged parent and describe only this PR's changes.
3. Read the full diff. Separate runtime code from generated files, lockfiles, and snapshots. Trace changed code to its entry points, callers, and external boundaries so architecture claims are backed by file paths or symbols.
4. Classify the PR (feature, fix, refactor, chore, docs) and decide which optional body sections earn their place. See [pr-body](references/pr-body.md).
5. Run the checks that match the changed surfaces (focused tests, typecheck, lint). Record the exact commands and results.
6. If the diff changes user-visible UI, capture before/after evidence. See [visual-evidence](references/visual-evidence.md).
7. Review the commit history for atomic Conventional Commits. See [Commits](#commits). If the ticket is missing, the branch contains unrelated commits or intended work is not committed, return a draft and explain the mismatch.
8. Write the [title](#title) and [body](#body). For publication, save the body to a temporary file. For a description-only update, use the published head without pushing. Otherwise verify the target and remote head are unchanged before pushing the reviewed commits to the source branch. Never force-push or push directly to the target.
9. Reuse the matching PR with `gh pr edit <number>`, updating only requested fields and preserving unrelated author text and discussion. If none exists and creation is authorized, use `gh pr create --base ... --head ... --title ... --body-file ...`. Add `--attach` for each capture when supported. Use `--draft` for new PRs with missing evidence or outstanding checks.
10. Open the PR and verify the title, base, head, links, rendered tables, diagrams and images. If an upload fails, check for a published PR and successful attachments before retrying. See [After publication](#after-publication).

## Commits

Each commit does one logical thing and uses a Conventional Commits message. A reviewer should be able to read `git log --oneline` as the story of the change and review commit by commit.

```text
# Good: each commit is self-contained
feat(api): add task creation endpoint with validation
feat(ui): add task creation form component
feat(ui): connect form to api and add loading state
test(tasks): cover task creation (unit + integration)

# Bad: everything mixed together
feat: add task feature, fix sidebar, update deps, refactor utils
```

- Keep unrelated fixes, dependency bumps, and drive-by refactors out of the branch; open separate PRs for them.
- Leave commits and code changes to implementation. Flag mixed changes rather than rewriting history during publication. Use follow-up commits for work already under review.

## Title

Use Conventional Commits, matching how the repo already writes commit messages. Append the implementation ticket number, not the parent spec or PR number:

```text
feat(api): add retry to upload client (#123)
fix(web): avoid double submit on enter (#124)
refactor: extract diff parsing from cli (#125)
chore(deps): update vite to v8 (#126)
docs: clarify worktree setup (#127)
```

- Lowercase, imperative, no trailing period, under ~70 characters.
- Scope is the package, module, or feature name the repo already uses. Omit it when the change is repo-wide.
- Squash-merge repos turn the title into the commit message; write it as the commit you want in history.

## Body

Required in every PR:

- `## Summary`: the problem or capability first, then what changed and why this approach. Mention if the PR is stacked and on what.
- Linked issues: one per line. Use `- Closes #123` only if merging into the default branch completes the ticket. Use `- Refs #123` for partial or stacked work, parent specs and tickets awaiting integrated verification.
- `## Intent and AI assistance`: paraphrase the request and constraints. State the model and tool if known, what the human and agent contributed, and whether a human reviewed the diff. See [pr-body](references/pr-body.md).
- `## Verification`: exact commands run and their results, plus anything left unverified. Show proof matched to the change type (bug: same input before and after; perf: same workload measured both sides; CLI: real output). See [Evidence by change type](references/pr-body.md#evidence-by-change-type).

Optional, only when it helps the reviewer:

- `## Change map`: table of module, before, after, reason. Use for changes across several modules or ownership boundaries. Never a raw file list.
- `## Architecture and behavior`: a Mermaid flow, sequence, or state diagram when ordering, async work, or state transitions changed. For a fix, pair a `Before` and `After` diagram at the same abstraction level.
- `## Boundaries and risks`: table of invariant, failure mode, protection, evidence. Use when there are real failure modes, migrations, or external effects.
- `## Visual changes`: before/after image table for UI changes.
- `## Rollout and follow-up`: migrations, feature flags, known gaps. State whether a gap blocks merge.

If the repo has a PR template, keep its headings and fill them; add sections above only where the template leaves room.

## Rules

- Say what is verified, what is assumed, and what is not verified. Do not write "safe", "fixed", or "backward compatible" without pointing at the evidence.
- Green CI proves only the checks CI runs. Focused tests prove only the behavior they cover.
- Do not describe inherited changes from a parent branch as this PR's changes.
- Use plain hyphens; never em dashes (U+2014) or en dashes (U+2013).
- No filler ("This PR aims to...", "comprehensive", "robust"). Start sentences with the fact.
- Do not paste tokens, secrets, user records, or full payloads into the body.
- Keep screenshots and PR-only artifacts out of commits. Follow the [attachment instructions](references/visual-evidence.md) for native uploads and the bundled fallback.
- A description conveys belief, not proof. Show the change working instead of only saying it works.
- "Before" is what is live (base branch or production), never a faked revert. Check every capture; agents can screenshot the wrong page. Use demo or sanitized data only.
- Security fixes: keep the description short and delay exploit details until release.
- Never claim a human signoff based on an agent review, a request for review or silence.

## After publication

1. **Conflicts.** Check the base, head commit, `mergeable` and `mergeStateStatus` with `gh pr view`. Report conflicts without changing the branch.
2. **CI.** Use `gh pr checks <number>` and match the results to the current head. For an Actions run, confirm the head revision before using `gh run watch <run-id> --exit-status`. Report pending, failed, absent or inaccessible checks accurately.
3. **Failures and feedback.** Read failing logs with `gh run view <run-id> --log-failed` when available. Give the contributor the PR, revision and specific failure or review comment. Leave fixes, replies and re-review to the implementation workflow on the same branch. Update verification evidence after follow-up commits.
4. **Human review.** Request initial review only when authorized, required checks pass, evidence is complete and no known conflict remains. Choose an independent engineer and include affected contract owners. Report the PR URL, checked revision, readiness and outstanding actions. Leave approval and merge to humans.

## Credits

Evidence-by-type, honesty rules, and review-status disclosure are adapted from Hugo Richard's [What my pull requests look like now](https://hugorcd.com/writing/what-my-pull-requests-look-like-now).
