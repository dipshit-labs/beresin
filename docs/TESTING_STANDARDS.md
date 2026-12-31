# Testing standards

This guide applies the [coding standards](../CODING_STANDARDS.md) to test design, local setup, and test discovery.

## What earns a test

A test must fail for a plausible bug that a user or caller observes. Give it inputs that distinguish the correct outcome from that bug.

### Worth a test

- **Domain business rules.** Quote and fee rounding in the [quote calculator tests](../apps/agent/src/calculators/quote.test.ts), Capacity overlap and Hold exclusion in the [Capacity calculator tests](../apps/agent/src/calculators/capacity.test.ts), and Working Hours in the [Working Hours tests](../apps/agent/src/calculators/working-hours.test.ts).
- **Data integrity.** Role isolation and Workspace scoping in the [scoped repository tests](../apps/agent/test/integration/scoped-repository.test.ts), atomic transactions and races in the [Proposal API tests](../apps/api/internal/httpapi/proposals_test.go), and lease and replay semantics in the [worker integration tests](../apps/agent/test/integration/worker-queue.test.ts).
- **Contract validation.** Runtime AJV validators in the [messaging contract tests](../apps/agent/src/contracts/messages.test.ts) and the schema checks under [`pnpm contracts:check`](../package.json).
- **Boundary policy and provider failures.** Proxy header filtering, `set-cookie` forwarding, `no-store`, and `Vary: Cookie` in the [proxy route tests](../apps/web/src/app/api/v1/[...path]/route.test.ts), plus provider-error handling such as model adapter retries and dead-lettering in the [worker integration tests](../apps/agent/test/integration/worker-queue.test.ts).
- **Regressions for past bugs.** Keep the test added for a bug fix commit.

### Not worth a test

- **Tautologies.** Mocks returning what they were told, static markup snapshots, comparing output to an input constant alone, or hardcoded enum lists that do not read the contract file. For example, the [status registry tests](../apps/web/src/lib/status.test.ts) duplicate enum arrays instead of parsing the OpenAPI YAML.
- **Implementation details.** Private helpers, internal state shape, and internal call counts or call order. External-boundary call counts are still valid when they enforce an invariant, such as `analyze` running once on replay in the [worker integration tests](../apps/agent/test/integration/worker-queue.test.ts) (lines 434 and 584) or polling stopping at terminal run states in the [Proposal recovery tests](../apps/web/src/features/workspace/inbox/commission-detail-view.test.tsx) (lines 82 to 119).
- **Near duplicates.** The same rule checked across multiple layers without a distinct failure mode.
- **Glue code.** Passthrough handlers that only parse and delegate. Test the callee instead unless the handler owns observable policy, such as the [Next.js proxy route](../apps/web/src/app/api/v1/[...path]/route.ts).
- **Third-party code.** Testing that AJV parses, React renders, Next.js routes, Vitest executes, Kysely builds SQL, or `pgx` runs queries.

## Which interface to test

| Failure mode               | Interface                     | Keep real / replace                                                                                                                       | Local example                                                                                       |
| -------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Deterministic math         | Exported calculator           | Real function with fixed dates                                                                                                            | [Capacity calculator tests](../apps/agent/src/calculators/capacity.test.ts)                         |
| Web error recovery         | jsdom component (`userEvent`) | Real component; fake `ApiTransport` returning `ApiError` shaped from the [Proposal endpoint](../contracts/http/v1/paths/commissions.yaml) | [Proposal recovery tests](../apps/web/src/features/workspace/inbox/commission-detail-view.test.tsx) |
| HTTP and transaction race  | Go HTTP handler               | Real router and PostgreSQL; stub email and object storage via [`testutil.NewTestEnv`](../apps/api/internal/testutil/env.go)               | [`TestProposalAcceptanceIsAtomicWithReplacement`](../apps/api/internal/httpapi/proposals_test.go)   |
| Queue claim, retry, replay | Worker (`processNextCommand`) | Real PostgreSQL queue; fake model adapter                                                                                                 | [Worker integration tests](../apps/agent/test/integration/worker-queue.test.ts)                     |

