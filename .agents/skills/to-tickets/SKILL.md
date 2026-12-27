---
name: to-tickets
description: "Plan and publish the next dependency wave of Beresin Tasks."
license: MIT
metadata:
  fork-notice: "Forked from Matt Pocock's to-tickets and adapted for Beresin."
  upstream: "https://github.com/mattpocock/skills/blob/6634aff3416b6cd9cc6ac825ab68349096ff35eb/skills/engineering/to-tickets/SKILL.md"
disable-model-invocation: true
---

# To tickets

Read the [issue tracker guide](../../../docs/agents/issue-tracker.md) before planning or publishing. Resolve the Module from the supplied reference or conversation. Read the full issue and discussion, its Epic map, existing sibling Tasks, canonical contracts and agreed design references.

## Plan the next wave

1. Check that all in-scope Modules are planned under the Epic, with boundaries and dependencies, before detailing Tasks. Reconcile this Module's observed gaps with the repo and existing issues. Keep future work at the Module or wave level until its assumptions can be verified. Draft detailed Tasks only for the next wave supported by current evidence or for a later wave whose prerequisites have resolved.
2. Slice a narrow, complete result through the layers it needs. An assignee in a fresh session should be able to read the Task and its links, implement it and verify its result without guessing. Each blocker must gate the result or the start of work, not merely share a code area. Schedule a justified preparatory change first if it has its own verifiable result.
3. Put lead-owned canonical cross-track contract work before dependent consumers. Link the agreed schema and examples when they exist. If a contract or major UI reference is missing, plan the prerequisite work and leave dependent implementation unready. Frontend owns Design Tasks. A Design Task can explore alternatives and deliver a reference for Team Lead approval; a major UI implementation Task needs that approval before it starts.
4. Show the wave as a numbered proposal. For each Task name the result, blockers, acceptance evidence and any decision still needed. Ask the user to confirm the size, splits and blocking edges before publishing. Reuse any approval that already covers this breakdown.
5. Publish one `type:task` issue per approved result as a sub-issue of its Module, in dependency order. Use native GitHub blocker links for issues that must complete first. Use the tracker guide to assess readiness separately. Zero open blockers does not settle product, contract, design or evidence gaps. Leave parent scope and closure unchanged. Replan the next wave using what the completed work actually proved.

**Wide refactors.** Keep the change in one Task when it can land and be verified together. If a mechanical cross-codebase change cannot land in one verifiable slice, plan expand, migrate and remove Tasks. Expand without breaking existing callers, make each migration batch depend on the expansion, and remove the old form only after every migration. Where batches must share an integration branch, make a final integration Task depend on all of them and put the combined verification there. The work still integrates into `dev`.

## Task issue body

- **Parent Module.** Link the Module, the acceptance criterion this Task supports and any existing decision references.
- **Result and non-goals.** State one demonstrable behavior or one inspectable artifact. Name the boundary that keeps this Task distinct from sibling Tasks.
- **Inputs.** Link the applicable canonical contract, design reference and repo guidance. Name a skill only if it exists in the current skill catalog and its description matches. Do not invent a skill, contract or snapshot of a future interface. Record a missing input as a decision or dependency.
- **Acceptance and evidence.** Write a checklist of observable pass conditions and how to verify each one. Name any agreed test seam. For a Design Task, name the required artifact, states and review evidence. For example, "The reference shows the empty, pending and error states and records the decision for each; attach the reference and review outcome."
- **Blockers.** Record actual gating issues as native blocker links. Record unresolved readiness conditions separately.

Use a sourced contract example or short prototype excerpt when it clarifies acceptance. Link the source. Avoid production snippets and prescriptive file lists.
