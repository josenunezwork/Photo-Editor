# UX38 — Fresh Goal Recovery

Read AGENTS.md, PLAN.md, ux37-unsegmented-mixed-goals.md and the current
AgentRunWorkspace updateGoal/reset and terminal receipt paths first.

## Owner direction and baseline

The owner resumed with “continue again but less testing well test when i say
we're done.” That direction overrides routine repository verification timing:
do not run tests, quick checks, type/lint/doc checks, builds, browser checks,
smoke tests, dependency installs or gates until the owner authorizes testing.
Use source inspection and independent specialist review. Record acceptance
checks for later; never describe this round as dynamically verified. Coherent
local commits may preserve the reviewed work without per-commit test execution.
Keep main unchanged until authorized combined qualification passes.

The reused agent-engine-ux checkout is clean at
0d28311f765318ad5159c8b055eb63914857c3d6. Main remains clean at
5a941a46762dc0387c3fdd4671a1c821461d0c93. No scoped test/build/server is active.
UX37 is committed but its full gate was interrupted by Stop; its recorded
partial evidence stays historical. The resumed heartbeat inherits this testing
deferral. No publication is authorized.

## Evidence and bounded outcome

Source inspection shows updateGoal clears the run identity, timeline and stage
for an editable new draft, but leaves localPlannerNotice, localPlannerIntent and
fanPresentation. AgentLocalPlannerPresentation can still render the old notice,
redirect and refusal fan. AgentRunStatusPanel can render an old closed refusal
beside Idle because it hides only companion-probe statuses at idle. Native
reproduction remains deferred; this is a source-supported lifecycle defect.

A changed, editable goal should retire presentation specific to the previous
local goal. Preserve stored receipts and their exact terminal reason, document
and History state, provider/consent boundaries, Stop, live locked decisions,
current-source warnings and mandatory recapture guidance. Add no new banner,
setting, toast or transport. Prefer the existing closed refusal resolver to
ad-hoc prefix tests; do not suppress all idle statuses or invent a companion
availability event to make the old refusal disappear.

Architect and UX reviewer independently refine the exact source reset and
presentation conditions before one builder edits. Record the final design here.
Root owns this spec, index and PLAN; builder receives explicit file ownership;
reviewers remain read-only. One writer per checkout, no main integration.

## Deferred acceptance

When the owner authorizes testing, reproduce the original source through the
existing real unmatched-refusal path and compare the revised candidate. Replace
the refused goal with a supported draft without preparing; require focused and
editable goal, idle stage, enabled Prepare Exact Preview, no old goal refusal,
unchanged document/History and zero provider requests. Check phone and desktop.
Keep stored History's original goal/reason intact and current idle recapture
warnings visible. Cover existing active/review locks and positive run behavior.
Run meaningful focused checks and one combined frozen landing gate at closeout,
with pinned runtime and unchanged bundle limits; no qualification is implied now.

## Accepted source design

Use the existing localPlannerRefusalExplanation closed resolver. On updateGoal,
retire old refusal presentation only when the goal is unlocked, nextGoal differs
from goalRef.current, and the current status resolves to a known local refusal.
Clear localPlannerIntent, localPlannerNotice and fanPresentation inside the
existing unlocked teardown. Do not change statusCode or persistent records.
Omit a finished-stage requirement: a same-goal programmatic update can already
have returned the stage to idle, and a later real edit still retires that notice.
In AgentRunStatusPanel, suppress a recognized local refusal only at idle, beside
existing companion idle suppression. Keep all other status behavior unchanged.
The closed resolver rejects unknown/pseudo-refusal/prototype suffixes.

Architect and UX source review agree on this boundary. This is a small lifecycle
repair at existing reset and presentation seams, not a new feature or authority.
No new state, hook, component, copy or loading boundary is needed. Builder owns
AgentRunWorkspace.tsx, run/AgentRunStatusPanel.tsx, the two corresponding existing
focused test files and CHANGELOG.md. A few meaningful regression assertions may
be prepared for later execution; do not run them. Root handles documentation and
local commits after independent read-only review.
