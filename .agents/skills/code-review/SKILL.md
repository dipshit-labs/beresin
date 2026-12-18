---
name: code-review
description: Review a pull request, branch, local changes, or pasted diff without editing or posting. Use for review requests such as "review since this commit" or "does this change meet the issue?" Report repository standards and spec findings separately.
---

# Code review

Two-axis review of the changes since a fixed point:

- **Standards.** Does the code conform to this repo's documented coding standards?
- **Spec.** Does the code faithfully implement the originating issue or spec?

Run both axes in parallel with fresh agents when available so the reviews do not influence each other. Otherwise, run two independent passes in sequence. Return the report to the requester without editing the work, posting feedback, approving or merging.

## Process

### 1. Pin the fixed point

- **Pasted diff.** Review the supplied hunks. Record any stated baseline and any known omissions. Use available files to understand the changed behavior, but do not assume the diff matches the current checkout.
- **Pull request.** Use the comparison displayed on GitHub. Record the base and head revisions when available. Keep unrelated local changes out of the review.
- **Branch.** Honor the requested base and head with `git diff <fixed-point> <head>` for an exact comparison. If no baseline is given, use the target branch as the fixed point and compare its common ancestor with the branch tip using `git diff --merge-base <fixed-point> <head>`. Use the same command when the requester asks for a merge-base comparison. Include uncommitted files only if requested.
- **Local changes.** For an uncommitted-only review, use `git diff HEAD` for the net staged and unstaged changes. For a working tree review since a merge base, the diff is `git diff --merge-base <fixed-point>`. Use `git diff <fixed-point>` if the requester gives an exact base for the working tree. Include in-scope untracked files from `git ls-files --others --exclude-standard` in any working tree review.

For local Git comparisons, confirm the fixed point resolves to a commit with `git rev-parse <fixed-point>` and resolve the head if it is a revision. List the commits with `git log <fixed-point>..HEAD --oneline`, substituting the selected head for `HEAD` when reviewing another branch. A bad ref or empty diff should be handled here, before either pass. If the comparison is empty, say so. If it cannot be resolved, use any usable supplied diff or ask for the missing comparison.

Record the comparison once. Give both passes the same revisions, diff, commit list, and any in-scope untracked files or omissions. Read unchanged callers, contracts, or tests when they explain changed behavior. Report a preexisting problem only if the change makes it reachable, worsens it, or leaves it in place where an applicable requirement calls for a fix.

### 2. Identify the spec source

Use the requirements or spec the requester names. Otherwise, look for the originating spec in this order:

1. Issue references in the commit messages or PR description, such as `#123`, `Closes #45` or `Refs #45`. Follow the repo's tracker guide to read the issue and discussion. Read the parts of any linked parent spec or decision that govern this change.
2. A spec file matching the branch name or feature.
3. If nothing is found, ask where the spec is. Use supplied excerpts if the full sources are inaccessible. Ask only for material that would change the result. If no usable spec is available, complete the Standards pass and mark Spec as not assessed.

Use agreed requirements and scope, not proposals or every item in the parent spec. If the issue assigns the confirmation dialog to this PR and the endpoint to another, review the dialog. If the PR claims to complete the ticket, assess all its acceptance criteria. A draft label or a note that work is pending does not establish an agreed scope change. Carry forward conflicting requirements or unresolved decisions as evidence gaps. For a PR, read relevant inline review threads and check results for the reviewed revision.

### 3. Identify the standards sources

Search the repo for every applicable document on how code should be written, including the contribution guide, coding standards, and instructions specific to the code under review. Read the relevant architecture decisions and interface contracts. Check nearby implementations for local practice. A repeated pattern can explain a design choice, but it is not a documented rule.

On top of whatever the repo documents, the Standards pass always carries the **smell baseline** below: a fixed set of Fowler code smells from chapter 3 of _Refactoring_ that applies even when a repo documents nothing. Two rules apply:

- **The repo overrides.** A documented repo standard always wins. Where it endorses something the baseline would flag, suppress the smell.
- **Always a judgement call.** Each smell is a labelled heuristic, such as "possible Feature Envy", never a hard violation. Like any standard here, skip anything tooling already enforces.

Match each smell and its fix against the diff:

