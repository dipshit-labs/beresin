# Triage labels

Use one of these five GitHub labels when assigning a triage status. Replace the previous triage label when the status changes.

- `needs-triage`: A maintainer needs to assess the issue.
- `needs-info`: The reporter needs to provide more information.
- `ready-for-agent`: An agent can do the work without further decisions.
- `ready-for-human`: The work is ready and requires a person to do it.
- `wontfix`: The team has decided not to pursue the issue.

Triage does not replace [readiness and blocker checks](issue-tracker.md#product-issues).

## Product labels

Use `type:epic`, `type:module`, or `type:task` to mark a product issue's place in the [issue hierarchy](issue-tracker.md#product-issues). Use priority labels independently of type and triage:

- `priority:p0`: Blocks delivery of the agreed scope.
- `priority:p1`: Strong target for delivery.
- `priority:p2`: Additional scope if capacity allows.
- `priority:p3`: Later work.

A `priority:p0` label is not an issue dependency. Use GitHub's blocked-by relationship when one issue cannot proceed until another is resolved.
