# Checks for changes that cross a boundary

Pick the section that matches the diff. Trace one concrete input through the old and new behavior before reporting a defect. A possibility without a reachable example belongs in a question, not a blocking finding.

## Permissions and writes

Find the operation that changes the record. What binds it to the authorized person, resource and version? Try a stale approval or a request for a different resource. A disabled button is not evidence that the write rejects an unauthorized request.

For a retry, lose the first response after the operation succeeds. Can the caller distinguish a retry from a new action? Check the observable effect count. A second success response can be correct if it returns the original result without repeating the write.

For competing requests, trace what happens if both read the same last available slot. Find the step that prevents both writes. If the storage guarantee is not visible, ask for it before alleging a race.

## Interfaces and state

Trace a changed value through its producer, consumers and error paths. Check what happens to an older caller during rollout. A missing field, an empty value and an explicit refusal can mean different things.

For UI state, try the action twice, navigate away or reverse the order of two responses. Check what the user sees and what persists after reload. For a changed interaction, check that keyboard and pointer actions still produce the agreed outcome.

## Design and maintainability

- **Repeated decisions:** find two places that must change together to preserve the same rule. Similar syntax alone does not justify merging them.
- **Indirection:** a thin adapter may enforce a project boundary. If bypassing it skips validation, report the input now accepted, not the number of layers.
- **Unused flexibility:** identify the caller that needs an option or extra abstraction. Suggest removing it only when that simplifies an actual change or prevents a misleading choice.
- **Cost:** show which operation now repeats per item, how many items a real caller supplies and what evidence supports the impact. Label an unmeasured cost as such.

## Evidence quality

Ask whether a test would fail if the promised outcome disappeared. For example, a test that sees two successful responses cannot distinguish one booking from two. Recommend verifying the resulting workload. Report a duplicate booking as a defect only if the code or observed behavior demonstrates it.
