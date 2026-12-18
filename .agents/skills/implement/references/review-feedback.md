# Pull request review feedback

Confirm the PR's source repository, branch, target and latest commit against the checkout. Account for unpublished work and remote changes before editing. A stacked PR still uses its existing source branch. Read the linked ticket and the agreed scope of this PR.

## Sort feedback on the current revision

Read the PR conversation and inline threads. Trace each concern through the current code before deciding what to change. An outdated line anchor says the diff changed, not that the concern was fixed. Find the code at its current location and check whether the reported behavior still occurs. Group comments that describe the same underlying defect into one fix, but account for each thread in your replies.

Match check results to the current PR commit. Use older runs as clues, not as evidence that the current commit passes or fails. For a current failure, find the first error that explains the job's result rather than the final summary. Fix failures caused by the PR. Report unrelated failures and missing credentials separately. A pending, skipped, or blocked check is not a pass. Keep the check intact.

## Decide and reply

- **Fix a confirmed defect.** Reproduce it at the narrowest public interface that exposes it. In the reply, say where the fix is and what you observed: “Fixed in `c7f1a20`. I replayed Registration after a lost response and reloaded the workload. It still had one booking. The regression test passed.” If the fix is local, say “Fixed locally, not pushed.”
- **Explain why no change is needed.** Point to the current code or result if the concern is already addressed. For an optional suggestion, give the scope reason: “The retry test on the current revision covers this case. I left the response wording unchanged because this PR only changes how retries are handled.” Skip a new commit when nothing needs changing.
- **Disagree with evidence.** Name the requirement at odds with the suggestion and ask a specific question: “The agreed retry contract requires returning the existing booking after a lost response. Rejecting the retry would break that contract. Are you asking to change the contract?” Continue independent fixes.
- **Clarify an unverified report.** Say what you could not establish and how you would check it: “I haven't confirmed the duplicate. I'd retry with the same request ID, then reload the workload and count the bookings. Did both requests use the same ID?”

## Return the change for review

When publishing, add follow-up commits to the same branch. Check the target and remote head again before pushing. If either moved, reconcile and verify the result first. Update the PR evidence and reply to each thread when authorized. Request another review only after the required fixes are published, checks pass on that revision and no disputed decision blocks review.
