---
name: to-tickets
description: Break a plan, spec, or conversation into tracer-bullet tickets, each declaring its blocking edges, and publish the approved breakdown to GitHub.
disable-model-invocation: true
---

# To tickets

Break a plan, spec, or conversation into a set of **tickets**: tracer-bullet vertical slices, each declaring the tickets that **block** it.

Read the repository's contribution guide, issue tracker guide, and triage label guide before drafting.

## Process

### 1. Gather context

Work from whatever is already in the conversation context. If the user passes a reference, fetch it and read the full spec or issue body and comments.

If only part of the scope is agreed, draft tickets for the independent work that can proceed. List the held work separately and name the open decision or required signoff for each item. Check the affected agreements before relying on a shared contract. If you cannot read the tracker, draft from the supplied context and say which agreements and existing issues you could not verify.

### 2. Explore the codebase (optional)

If you have not already explored the codebase, do so to understand the current state of the code. Ticket titles and descriptions should use the project's domain glossary vocabulary and respect ADRs in the area you're touching.

Look for opportunities to prefactor the code to make the implementation easier. "Make the change easy, then make the easy change."

### 3. Draft vertical slices

Break the work into **tracer bullet** tickets.

- Each slice cuts a narrow but complete path through every layer it needs, such as schema, API, UI, and tests. Slice vertically, not by layer.
- A completed slice is demoable or verifiable on its own.
- Each slice is sized to fit in a single fresh context window.
- Do any prefactoring first. If it needs a separate ticket, say how to verify it.

Give each ticket its **blocking edges**: the other tickets that must complete before it can start.

**Wide refactors are the exception to vertical slicing.** A **wide refactor** is one mechanical change, such as renaming a column or retyping a shared symbol, that can break thousands of call sites at once. If no vertical slice can pass CI, sequence it as **expand-contract**. First expand: add the new form beside the old so nothing breaks. Then migrate call sites in batches sized by the scope of the change, such as one package or directory at a time. Each batch gets its own ticket blocked by the expand ticket. CI can pass after each batch because the old form still exists. Finally contract: delete the old form once no caller remains. The contract ticket is blocked by every migration batch. When even the batches can't pass CI on their own, keep the sequence on a shared integration branch. Make each ticket on that branch block a final integrate-and-verify ticket. Require passing CI on the integrated result.

### 4. Quiz the user

Compare the proposed outcomes and acceptance criteria with existing issues. Distinguish completed work, tickets to reuse, and new work.

Present the proposed breakdown as a numbered list. For each ticket, show:

- **Title**: short descriptive name
- **Blocked by**: which other tickets, if any, must complete first
- **What it delivers**: the end-to-end behaviour this ticket makes work and how to verify it

For shared work, name the integration owner role. Show which scope is held and what would release it.

Ask the user:

- Does the granularity feel right, or are the tickets too coarse or too fine?
- Are the blocking edges correct? Does each ticket depend only on tickets that genuinely prevent it from starting?
- Should any tickets be merged or split further?

Iterate until the user approves the breakdown.

### 5. Publish the tickets to GitHub

Publish the approved tickets when the user authorizes publication. Confirm the target repository and look for matching issues before creating any. Publish one issue per new ticket in dependency order, blockers first, so each blocking edge can reference a real issue number. For feature work, use the feature spec issue as the parent. If that issue does not exist yet, return drafts and identify the missing parent.

Use native sub-issue and blocked-by relationships. Follow the issue tracker guide's fallback if a native relationship is unavailable. Apply the work, area, and readiness labels from the triage label guide. Mark work ready for an agent only when its behaviour and verification are specified and its required agreements are recorded. Record the integration owner role for shared work in the issue body. Leave assignments and claim comments to implementation.

Verify the published issues, links, and labels on GitHub. If publication stops midway, reread the tracker before retrying and create or repair only what is missing. If you cannot publish or verify a change, return the draft or identify the exact action still needed.

Report what was published or reused, what is held, and the verified **frontier**: open implementation tickets marked ready for an agent with no assignee, active claim comment, open blocker, or existing implementation work. Check live issues and related work before including a ticket. For a purely linear chain, the frontier advances in dependency order. Leave the parent open and its content unchanged.

## Ticket template

```markdown
## Parent (optional)

The parent issue's title followed by its reference on the tracker. Follow the tracker guide's fallback if the native link is unavailable.

## What to build

The end-to-end behaviour this ticket makes work, from the user's perspective, not layer-by-layer implementation.

For shared work, name the integration owner role and link the required agreements.

## Acceptance criteria

- [ ] Criterion 1
- [ ] Criterion 2

## Blocked by

- A reference to each blocking ticket, or "None". Omit this section when blockers were set as native edges. Follow the tracker guide's fallback format where needed.
```

Avoid specific file paths or code snippets: they go stale fast. Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can, such as a state machine, reducer, schema, or type shape, inline it and note briefly that it came from a prototype. Trim it to the parts that record the decision, not a working demo.
