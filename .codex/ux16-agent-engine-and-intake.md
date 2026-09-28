# UX16 — Agent Stop and Intake Clarity

Date: 2026-09-28
Status: complete — qualified for local integration
Baseline: clean `main` at `90de673ed5db76538ffd3b8fbe1679f6266f71df`

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/e2e-discipline.md`, and
`docs/agents/automation-contracts.md`. This is the first bounded pass under the
owner's request to improve the agentic engine and UX until asked to stop.

## Evidence and accepted scope

1. `resolveAgentBrowserProviderTransportV1` awaits `getProviderKey` in both
   request methods without rechecking cancellation before consuming a grant.
   `runAgentBrowserProviderTurnV1` deliberately allows its first dispatch after
   cancellation. Stop during the key read can therefore reach the responder.
   Repair pre-dispatch cancellation and prove zero requests and unchanged grant
   capacity. Retain correct accounting for requests that already started.
2. At 1280 × 720, the local planner defaults to Don't stop with Make It disabled
   on the layered sample. The Library restore-point explanation and its existing
   navigation action follow the primary area inside `AutopilotPanel`.
   Put the actionable prerequisite alongside Make It, with an accessible
   description, and keep detailed output/sharing information available.
3. `GoalComposerHelpers` automatically expands all first-use starters when the
   goal is blank and recent history is empty. Keep this supporting catalog
   collapsed until explicitly opened. Preserve starter drafting and focus.

These findings are hypotheses to falsify during implementation. Record any
deviation here. Do not expand this pass to new agent operations or authority.

## Ownership

- Engine builder: sole writer in the attached `agent-engine-ux` worktree, branch
  `codex/agent-engine-ux`. Own browser provider transport, counted turn boundary,
  and their focused cancellation tests.
- Intake builder: sole writer in the attached `agent-intake-clarity` worktree.
  Own intake prerequisite placement, Autopilot presentation/copy, GoalComposer
  disclosure behavior, and focused tests. Keep workspace wiring changes minimal.
- Root: writes this spec/index before implementation, then yields checkout
  ownership; later owns serial integration, PLAN/changelog, and final evidence.
- Independent reviewer and verifier: read-only product review and test execution.

## Constraints

Preserve consent, provider binding, Stop revocation, undo, resource limits,
closed grammar, all request budgets, and lazy bundle boundaries. No live
provider requests, publication, dependency upgrades, budget increases, new
authority, or general UI redesign. Do not weaken fail-closed tests. Replace the
obsolete already-aborted-dispatch expectation with a stricter no-dispatch
regression, keeping started-request counting coverage. Use the current copy
modules and tokens. Preserve keyboard focus, touch targets and explicit
prerequisite navigation; opening Library must never start a run.

## Verification

Use Node 24.20.0 for comparable checks. Builders run focused behavioral tests
and `npm run verify:quick` before committing. Prove the added cancellation tests
fail on the original implementation, including cancellation during deferred
key lookup and before a first dispatch. Review 1280 × 720 and 390 × 720 intake,
keyboard disclosure behavior, and starter drafting/focus.

Integrate serially and freeze executable source. Run `npm install` and one
shared `npm run gate`, then the built standalone privacy inspection and a dev
boot smoke check. Keep main unchanged until the combined tree qualifies.
Record failed, unrun, manual, and live-provider limits separately. Preserve
evidence and distinguish local integration from remote publication.

## Results and next pass

Engine implementation is committed at `42c5d2d6`. Both transport entrypoints
check cancellation before and after the key read. The lower engine checks
before reading the key, after resolution, after loading its grammar, and before
each responder dispatch. Existing closed result codes are preserved; started
requests retain their factual count.

The new pre-aborted/deferred-key regression cases fail on the original product
source. Focused provider tests pass 58 cases with the fix on Node 24.20.0;
`npm run verify:quick` passes 39 files and 581 tests. Independent source review
found no defects in that committed slice. Cancellation during an IndexedDB key
read still settles after the read completes; it performs no provider dispatch
and consumes no grant. Already-admitted cancellation during the later grammar
load does not refund a consumed grant.

Intake implementation `11ec84c3` is integrated as `f5b0520d`. It moves the single
prerequisite card to the idle primary-action seat, retains Look and the detailed
output/sharing information, and removes the first-use starter auto-open.
Terminal outcomes omit the missing blocker from Make It's description. The
restoration copy names running without pauses. Focused tests pass 127 cases;
the intake quick gate passes 79 files and 1,192 tests. Independent source review
found no remaining material issues.

The strengthened `agent-follow-through.agent-run.browser.spec.ts` still
collects two cases. Both pass on Node 24.20.0 in 12.4 seconds at 1280 × 720 and
390 × 720. They prove a disabled Make It, the associated prerequisite, and its
navigation action share the visible intake; first-use help starts collapsed;
keyboard starter selection drafts the catalog goal and returns focus; navigation
preserves the request without execution; and reviewed preview remains reachable.
Initial screenshots are retained in `/private/tmp/ux16-browser-evidence/`.
The checked-in test stores future screenshots in Playwright's test output path.

Root visual review found a redundant generic preview prerequisite beneath the
specific actionable card. A bounded follow-up removes that duplicated guidance
only while the prerequisite card is at the primary action. That follow-up is
integrated at `c4921062`; its 31 focused intake tests and 341 quick-gate tests
pass. Root updated the manual to describe deliberate first-use disclosure.

`npm install --no-audit --no-fund` is unchanged under Node 24.20.0. The combined
quick check passes application/scripts typechecking and cached lint; no unit
files are selected for the remaining prose and Playwright-only edits. The
frozen-tree gate results follow. No dependency or budget changes were made.

### First full gate and locator repair

The gate on `5ef2c800` passed verify, all 1,546 unit files (19,585 passes and
32 existing skips), and all 200 default browser cases. Agent Run finished with
265 passes and one failure: `Autopilot reports unavailable providers without
asking a follow-up question` searched for the local prerequisite inside the
later Autopilot panel. The accepted product change places that notice beside
Make It. The notice is present in the failed screenshot and accessibility tree.

The test now looks inside the primary intake seat and additionally requires
the notice to be visible. Its content, disabled Make It, absent configure-model
action, and subsequent provider-route assertions remain intact. The exact case
passes in 9.4 seconds. Failure trace, screenshot, context and full gate log are
retained under `/private/tmp/ux16-qualification-5ef2c800/`. The first gate remains
red; census and the final bundle step did not run. The corrected frozen tree
was qualified below. The optional browser-provider artifact also runs its 24
controlled-response browser cases, because the changed transport is
compiled into that artifact rather than the default standalone build.

Follow-up candidates, not part of this pass:

- The ordinary turn-accounting finding is repaired and qualified in
  [UX17](ux17-agent-turn-accounting.md). Its settings counter is distinct from
  journal-derived telemetry; requesting progress retains the live-stream
  subscriber's existing mount timing.
- Small valid selections can miss every document-grid sample or round below
  one basis point and appear as zero in provider status. Independent tracing
  falsified the suspected local-routing defect: reviewed-region admission uses
  a separate exact alpha8 capture. A future status-only repair could omit the
  optional estimate when bounds exist but sampled coverage is zero. Do not
  clamp exact coverage or widen the existing 1..9999 admission range.
- A read-only UX audit recommends hiding Decide only when every decision child
  is absent, using the existing leaf guards in `AgentRunDecisionRegion`.
  A future pass must cover plan/proposal review, Instant, results, deferred
  results, repair, receipts, rollback, rewind refusal, and controller transitions,
  plus focus when the first or last decision appears or disappears. Preserve the
  generic region wrapper. Watch is deferred because idle can still contain
  recovery, consent, continuation, status and run controls. This remains an
  unimplemented recommendation.

### Qualified core tree and additional artifact checks

The full gate on `953aef31` is green in 16m58s under Node 24.20.0: verify 0m55s,
all 1,546 unit files (19,585 passes and 32 existing skips) in 3m14s, 200 default
browser cases in 3m31s, 266 Agent Run cases in 7m34s, all five UI census contexts
in 1m42s, and the final bundle checks in 1s. No limits were raised. Gzip sizes
are 214.64/340 kB entry, 551.50/700 kB boot, 1123.68/1126 kB install precache,
638.70/642 kB Agent Run, and 349.76/356 kB other on-demand code. Standalone
privacy inspection passes. A Node 24 dev server boots in 95ms and serves HTTP
200. This is boot evidence, not a browser interaction measurement.

The extra 24-case agentic artifact suite finished with 12 passes and 12
failures in 5.6 minutes. Independent source/trace triage identified stale test
setup: reviewed-run helpers never selected the reviewed pace; stored-key copy
expected an obsolete count; three Ask fixtures captured the viewport before
opening its refitting panel; and Creative Studio close omitted its existing
discard confirmation. The same specs and relevant behavior exist at baseline
`90de673e`. No product regression is evidenced by these failures.

Three test-only repairs explicitly select the reviewed pace, derive the key
copy, wait for the existing fit predicate before capturing continuity state,
and exercise the discard confirmation. The Ask fixture also retains an exact
before/after assertion for every non-viewport field. Existing provider consent,
request counts, no-edit, candidate preservation, offline codec, WebGL recovery,
and undo/redo assertions remain. No assertion, timeout, or budget is relaxed.
The corrected suite results follow.

Gate/privacy/dev logs, desktop and phone screenshots, and the failed agentic
traces are retained in `/private/tmp/ux16-qualification-953aef31/`. Main stayed
at `90de673e` while the already-reviewed UX17 accounting repair was integrated
for one combined final qualification and artifact rerun. Native screen-reader
behavior and live provider calls have not been exercised by this pass.

The combined artifact rerun on `b634ba1e` passes 23 cases in 1.8 minutes,
including CC5 request accounting/preservation and the offline geometry/WebGL
recovery case. One separate CP18 correction fixture still captures the viewport
before opening Ask; it was not using the repaired shared fixture. Its only
failure is the same legitimate fit change. The test now uses the same post-fit
baseline plus exact non-viewport import comparison. Original correction,
sharing, request allowance, Keep and undo assertions remain. This rerun's log
and failed trace are retained in
`/private/tmp/ux16-ux17-qualification-b634ba1e/`; the final rerun is below.

### Final combined qualification

The clean frozen commit `1a6fd36ccf060141c0e112956881627f2aa6a4af` passes the
full Node 24.20.0 gate in 17m04s: verify 0m54s, all 1,546 unit files (19,586
passes and 32 existing skips) in 3m18s, 200 default browser cases in 3m30s,
266 Agent Run cases in 7m36s, all five census contexts in 1m45s, and the final
bundle checks in 1s. The separate agentic artifact passes all 24 controlled
provider cases in 1.7 minutes on the same commit, including exact sharing and
request budgets, native regional preservation, and offline geometry execution
with real WebGL context loss, recovery and undo/redo. Earlier failed runs are
retained rather than counted as passes.

Final gzip sizes are 214.65/340 kB entry, 551.51/700 kB boot,
1123.73/1126 kB install precache, 638.83/642 kB Agent Run, and 349.76/356 kB
other on-demand code. Shape, WASM hash/size, and precache fences all pass with
unchanged limits. `npm install --no-audit --no-fund` changes no dependencies.
Standalone privacy inspection passes; the Node 24 dev server boots in 94ms
and serves HTTP 200, then is stopped. Final desktop/phone screenshots were
inspected. Logs and screenshots are retained under
`/private/tmp/ux16-ux17-qualification-1a6fd36c/`.

The closeout changes only Markdown. The implementation is qualified for a
fast-forward onto local main; continuing improvements use the active
20-minute thread heartbeat. Publication remains local. Live provider behavior
and native screen-reader behavior remain outside this pass's evidence.
