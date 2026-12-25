# Testing standards

This guide applies the [coding standards](../CODING_STANDARDS.md) to test design, local setup, and test discovery.

## What earns a test

Name the bug a caller would notice. Give the test inputs that distinguish the correct outcome from that bug. The [Capacity calculator tests](../apps/agent/src/calculators/capacity.test.ts) use two overlapping commitments and a soft limit of two to catch a warning at the wrong threshold. Another case adds the current Commission's own Hold and checks that it does not count. Keep the dates fixed and assert the returned Capacity result. Comparing the result to the input limit alone would pass even if the warning rule were wrong.

## Which interface to test

Use the lowest public interface that can expose the failure. Add coverage at another interface only when that interface can fail in a different way.

- **Calculation.** Call the exported calculator with fixed inputs. Do not repeat every Capacity threshold case through a worker job. Use the worker's queue interface when the bug concerns claiming, retrying, or publishing events.
- **Web interaction.** Render the component and act as the user. When run, the [Proposal recovery test](../apps/web/src/features/workspace/inbox/commission-detail-view.test.tsx) checks that a `409 capacity_confirmation_required` response shows refreshed counts and disables submission until the Designer confirms them. Wait for the warning to appear before checking the counts and disabled button. A count of transport calls alone misses both failures. The [API client test](../apps/web/src/lib/api/inbox-api.test.ts) covers decoding the error body. The component test covers how the Designer recovers.
- **HTTP and transactions.** Send real requests to the API backed by PostgreSQL. [`TestProposalAcceptanceIsAtomicWithReplacement`](../apps/api/internal/httpapi/proposals_test.go) races the Client's acceptance against the Designer's replacement. It checks that the Agreement uses the winning Proposal version and that a replay returns the same Agreement and Project. Checking which SQL statements a handler issued cannot show how PostgreSQL resolves the race.
- **Worker and queue.** Enqueue a command in PostgreSQL and check the claim or call `processNextCommand` and check the disposition and published events. The [worker tests](../apps/agent/test/integration/worker.test.ts) check that only one worker can claim a pending command and that replaying a completed command without its original payload emits no new events. The lease test waits for the fake provider to enter before it attempts a competing claim. Use a checkpoint that proves the operation reached the state under test rather than guessing when it got there.

## What to replace with a test double

Replace only dependencies outside the application under test. Keep the calculator, component logic, API router, SQL, and queue behavior real when they are the subject of the test.

- In web component tests, replace the HTTP transport at `ApiTransport`. Return the data the transport exposes or reject with the error the real transport would produce. The recovery test uses an `ApiError` with status `409`, code `capacity_confirmation_required`, and the counts defined by the [Proposal endpoint](../contracts/http/v1/paths/commissions.yaml).
- For API tests, [`testutil.NewTestEnv`](../apps/api/internal/testutil/env.go) uses the real router and database. It replaces the external email sender and public and private object storage.
- For worker tests, replace the external model at the model adapter. The worker outage case makes the adapter reject with a provider `503` and checks the retry, the queue's dead-letter state, and the published failure. Do not stub the queue or make the double return the disposition the worker should decide.

## Contract-only changes

Use the published schema to decide what a contract accepts. Update affected fixtures in place and run [`pnpm contracts:check`](../package.json):

- REST lint checks the OpenAPI document. The [bundle checker](../contracts/http/check-bundle.mjs) compiles schema components to verify that references resolve in the published bundle.
- The [messaging validator](../contracts/messaging/v1/contract.test.mjs) uses Node's `node:test` runner to validate message fixtures and check the existing message sequences.

Use focused, disposable payloads for significant accepted or rejected cases the existing checks miss. Reserve runtime tests for changes to runtime behavior. When REST and the queue publish the same data, reference the canonical schema instead of copying field definitions.

## How to confirm a case ran

The [web manifest](../apps/web/package.json) and [agent manifest](../apps/agent/package.json) define the Vitest invocations. Check the project and include patterns in the [web config](../apps/web/vitest.config.ts) or [agent config](../apps/agent/vitest.config.ts) before filtering by file or test name. The web `components` project uses jsdom, includes `.test.tsx` files, and loads [`src/test/setup.ts`](../apps/web/src/test/setup.ts). It does not use Vitest Browser Mode. The repository has no Playwright suite.

Run these examples from the repository root to list the matching Capacity case, run it, or select the Proposal race by name:

```sh
pnpm --filter agent exec vitest list src/calculators/capacity.test.ts -t "does not warn when overlap count equals the soft limit"
pnpm --filter agent test src/calculators/capacity.test.ts -t "does not warn when overlap count equals the soft limit"
go -C apps/api test -count=1 -v -run '^TestProposalAcceptanceIsAtomicWithReplacement$' ./internal/httpapi
```

Listing confirms discovery, not execution. In the run output, check that the named case ran and was not skipped. A successful exit does not establish that a filter matched or that a PostgreSQL case had its database configured.
