# UX17 — Agent Turn Accounting

Date: 2026-09-28
Status: complete
Baseline: `953aef316df135322cae382d8ac38ea921c7f956`

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/e2e-discipline.md`, and
`docs/agents/automation-contracts.md`. This is the next bounded pass under the
owner's continuing request to improve the agent engine and its UX.

## Evidence and scope

`AgentRunWorkspace` increments the ordinary run's visible turn count before
checkpoint capture and pacing complete. Stop during that preparation can leave
the UI, settings, receipt or checkpoint reporting a turn for which no planner
attempt began, while the provider journal still reports the prior count.

Use a pending `nextTurn` during preparation. Commit the turn count and consume
one-shot feedback only at the final authority/consent boundary immediately
before a planner attempt starts. Preserve the count of an attempt that starts
and then fails. Falsify this hypothesis with a deferred-checkpoint mounted
regression before accepting the repair.

Each ordinary route commits at its own invocation boundary: local planner,
browser transport, hosted transport after its presence check, and companion
transport after its lazy module loads. A shared commit before route selection
would still count failed route preparation. Keep Autopilot's existing early
visible-turn increment and reservation timing separate from this repair.

## Ownership and constraints

The engine builder is the sole writer in the reused `agent-intake-clarity`
worktree on `codex/agent-turn-accounting`. Own `AgentRunWorkspace.tsx` and its
co-located turn-accounting tests. Root provides this spec/index, then yields
ownership until the builder returns a reviewed commit. Other agents are
read-only. No test execution or builds while the prior integration gate runs;
root will explicitly release that restriction when the shared runner is free.

Keep exact wire turns, checkpoint IDs, first-turn continuation, provider-request
telemetry, and Autopilot reservation semantics. Move feedback consumption only
with identity checks so a newly queued value cannot be cleared by an older
attempt. Preserve explicit Stop's deliberate clearing of run-scoped feedback;
`baselineReadResultsRef` remains retained. Do not alter consent, budgets,
execution authority, history, provider binding, copy, schemas or dependencies.
Keep the separate verify-part ref-clearing semantics in their existing place.

## Verification and landing

Add a mounted regression that defers checkpoint capture, stops the run before
dispatch, then resolves capture and proves zero provider attempts and zero
charged turns. Assert that an attempt which starts and fails still counts.
Prove the new regression fails against original product source. Run the focused
workspace, feedback and segment-continuation suites, then `npm run verify:quick`
before committing, using Node 24.20.0. An independent reviewer inspects the final
diff and the Stop/continuation boundaries.

Root integrates serially after UX16 lands, updates PLAN and CHANGELOG, freezes
the combined tree, and runs the required landing gate plus standalone privacy
inspection and a dev boot check. Record failures and limits honestly. Main stays
at its last qualified state until this pass qualifies. Publication is local.

Integration deviation: UX16's first corrected core tree passed the full gate,
then its extra agentic build exposed stale browser fixtures. Those test-only
repairs and this completed slice are combined before the next main landing.
This keeps one frozen final tree for both the core gate and artifact suite.

## Results

- Ordinary preparation now carries `nextTurn`; local planner, browser, hosted
  and companion routes commit the visible turn and identity-guarded one-shot
  feedback only at their own invocation boundaries. Hosted first proves its
  transport exists. Companion first finishes its lazy import, then rechecks
  Stop and invocation authority before it commits or calls its responder.
- Requesting stage/status retain their baseline preparation timing. The live
  narration publisher has no replay buffer, so the requesting surface must
  mount its subscriber before a responder can emit. This progress state is
  separate from charged turns and feedback consumption.
- Autopilot retains its existing early visible turn timing. `nextTurn` now
  supplies checkpoint IDs, request turns, first-turn continuation, and local
  planner turns. Provider telemetry remains at request start/settlement.
- The mounted deferred-checkpoint regression stops before dispatch, resolves
  the capture, and proves zero provider calls, no completed receipt, and the
  public settings counter at `0/20 turns`. The started rejected-stream case
  proves `1/20 turns` while the request is live and wire `turn: 1`.
- Red proof against the restored baseline failed the deferred-checkpoint test:
  the settings disclosure had already advanced to `1/20 turns` where the
  regression expects `0/20 turns`. The preserved command output is
  `/tmp/ux17-logs/red-original-deferred-checkpoint.log`.
- The run HUD's journal telemetry is distinct from this UI counter: it derives
  its axes from the full journal, so it remains at turn zero before a receipt.
  The settings disclosure is the counter oracle for this regression.
- Node 24.20.0 verification passed: focused workspace/feedback/segment suites
  (3 files, 85 tests) and `npm run verify:quick` (16 files, 301 tests). Logs:
  `/tmp/ux17-logs/focused.log` and `/tmp/ux17-logs/verify-quick.log`.
- No controllable delayed-companion-import test seam exists without adding
  production test plumbing. The import boundary is covered structurally by
  the post-import Stop and authority checks; companion stream behavior is
  exercised by the focused workspace suite.
- Root integrates `992312a6` as `5568c14b`. The rejected-stream regression retains
  its original synchronous callback; a diagnostic microtask wrapper is removed
  so it continues to cover immediate narration as well as the charged count.
  Its combined quick check passes all 78 workspace cases, application/scripts
  types, lint and documentation checks.

## Final qualification

UX16 and UX17 share the frozen commit `1a6fd36c`. Its complete Node 24.20.0
gate is green in 17m04s: 1,546 unit files with 19,586 passes and 32 existing
skips, 200 default browser cases, 266 Agent Run cases, all five UI census
contexts, and every bundle/shape/WASM/precache limit. The same commit passes
all 24 agentic artifact browser cases in 1.7 minutes, including the offline
geometry/WebGL recovery case. Standalone privacy inspection and dev boot with
HTTP 200 also pass. No budget or dependency changes were made.

Exact timings, bundle sizes, preserved failure attempts, screenshots and
evidence paths are in [the UX16 closeout](ux16-agent-engine-and-intake.md).
Only Markdown changes after the frozen qualified commit. The work is ready for
local-main integration; the continuing thread heartbeat remains active.
