# Visual evidence

## Capture

1. List the visible states the diff changes. For shared styles or components, choose representative affected pages and breakpoints. Capture the baseline at the merge base with the PR's target branch and the proposed state at its head. Use separate checkouts or existing previews so the working tree stays intact.
2. Use the same route, viewport, theme, fixture data, and readiness conditions for each pair. Use fictional data. Keep screenshots and any recording in a temporary directory outside the repository. Use a short recording alongside screenshots when motion or interaction matters.
3. Inspect every capture for the intended state and private information. Record the revisions, scenario, and viewport. Use `Absent` for a new state and `Removed` for a deleted one. For an unavailable capture, say why and give the reviewer steps to check the state.

## Attach when publication is authorized

Use a `Before` and `After` table, with one row per scenario. Label the scenario and viewport, and add meaningful alt text. For [GitHub CLI attachments](https://docs.github.com/en/github-cli/github-cli/attaching-files-with-github-cli), check `gh pr create --help` or `gh pr edit --help` for `--attach`. Put local image references in the body file and pass the same paths as repeated `--attach` arguments so GitHub CLI replaces the references with hosted URLs in place.

If the installed CLI lacks attachment support, use GitHub's browser PR editor and its attachment picker or drag and drop. Place the Markdown GitHub generates in the correct table cells before saving. Use the signed-in GitHub interface rather than a custom uploader or extracted session credentials.

If neither option is available, publish only as authorized. Replace unresolved local links with the capture gap and give the local paths to the contributor separately. Keep PR-only images out of commits. After publication, verify that both sides show the intended state in the rendered PR.
