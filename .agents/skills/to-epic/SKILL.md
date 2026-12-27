---
name: to-epic
description: "Map agreed Beresin product outcomes into an Epic and its Modules."
disable-model-invocation: true
---

# To epic

Read the [issue tracker guide](../../../docs/agents/issue-tracker.md). Use the agreed product discussion, existing issues and relevant domain and architecture docs. An Epic maps product outcomes and priorities. It does not specify implementation or list Tasks.

1. **Audit the gap.** Identify the actors, current journey, observable problems and intended outcomes. Cite the code, docs, issue discussion or other evidence behind each current-state claim. Separate confirmed gaps from areas not yet checked. Describe where the proposed lifecycle starts and ends, including outcomes that must remain unchanged.
2. **Set scope and priority.** Use the [priority labels](../../../docs/agents/triage-labels.md#product-labels) for each agreed outcome. Use the Team Lead's product decisions rather than inferring priority from ease of implementation. Name non-goals and deferred outcomes. Record open decisions and their owners without presenting them as agreed.
3. **Map Modules.** Give each in-scope outcome a standalone capability with an expected result, owner, priority and dependencies. Use one Module per capability even when multiple runtimes contribute. Link existing Module issues. Identify cross-track contract and major design reference needs without specifying unagreed details. Plan the complete Module map and link each Module spec before detailing Tasks. Draft Tasks progressively by dependency wave, outside the Epic.
4. **Define completion evidence.** For each in-scope outcome, name the integrated Module evidence the Epic will rely on and what remains required for product acceptance. An issue count and completed PRs are not acceptance evidence. Record later scope separately from required acceptance so it does not disappear or imply completion.
5. **Record the map.** Publish or update one `type:epic` issue through the tracker guide when authorized. Include the goal, observed gaps, lifecycle boundaries, priority and Module map, non-goals, open decisions and acceptance evidence. Do not use Epic publication as a readiness or closure decision.

A valid map row is "`priority:p1` Users can recover a failed submission without creating a duplicate. Module: Submission recovery. Evidence: integrated failure and retry accepted by the Module verifier." "`priority:p1` Add an API route and build a web page" names implementation steps rather than a product outcome.