- **Mysterious Name.** A function, variable, or type whose name doesn't reveal what it does or holds. Rename it. If no honest name comes, look for a design problem.
- **Duplicated Code.** The same logic appears in more than one hunk or file in the change. Extract the shared logic and call it from both places.
- **Feature Envy.** A method reaches into another object's data more than its own. Move the method onto the object whose data it uses.
- **Data Clumps.** The same few fields or parameters keep appearing together. Bundle them into one type and pass that.
- **Primitive Obsession.** A primitive or string stands in for a domain concept that deserves its own type. Give the concept its own small type.
- **Repeated Switches.** The same `switch` or `if` cascade on the same type recurs across the change. Replace it with polymorphism or one map both sites share.
- **Shotgun Surgery.** One logical change forces scattered edits across many files in the diff. Gather what changes together into one module.
- **Divergent Change.** One file or module is edited for several unrelated reasons. Split it so each module changes for one reason.
- **Speculative Generality.** Abstraction, parameters, or hooks are added for needs the spec doesn't have. Delete them and inline the code until a real need appears.
- **Message Chains.** Long navigation such as `a.b().c().d()` that the caller shouldn't depend on. Hide the navigation behind one method on the first object.
- **Middle Man.** A class or function mostly delegates onward. Cut it and call the target directly.
- **Refused Bequest.** A subclass or implementer ignores or overrides most of what it inherits. Drop the inheritance and use composition.

### 4. Run both passes independently

If fresh agents are available, start both reviews together with separate contexts and wait for both reports. Otherwise, use the prompts below for separate sequential passes. Start each pass from the recorded comparison and its own sources. Do not use the other pass's findings to decide what to report.

Give both reviewers the same comparison, including the diff commands or supplied hunks and the commit list where available. Ask them to anchor each finding to changed code, explain the condition and consequence, and state what the correction should achieve. Use **Required** for an evidenced defect, material rule violation, or unmet requirement that must be addressed before accepting the change. Use **Nit** for a concrete optional improvement with a benefit you can name. List Required findings first within each pass.

**Standards pass prompt** should include:

- The standards sources from step 3, plus the smell baseline pasted in full. If standards are unavailable, distinguish what the code or its contracts support from conventions you could not check.
- The relevant [review checks](references/review-checks.md) when the change affects permissions, writes, shared interfaces, state or maintainability. These are prompts for investigation, not additional standards.
- The brief: "Report, per file or hunk where relevant, every place the diff violates a documented standard. Cite the source and the rule. Name any baseline smell you spot and quote the hunk. Distinguish hard violations from judgement calls. Baseline smells are always judgement calls, and a documented repo standard overrides the baseline. Skip anything tooling enforces. Read enough surrounding code to trace the effect on callers, including failures, data ownership and cost. Read relevant test assertions and user-facing docs when behavior they cover changes."

**Spec pass prompt** should include:

- The spec or fetched excerpts, the agreed scope from step 2, and any gaps in those sources.
- The brief: "Report requirements the spec asked for that are missing or partial, behavior in the diff that wasn't asked for, and requirements that look implemented but whose implementation looks wrong. Quote the spec line for each finding. Account for every applicable requirement, including ones that existing behavior already satisfies. Trace the normal and failure paths the spec describes. A necessary internal change that preserves the contract is not scope creep."

If the spec is missing, skip the Spec pass and note this in the final report.

### 5. Aggregate

State the comparison and agreed scope. Present the two reports under `## Standards` and `## Spec` headings, verbatim or lightly cleaned. Do not merge or rerank findings across the two axes. When the same fact matters to both passes, cross-reference it and explain each consequence without copying the finding.

Separate gaps in evidence and unresolved requirements from evidenced defects. Missing proof that behavior works is not proof that it fails. If the spec requires specific verification, distinguish a missing deliverable from broken behavior. State which evidence you read and which checks, if any, ran. Report failed tooling checks by name rather than listing the complaints they already report.

End with a one-line summary of total findings per axis and the worst issue within each axis, if any. Do not pick a single winner across axes.

## Why two axes

A change can pass one axis and fail the other:

- Code that follows every standard but implements the wrong thing passes Standards and fails Spec.
- Code that does exactly what the issue asked but breaks the project's conventions passes Spec and fails Standards.

Reporting them separately stops one axis from masking the other.
