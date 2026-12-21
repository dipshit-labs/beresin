# Issue tracker: GitHub

Specs and tickets live in GitHub Issues. Before the first write in a session, run `gh repo view --json nameWithOwner`. If the target is not `dipshit-labs/beresin`, stop and confirm the repository.

## Working with issues

- Find related work with `gh issue list --state open`. Read the issue and discussion with `gh issue view <n> --json number,title,body,labels,comments`.
- Publish a spec with `gh issue create --title "..." --body-file <file>`. For a ticket under a spec, add `--parent <spec-number>`. Link an existing ticket with `gh issue edit <spec> --add-sub-issue <ticket>`.
- Record blockers with `gh issue edit <ticket> --add-blocked-by <blocker>`. Check open blockers with `gh api repos/dipshit-labs/beresin/issues/<n> --jq .issue_dependencies_summary.blocked_by`. Zero means no open blockers.
- Update labels with `gh issue edit <n> --add-label <label>` or `--remove-label <label>`.
- Post the reason with `gh issue comment <n> --body-file <file>` before closing with `gh issue close <n>`.

**PRs as a request surface: no.**

## Wayfinder

Use one `wayfinder:map` issue per exploration. Link its tickets as sub-issues and label each by type: `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, or `wayfinder:task`. Claim the first open, unassigned ticket in map order with no open blockers using `gh issue edit <n> --add-assignee @me`. When resolved, comment with the answer, close the ticket, and add the decision and ticket link to the map.
