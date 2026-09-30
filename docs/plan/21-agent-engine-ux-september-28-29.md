# Agent Engine and UX — Rounds UX16–UX30 (2026-09-28–29)

These closed entries preserve dated implementation and qualification receipts
from the current plan. They are historical evidence, not current checkout or
deployment proof. Active work remains in [PLAN.md](../../PLAN.md).

## UX16 — Agent Stop and intake clarity (2026-09-28) ✅

The first pass of the continuing agent-engine and UX work closes a browser
provider cancellation race, brings missing-prerequisite guidance next to Make
It, and keeps first-use starters collapsed until requested. Separate engine
and intake writers used isolated worktrees, independent review and serial
integration. Implementation and verification evidence live
in [the UX16 specification](../../.codex/ux16-agent-engine-and-intake.md).

The engine slice is committed at `42c5d2d6`. Regression tests fail against the
original source and pass with the cancellation fences. Node 24.20.0 focused
provider tests pass 58 cases; its per-commit quick check passes 581 cases across
39 files. Intake commits `f5b0520d` and `c4921062` keep the actionable
prerequisite beside Make It, remove redundant guidance, and preserve Look and
explicit starter browsing. Independent engine and UX reviews are clear; both
focused desktop/phone browser cases pass. The combined quick check passes
typechecking and lint with no unit files selected for the remaining prose and
browser-test edits. The first full gate passed all 19,585 unit tests and 200
default browser cases, then stopped on one stale prerequisite ancestor locator
among 266 Agent Run cases. The corrected locator adds visible-notice proof and
passes its focused rerun. The full gate on `953aef31` then passed in 16m58s,
including all five census contexts and unchanged bundle limits; standalone
privacy inspection and dev boot also passed. The optional agentic artifact
suite exposed twelve stale fixture failures, independently traced to existing
pace, copy, viewport and confirmation behavior. Bounded test-only repairs retain
all consent, request, document, offline and WebGL assertions. The combined
UX16/UX17 tree `1a6fd36c` passes the final full gate in 17m04s: 19,586 unit tests
with 32 existing skips, 200 default and 266 Agent Run browser cases, all five
census contexts, and unchanged bundle limits. All 24 agentic artifact cases,
standalone privacy inspection and dev boot also pass. Failure evidence is
retained in the specification. The changes are qualified for local main;
the 20-minute continuation heartbeat remains active and publication is local.

## UX17 — Agent turn accounting (2026-09-28) ✅

Ordinary runs now commit their turn count and consume one-shot feedback at the
actual planner/provider invocation. Stop during checkpoint preparation consumes
no turn; Stop during companion loading is checked again before dispatch. The
existing progress timing stays intact so live narration is subscribed before
the first streamed text. Autopilot reservation timing and journal telemetry
retain their existing semantics.

Independent review found no remaining code defects. The final settings-counter
regression fails on original source and passes with the fix. Node 24.20.0
focused workspace, feedback and continuation checks pass 85 tests; the builder
quick check passes 301 tests. The slice is integrated at `5568c14b` with UX16's
artifact fixture repairs and passes the combined qualification above. See
[the UX17 specification](../../.codex/ux17-agent-turn-accounting.md) for exact evidence,
the stream-subscription finding, and the separate journal-counter semantics.

Next bounded candidates are a truthful optional coverage estimate for very
small selections and omission of a truly empty Decide region. The UX16 spec
records the exact scope and focus/recovery checks; Watch remains deferred.

## UX18 — Selection observations and relevant decisions (2026-09-28) ✅

Tiny selections retain their bounds without a misleading zero coverage estimate
in provider observations. Decide now appears only when it contains review,
result, receipt or recovery content; removing its last content returns owned
focus to Watch while respecting newer focus. Exact region admission and Watch's
controls remain intact. Two isolated writers, independent review and real
browser regressions caught and repaired Chromium's focused-node removal timing.

