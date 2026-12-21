# PR body

Use the [PR template](../../../../.github/PULL_REQUEST_TEMPLATE.md). Remove comments and headings without applicable content. Keep a small change to a few sentences and a verification list.

## Summary

Start with the previous behavior or missing capability. Explain what changes, why the approach fits, and what stays outside the PR if that affects review. If the PR relates to an issue, put the link on its own line. Use `Closes #42` if merging completes the issue or `Refs #42` for partial work. Omit the link when there is no issue.

## Verification

Give the revision, exact commands or manual steps, observed results, and what you could not verify. Separate results you observed from contributor reports. Distinguish fixtures or mocks from live services. Do not infer human signoff from an agent review or a passing check.

| Change | Evidence |
| --- | --- |
| Visible UI | Compare the same scenarios and viewports. Follow [Visual evidence](visual-evidence.md). |
| Bug fix | Show the result of the same reproducer before and after the change. |
| Performance | Measure the same focused workload more than once under matching conditions. |
| CLI behavior | Include captured output that demonstrates the change. |
| API behavior | Show a representative request or caller and its observed result. |

Avoid placing exploit details in a security fix PR. Use fictional examples. Keep credentials, private conversations, and real client data out of the body and evidence.

## Intent and AI assistance

Paraphrase the request and constraints without quoting private prompts. If AI assisted, name the model and tool when known and state what the human and AI each contributed. State the scope of confirmed human review. Mark human review as unconfirmed if you cannot establish it.

## Optional detail

Add a change map when behavior changes across several modules. Use a sequence or state diagram when the change alters ordering, asynchronous behavior, or state transitions. Explain a migration, rollout step, or dependency only if reviewers need it to assess risk or decide when to merge.
