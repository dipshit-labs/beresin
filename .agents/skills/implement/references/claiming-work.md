# Claiming work

## Check the live issue

When asked to pick work, look for an open, ready task or bug in the contributor's area. Read the latest discussion, assignees, blockers and linked PRs. Check that the acceptance criteria are testable and the affected owners have agreed to any shared contract this change needs. Skip blocked work. For a specific blocked request, explain what must happen first.

An empty assignee list alone doesn't mean the work is free. An active start comment, a matching branch or an open PR can reveal work in progress. Check for a later handoff or release. Skip overlapping work or ask the owner to clarify before taking it. Two agents can share one GitHub account, so a matching username alone isn't proof you're resuming the same work.

## Announce the work before editing

1. Identify the contributor, scope and intended branch. On a shared ticket, keep the integration owner assigned and take only a part explicitly agreed in the discussion.
2. With permission to claim, assign the contributor if the ticket is unassigned. Recheck the assignees and discussion. Never replace another assignee. Stop if there's a competing claim.
3. Post **one comment on the implementation issue** for this contributor's part. Name the contributor, the outcome, the branch and the intended approach. Mention exclusions where work is shared. For example:

   > Starting work: @alex with a coding agent on `fix/42-registration-retry`. I'll reuse the existing Registration on retry and verify that reloading shows one booking. The client retry UI is separate.

4. Read the issue back. Confirm the assignment, comment and absence of overlapping claims before creating the branch or editing. If two claims crossed, pause and agree who continues. Assignment and commenting are separate writes, not a lock.

When resuming the same work, reuse the branch and existing comment. If a write was interrupted, reread the issue and complete only the missing step. If you cannot verify or publish a required claim, give the contributor the exact action and draft comment. Wait for a verified claim before starting ticket work.

Check the working tree before switching branches. Preserve unrelated changes. For new work, branch from the current target using the team's naming convention. If giving up the work, hand off the branch and remaining scope in the issue. With authorization, release your own assignment only if you no longer own integration. A pause isn't a release.
