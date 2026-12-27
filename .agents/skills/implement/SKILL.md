---
name: implement
description: "Implement and verify one Beresin Task against its Module."
license: MIT
metadata:
  fork-notice: "Forked from Matt Pocock's implement and adapted for Beresin."
  upstream: "https://github.com/mattpocock/skills/blob/6634aff3416b6cd9cc6ac825ab68349096ff35eb/skills/engineering/implement/SKILL.md"
disable-model-invocation: true
---

# Implement

1. **Resolve the Task.** Read the [issue tracker guide](../../../docs/agents/issue-tracker.md), fetch the Task and its parent Module with comments, and state the Task title before starting. If the reference remains ambiguous after reading the available context, ask which Task to use. The Task sets the scope; the Module supplies the behavior, non-goals and integrated acceptance. Start only when the Task is ready and has no open blockers. Check the evidence requirements and record the pre-Task revision for review.
2. **Use the agreed inputs.** Read actual repo guidance, referenced designs and canonical contract schemas and examples. Select skills by their installed descriptions; open the ones that match. Treat missing or conflicting contract input as unresolved. The Team Lead sets the initial cross-track contract. If implementation needs a technical amendment, update the canonical schema, examples and affected consumers, then notify affected Task assignees with the reason, impact, required action and contract link. Do not wait for another signoff for a technical amendment. Route any product change to the Team Lead as a product decision instead.
3. **Apply the design gate.** Frontend owns design. A Design Task can produce or revise a reference without the approval it seeks. For major UI implementation, verify that the Team Lead approved the reference and that the Task links it before writing the implementation. Record the missing reference or approval if either is absent.
4. **Implement one result.** Branch from `dev` and keep work scoped to the Task. Use `tdd` where applicable at pre-agreed public seams. Confirm any new seam before adding tests. Follow repo testing standards. Run focused tests and relevant type checks where authorized. Record exact commands or manual steps, revision, actual results and skipped or unverified cases. Keep unrelated work out of changes and commits.
5. **Review through `code-review`.** Pass the fixed point bounding the Task diff, the Task and its Module. Use the skill's separate Standards and Spec axes. Standards uses the repository's documented standards. Spec checks the Task criteria and the relevant Module behavior, non-goals and contract. Fix findings within scope and rerun affected checks before handing off. Do not run a parallel substitute review process.
6. **Hand off with evidence.** Map each Task criterion to its result and evidence link. If preparing a PR, use the project `pr` skill, target `dev` for this work branch and use a non-closing Task link. The final accepted `dev` integration targets `main` separately. A PR or a local pass does not close the Task; follow the tracker guide's acceptance and closure rules. Even if all Tasks pass, the Module still needs linked, integrated evidence on `dev` against the Module criteria before it can be accepted. Report missing integrated evidence instead of implying that Task verification covers it.
