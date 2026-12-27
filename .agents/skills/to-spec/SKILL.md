---
name: to-spec
description: "Turn an agreed Beresin Epic capability into a Module spec."
license: MIT
metadata:
  fork-notice: "Forked from Matt Pocock's to-spec and adapted for Beresin."
  upstream: "https://github.com/mattpocock/skills/blob/6634aff3416b6cd9cc6ac825ab68349096ff35eb/skills/engineering/to-spec/SKILL.md"
disable-model-invocation: true
---

# To spec

Read the [issue tracker guide](../../../docs/agents/issue-tracker.md) before planning or publishing. Use the agreed discussion and the parent Epic. Synthesize the spec rather than starting a new interview. Mark a missing product decision as open and route it to the Team Lead; leave the affected work out of Task planning until resolved.

## Write the Module

1. Read the Epic, issue discussion, domain docs, relevant ADRs and existing contracts. Audit the current capability. Record what exists, the observed gap against the Epic, and the source for each observation. Distinguish an uninspected area from a confirmed gap.
2. Define one standalone capability, including its behavior across whichever tracks it uses. Keep one Module for that capability instead of making separate Web, API or Worker Modules. Resolve overlap with other Modules by naming the owner and linking the dependency.
3. Describe the lifecycle. Name the actors, entry conditions, main path, state transitions, failure or recovery behavior, and terminal outcomes that matter. Use user stories when they distinguish actors, behavior or outcomes. List non-goals and the product decisions still open.
4. Link agreed decisions and primary references. The Team Lead establishes canonical cross-track contracts first. Link their schemas and examples rather than duplicating them. If one is missing, name the owner and decision needed; do not invent a field, endpoint, event, state or payload. Frontend owns design; identify the major UI reference the Team Lead must approve before implementation. A Design Task can produce or revise that reference.
5. Define integrated acceptance for the capability, including affected tracks and observable failure paths. For each criterion, state the expected behavior, evidence to capture and who verifies it. Pick the fewest, highest existing public test seams that can observe the behavior. Cite relevant test prior art. Record new seams as proposals for agreement, with what they cover and what they miss.
6. Publish or update one `type:module` issue under its Epic through the tracker guide when authorized. Link it from the Epic map. Fit it into the Epic's Module plan before detailing Tasks. Leave readiness to the tracker guide. At acceptance, have the named verifier record the integrated result against each Module criterion on `dev`, with evidence links and any unmet criteria. Task completion alone does not establish integrated acceptance.

## Module issue body

- **Parent Epic and scope.** Link the Epic and its mapped outcome. Name the capability owner.
- **Problem and outcome.** Explain the problem and observable outcome in user or caller terms.
- **Observed gap.** Cite current behavior and evidence, the difference from the intended behavior, and what remains unverified.
- **Behavior and lifecycle.** Trace the relevant paths, transitions and exceptions. Explicitly list non-goals.
- **Decisions and dependencies.** Link canonical contracts, approved references, prior decisions and prerequisite Modules. Record an owner for each unresolved decision.
- **Integrated acceptance.** Give evidence for each criterion and name the verifier and test seams. For example, "After a retryable failure, the caller can retry and reaches the same terminal outcome without a duplicate record. Evidence: an integrated run with the failure and retry steps and the recorded final result."

Use a short request and response, message fixture, state transition table or decision-sized prototype excerpt only if it clarifies an agreed behavior. Cite its source. Omit production snippets, file-by-file instructions and made-up payloads.
