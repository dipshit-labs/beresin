---
name: implement
description: Implement a ticket, pick up the next ready task, or revise an existing pull request in response to review comments or failing checks.
disable-model-invocation: true
---

Implement the work described by the user in the spec or tickets. Find the project's contribution rules. When a step names a skill, use it if available or read its instructions directly.

If the user passes a ticket reference, fetch it and its spec, read the discussion and state its title before starting. If the reference is ambiguous, ask. For a feature spec with multiple tickets, identify the ticket you're taking, not the whole feature.

- **Starting or resuming a ticket:** [Claim the work](references/claiming-work.md) before editing. The assignment identifies the owner. The issue comment tells other people and agents exactly what's in progress.
- **Revising a PR:** Follow [Handling review feedback](references/review-feedback.md) on the existing source branch. A review round doesn't need a new claim, branch or PR.
- **Local change without a ticket:** Work from the supplied requirements when the user explicitly asks for local work. Don't present it as claimed or published.

Record the starting revision and any pre-existing changes so you can review just this work.

Use the **tdd** skill where possible, at pre-agreed seams. If unavailable, test one observable behavior at a time through the agreed public interface. See the test fail for the right reason, make the smallest change that passes, then repeat. For a retry, two successful responses don't prove there's only one booking. Check the resulting workload.

Run typechecking regularly, single test files regularly, and the full relevant suite once at the end. Exercise visible changes in the application. For a change with no executable behavior, validate the affected artifact instead.

Once done, commit your work to the current working branch if authorized. Keep unrelated edits out.

Then use **code-review** to review all commits made in this session, or the intended diff if working without commits. If the skill is unavailable, check the same change separately against documented standards and each acceptance criterion. Fix confirmed problems, repeat the affected checks and commit fixes on top when authorized.

For publication, use the **pr** skill or follow the project's pull request procedure. Report the issue or PR, what you verified and any gaps. For a revision, respond to each review point with evidence. Return drafts for any writes the user hasn't authorized. Leave approval and merge to humans.