The full Node 24.20.0 gate passes on `f13b60d9` in 17m04s: 1,548 unit files,
19,610 tests with 32 existing skips, 200 default and 268 Agent Run browser
cases, all five census contexts, and unchanged bundle limits. Standalone
privacy inspection and dev boot pass. The first gate's prop-order assertion
failure and earlier focused browser failures are retained. See
[the UX18 specification](../../.codex/ux18-selection-observation-and-decisions.md)
for qualification, artifacts and limits. The heartbeat stays active and
publication remains local.

The queued layer-authoring cancellation and stale review-status findings from
this round are resolved and qualified by UX19 below.

## UX19 — Queued Stop and review status (2026-09-28) ✅

Stop promptly settles queued layer creation without changing the document or
History; a committed edit still reports its checked result. Watch identifies
an actionable plan or proposal, then reports local checks after manual approval,
without adding receipt rows. Two isolated writers and independent engine/UX
reviews completed the bounded changes.

The clean frozen tree `6558f558` passes the full Node 24.20.0 gate in 17m04s:
1,548 unit files, 19,617 tests with 32 existing skips, 200 editor and 268 Agent Run
browser cases, all five census sizes, and unchanged bundle limits. Standalone
privacy and dev boot pass. Original queued-cancellation failures and final
responsive screenshots are retained. See [the UX19 specification](../../.codex/ux19-queued-stop-and-review-status.md)
for exact evidence, limits and local landing records. Publication stays local;
the heartbeat remains active.

The proposal-wayfinder wording follow-up is resolved by UX20 below. The broader
Agent execution-gate audit found no additional missing cancellation signal.


## UX20 — Agent review guidance and read outcomes (2026-09-28) ✅

Review guidance now names Decide and Start Over, distinguishing approval from
returning to the editable request. Focus-only navigation keeps the pending review,
request count and document history intact. Image/rect inspection results use
read-specific cancellation, drift and failure outcomes; renderer error text cannot
impersonate a mutation result. The generic mutation classifier remains unchanged.
Final review caught and repaired a captured-revision regression before landing.

The frozen source `790cbc34` passes the one full Node 24.20.0 gate in 17m07s:
1,548 unit files, 19,639 tests with 32 existing skips, 200 editor and 268 Agent Run
browser cases, all five census sizes, and unchanged bundle limits. Standalone
privacy and dev boot pass. Original and intermediate failures are retained with
final desktop/phone screenshots. See [the UX20 specification](../../.codex/ux20-agent-review-guidance.md)
for evidence, local landing records and limits. Publication stays local and the
heartbeat remains active.

Optional readback cancellation remains outside this slice: bounded Canvas work
may finish after Stop, but its result is checked before use and no retained
resource or late publication was found. Measure its cost before deciding whether
to extend the injected request with a signal. No further engine defect is claimed.

## UX21 — Agent Stop and Start Over (2026-09-28) ✅

Revoke the existing browser-provider grant synchronously at every operator Stop
route, while retaining the transport reference needed for fresh preparation.
Return Start Over to the preserved goal, respecting newer focus and existing
consent and cleanup. Source and screenshot findings, ownership, scope limits and
verification are recorded in [the UX21 specification](../../.codex/ux21-agent-stop-and-start-over.md).
The stale selection-resource and series-intent checkboxes above are closed using
FIX1's existing implementation and evidence. Two serial writers and independent
review precede the shared frozen-tree gate. Publication stays local.

The first full gate passed units and all editor browsers, then found one
Agent Run prerequisite-viewport failure. A signal-based diagnostic reproduces
the same settled Ghost-card layout on the unchanged baseline and candidate.
The final repair defers positive local guidance and the unavailable on-device
preview while no document exists, preserving the actionable prerequisite.
Unsafe, unsupported, ambiguous and provider feedback remain available.

Frozen `f6ff3ac7` passes the shared Node 24.20.0 gate in 17m09s: 1,549 unit files,
19,652 passed / 32 existing skips, 200 editor browsers, 268 Agent Run browsers,
five viewport census and unchanged bundle limits. Standalone privacy inspection,
24 separate agentic-artifact browser cases, and local dev/HTTP smoke also pass.
Independent source and visual reviews are clear. Durable logs, prior failures,
screenshots and the final local landing refs are in
`.artifacts/test-results/ux21-qualification-f6ff3ac7/` on the primary checkout.
The closeout changes documentation only; local main receives the same executable
tree by fast-forward. Nothing is pushed or deployed. The heartbeat stays active.

