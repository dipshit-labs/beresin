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
2. Record the current remote `dev` SHA. Reconcile approved decisions: compare the latest user directions against Module records, ADRs, canonical contracts, comments and the repository at that revision. Distinguish drafts or proposals from approved decisions, and cite each conflict with its source. Use durable repo and issue records plus current user directions; do not require `.cache` or prior chat logs.
3. For each Module, compare its acceptance criteria with Task discussions, open and merged PRs, the implementation at `dev`, contracts, examples, approved designs and recorded verification. Cite the issue, PR or source for each finding. Separate work in review from work present on `dev`. Keep unverified behavior distinct from missing implementation.
4. Account for every Module. Surface only real gaps that block scope, contracts, ownership or verification. Identify uncovered criteria, existing work and the next action. If implementation appears complete but integrated evidence is missing, name the journey, verifier and checks still needed. Report acceptance only with recorded evidence. Closed Tasks alone prove neither integration nor acceptance.

## Select work across tracks

- Map Frontend, Backend and AI work by person. Use the latest Team Lead assignment and flag mismatches with GitHub. A PR author is not the Task assignee. Do not schedule work on a closed PR. Count a Team Lead who also owns AI as one person. Flag unknown availability. Prefer existing Tasks. Recommend one active result per available engineer and at most two queued follow-ups, not a quota.
  - **Capacity order:** Same engineer, independent results. Show the queue order only. Never add a GitHub blocker for scheduling.
  - **Dependency:** Name the specific output one Task needs from the other before it can start. Without that output requirement, omit the edge.
- Trace native blockers, including prerequisites outside the Epic. Flag cycles and unknowns. Separate Task start blockers from Module integration inputs. For example, Frontend can design onboarding while Account access is incomplete. Implementing that design still needs the approved reference and applicable contracts. Never claim a Task is startable until its own inputs and open blockers are checked.
- Prioritize P0 outcomes and prerequisites that unblock parallel work. Put missing contract decisions, design references and verification ahead of dependent implementation. Show who can resolve each gap. Avoid concurrent ownership of the same change. Replan for a free track without waiting for unrelated engineers.
- Reuse settled decisions. A conflicting draft cannot reopen an approved policy. Recommend safe defaults for unresolved technical details and include them in the wave approval. Ask the Team Lead explicitly about unresolved product, trust or ownership choices.
- Classify the work, not the assignee. After inputs are approved, contract, spec or runbook work an agent can execute is `ready-for-agent` even with a human owner or reviewer. Use `ready-for-human` for work requiring human execution or creative judgment. An unresolved prerequisite is not a reason to label a dependent Task ready for a human.
- Compare remaining dependency chains and integration work with the latest agreed feature freeze. Cite the date and identify the affected outcome, cause and next mitigation. If timing or capacity is unknown, say so rather than inventing estimates or dropping scope.

## Return one proposal

Lead with the Epic, `dev` revision and recommended next action per track. Summarize Module coverage compactly, grouping by status with issue references. Separate integrated acceptance candidates, decision conflicts, real missing inputs and freeze risks from the numbered proposal.

Apply the shared [Task planning rules](../../../docs/agents/issue-tracker.md#planning-tasks) across selected Modules. Include recommended safe technical defaults and deferred product, trust or ownership decisions alongside the numbered proposal. For each numbered result, identify the parent, criterion, owner, priority, existing Task or proposed new Task, before-approval and after-approval readiness with its triage label, actual blockers, acceptance evidence and outstanding decisions. Use proposal numbers for dependencies between unpublished Tasks. Explain what can start together and what must wait. If no new Task is justified, report the existing work or exact unblock action and stop.

Ask the Team Lead to approve the proposed splits, owners, dependencies, technical defaults, decision dispositions and publication. A planning request alone authorizes no GitHub writes or durable decision updates.

## Publish after approval

Before publishing, recheck affected issues, assignments, blockers, `dev` and PR status. Distinguish closed without merge from merged into `dev`. Reuse equivalent work. Return material changes for approval.

Record approved decisions in the relevant Module or canonical contract before or alongside publication. Use the glossary only for domain terms and ADRs only for lasting architectural tradeoffs. Link Tasks to their decision sources. Publish only approved new Tasks under the shared rules. Verify and return links, parents, assignments, labels, decision links and native blockers. On partial failure, report what succeeded and reconcile GitHub before resuming so a retry creates no duplicates.
