# Beresin architecture

## Operating constraints

- New spending requires explicit lead approval. Existing resources and development seats do not guarantee deployment quota.
- Any deployment must support independent judging through January 19, 2027 at 23:59 WIB. The code, architecture and core features freeze on January 6, 2027 at 23:59 WIB.
- The lead is the primary operator. A second contributor must practice restoring the same version and checking deployment quota before January 5, 2027, unless the lead explicitly accepts the risk of being the sole operator.
- Sensitive changes made by the lead require independent review.

See [What can the four contributors build and support by December 30?](https://github.com/dipshit-labs/beresin/issues/3)

## Deployment and judging requirements

See [What evidence would show that the journey works and helps?](https://github.com/dipshit-labs/beresin/issues/11) for the decision and [Beresin product and user-flow specification](https://github.com/dipshit-labs/beresin/issues/16) for full behavior.

- An independent judge must be able to use the supplied access on the frozen build to play both roles, complete both routes, use fictional examples and custom inputs, exercise refusal and conflict, and make a second Inquiry. The judge must be able to refresh, reset, and repeat without affecting other sessions. Judging must require no personal keys, real recipient, or team help. Do not bypass real permissions.
- Plan provisionally for five simultaneous independent sessions, 30 complete journeys per day across sessions, and 100 total AI assessments per day across sessions, including assessments within those journeys. Check the deployed plan's rate limits, quota, and expiry. Use rehearsals to verify reliability and count actual calls, including retries. Include rehearsal usage when checking quota and projected costs through the end of judging. Prefer sufficient existing or free resources. Paid use requires explicit lead approval of the projected total and spending cap. No paid use is authorized.
- Count elapsed system wait, including network time, startup, retries, and verification. Count each wait once and exclude human time. Target a median of 5 seconds for the initial assessment, with a maximum of 15 seconds. Limit publication and response submission to 3 seconds each, registration to 5 seconds, and cumulative wait through visible Confirmation to 25 seconds. Measure the second Inquiry separately. Show progress during waits and handle timeouts safely.
- Require at least 9 of 10 representative journeys to pass on each route and aim for 10 of 10. Include fresh sessions and concurrent runs. A timeout fails the run. A critical failure blocks readiness regardless of the pass rate.