The exact active-layer visibility phrasing found during this round is addressed
and qualified in UX22 below.


## UX22 — Ordinary Layer Visibility Requests (2026-09-28) ✅

Repair the local intent route for exact active-layer hidden/visible and on/off
phrases already accepted by the proposal builder and execution policy. Preserve
unsafe-term precedence, mixed-goal ambiguity, preview/consent/approval, and native
history. Source findings, ownership and regression evidence live in
[the UX22 specification](../../.codex/ux22-local-layer-visibility.md). One writer and
serial integration precede the frozen shared gate; publication remains local.

Implementation and focused checks are complete: 238 engine/preflight tests,
15 shared presentation tests, and a 390 × 720 browser flow covering exact review,
approval, one native History entry and Undo. The review now names the state as
Visibility: Hidden or Visible. Engine review found and closed compound-goal
silent-drop and opposing-direction paths.

Frozen `a5012e5a` passes the shared Node 24.20.0 gate in 17m05s: 1,549 unit files,
19,668 tests passed / 32 existing skips, 200 editor browser cases, 269 Agent Run
browser cases, five viewport census and unchanged bundle limits. Standalone
privacy inspection and a local dev/HTTP smoke check pass. Independent engine,
browser and visual reviews are complete. Durable logs, diagnostic failures,
screenshots and final landing refs are in
`.artifacts/test-results/ux22-qualification-a5012e5a/` on the primary checkout.
The final closeout is documentation only; local main receives the same executable
tree by fast-forward. Nothing is pushed or deployed. The heartbeat stays active.

The inaccurate strength-preview notice found in the phone review is resolved
and qualified in UX23 below.

## UX23 — Relevant Agent Strength Controls (2026-09-28) ✅

Remove the misleading strength-preview notice for valid edits that have no
numeric strength. Share the coordinator's existing eligibility rules across
proposal and plan presentation, retaining exact preview, review, Stop and native
history. Keep meaningful opacity/effect strength controls and their runtime
fences. The measured UX22 screenshot, bounded ownership and qualification plan
are in [the UX23 specification](../../.codex/ux23-strength-control-eligibility.md).
One writer and serial integration precede one frozen landing gate. Publication
remains local.


Implementation and focused acceptance are complete: 75 coordinator/staging/control
tests, 732 affected quick tests and two phone browser cases pass. The phone flow
retains exact approval, Keep, Stop and native Undo without the irrelevant rail,
notice or empty comparison card; numeric opacity strength remains operable.
Independent source and visual reviews are clear. The exact phone test fails on
the prior implementation at its stale notice, proving the negative assertion
catches the defect; the specification records baseline evidence and scope limits.


Frozen `0bb8ea52` passes the shared Node 24.20.0 gate in 17m11s: 1,549 unit files,
19,692 tests passed / 32 existing skips, 200 editor browsers, 269 Agent Run
browsers, five viewport census and unchanged bundle limits. Standalone privacy
inspection and local dev/HTTP smoke pass. The closeout is documentation only;
local main receives the same executable tree by fast-forward. Durable logs,
baseline failures, trace, screenshots, closure measurements, census report and
actual landing refs are in `.artifacts/test-results/ux23-qualification-0bb8ea52/`
on the primary checkout. Nothing is pushed or deployed. The heartbeat stays active.

The exact layer-value explanation found during this round is addressed and
qualified in UX24 below, with confidence scoring and reasons preserved.


## UX24 — Exact Layer Review Guidance (2026-09-28) ✅

Distinguish missing numeric visual predictions from the exact layer-value check
performed when a local visibility edit is applied. Preserve all confidence
reasons and scoring, exact review, consent, Stop and native history. The bounded
scope and tests are in [the UX24 specification](../../.codex/ux24-exact-layer-review-guidance.md).
One writer and serial integration precede the shared frozen gate; publication
remains local.


