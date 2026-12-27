# Issue tracker: GitHub

Track product work in GitHub Issues for `dipshit-labs/beresin`. Before the first write in a session, run `gh repo view --json nameWithOwner`. If the result names a different repository, stop and confirm the target. Use issues for requests and acceptance decisions. Use pull requests for reviewing changes.

## Product issues

| Issue  | What it records                                                                                                                                         |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Epic   | The product map, agreed scope, and priorities for its Modules.                                                                                          |
| Module | A standalone capability spec with acceptance criteria. Link it under its Epic. Keep one spec even when the capability spans multiple runtimes.          |
| Task   | One result under a Module that a fresh session can implement and verify. State the scope, acceptance criteria, verification, and the contracts it uses. |

Name Epics, Modules, and Tasks by the capability, outcome, or refactor they cover. Describe the agreed scope in the issue body. Use contract version identifiers only when they distinguish incompatible wire contracts.

Apply the [type, priority, and triage labels](triage-labels.md). Track blockers as issue dependencies, not labels. A Task is ready when its scope, contracts, and verification are clear enough for the next assignee to start without new decisions. Before claiming or starting a ready Task, check that it has no open blockers. A readiness label does not clear a blocker, and an unblocked Task is not necessarily ready.

Frontend owns design. The Team Lead approves major design references and defines canonical cross-track contracts before affected Tasks start. For a technical amendment, update the canonical schema, examples, and affected consumers. Notify each affected Task assignee with the reason, impact, required action, and a link to the updated contract. Proceed without waiting for signoff on the technical amendment. Send proposed product changes to the Team Lead for a product decision.

## Working with issues

- Find related work with `gh issue list --state open`. Read the issue and discussion with `gh issue view <n> --json number,title,body,state,labels,assignees,comments`.
- Create a Task with `gh issue create --title "..." --body-file <file> --label type:task --parent <module>`. Use `--label type:module --parent <epic>` for a Module and `--label type:epic` without a parent for an Epic. Link an existing child with `gh issue edit <parent> --add-sub-issue <child>`.
- Record a blocker with `gh issue edit <task> --add-blocked-by <blocker>`. List open blockers with `gh api repos/dipshit-labs/beresin/issues/<n>/dependencies/blocked_by --paginate --jq '.[] | select(.state == "open") | .number'`. Only a successful command with no output means no open blockers.
- Change triage with `gh issue edit <n> --add-label <new-label> --remove-label <old-label>`. Omit the remove flag when there is no previous triage label.

## Closing product issues

- **Task.** After the work PR merges into `dev` and the Task's acceptance criteria are met, comment on the Task with the merged PR link, the revision verified, and the results. Then close the Task. Leave it open if the PR completes only part of the Task.
- **Module.** Close the Module only after you verify and record acceptance of the integrated capability against its spec. Task closures alone do not establish Module acceptance.
- **Epic.** Close the Epic only after the team deploys and accepts its agreed scope. Record the final `dev` to `main` PR, deployment acceptance evidence, and any explicitly deferred scope. Module acceptance alone does not establish deployment acceptance.

Post the evidence or other closing reason with `gh issue comment <n> --body-file <file>`. After the comment succeeds, close completed work with `gh issue close <n> --reason completed`. Use `--reason "not planned"` when the team decides not to pursue an issue. Follow the [pull request rules](../../CONTRIBUTING.md#pull-requests) for issue references.

## Wayfinder

Use one `wayfinder:map` issue per exploration. Link its tickets as sub-issues and label each by type: `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, or `wayfinder:task`. Claim the first open, unassigned ticket in map order with no open blockers using `gh issue edit <n> --add-assignee @me`. When resolved, comment with the answer, close the ticket, and add the decision and ticket link to the map. Use the product issue hierarchy for work the team commits to deliver.
