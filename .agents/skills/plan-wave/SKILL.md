---
name: plan-wave
description: "Plan the next parallel Tasks across a Beresin Epic and flag gaps before feature freeze."
disable-model-invocation: true
---

# Plan a dependency wave

Use `/plan-wave #70` with an Epic number or URL. An optional focus such as `Frontend only` limits recommendations, not the dependency check. Resolve a missing reference from context only if one Epic is unambiguous. Confirm `type:epic` before planning. Read the [issue tracker guide](../../../docs/agents/issue-tracker.md) and [priority and triage rules](../../../docs/agents/triage-labels.md).

Start read-only. Plan the next useful work, not the entire implementation backlog. Do not implement, close issues or change the agreed scope.

## Reconcile the Epic with dev

1. Read the Epic, decisions in its discussion and the full Module map. Follow native sub-issues through every page, including closed Modules and Tasks. Compare both lists. Flag missing specs, mismatched parents and dependencies that disagree with the map. Include Modules without Tasks. A failed or incomplete lookup means unknown, not empty.
2. Record the current remote `dev` SHA. For each Module, compare its acceptance criteria with Task discussions, open and merged PRs, the implementation at that revision, contracts, examples, approved designs and recorded verification. Cite the issue, PR or source for each finding. Separate work in review from work present on `dev`. Keep unverified behavior distinct from missing implementation.
3. Account for every Module. Identify uncovered criteria, existing work and the next action. If implementation appears complete but integrated evidence is missing, name the journey, verifier and checks still needed. Report acceptance only with recorded evidence. Closed Tasks alone prove neither integration nor acceptance.

## Select work across tracks

- Map active and queued work for Frontend, Backend and AI using current assignments, PRs and the Team Lead's instructions. Count a Team Lead who also owns AI as one person. Flag unknown availability. Prefer an existing suitable Task over a new one. Aim for one active result and at most two ready follow-ups per available engineer, not a quota.
- Trace native blockers, including prerequisites outside the Epic. Flag cycles and unknowns. Separate Task start blockers from Module integration inputs. For example, Frontend can design onboarding while Account access is incomplete. Implementing that design still needs the approved reference and applicable contracts. Never claim a Task is startable until its own inputs and open blockers are checked.
- Prioritize P0 outcomes and prerequisites that unblock parallel work. Put missing contract decisions, design references and verification ahead of dependent implementation. Show who can resolve each gap. Avoid concurrent ownership of the same change. Replan for a free track without waiting for unrelated engineers.
- Compare remaining dependency chains and integration work with the latest agreed feature freeze. Cite the date and identify the affected outcome, cause and next mitigation. If timing or capacity is unknown, say so rather than inventing estimates or dropping scope.

## Return one proposal

Lead with the Epic, `dev` revision and recommended next action per track. Summarize Module coverage compactly, grouping by status with issue references. Separate integrated acceptance candidates, missing inputs and freeze risks from the numbered proposal.

Apply the shared [Task planning rules](../../../docs/agents/issue-tracker.md#planning-tasks) across selected Modules. For each numbered result, identify the parent, criterion, owner, priority, existing Task or proposed new Task, readiness, actual blockers, acceptance evidence and outstanding decisions. Use proposal numbers for dependencies between unpublished Tasks. Explain what can start together and what must wait. If no new Task is justified, report the existing work or exact unblock action and stop.

Ask the Team Lead to approve the proposed splits, owners, dependencies and publication. A planning request alone authorizes no GitHub writes. Before publishing, recheck the affected issues, PRs, blockers and `dev` for changes. Reuse equivalent work. Return material changes for approval. Publish only approved new Tasks under the shared rules, with the agreed assignees and labels. Verify and return links, parents, assignments and native blockers. On a partial failure, report what succeeded and reconcile GitHub before resuming so a retry creates no duplicates.
