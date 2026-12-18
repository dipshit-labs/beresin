---
name: visual-evidence
description: Capture before/after screenshots of user-visible UI changes from the merge base and the PR head, then attach them to the PR when authorized without committing images to the repo.
---

# Visual evidence

For a PR that changes what a user sees, capture a before/after pair per affected state. Keep screenshots out of the repository.

## Capture

1. List every affected page, route, dialog, component, responsive breakpoint, theme or locale. For a shared component or global style change, capture several affected pages or components.
2. Give each state a stable id and readable title, for example `settings-connection` / `Settings / Connection`.
3. Use the recorded merge base of the PR's target and head for before, and the exact PR head for after. Use temporary checkouts or another isolated setup that leaves the working checkout and uncommitted changes untouched.

4. Capture the same states from both revisions with whatever the repo already has: Playwright, Storybook / Histoire stories, Vishot, `agent-browser screenshot`, or the app's own dev server plus a browser. Prefer an existing story or e2e scenario over an ad hoc route.
5. Use identical viewport, theme, locale, fixture data and readiness conditions for both revisions. Use demo or sanitized data only, never real user content. Write outputs outside the temporary checkouts to a temporary or ignored directory such as `.pr-shots/base/<id>.png` and `.pr-shots/head/<id>.png`.
6. Inspect every image or video for the intended state, secrets and private information before sharing it. Reject blank, loading, error or unstable captures unless that state is the subject of the change. If a capture is unavailable, keep that state in the table and state what is missing, why and how a reviewer can check it.
7. Record `before: absent` for a newly added state and `after: removed` for a deleted one.
8. Use the same capture procedure for both revisions. When the setup is not obvious from the images, add the command and a short manifest with each state's ID, title, viewport and before/after revisions under the `## Visual changes` table so a reviewer can reproduce it.

Remove temporary checkouts when done. Keep captures until you verify the PR or hand off the local evidence.

## Attach

Keep captures local until the user authorizes publishing them to the target repository. Check `gh pr create --help` or `gh pr edit --help` for `--attach` on the command you will use. A supported [GitHub CLI](https://docs.github.com/en/github-cli/github-cli/attaching-files-with-github-cli) uploads local images and videos and rewrites matching local paths in the body to the uploaded URL. Write the body with ordinary local paths, then pass each file:

```markdown
## Visual changes

| Before | After |
| --- | --- |
| ![Settings / Connection before](.pr-shots/base/settings-connection.png) | ![Settings / Connection after](.pr-shots/head/settings-connection.png) |
| Settings / Connection, 1440x900, dark | Settings / Connection, 1440x900, dark |
```

Use the verified repository, base and head. Set `body_file` to the path of the prepared Markdown file.

```bash
gh pr create --repo "$repo" --base "$base_branch" --head "$head_branch" \
  --title "fix(settings): keep connection form visible on narrow widths (#124)" \
  --body-file "$body_file" \
  --attach .pr-shots/base/settings-connection.png \
  --attach .pr-shots/head/settings-connection.png
```

To update an existing PR, use its number or URL with `gh pr edit` and pass `--body-file` and `--attach` in the same way.

- Use matching paths in `--attach` and the body. Relative `--attach` paths start at the current directory. Relative paths in a body file resolve against that file's directory first, then the current directory. Unmatched files are appended to the body.
- A video reference (`![](path.mp4)`) alone in its paragraph renders as a player.
- Attaching requires push access to the repo. Only image and media types are accepted.

GitHub CLI can create or edit a PR and save some attachments even if it exits with an error. Use its returned URL or check for an existing PR in the target repository with the exact source repository, head and base before retrying creation. If the PR exists, read its current body, keep successful attachment URLs and use an authorized edit for any missing files. If you cannot establish whether a PR exists, report the failure without retrying creation.

After creating or editing the PR, open it and confirm every image renders and matches its label. Do not probe the asset URLs with GET or HEAD. Anonymous requests can return 404 while images still render in GitHub.

## Fallback

If the command lacks `--attach`, use the bundled script for an authorized upload to GitHub.com. Set `skill_dir` to the absolute path of the directory containing this skill's `SKILL.md`. Pass the verified GitHub.com repository as `OWNER/REPO` and paste the returned URL into the body:

```bash
url=$(GH_HOST=github.com bash "$skill_dir/scripts/upload-github-attachment.sh" \
  --repo "$repo" .pr-shots/head/settings-connection.png)
# -> https://github.com/user-attachments/assets/...
```

- The script uses `GH_TOKEN` or `GITHUB_TOKEN` if set, then `gh auth token`. Use GitHub.com credentials.
- The script's endpoint is undocumented. If CLI uploads are unavailable or rejected, use GitHub's built-in attachment control when available and authorized.
- If you cannot attach a file, keep its state in the table with the reason instead of an unresolved local image link. Report the local paths and what remains to be attached. Do not commit images.

<!--
Source references:
- https://docs.github.com/en/github-cli/github-cli/attaching-files-with-github-cli
- https://github.com/moeru-ai/airi/blob/main/.agents/skills/create-pr/SKILL.md
- https://github.com/moeru-ai/airi/blob/main/.agents/skills/upload-github-attachment/SKILL.md
- https://github.com/antfu/pulls.review/pull/76
- https://island94.org/2026/08/programmatically-upload-attachments-to-github-issues-pull-requests-comments
- https://hugorcd.com/writing/what-my-pull-requests-look-like-now (Hugo Richard)
-->