UX24 implementation and focused acceptance are complete: 90 focused tests,
403 affected quick tests and the existing phone visibility browser flow pass.
Independent phone review is clear; source equality and promotion-sensitive tests
confirm unchanged confidence scoring. Fixture diagnostics are retained separately
from the behavioral baseline copy failure.


Frozen `028154fd` passes the shared Node 24.20.0 gate in 17m09s: 1,549 unit files,
19,711 tests passed / 32 existing skips, 200 editor browsers, 269 Agent Run
browsers, five viewport census and unchanged bundle limits. Standalone privacy
inspection and local dev/HTTP smoke pass. The closeout is documentation only;
local main receives the same executable tree by fast-forward. Durable evidence
and actual landing refs are in `.artifacts/test-results/ux24-qualification-028154fd/`
on the primary checkout. Nothing is pushed or deployed. The heartbeat stays active
for further bounded discovery; no additional engine defect is claimed here.


## UX25 — Failed Plan Step Recovery (2026-09-28) ✅

Investigate an approved plan whose final exact edit is refused after its cursor
advances. Prove the real mounted sequence, then preserve that unfinished step
without hiding failed attempts or widening retry authority. Scope, ownership
and evidence live in [the UX25 specification](../../.codex/ux25-failed-plan-step-recovery.md).
The independent Continue/disabled-Ask presentation finding remains a separate
follow-up. One writer and serial review precede the shared frozen landing gate;
publication stays local.


UX25 implementation and focused acceptance are complete. The native browser
case and 118 focused tests cover executor refusal, policy refusal, final-step
feedback, real cloned-plan restoration and preserved exact-state fences. A
current pending review now says Waiting for you while the earlier failed step
stays in the receipt timeline. Independent source and visual reviews are clear.
The first frozen gate passed units and editor browsers, then stopped on an
existing geometry test that expected the previous Failed frame during a fresh
review. Baseline reproduction confirms the status change owns this mismatch.
The corrected case proves the failed journal receipt and exact GPU restoration
alongside the current Waiting for you state. Its focused run passes and full
failed evidence is preserved in the specification's qualification directory.

Frozen `d5307eac` passes the complete Node 24.20.0 gate in 17m10s: 1,549 unit
files, 19,717 tests passed / 32 existing skips, 200 editor browsers, 270 Agent
Run browsers, five viewport census and unchanged bundle limits. Standalone
privacy inspection and local dev/HTTP smoke pass. ADR 0068 records the measured
22-port coordinator seam. Independent source, visual and recovery-test reviews
are clear. The closeout is documentation only; local main receives the same
executable tree by fast-forward. Durable evidence and actual landing refs are
in `.artifacts/test-results/ux25-qualification-d5307eac/` on the primary checkout.
Nothing is pushed or deployed. The heartbeat remains active for the separate
continuation-layout follow-up.

## UX26 — Clear Run Continuation (2026-09-28) ✅

An eligible finished run should present its Continue action without a redundant
disabled Ask action. Preserve the existing closed continuation seed, retained
goal, fresh preview/consent, Clear, receipts and native History. Keep existing
layout and authority boundaries. The baseline proof, ownership and qualification
plan are in [the UX26 specification](../../.codex/ux26-clear-run-continuation.md).
One writer and serial review precede the frozen full gate; publication is local.

Implemented and independently reviewed through `1071e472`: eligible finished
runs have one Continue action, obsolete preparation routes yield, keyboard focus
survives the recovery-to-continuation transition, and summary counts use correct
singular forms. The 159 related tests, five card tests, final 445-test quick
check, docs check and scoped browser acceptance passed. The measured Workspace
seam has 10 residual ports, within ADR 0068's limit.

