# General Image Stage Routing

## Status and ownership

Owner-authorized implementation following the real Terra/Luna checkpoint comparison,
with the later instruction to favor speed and quality, permit parallel independent
model requests, and keep economical defaults without restrictive penny caps.
Baseline: `8b66561eb1927cfd1c6a28f106e8907876a21408`. No push or deployment.

Root owns integration, controller routing and accounting, documentation and final
qualification. Separate worktrees own Node contracts/provider/service and the UI.

## Decision

Use Luna — latest for routine planning, SAM prompt selection and independent
criticism. Use Terra — latest for a current-intent repair after an actual local
failure, no-change/repeat result or revised/rejected candidate. The model cannot
request its own model identity. Routing never parses prose to infer difficulty.

Retain the repair route across inspection, region operations, observations and
malformed-result correction. Return to routine planning after a candidate or other
terminal repair action. Current-intent evidence can trigger another repair within
remaining limits. Steering clears stale repair evidence but never renews spend,
call count or deadline. Critic payloads contain no routing reasons or receipts.

Default to eight Terra requests within the existing 24 model requests per task,
a separately editable $5 model allowance per assignment, and four concurrent model
requests for independent tasks. Limits are configured and disclosed, not inferred
from presumed provider rate limits. One task's dependent turns remain ordered;
local compute and each native SAM runner retain exclusive ownership. Cancellation
is task-specific and worker shutdown waits for all admitted operations.

The model allowance is separate from optional image services. Reserve before each
actual dispatch, including malformed-result retries and critic inspection. Token
preflight admits at most 64,000 input tokens and 8,192 output tokens. Conservative
per-call ceilings are 21,000 micro-USD for routine and 210,000 for repair, covering
the documented highest short-context cache-write rate plus all output tokens.
A verified completed receipt may reconcile to its smaller preflight reservation;
unknown, aborted or malformed receipts retain the original ceiling. Continue
carries the assignment's remaining allowance into a fixed new worker-task grant.

Resolve each model family from the available catalog once per worker session and
cache the result. Expose the concrete model set and immutable policy fingerprint
before Start. Unknown model pricing, unavailable models, quota exhaustion and
transport uncertainty cannot trigger a silent model substitution. Operator
configuration may raise routing/concurrency limits within documented hard bounds.

Use a strict general-image-v6 model-turn envelope containing proposal and a
host-created receipt. Pin task, intent, route, policy, concrete model, reservation
and validated usage; never put receipts in planner evidence or project pixels.
V1 through V5 peers require an update. Source/protection, sharing, Stop, native
Keep, history and publication fences are unchanged.

## Verification

Prove route choices from typed checked outcomes, continuity through inspection,
independent cheap critics, receipt binding, unknown-spend retention, counters on
all retry paths, steering without allowance renewal, Continue without policy
changes, abort during preflight, unknown pricing, and explicit exhaustion.
Exercise simultaneous independent HTTP turns and task-specific cancellation;
prove same-task and shared compute/SAM operations cannot overlap.

Inspect the actual outbound bodies for privacy. Run focused tests and Node 24
quick verification for coherent commits, then freeze the combined source for the
full landing gate and built-agentic browser evidence. Keep live-provider evidence
separate from local mocks and scripted browser fixtures. Retain results here and
in PLAN.md after qualification; the prior comparison is not a routing acceptance
or a cost-savings claim.

## Measured artifact decision

The matched Agentic build grows from 797,646 to 800,222 bytes gzip on Node
24.20.0. The finite Agentic Agent fence is 802,000 bytes; the written attribution
and unchanged startup/install/other-artifact boundaries are in
[the fence history](../docs/plan/18-bundle-fence-history.md#11-disclosed-model-routing-and-request-receipts--2026-10-31).
This prices reachable routing controls and validation, not dormant code.
