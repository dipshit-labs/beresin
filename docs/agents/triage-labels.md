# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

## Team workflow

- `spec` identifies a feature specification. It never takes a readiness label.
- `task` and `bug` identify implementation work. Readiness describes who can do the work, not whether dependencies are clear.
- Use `area:web`, `area:api`, `area:agent`, `area:infra` and `area:product` for the affected areas. Assignment records who has claimed the work.

Check which labels exist before publishing. Report missing labels for a maintainer to configure. Keep incomplete tickets out of the ready queue. Wayfinder issues use only `wayfinder:` labels.