The user paused, then explicitly resumed continuous work on 2026-09-29. The
heartbeat is active. The first full gate at `c8a6b77c` passed verification/build
and stopped on one static ownership test: the primary-action inventory omitted
the new Continue card. Baseline reproduction passed; candidate reproduction
failed. `5804ddb5` updates the exact owner set, retaining the runtime single-action
checks. `625caaaa` also scopes checkpoint-save messages so they do not contradict
an already-applied edit. Focused checks and the post-mutation browser case pass.
Frozen `4189cc21` passes the shared Node 24.20.0 gate in 17m49s: 1,549 unit files,
19,724 tests passed / 32 existing skips, 200 editor browsers, 271 Agent Run
browsers, five viewport census and unchanged bundle limits. Standalone privacy
inspection and local dev/HTTP smoke pass; owned servers are stopped. Independent
source and final desktop/phone reviews are clear. The closeout is documentation
only; local main receives the same executable tree by fast-forward. Durable
evidence and actual landing refs are in
`.artifacts/test-results/ux26-qualification-4189cc21/` on the primary checkout.
Nothing was pushed or deployed. The resumed heartbeat remains active for a
separate investigation into supported clauses dropped by local goal matching.


## UX27 — Preserve Supported Compound Goals (2026-09-29) ✅

Independent source reviews found that whole-goal keyword ranking can select a
brightness/contrast edit and silently omit a following supported sharpen edit.
Reproduce the full local-planner sequence, then preserve the authored compound
through the existing reviewed synthesis/partition flow. Keep exact argument
binding, approval, consent, budgets, plan drift and native History unchanged.
The [UX27 specification](../../.codex/ux27-supported-compound-goals.md) records the
bounded design, duplicate-intent refusal, safety matrix and ownership. One
writer and serial integration precede the shared frozen landing gate. Main
remains at the qualified UX26 landing while this separate slice is developed.

Engine commit `2d687d62` preserves distinct supported clauses through the
existing reviewed plan and exact partition paths. The original example lacked
a required contrast value; the corrected baseline proves the first exact edit
and visual check previously completed the run while dropping sharpen. The
builders and argument binding remain unchanged. Four focused files / 247 tests,
the 1,638-test quick check and independent source review pass. Canonical single
edits with parameter continuations remain direct; ambiguous repeated anchors
plus parameter fragments refuse. Mounted/browser acceptance and the frozen
landing gate remain pending, including the unchanged tight Agent bundle limit.

Implementation and focused acceptance are complete through `a54f68b1`.
The first two bundle measurements exceeded the unchanged limit; exact shared
goal guards now remove the duplication within the existing Agent Run chunk.
The targeted build passes at 641.75/642 kB, with all five bundle limits intact.
The 53 mounted tests and native compound browser case pass. Both exact edits,
two outcome checks, milestone review and native Undo are covered; initial plan
rows retain their deliberately argument-free contract. Independent source and
desktop/phone review are clear. The specification preserves invalid fixture
assumptions and failed measurements separately. The combined frozen landing
gate is next. Humanizing the visible milestone parameter label is a bounded
future polish candidate; inert AX26 plan controls remain outside this round.

Frozen `8a59d522` passes the complete Node 24.20.0 gate in 17m18s: 1,550 unit
files, 19,735 tests passed / 32 existing skips, 200 editor browsers, 272 Agent
Run browsers, five viewport census and unchanged bundle limits. Standalone
privacy inspection and local dev/HTTP smoke pass; owned processes are stopped.
The closeout is documentation only, and local main receives the same executable
tree by fast-forward. Durable evidence and actual landing refs are in
`.artifacts/test-results/ux27-qualification-8a59d522/` on the primary checkout.
Nothing is pushed or deployed. The heartbeat stays active for bounded polish;
the observed stdDev caption can use the registry's existing Radius label
without changing the value, units, proposal grammar or execution behavior.


## UX28 — Readable Adjustment Review (2026-09-29) ✅

Use the registry's familiar Radius label for stdDev in the shared proposal
copy helper, preserving exact values, raw arguments and all execution behavior.
The [UX28 specification](../../.codex/ux28-readable-adjustment-review.md) records the
observed milestone caption and the small presentation-only scope. Existing
mounted/native acceptance will retain value and Undo assertions. One writer,
independent review and the shared frozen gate precede local-only landing.

