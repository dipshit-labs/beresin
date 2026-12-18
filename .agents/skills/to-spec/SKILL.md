---
name: to-spec
description: Turn a discussion or document into a feature spec. Publish it when authorized.
disable-model-invocation: true
---

This skill takes the current conversation or a supplied document and codebase understanding and produces a spec. Do NOT interview the user; just synthesize what you already know.

## Process

1. Explore the repo to understand the current state of the codebase, if you haven't already. Use the project's domain glossary vocabulary throughout the spec, and respect any ADRs in the area you're touching. If the source is an issue, read its body and discussion when accessible. Draft from supplied material if the tracker is unavailable. Separate agreements from proposals. Record missing or conflicting decisions, who can resolve them, and what depends on them. Keep independently agreed behavior in the draft.

2. Sketch out the seams at which you're going to test the feature. A test seam is where a test interacts with the system, such as a browser journey or a published API. Prefer existing seams and use the highest seam that can prove the agreed behavior. If new seams are needed, propose them at the highest point you can. The fewer seams across the codebase, the better. The ideal number is one.

   Check with the user that these seams match their expectations. Use confirmation already on record for the same scope, acceptance examples, and seams rather than asking again.

3. Write the spec using the template below. Return it as a draft unless publication is authorized and the requester has confirmed the scope, acceptance examples, and seams for the agreed behavior being published. If approval is partial, keep the unconfirmed parts in the draft unless the requester explicitly authorizes publishing them as open. Record owner signoffs separately from the requester's confirmation.

   To publish, follow the project's contribution, tracker, and label rules. Check the repository and look for a spec with the same scope before writing. Update an existing spec only where it differs. Make the spec a GitHub sub-issue of the product specification. Apply `spec` and no readiness label. Verify the published content, labels, and parent. After a partial write, read the current issue before retrying and apply only what's missing. If access or permission is missing, return the draft and name the exact remaining action.

## Problem statement

The problem that the user is facing, from the user's perspective.

## Solution

The solution to the problem, from the user's perspective.

## User stories

A LONG, numbered list of user stories. Each user story should be in the format of:

1. As an <actor>, I want a <feature>, so that <benefit>.

For example:

1. As a mobile bank customer, I want to see balance on my accounts, so that I can make better informed decisions about my spending.

This list of user stories should be extremely extensive and cover all aspects of the feature.

## Implementation decisions

A list of implementation decisions that were made. This can include:

- The modules that will be built or modified
- The interfaces of those modules that will be modified
- Technical clarifications from the developer
- Architectural decisions
- Schema changes
- API contracts
- Specific interactions

For shared contracts, record the affected owners and their signoff status, including objections and pending signoffs. Silence is not approval. Dependent work waits for affected owners to agree. Independent work can continue.

Do NOT include specific file paths or code snippets. They may end up being outdated very quickly.

Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can, such as a state machine, reducer, schema, or type shape, inline it within the relevant decision and note briefly that it came from a prototype. Include only the parts that express the decision.

## Testing decisions

A list of testing decisions that were made. Include:

- What makes a good test: test only external behavior.
- Which modules will be tested, at which seam, and what the tests observe.
- Prior art for the tests: comparable tests in the codebase, if any.
- Acceptance examples with a starting state, action, and observable result. Include a boundary or failure and what stays unchanged.

For example, start with a full one-seat workshop. Before the deadline, an attendee cancels in the browser. Their booking detail and history show it as canceled, and another attendee sees an available seat. In a separate case at the deadline, the browser explains that cancellation is closed. The booking stays confirmed and the workshop stays full. The browser can prove these outcomes without a database assertion.

## Out of scope

A description of the things that are out of scope for this spec. For example, sending a cancellation receipt is out of scope until the recipient is decided.

## Further notes

Any further notes about the feature. List open decisions separately from agreements. For each, record who can resolve it and which behavior or verification depends on it.