- Use the lowest public interface that can expose the bug. Add coverage at another interface only when that interface fails differently. For example, the [API client tests](../apps/web/src/lib/api/inbox-api.test.ts) cover decoding the error body, while the component test covers how the Designer recovers from `409 capacity_confirmation_required`.
- Replace only dependencies outside the application under test. Return the data or error shape the real boundary produces. Never stub the queue or make a double return the disposition the code under test should decide.
- Wait on an observable checkpoint instead of guessing a delay. In the Proposal recovery test, wait for the warning to appear before checking counts and the disabled button. In the worker lease test, wait for the fake provider to enter before attempting a competing claim.
- Run race, constraint, and replay tests against real PostgreSQL. Inspecting issued SQL statements cannot prove how PostgreSQL resolves competing requests.

## Contract-only changes

Use the published schema to decide what a contract accepts. Update affected fixtures in place and run [`pnpm contracts:check`](../package.json):

- REST lint checks both OpenAPI documents. The [bundle checker](../contracts/http/check-bundle.mjs) compiles schema components and validates the [Account and Brief examples](../contracts/http/v2/examples.json) against the published bundle.
- Run the [existing messaging tests](../contracts/messaging/v1/contract.test.mjs) and the [Analysis Run tests](../contracts/messaging/v2/contract.test.mjs) against their own fixtures. The existing worker resumes the same run after a reply. The refactored worker requires a new command and a fresh run.

Use focused, disposable payloads for cases the contract checks miss. Reserve runtime tests for authorization, transaction effects and other behavior the schema cannot enforce. When REST and the queue publish the same data, reference the canonical schema instead of copying field definitions.

## Web browser checks without local Docker

Push a Web change to a PR, including a draft. The [CI workflow](../.github/workflows/ci.yml) runs Chromium on a fresh Ubuntu runner with production Next.js, the Go API, PostgreSQL 17 and Mailpit. One contributor can run and inspect the check. No local Docker, shared database, operator token, storage account or model key is needed.

The job migrates a disposable database, seeds the demo and adds a fictional Designer with an editable v2 Service. Registration stays disabled. The job uses the [existing Playwright configuration](../apps/web/playwright.config.ts) to run the demo launcher and the Account and Service editor specs present in the tested revision. A notice identifies absent journeys. A selected spec with no tests, a skip or a failure fails the check. The [full demo suite](../apps/web/e2e/README.md) still needs its own live dependencies.

To repeat a run, open the PR checks and choose **Re-run jobs** in GitHub Actions. To test a pushed branch directly, run `gh workflow run ci.yml --ref <branch>` on a branch that includes the job. For an older PR, merge or rebase onto the updated `dev` first.

Read the Playwright annotations in the PR. For the full HTML report, download and extract the `playwright-report` artifact within seven days. Run `pnpm --filter web exec playwright show-report <absolute-path-to-extracted-folder>` to inspect failure screenshots and traces. Record the run URL, tested revision and named outcomes in the PR. A PR run tests GitHub's merge revision. Use only disposable fixtures. Never give this job real credentials, shared data or infrastructure secrets.

## How to confirm a case ran

The [web manifest](../apps/web/package.json) and [agent manifest](../apps/agent/package.json) define the Vitest invocations. Check the project and include patterns in the [web config](../apps/web/vitest.config.ts) or [agent config](../apps/agent/vitest.config.ts) before filtering by file or test name. The web `components` project uses jsdom, includes `.test.tsx` files, and loads [`src/test/setup.ts`](../apps/web/src/test/setup.ts). It does not use Vitest Browser Mode.

Run these examples from the repository root to list the matching Capacity case, run it, or select the Proposal race by name:

```sh
pnpm --filter agent exec vitest list src/calculators/capacity.test.ts -t "does not warn when overlap count equals the soft limit"
pnpm --filter agent test src/calculators/capacity.test.ts -t "does not warn when overlap count equals the soft limit"
go -C apps/api test -count=1 -v -run '^TestProposalAcceptanceIsAtomicWithReplacement$' ./internal/httpapi
```

Listing confirms discovery, not execution. In the run output, check that the named case ran and was not skipped. A successful exit does not establish that a filter matched or that a PostgreSQL case had its database configured.
