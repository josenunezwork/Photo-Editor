# UX18 — Selection Observations and Relevant Decisions

Date: 2026-09-28
Status: complete
Baseline: `ea215fe06efdfc451ed8b459f9f290deb3f71bc3`

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`,
`docs/agents/e2e-discipline.md`, and the completed UX16/UX17 specifications.
This is a bounded continuation of the owner's agent engine and UX request.

## Evidence and goal

The prior engine audit found that a one-pixel selection in a 512 × 512 document
can produce a zero sampled coverage estimate: the sample grid either misses the
pixel or its contribution rounds below one basis point. Non-null selection
bounds still witness positive mask values. Provider status currently includes
that misleading zero. Exact reviewed-region admission uses a different captured,
quantized mask and exact coverage calculation; that authority path is unchanged.

The UX audit found that `AgentRunDecisionRegion` retains its heading and summary
when all decision children are absent. Omit that region only when its existing
leaf guards admit no content. Pending reviews, results, repair, receipts,
rollback and rewind refusals must each keep it present. Watch contains controls,
live status and recovery, and remains outside this pass.

Treat these findings as hypotheses and verify the current code before editing.
Record any deviation here through the root's serial integration.

## Ownership and suggested implementation

- Engine builder: sole writer in `agent-engine-ux`, branch
  `codex/agent-engine-ux`. Own `workspace/statusSelectionCoverage.ts` and its
  tests, plus narrowly scoped exact selection-plan characterization tests.
  Omit optional `coverageBps` when bounds are non-null and the sampled estimate
  is zero. Preserve input immutability, bounds and feathering. Do not clamp the
  value or modify shared sampling, explicit inspection, exact mask capture,
  quantization, policy or admission.
- Intake builder: sole writer in `agent-intake-clarity`, branch
  `codex/agent-decision-clarity`, based on the same baseline. Own
  `run/AgentRunDecisionRegion.tsx`, `run/AgentRunRegion.tsx` comment wording and
  co-located tests. Focus ownership extends to the region ref, Watch heading
  binding and the shared focus target type. After hooks and Instant host computation, derive visibility
  from the existing child conditions. Preserve the generic region wrapper's
  behavior. Own focused browser coverage if needed, coordinating the runner.
- Root owns this specification, index, PLAN, CHANGELOG and manual acceptance
  documentation only before writer handoff or after the writer returns.
  Integration is serial. Reviewers are read-only. All writers preserve sibling
  and unrelated changes. No concurrent writer shares a checkout.

## Constraints

1. No authority, schema, command, dependency or bundle-budget changes.
2. Preserve data, history/undo, consent, Stop, provider binding, resource budgets
   and exact regional execution fences.
3. Non-null bounds are not a substitute for exact region admission. A mask that
   quantizes to zero or has insufficient exact coverage remains inadmissible.
4. Idle stage alone cannot hide decisions. Mirror actual leaf guards, including
   controller-hidden deferred results and repair offers.
5. Preserve keyboard arrival/departure focus and meaningful terminal controls.
   Avoid a hidden/unmounted target stranding focus on document body.
6. Existing generic empty-header behavior remains valid for mounted regions.
   Do not change Watch, live narration subscriptions or the run coordinator.

## Verification and landing

Use pinned Node 24.20.0. Engine coverage includes missed-grid and rounded-zero
one-pixel selections, resolvable positive coverage, empty selections, immutable
input and exact-admission characterization. UI coverage includes an empty
region, every independent decision-content branch, controller-hidden content,
review arrival and final-decision departure. Add tests only at useful behavior
boundaries; preserve failure evidence against baseline where applicable.

Each builder runs focused tests and `npm run verify:quick` before committing.
Independent source review checks observation versus authority and visibility
versus focus. Browser verification runs serially at desktop and phone sizes,
including review arrival and retained receipt/recovery controls. Root integrates
qualified slices, records deviations, freezes the combined tree and runs
`npm install`, one shared `npm run gate`, standalone privacy inspection and a
development boot check. Additional agentic artifact coverage is selected only
if the final boundary changes justify it. Preserve every failed attempt and
report exact commands, counts, revisions, artifacts and remaining limits.

Main stays at its qualified baseline until the combined landing gate passes.
Publication remains local and the continuation heartbeat stays active.

## Results

### Engine slice

Commits `2380b45a` and `900d788c` omit a zero sampled estimate for a bounded
selection. If the input already carries an estimate, a copied selection drops
that field; bounds, nonzero feather and the original input are preserved. A
positive estimate retains the existing enrichment. Shared sampling and exact
regional admission are unchanged.

The two tiny-selection regressions fail on original source because it emits
`coverageBps: 0`. Focused status and exact-plan tests pass 21 cases; the follow-up
quick check passes those same 21 changed tests. Exact capture still refuses both
a positive one-pixel mask whose basis-point coverage rounds to zero and a
positive sub-alpha mask that quantizes to zero. Independent source review has
no findings. Logs are retained at `/tmp/ux18-logs/`, including the original-source
failures and both focused/quick passes. Browser and shared qualification are
recorded below.

### Decision slice

> **DEVIATION (implementation, 2026-09-28):** Visibility alone can remove the
> active decision heading or control. The slice also needs a narrow focus
> handoff to the surviving Watch heading, gated on ownership before removal
> and absence of newer connected focus. A first implementation read the section
> ref after React detached it; independent review caught that ineffective
> handoff before integration. Mounted lifecycle coverage and correction are
> required before acceptance.

The initial UI slice was integrated as `27a1d7b6` from `db751ffc`. Predicate,
generic-wrapper and mounted focus checks pass 27 cases; the builder quick check
passes 363 changed tests. Independent source review found no remaining issue,
but the real Chromium regression then reproduced a focus defect at both
1280 × 720 and 390 × 720: requesting revision with Alt+R removes Decide and
leaves focus on the document body. Chromium's removal-time focusout clears the
tracked ownership before the handoff. The focused assertions remain intact;
failure traces, screenshots and the first regression patch are preserved at
`/private/tmp/ux18-browser-first-failure/`. This blocked qualification until the
callback-ref correction and browser rerun below; main stayed unchanged.

The callback-ref repair from `6bf32a4e` snapshots focus ownership at section
detachment and removes the global focus listeners. Its focused suite passes 28
tests and quick check passes 364 changed tests. The repaired browser run passes
the original focus assertions at both sizes, then exposes a new fixture mistake:
the timeline contains preview and review events as well as the applied edit.
The assertion now matches exactly one applied-edit receipt through the existing
copy helper. All focus assertions remain intact; Watch is also required to be
inside the viewport. Both complete scenarios pass in 13.4 seconds, preserving
the exact two provider requests and clean browser-error checks. Screenshots
show the empty region omitted and Watch in view at both sizes. Evidence is in
`/private/tmp/ux18-focused-browser-green/`; the receipt-fixture failure remains
in `/private/tmp/ux18-browser-receipt-fixture-failure/`.

The combined quick check passes 364 tests. The first full gate on `6eb72673`
passes static verification and 19,609 unit tests, then fails one structural
assertion because the new ref props precede the region literal. Moving the
region literal back to its original first-prop position preserves the assertion
without changing behavior. The focused structural test passes all six cases,
and the follow-up quick check passes 368 tests. This correction is committed as
`f13b60d9`; the failed gate remains at
`/private/tmp/ux18-qualification-6eb72673/gate.log`.

No provider protocol or browser transport changes are made, so the separate
agentic artifact suite is not repeated in this pass. It passed on the prior
qualified baseline; that older pass is not claimed as fresh UX18 evidence.

### Final qualification

The frozen commit `f13b60d94d3dcf95893bb60caac59f95919bd1aa` passes the full
Node 24.20.0 gate in 17m04s: static verification and build in 0m54s; all 1,548
unit files, 19,610 tests and 32 existing skips in 3m17s; 200 default browser
cases in 3m33s; 268 Agent Run cases in 7m34s; all five census contexts in 1m44s;
and the final bundle checks in 1s. The two new browser cases pass within this
full run, as do the existing phone-strip Keep/focus, selection preservation,
milestone rollback, Stop and reviewed-procedure checks.

Gzip totals are 214.64/340 kB entry, 551.50/700 kB boot,
1123.70/1126 kB install precache, 639.13/642 kB Agent Run, and
349.75/356 kB other on-demand code. Shape, WASM hash/size and precache fences
pass with unchanged limits. Installation changes no dependency files.
Standalone privacy inspection passes. The development server starts in 99 ms,
serves HTTP 200, and is stopped. The machine remains on AC power with no
reported thermal warning. Desktop and phone screenshots were inspected.

Durable evidence, including the failed gate, retained focus-failure trace,
receipt-fixture failure, successful focused logs, final gate/privacy/boot logs,
and eight final screenshots, is stored in the primary checkout under
`.artifacts/test-results/ux18-qualification-f13b60d9/`. Final closeout changes
only Markdown; implementation was fast-forwarded to local main at `018f333a`.
Publication remains local and the 20-minute continuation heartbeat stays
active. Live providers and native screen readers were not exercised.

### Deferred engine candidate

Read-only audit identified that `executeAgentLocalToolV1` drops the run's abort
signal when dispatching `add-layer` or `add-adjustment-layer` to
`executeAgentLayerAuthoringV1`. Its queued Web Lock request therefore waits for
the holder after Stop. The callback still checks activity before mutation, so
this is cancellation settlement and retained-resource lifetime, not a proven
post-Stop edit. A subsequent bounded pass should forward the signal, preserve
checked publication once execution starts, and prove queued cancellation
settles before the holder releases with document/history unchanged. No test or
timing evidence has been collected for that candidate.

### Deferred review-status candidate

The final phone review screenshot exposes a settled status mismatch: the panel
heading says the run is waiting for the user, while its body still says the
provider is proposing an action. Read-only tracing confirms that the ordinary
proposal path in `AgentRunWorkspace` changes `stage` to `paused` and mounts the
review without replacing `provider-turn-requested`. `AgentRunStatusPanel`
derives its heading and body from those separate values. The plan path has the
same omission in source; only the proposal path was visually confirmed.

A subsequent bounded pass should make the live status describe the pending
review. Prefer a transient status transition over adding review-arrival rows
to the capped receipt timeline, and preserve existing policy events. Extend
the desktop/phone review cases and add focused plan-review coverage. No product
change or new test for this candidate is included in UX18.
