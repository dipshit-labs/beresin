# Issue tracker: GitHub

Use [dipshit-labs/beresin](https://github.com/dipshit-labs/beresin) for team issues and pull requests. Check the repository and item type before writing. GitHub numbers issues and pull requests together. A fork can point to a different project.

## Working with the tracker

- Read the body and discussion, not just the title. For tickets, check the parent, labels, assignees and open dependencies. For pull requests, include inline review threads, the current changes and checks on the latest revision.
- For implementation work, follow the [claim procedure](../../.agents/skills/implement/references/claiming-work.md). Check both the assignment and the latest discussion before starting. A readiness label does not reserve the work.
- To publish an issue, look for an existing issue with the same scope first. Use GitHub's sub-issue relationship for hierarchy and its blocked-by relationship for prerequisites. A ticket can start when all its blockers are closed and the [contribution rules](../../CONTRIBUTING.md) are met.
- Verify each change on GitHub. If access is missing, give the contributor a draft and identify the exact action still needed. A missing connection does not mean there are no blockers or reviews.
- To close an issue, record the outcome and evidence first. Leave parent issues open until their own requirements are met.

**PRs as a request surface: no.** Feature requests start as issues.

## GitHub CLI examples

Use these examples when `gh` is available. The same actions can be taken through GitHub directly.

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --json number,title,state,body,labels,assignees,comments`.
- **Assign yourself**: `gh issue edit <number> --add-assignee @me` when the authenticated account is the contributor. Post the start comment on the same issue, then read it back.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (database id, as in **Blocking** below). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh issue create --blocked-by <n>,<n> ...` or `gh issue edit <child> --add-blocked-by <blocker>` (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric **database id** (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, _not_ the `#number` or `node_id`). Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Check open blockers**: `gh api --paginate repos/<owner>/<repo>/issues/<n>/dependencies/blocked_by --jq '.[] | select(.state == "open") | .html_url'`. When the request succeeds, any returned URL is an open blocker. Also check the body for fallback links.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: post the explanation with `gh issue comment <number> --body "..."`, then `gh issue close <number>`. On an already-closed issue, `gh issue close --comment` drops the comment and still exits 0.

In a fork, check the target with `gh repo view --json nameWithOwner` before publishing.

- **Read a PR**: `gh pr view <number>`, then `gh pr view <number> --comments` (off a TTY, `--comments` prints only the comments, not the body), and `gh pr diff <number>` for the diff.
- **Read review threads**: the PR conversation alone omits inline comments. Inspect the file discussions and whether each thread is resolved.

## Wayfinding operations

A Wayfinder map is a single issue with child issues for decisions. These are separate from implementation work.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. `gh issue create --label wayfinder:map`.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: use the same native issue dependencies as for implementation tickets.
- **Frontier query**: list the map's open sub-issues with no assignee and no open blocker, in map order; the first wins. `gh api --paginate repos/{owner}/{repo}/issues/<map>/sub_issues --jq '.[] | select(.state == "open" and (.assignees | length) == 0 and .issue_dependencies_summary.blocked_by == 0) | "#\(.number) \(.title)"'`. Without sub-issues, read the children from the map's task list instead, and drop any with an assignee or an open issue in its `Blocked by` line.
- **Claim**: assign the ticket to the developer driving the map before working on it. For your own account, use `gh issue edit <n> --add-assignee @me`.
- **Resolve**: post the decision as a comment, close the ticket and add a one-line gist linked by title under the map's `## Decisions so far`.
