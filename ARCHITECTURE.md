# Beresin architecture

## Shared design for competition planning

The lead approved the interfaces and rules in [Which architecture and technologies can all four contributors explain?](https://github.com/dipshit-labs/beresin/issues/12). They describe the intended build, not a running deployment.

The backend contributor confirmed Go ownership and can support either response route first. See [Can backend own the Go contracts for December 24?](https://github.com/dipshit-labs/beresin/issues/22#issuecomment-7840667143).

The lead selected Anthropic Haiku 5.5 (`claude-haiku-5-5`) as the competition model. Trials can use Anthropic's direct Messages API with sanitized fictional data. Do not test other models. Before any paid call, the team must check actual quota and pricing against the [competition API budget](#operating-constraints). Standard retention is permitted for these trials. Reset clears Beresin's session, not the provider's copies. See [Can the intended model workspace pass the privacy, credit and quota checks?](https://github.com/dipshit-labs/beresin/issues/23#issuecomment-7841538449).

Keep external inference disabled until the team verifies outbound requests and diagnostics during implementation. The trial limits do not authorize use for judging.

## System architecture

```mermaid
flowchart TB
    Browser["Designer or client browser"] -->|HTTPS| Proxy
    subgraph VPS["VPS managed by Dokploy"]
        Proxy["Traefik"] -->|Pages and assets| Web["Next.js frontend"]
        Proxy -->|/api| Go["Go backend"]
        Go -->|Dispatch assessment or approved operation| Agent["TypeScript agent and internal tools"]
        Agent -->|Invoke approved operation by ID| Go

        subgraph DB["PostgreSQL"]
            Business[("Business records and permissions")]
            Input["Restricted assessment input"]
            State[("Agent state and checkpoints")]
            Business --> Input
        end
        Go <-->|Read and write| Business
        Input -->|Task-scoped read only| Agent
        Agent <-->|Read and write| State
    end
    Agent -.->|Sanitized fictional input after verification| Model["Haiku 5.5"]
```

### Deployment units

Use one monorepo and one versioned release. These are the planned source locations and deployment units.

| Location     | Owner and responsibilities                                                                                                                                                                | Network access                                                                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`   | Frontend. Next.js and TypeScript render designer and client pages, collect decisions and display observed outcomes.                                                                       | Dokploy's Traefik routes pages and assets here. Browser requests go directly to the same origin's `/api/v1`.                                 |
| `apps/api`   | Backend. Go owns sessions, business permissions, authoritative workload checks, commission records and outcomes. Backend maintains the business schema and its restricted read interface. | Traefik preserves `/api` and its subpaths. A private listener accepts the approved operation callback.                                       |
| `apps/agent` | AI. Node.js and TypeScript own assessment tools, orchestration, projections, checkpoints and agent schema migrations. The agent invokes approved operations without inference.            | Private dispatch from Go. PostgreSQL permits scoped business reads and private agent state writes. External inference requires verification. |
| `contracts`  | Frontend, backend and AI review shared changes. Product checks examples and visible outcomes.                                                                                             | Specifications only. Never deploy them as live authorization rules.                                                                          |

Use the existing VPS and Dokploy with one HTTPS origin, an isolated application network and persistent PostgreSQL storage. Route `/api` ahead of the catch-all page route. Do not strip the prefix. Do not expose the agent, internal Go listener or database on host ports. No extra reverse proxy, Next.js forwarding, duplicate authentication, queue broker or messaging integration. A single host is a failure risk, not evidence of available capacity. Verify host headroom and restore access before relying on it.

## Interfaces and compatibility

| Interface                                                      | What callers can rely on                                                                                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Browser and Go](contracts/browser.openapi.yaml)               | Versioned session, planning, review, Pairing, response, operation and Confirmation requests. Designer and client views have distinct permissions. |
| [Go and the agent](contracts/agent.openapi.yaml)               | Synchronous assessment and result, approved execution dispatch and a single operation callback. Internal tools are not HTTP operations.           |
| [PostgreSQL assessment input](contracts/assessment-input.yaml) | The agent can read the current task's service defaults and daily workload without calling Go.                                                     |
| [Shared values](contracts/domain.yaml)                         | Reviewed brief, service defaults, money, terms, capacity, judgment, assessment and durable operation results.                                     |

Treat these OpenAPI 3.1 documents and their JSON Schema references as the v1 wire agreement. Use JSON, opaque IDs, integer minor currency units, whole working minutes, local calendar dates and RFC 3339 timestamps with offsets for instants. Omission means unknown or inapplicable, never zero or consent. Reject invalid bodies, unknown commands, inconsistent references, wrong roles and out-of-range values before action. Validate dates, cross-field rules and current state in Go even after schema validation. Never trust UI controls, model text or a supplied workspace ID.

Review changes with all affected callers. Keep v1 readers and writers compatible, including strict object schemas. Introduce a new version for incompatible changes and migrate callers together. Release matching images, migrations and specifications from the same revision. A stale browser must refresh rather than replay a changed approval. No frontend or Go contract depends on a provider's prompt, messages, tool order or call count.

## Agent data access and state

The AI contributor can add, combine or replace local tools without a Go change or deployment when they use permitted inputs and return the agreed result. For example, two price comparisons can use the same service defaults. New business fields, broader access, changed scheduling rules or a new consequential action need shared review. The model gets neither SQL access nor database credentials.

Use separate runtime roles and separate migration credentials in the same PostgreSQL database. Neither runtime role owns the protected tables or can grant itself permissions. Keep the following responsibilities distinct:

- **Business data.** Only Go can change accounts, approvals, task grants, Offers, evidence, Commitments and operation results. No direct agent access to business tables, authentication data, Pairing secrets or unrestricted views.
- **Task input.** Go issues a short-lived, unguessable assessment grant bound to the task, live session, workspace, permitted service, date window and snapshot. The agent calls the read-only PostgreSQL function `agent_read.assessment_input(grant)` with that credential. The database validates the grant against Go's protected records on every call. It returns the [typed input](contracts/assessment-input.yaml) or denies the read. Never authorize by an agent-supplied workspace, task ID or connection setting. Reject execution grants here. Restrict function execution to the agent role and keep the function and its dependencies outside agent write permissions.
- **Agent state.** The agent writes only in the `agent` schema. Keep minimal run status, scoped task references, sanitized working context, human-review checkpoints, safe tool outcomes, token and cost totals and evaluation results. Isolate reads and writes by the live grant's task and session, including on pooled connections. Enforce that isolation in PostgreSQL, not just in TypeScript. A runtime cannot rewrite access policies. Never store grant secrets, raw chat, model reasoning or copies of business tables. Agent state cannot establish approval, Acceptance, capacity or success.

Close the database read before inference. Check the live task before further processing or resuming. Use one snapshot per assessment. On expiry, revocation or reset, deny further reads and writes, discard late results and never reuse cached task data. Clear demo state with its session, including checkpoints. Remove transient working context when a task ends or is abandoned. Retain only non-identifying aggregate measurements beyond the session. If the database cannot enforce scope, stop the task rather than falling back to unrestricted credentials.

## Accounts, demo isolation and Pairing

- Go signs in manually provisioned designers and issues revocable server sessions. Hash passwords with a password-specific algorithm. Use separate Secure, HttpOnly, SameSite cookies scoped to each role's API path. Validate origin on browser mutations and check the live role and workspace on every request. Never cache private responses in a shared cache. Keep private data out of Next.js page metadata, logs and static output.
- Normal accounts retain their workspaces. Deploy the same build separately for judging with a server-only demo setting, separate database and secrets. Only this deployment can seed or reset fictional workspaces. Each demo login gets a new workspace, even with shared credentials. Refresh retains it. Reset replaces only that session's data and invalidates old grants, requests and pending operations. Expiry removes access and clears the session's data. Never let a request switch deployment mode. Do not use real commissions to test inference.
- A generic `/offer/` page reads an opaque invitation from the URL fragment and submits it to Go in the request body. No private preview or access by link. The client requests a browser-bound code and sends it in the existing chat. The designer checks the sender, exact version and code. Limit attempts, consume a matching request once within 15 minutes and replace prior access only after approval. Poll for the result. The grant lasts at most 30 minutes from approval, not from refresh.
- A client session sees only that version's permitted view. Pairing, explicit response and Registration authorization are separate records. Revocation, expiry, replacement and stale tabs cannot bypass checks. Preserve valid prior evidence when browser access ends. A disputed identity stops reliance on it. Chat reports retain their source and never impersonate page responses.

## Workload and delivery

The agent projects availability and compares alternatives locally. Go independently validates the proposed plan and calculates authoritative capacity. Both use the same rules and examples below. The designer sets an IANA time zone, weekly working hours and optional date overrides. Use `Asia/Jakarta` for the demo. An explicit day off has zero minutes. A missing schedule is unknown. Convert local working intervals to actual minutes using the applicable zone rules. Do not count elapsed time, overlapping intervals or future capacity twice.

1. Prefill service terms, effort and optional Usual turnaround. The designer can adjust effort for this Inquiry. Only the approved commercial terms set the delivery date and its time zone. Keep the private Allocation out of the client view.
2. Resolve overrides before weekly hours. For each affected date, subtract known allocations of registered work and External commitments once. Include corrections. Mark uncertain overlaps, including undated obligations. Never treat a missing estimate as zero. A draft, open Offer or Acceptance consumes no capacity.
3. Starting at the earliest permitted start, fill known remaining minutes in date order through the end of the delivery date. Suggest an adjusted later finish only where supported. Never silently extend the deadline or move another Commitment. A designer edit must use distinct dates in the window, sum to the known effort and respect the available minutes. Recalculate after edits.
4. Block a known shortfall. With incomplete figures, show the known workload and uncertainty and require a current explicit judgment. Even a calculated fit needs designer judgment on that scope and timing. Bind review to the plan, time zone and relevant availability and obligations. Recheck those facts at registration. A relevant change requires reassessment and explicit retry. A demonstrably unrelated date change does not. Keep agreed terms intact when settings change.

## Agent assessment and approved actions

Keep pasted conversation in the browser. Ask the designer to check prefilled structured fields and distinguish client statements, corrections and agent suggestions. Drop source text on confirmation or abandonment. For external processing, build a separate allowlisted projection of necessary sanitized requirements, applicable terms and derived availability. Exclude identifiers, links, secrets, private notes, other projects and raw tool payloads. If a field cannot be safely separated, stop before sending and ask for clean input. Never put payloads, credentials, invitations or private history in diagnostics.

Authenticate each HTTP direction separately. Go dispatches a reviewed brief, task scope, snapshot ID, grant and deadline. The agent chooses its local tools, validates their arguments and returns one advisory result with the snapshot ID, supporting evidence and any proposed plan. No per-tool calls to Go. Do not forward grants or snapshots to a model. Show the designer observed steps and safe outcomes, not internal reasoning.

Go checks the live session and snapshot, supporting price and dates, and any proposed plan against current records. Only Go produces the browser's `capacity` and `reviewToken`. If the evidence changed or the calculation disagrees, withhold the unsupported recommendation and require a fresh assessment. A model can suggest a read, never authorize a write.

The AI contributor owns tool selection, call order and parallelism within the agreed contracts. Independent reads can run concurrently. Enforce the approved trial limits on iterations, tool calls, parallelism, tokens, elapsed time and spend. Include retries in every budget. Reserve cost before dispatch, enforce the remaining deadline and stop on exhaustion. A failed, unsafe or unsupported assessment produces no approval or effect. Return the appropriate correction, review or unavailable result.

Before any paid call, intercept the serialized request without contacting the provider. Check every round against the allowed fields. Unsafe or ambiguous input must produce no request. Check SDK, proxy, host, tracing and error logs for sensitive data on success, rejection and failure. Verify that concurrent calls and retries cannot exceed the budget or use the judging reserve.

1. End the assessment request at the result or need for human input. Do not hold a connection open while waiting. A correction starts a fresh assessment. Go records any approved effect and its operation ID before dispatch. Rejection has no effect. Default approval permits publication of one immutable Offer version only. Conditional registration requires separate explicit authority. Match later verified Acceptance to that exact version. Preserve page evidence or the designer's chat report independently of any registration outcome.
2. Go sends a fresh execution grant bound to one recorded operation. The agent calls `POST /internal/v1/operations/{operationId}/execute` once without inference or replacement terms. Go resolves the stored effect, either publish or register. Reject assessment grants, mismatched IDs and revoked permission. A checkpoint never resumes an effect on its own. Report an outstanding operation if dispatch fails or times out.
3. Serialize competing writes for a workspace in PostgreSQL. Lock the same workspace row before reading current facts for registration, authorization changes, responses, corrections or reset. Never hold a lock over an agent or provider call. Recheck active version, validity, verified uncontradicted Acceptance, live authorization, judgment and capacity at the point of effect. Suspension, withdrawal, conflicting evidence and revoked authority must stop uncommitted work under the product rules.
4. Commit the project, workload effect, consumed authority, history and successful operation together. Enforce one registration per Offer version and one result per scoped operation. Count workload from committed records, not a second unguarded increment. Make the same confirmed terms available after commit. A failed notice does not undo a Commitment.
5. Bind a retry key to its actor, workspace, action and payload. Reuse returns the original result. Reject changed payloads under the same key. On a lost response, read the original operation. Hold disputed capacity until reconciliation. Never retry an unknown effect. Retry a proven technical failure only within bounds and with current permission. A business stop requires reassessment. Repair only a proven missing effect. Never rerun registration to repair Confirmation.

## Shared acceptance example

On Friday, December 25, 2026 in Jakarta, the designer has 360 working minutes and 240 committed minutes. A poster takes 90. The agent finds 120 remaining and proposes only the poster, excluding the extra sizes. The designer reviews the split and approves publication with explicit conditional authority. Pairing alone changes nothing. Matching Acceptance triggers one registration. The client sees the approved terms and Confirmation. Refresh shows 30 minutes remaining. A second 90-minute Friday Inquiry is short by 60 minutes.

If another Commitment takes 60 minutes before the first registration, the verified response remains recorded but the operation is blocked. Show the designer the changed capacity and require reassessment. Show the client no Confirmation or private reason. A duplicate cannot book work. A Monday-only change outside the plan does not invalidate Friday. If the first registration instead committed but the response was lost, reconcile the original ID and show one project.

For isolation, try the same task ID with another session's grant. No data or checkpoint from the first session may be returned. Reset during assessment must invalidate the old grant and prevent a late result from restoring the previous workspace. Replaying a saved checkpoint after revocation must never publish or register.

## Delivery sequence and review

The lead approved this plan in [What must integrate first, and what changes if the team falls behind?](https://github.com/dipshit-labs/beresin/issues/14). The plan does not record test results or contributor sign-off.

### December 20 handoff

First responses are due December 20, 2026 at 21:00 WIB. That is a response deadline, not sign-off. Before dependent work starts, affected contributors must explicitly review the relevant contracts, pass/fail examples, owners and first route. State agreement or name what needs to change. Silence is not approval. Escalate late or disputed reviews immediately to the lead for follow-up or reassignment. Only dependent work waits.

- Frontend and backend review the browser API. Backend and AI review the agent API and scoped assessment input. Frontend, backend and AI review the shared types and what their values mean.
- Product checks the visible pass/fail examples and leads journey testing. Frontend and backend independently review sensitive changes made by the lead.
- Before shared approval, frontend can work on local layouts, backend can prepare storage and transactions, AI can develop local calculations and synthetic examples, and Product can prepare journey scenarios. Contributors choose local implementation details within the agreed rules. Changes to shared data, permissions, visible outcomes, ownership or integration order require shared review.

### December 24 integration

Connect the scoped reads and assessment first, then designer approval and actual Offer publication. Build the private Offer page with Pairing and the designer-reported chat route in parallel. Both routes use the same recheck and registration, which records one workload effect before Confirmation. Refresh and assess a second Inquiry that competes for the same capacity. Test the private page first if both routes are ready because it adds access risk. Otherwise test the first route ready.

Aim to integrate both routes by December 24, 2026, WIB. The minimum is one complete journey in the shared test system, with an agreed owner and reviewed contract for the second route. Run the [shared acceptance example](#shared-acceptance-example) on persisted test records. Verify that rejection publishes nothing, missing Registration authorization or a relevant capacity change blocks registration, and duplicate attempts cannot book work twice.

A deterministic assessment can qualify for this milestone if it uses real scoped reads and calculations and the agent executes approved actions through Go. This criterion does not select a fallback or establish AI quality or final readiness. If the minimum fails, stop feature expansion and focus on integration.

### December 25 through 30

Plan December 25 through 29 for finishing the second route, testing both routes independently, verifying deployment, evaluating Haiku 5.5 and fixing failures. The lead handles deployment. This allocation adds no confirmed capacity. Test each part as soon as it is ready.

Before December 30, test Haiku 5.5 on the intended host with one and five sessions. Cover the narrower Friday Offer, clarification, refusal, unknown effort, a competing second Inquiry and unsafe input. Record the tested limits, useful replies, failures, median and maximum wait, calls, tools, tokens and projected cost through judging. Do not declare readiness unless the [deployment and judging requirements](#deployment-and-judging-requirements) pass.

Freeze features internally on December 30, 2026, WIB. Both routes must meet the [deployment and judging requirements](#deployment-and-judging-requirements), including at least 9 of 10 representative journeys per route with no critical failure. All four contributors rehearse and independently run and explain the journey. Cut optional work if its specification, implementation or tests are incomplete. A mandatory failure requires a lead decision on a simpler option that still meets the requirements or a finding that submission is at risk. Do not silently cut a required step or route.

## Operating constraints

- New spending requires explicit lead approval. Existing resources and development seats do not guarantee deployment quota.
- Use one US$25 competition API budget across development, experiments, testing, rehearsal and judging. There is no separate trial spending cap. Count retries and reserve enough for judging before spending on earlier phases.
- Any deployment must support independent judging through January 19, 2027 at 23:59 WIB. The code, architecture and core features freeze on January 6, 2027 at 23:59 WIB.
- The lead is the primary operator. A second contributor must practice restoring the same version and checking deployment quota before January 5, 2027, unless the lead explicitly accepts the risk of being the sole operator.

See [What can the four contributors build and support by December 30?](https://github.com/dipshit-labs/beresin/issues/3)

## Deployment and judging requirements

See [What evidence would show that the journey works and helps?](https://github.com/dipshit-labs/beresin/issues/11) for the decision and [Beresin product and user-flow specification](https://github.com/dipshit-labs/beresin/issues/16) for full behavior.

- An independent judge must be able to use the supplied access on the frozen build to play both roles, complete both routes, use fictional examples and custom inputs, exercise refusal and conflict, and make a second Inquiry. The judge must be able to refresh, reset, and repeat without affecting other sessions. Judging must require no personal keys, real recipient, or team help. Do not bypass real permissions.
- Plan provisionally for five simultaneous independent sessions, 30 complete journeys per day across sessions, and 100 total AI assessments per day across sessions, including assessments within those journeys. Check the deployed plan's rate limits, quota, and expiry. Use rehearsals to verify reliability and count actual calls, including retries. Include rehearsal usage when checking quota and projected costs through the end of judging. Prefer sufficient existing or free resources. Paid use requires explicit lead approval of the projected total within the shared competition API budget.
- Count elapsed system wait, including network time, startup, retries, and verification. Count each wait once and exclude human time. Target a median of 5 seconds for the initial assessment, with a maximum of 15 seconds. Limit publication and response submission to 3 seconds each, registration to 5 seconds, and cumulative wait through visible Confirmation to 25 seconds. Measure the second Inquiry separately. Show progress during waits and handle timeouts safely.
- Require at least 9 of 10 representative journeys to pass on each route and aim for 10 of 10. Include fresh sessions and concurrent runs. A timeout fails the run. A critical failure blocks readiness regardless of the pass rate.
