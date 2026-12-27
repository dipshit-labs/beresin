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

## Planning Tasks

Invoke `/plan-wave` (for example, `/plan-wave #70`) to select work across an Epic. Invoke `/to-tickets` to plan Tasks for a single Module. Both skills follow the rules below and use the commands in [Working with issues](#working-with-issues).

### Slicing

1. Confirm that all in-scope Modules are planned under the Epic, with clear boundaries and dependencies, before detailing Tasks. Reconcile observed gaps with the repo and existing issues.
2. Keep future work at the Module or wave level until its assumptions can be verified. Draft detailed Tasks only for the next wave supported by current evidence, or for a later wave whose prerequisites have resolved.
3. Slice a narrow, complete result through the layers it needs. An assignee in a fresh session must be able to read the Task and its links, implement it, and verify the result without guessing.
4. Add a blocker only when it gates the result or the start of work, not because two Tasks share a code area. Schedule a justified preparatory change first if it has its own verifiable result.
5. Put lead-owned canonical cross-track contract work before dependent consumers. Link the agreed schema and examples when they exist. When a contract or major UI reference is missing, plan the prerequisite work and leave dependent implementation unready.
6. Frontend owns Design Tasks. A Design Task may explore alternatives and deliver an inspectable reference for Team Lead approval, with no production implementation. A major UI implementation Task needs explicit Team Lead approval of the linked reference revision before it starts.

### Wide refactors

Keep a refactor in one Task when it can land and be verified together. If a mechanical cross-codebase change cannot land in one verifiable slice, split it into expand, migrate, and remove Tasks:

- Expand without breaking existing callers.
- Make each migration batch depend on the expansion.
- Remove the old form only after every migration completes.
- Where batches must share an integration branch, add a final integration Task that depends on all of them and holds the combined verification.

The work still integrates into `dev`.

### Task issue body

- **Parent Module.** Link the Module, the acceptance criterion this Task supports, and any existing decision references.
- **Result and non-goals.** State one demonstrable behavior or one inspectable artifact. Name the boundary that keeps this Task distinct from sibling Tasks.
- **Inputs.** Link the applicable canonical contract, design reference, and repo guidance. Point new Design Tasks to the user-invoked `/design-task` skill with the Task issue reference, such as `/design-task #93`, and UI implementation Tasks to `/implement`. Name any other skill only if it exists in the current skill catalog and its description matches. Do not invent a skill, contract, or snapshot of a future interface. Record a missing input as a decision or dependency.
- **Acceptance and evidence.** Write a checklist of observable pass conditions and how to verify each one. Name any agreed test seam. For a Design Task, name the required artifact, states, and review evidence. For example, "The reference shows the empty, pending, and error states and records the decision for each; attach the reference and review outcome."
- **Blockers.** Record actual gating issues as native blocker links. Record unresolved readiness conditions separately.

Use a sourced contract example or short prototype excerpt when it clarifies acceptance, and link the source. Avoid production snippets and prescriptive file lists.

### Approval and publication

1. **Proposal and approval.** Show the wave as a numbered proposal. For each Task, name the result, blockers, acceptance evidence, and any decision still needed. Ask the user to confirm the size, splits, and blocking edges before publishing. Reuse any approval that already covers this breakdown.
2. **Publication.** Publish one `type:task` issue per approved result as a sub-issue of its Module, in dependency order. Record native GitHub blocker links for issues that must complete first.
3. **Readiness and follow-up.** Assess readiness separately under [Product issues](#product-issues). Zero open blockers does not settle product, contract, design, or evidence gaps. Leave parent scope and closure unchanged. Replan the next wave using what completed work actually proved.

## Closing product issues

- **Task.** After the work PR merges into `dev` and the Task's acceptance criteria are met, comment on the Task with the merged PR link, the revision verified, and the results. Then close the Task. Leave it open if the PR completes only part of the Task.
- **Module.** Close the Module only after you verify and record acceptance of the integrated capability against its spec. Task closures alone do not establish Module acceptance.
- **Epic.** Close the Epic only after the team deploys and accepts its agreed scope. Record the final `dev` to `main` PR, deployment acceptance evidence, and any explicitly deferred scope. Module acceptance alone does not establish deployment acceptance.

Post the evidence or other closing reason with `gh issue comment <n> --body-file <file>`. After the comment succeeds, close completed work with `gh issue close <n> --reason completed`. Use `--reason "not planned"` when the team decides not to pursue an issue. Follow the [pull request rules](../../CONTRIBUTING.md#pull-requests) for issue references.

## Wayfinder

Use one `wayfinder:map` issue per exploration. Link its tickets as sub-issues and label each by type: `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, or `wayfinder:task`. Claim the first open, unassigned ticket in map order with no open blockers using `gh issue edit <n> --add-assignee @me`. When resolved, comment with the answer, close the ticket, and add the decision and ticket link to the map. Use the product issue hierarchy for work the team commits to deliver.