Implementation `f7c2afb7` changes the exact display alias and existing consumer
copy expectations. The 62 focused tests and 753-test quick check pass; raw
arguments, native defaults, History and Undo assertions remain intact.
Independent source review and frozen full qualification are complete.

Frozen `ed026c30` passes the pinned Node 24.20.0 gate in 17m15s: 1,550 unit
files, 19,735 tests passed / 32 existing skips, 200 editor browsers, 272 Agent
Run browsers, five viewports and unchanged bundle limits. Agent Run is
641.75/642 kB gzip. Independent visual review confirms Radius: 0.9 without
clipping and distinct Keep/Undo actions. Privacy inspection and local dev/HTTP
smoke pass; owned processes are stopped. The closeout changes only documentation
and local main receives the qualified executable tree by fast-forward. Durable
evidence and final refs are in `.artifacts/test-results/ux28-qualification-ed026c30/`
on the primary checkout. Nothing is pushed or deployed. The heartbeat remains
active; a later bounded candidate is operation-specific review headings, since
the actual milestone cards currently give both distinct adjustments one generic
title. That follow-up is recorded in the specification and is unimplemented.


## UX29 — Distinct Adjustment Reviews (2026-09-29) ✅

Name the closed adjustment operation in shared review titles so a compound
run's Keep/Undo cards are easy to distinguish. Retain the generic fallback
and all execution, parameters and review controls. The actual UX28 frames and
bounded acceptance are recorded in [the UX29 spec](../../.codex/ux29-distinct-adjustment-reviews.md).
One writer and independent source/visual review precede the frozen landing gate.
Publication remains local.

UX29 implementation `365bf98f` uses a type-only closed display map and preserves
the generic fallback. Focused checks pass 63 tests; verify:quick passes 754.
Source review is clear. It shares one frozen gate with the reproduced UX30
repair below.

## UX30 — Repeated Adjustment Goals (2026-09-29) ✅

Reproduce the documented UX27 repeated-intent limit: Plan pace may turn two
independently valid Exposure commands into one edit and then report completion.
If confirmed, refuse duplicate complete intent anchors before the legacy direct
shortcut, preserving canonical parameter continuations and distinct-operation
plans. [The UX30 spec](../../.codex/ux30-repeated-adjustment-goals.md) distinguishes
source inference from required baseline evidence and sets the narrow ownership.
One shared frozen UX29/UX30 gate precedes local-only integration.

UX30 reproduced at the real mounted coordinator with valid luminance readings:
only Exposure 0.2 ran before result-kept / finished, dropping Exposure 0.5.
Earlier probes lacked observations or captured a transition; their outputs are
preserved as diagnostic limits. Commit `924ef0f4` refuses repeated independently
bound numeric commands while preserving parameterless restatements and exact
parameter continuations. Original downstream duplicate safeguards remain.
The pinned Node 24 baseline fails four new checks; candidate focused checks pass
302 tests and quick passes 1,641. Independent review is clear. The combined
UX29/UX30 bundle preflight passes at 641.93/642 kB for Agent Run with all limits
unchanged. One shared frozen gate and native visual acceptance are next.

Frozen `5199225a` qualifies UX29 and UX30 together on Node 24.20.0 in
17m31s: 1,550 unit files, 19,739 tests passed / 32 existing skips, 200 editor
browsers, 273 Agent Run browsers, five viewport census and unchanged bundle
limits. Agent Run is 641.93/642 kB gzip. The native repeated-command refusal
and compound Keep/Undo cases pass; independent visual review confirms distinct,
unclipped adjustment titles. Privacy inspection and local dev/HTTP smoke pass;
all owned processes are stopped. Documentation-only closeout preserves the
frozen executable tree for local main fast-forward. Durable evidence and final
refs are in `.artifacts/test-results/ux29-ux30-qualification-5199225a/` on the
primary checkout. Nothing is pushed or deployed. Parameterless repeated effects
and repeated bindings in one unsegmented clause remain outside UX30's scope.
The heartbeat stays active for further evidence-backed improvements.

