# M06.8 private Brief evidence verification

Task [#130](https://github.com/dipshit-labs/beresin/issues/130) covers the private evidence portion of [M06 #75](https://github.com/dipshit-labs/beresin/issues/75). The local test uses PostgreSQL 17 through migration `00013`, two synthetic Workspaces and committed v2 queue rows. The Agent claims work as `beresin_agent`. The production Go router serves the private endpoint on a dedicated loopback HTTPS listener using the test database owner pool. Node trusts the test certificate authority and the worker sends a dedicated synthetic Bearer credential. The controlled v3 provider produces normal Mastra tool calls.

Against the starting runtime, the integration test exited with status 1. Mastra turned all three Go denials into another inference step and completed the runs. The fix aborts v2 inference and preserves the typed denial so the worker can settle a safe outcome.

## Results

| Case                                                     | Private HTTPS result                                                 | Worker result                                                                                | Extra inference attempts           |
| -------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------- |
| Bound Field and Block                                    | Two `200` responses with exact values from Brief revision 1          | Two successful Model tool events, then `Completed`                                           | `0 → 0` for each read              |
| Successful and denied reads in one model step            | Field `200`, then Block `401 worker_authentication_required`         | One succeeded tool event and one failed tool event, then `Failed` with `AuthorizationDenied` | `0 → 0` for each read              |
| Invalid worker credential                                | `401 worker_authentication_required` with `WWW-Authenticate: Bearer` | `Failed` with non-retryable `AuthorizationDenied`                                            | `0 → 0`                            |
| Selected Brief owned by the other Commission             | `403 evidence_access_denied`                                         | `Failed` with non-retryable `AuthorizationDenied`                                            | `0 → 0`                            |
| Revision 1 invocation after Brief advanced to revision 2 | `409 stale_run_input` on the original revision                       | `Failed` with non-retryable `StaleInput`                                                     | `0 → 0`                            |
| Missing Brief binding                                    | Zero HTTPS requests                                                  | Worker validator dead-lettered the command before inference                                  | Zero model calls and no ledger row |

Every HTTP response carried `Cache-Control: no-store`. Each Go denial returned only the contract problem fields, and each denied run made exactly one initial model call. Mastra exposed only `locator` in the tool's model input schema. The outbound POST matched the committed command, full input binding, exact source revision, and typed locator. The successful model continuation received only the requested evidence. The denial cases produced no completed analysis outcome or fallback request.

## Sanitized evidence

- Command `10000000-0000-4000-8000-000000000201` and run `30000000-0000-4000-8000-000000000201` are fixture IDs. Each case used a fresh database.
- The positive source was Brief `20000000-0000-4000-8000-000000000204` revision `1`. The Field locator `/preferredDeadline` returned `2027-02-10`. The recorded run used persisted Block locator `7338c16b-98e2-4be8-8ffd-b932b207ea4a`. Each fresh seed creates its own Block ID. Its passage and citation quote were both “Ilustrasi motif kakao ini akan dicetak pada kemasan cokelat batangan edisi pameran di Makassar.”
- The test read the same run and command's durable PostgreSQL ledger immediately before and after each actual request, and again after command settlement. All three snapshots contained `extraAttempts: []`. The terminal codes were `Completed`, `AuthorizationDenied`, or `StaleInput` as shown above.
- Before and after the worker claim, PostgreSQL returned equal business snapshots. The two Commissions, their Briefs, evidence revisions and runs, and the existing Designer Draft were unchanged. Applied events, recorded business tool calls, Clarifications, Proposals, Holds, Agreements and Projects stayed at zero. The worker emitted its expected queue events.
- The suite used the private HTTPS listener and the controlled provider. Module acceptance on integrated `dev`, worker deployment entry-point wiring, the live provider, production API database-role wiring, and business event application remain outside this evidence.

## CodeRabbit follow-up

The mixed-outcome case returns both tool calls from one provider step. The first read finishes before the second request reaches Go with an invalid synthetic credential. The Field returns `2027-02-10`; the Block returns the `401` problem. PostgreSQL records both tool outcomes and a terminal `AuthorizationDenied` with an empty retry ledger. The run never accepts a model decision and leaves business state unchanged.

On child-process failure, the Go test includes sanitized Vitest output with its exit status. To verify that path, a temporary test executable emitted an intentionally failing diagnostic and the disposable environment values. The parent retained the diagnostic and exit status, and redacted both test credentials and the test database URL.

## Tested revision

The initial five scenarios were captured in the worktree based on `f2855550cf9793c84248f12554ab2c4ce2989954` and published in PR head `43a536dd5ba295d6ed12b3d741ab847afd5d6f46`. Tool versions were Go 1.27.4, Node 26.8.2, Vitest 5.1.2 and PostgreSQL 17.12. The four changed runtime and test files had these SHA-256 digests.

```text
521f0284dc97790075aa375835efedd0de1b7b4ac0374e9bd3eca5f8805b433a  apps/agent/src/v2/brief-evidence-tool.ts
ca5329823ce5ce00ad693d8f014ead8ee83c31da6d931e2edcd68586cc9eea74  apps/agent/src/v2/model-adapter.ts
b59a0f235798200219d88760b6e0990e374788c856b75493013ac30af29d2e24  apps/agent/test/integration/private-brief-evidence.test.ts
a3f018c34a3e727ca242813742ad50f0c4cc6c2a911c1fbcf953fd92ae4572a0  apps/api/internal/httpapi/brief_evidence_worker_test.go
```

## Reproduction

Start a disposable PostgreSQL 17 cluster on loopback, install the workspace's pinned Node dependencies and run from the repository root. For the run below the cluster listened on port `55430` and used a local test role that can create databases. Use the actual temporary address for a new run.

```sh
export TEST_DATABASE_URL='postgres://beresin_test@127.0.0.1:55430/postgres?sslmode=disable'
BERESIN_BRIEF_EVIDENCE_E2E=1 go -C apps/api test -race -count=1 -v \
  -run '^TestPrivateBriefEvidenceWorker$' ./internal/httpapi
```

The Go harness starts the private listener and selects one Vitest case per scenario. The cross-runtime command exited with status 0. All six subtests and their Agent cases ran and passed during the CodeRabbit follow-up. The normal Agent suite exited with status 0 with 346 tests passed and the opt-in test skipped. The 27 handoff, internal HTTP and v2 messaging contract tests also exited with status 0. The full Go suite with the race detector, Go lint, scoped TypeScript lint, and the Agent type check each exited with status 0.

```sh
go -C apps/api test -race -count=1 ./...
(cd apps/agent && node node_modules/vitest/vitest.mjs run --no-color)
node --test contracts/handoff/v2/contract.test.mjs \
  contracts/http/internal/v2/contract.test.mjs contracts/messaging/v2/contract.test.mjs
(cd apps/api && golangci-lint run ./...)
apps/agent/node_modules/.bin/tsc -p apps/agent/tsconfig.json --noEmit
node_modules/.bin/oxlint --type-aware --deny-warnings \
  apps/agent/src/v2/brief-evidence-tool.ts \
  apps/agent/src/v2/model-adapter.ts \
  apps/agent/test/integration/private-brief-evidence.test.ts
```
