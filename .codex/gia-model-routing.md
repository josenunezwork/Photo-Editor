# General Image Stage Routing

## Status and ownership

Owner-authorized implementation following the real Terra/Luna checkpoint comparison,
with the later instruction to favor speed and quality, permit parallel independent
model requests, and keep economical defaults without restrictive penny caps.
Baseline: `8b66561eb1927cfd1c6a28f106e8907876a21408`. No push or deployment.

Root owns integration, controller routing and accounting, documentation and final
qualification. Separate worktrees own Node contracts/provider/service and the UI.

## Current amendment — 2026-11-02

The original decision and measurements below remain historical. Current worker
defaults resolve Terra — latest for routine work and Sol — latest for repair and
expert review. An ordinary task starts on its configured routine route; absence
of a saved method does not itself establish method development. An admitted
method-proof obligation without a selected method, or an explicit development
action, can select development routing. Actual revisions and execution failures
retain their repair routing.

The default repair subquota is 24 within the existing shared 24-call task ceiling.
An explicitly configured tighter subquota remains binding. The planner sees the
minimum of its global remainder and the active repair-route remainder; malformed
response retries refresh that count. Exhaustion never substitutes a routine model
or resets calls, money, intent, deadlines or Stop. Existing task policies remain
pinned; changed worker defaults require a fresh pairing/task policy.

Ordinary expert reviews share the same 24 total model calls and full route-price
financial admission. There is no separate ordinary expert subquota; older clients
retain their previous local ceiling. Separate per-version, finite, collection and
cohort review limits remain unchanged. New ordinary tasks capture eight inspection
requests, while wire hints remain at most four and retained evidence bounds stay
fixed. Critic hints reserve actual capacity for a verdict and an available
malformed-response correction. Retaining evidence never renews calls or money.

A real controller probe exhausted the former eight-call repair subquota after
eleven total requests, with cost allowance remaining. It also exposed a separate
local activation renewal defect recorded in
[the local integration spec](gia-local-repair-integration.md#live-probe-and-recovery-corrections).
Focused qualification and the next live result remain separate evidence.

## Original decision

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


## Qualification record

Implemented and qualified at frozen runtime `34c76fd7a8aceefa7e227ae7930795d8b168d698`.
Node 24.20.0 `npm install && npm run gate` returned GREEN in 18m02s: 21,076 unit
tests, 32 existing skips, 212 editor and 282 Agent Run browser tests, five layout
viewports and all bundle/source-shape/WASM checks. The built-agentic suite passed
40 cases, including routing receipt assertions and native Keep/Undo/Redo. Both
standalone and agentic privacy inspections passed. Final Agentic Agent size is
800,218 bytes gzip against 802,000, leaving 1,782 bytes; the initial matched-build
snapshot above remains attributed separately. No startup/install fence changed.

Independent correctness review found no remaining P1/P2 findings after closing
checked-failure routing, uncertain-spend refunds, processing-tier pinning, catalog
recovery, malformed-receipt quarantine, policy/deadline races and unavailable-model
incumbent handling. It independently ran 86 focused cases. The bounded UX review
found no P1/P2 issue; responsive ready-state captures were inspected, while new
allowance/receipt controls were checked through source, component assertions and
the browser's receipt visibility assertion.

Two fresh provider generations verified actual Luna/Terra identities and receipts
for synthetic metadata-only tasks. The initial fixture omitted planner status,
then attempted repair before an initial routine grant; the worker refused both
requests before their model generations. One completed Luna response was reused
to recreate that grant, then the remaining Terra call ran. Total fresh
generations remained two. Their conservative usage estimate totals $0.00891;
this is not an invoice, live concurrency measurement or image-edit quality proof.
Deterministic real-HTTP tests separately establish independent-call concurrency.
No image generation, native publication, push or deployment was part of the smoke.

The source-bound qualification and raw logs are retained in
`.artifacts/retained/gia-model-routing-20261031/`. All owned test services are
stopped. Model preferences remain family plus latest; concrete IDs in receipts
are resolved settings for that worker session. Older workers require restart
and pairing because v1 through v5 cannot interpret the v6 envelope.
