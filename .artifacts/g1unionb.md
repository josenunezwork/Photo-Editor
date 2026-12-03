READY 2b1970435c86053ce959802c6bd47951aa789d1b

## Pre-mortem

Recorded before code edits or test runs. Base: 8dd938674 on cx/g1unionb; clean worktree. One item: finish union task journaling and pin conservative fallback. No live or paid calls.

1. Regress working photos: cannot happen from the intended observer-only task callback; caught by inherited union pixel/replay tests and new mixed/reframed/dependent/blended fallback tests. No admission threshold changes.
2. Offline skips changed wiring: caught by task/controller tests using production runLayerProgramFlow, recording actual mocked paid reservation, settlement and journal. No saved capture contains the missing journal/task state; synthetic task fixtures exercise this seam. The 43 historical captures remain diagnostics under the orchestrator ruling, not exact certification.
3. Guard disables ordinary inputs: cannot happen because no new guard is intended; inherited guards stay unchanged. Tests count union dispatch and conservative fallback. No new 52-case replay claim.
4. Neighbour damage: caught by inherited protected-pixel, outside-alpha and native Keep assertions. Observer wiring cannot alter masks; no new pixel algorithm.
5. Bundled ideas: cannot happen because the sole implementation item is journal completeness; fallback is a regression pin.
6. Predictions become gates: cannot happen because only deterministic execution and event assertions are gates; no quality gain is predicted.
7. Model ranking failure: cannot happen in the new journal path because it invokes no model; inherited ranking and veto remain unchanged.
8. Noisy measurement: cannot happen because all tests are deterministic and no live score runs.
9. Latency/packing: zero additional model calls or provider seconds by design; only synchronous journal events. Packing guard will check unchanged worker payload limits; numeric headroom will be reported if emitted.
10. Lost report: caught by committed receipt and verdict-first handoff.
11/11b/11c/11d. Held-out exposure: cannot happen because reads are exact source/doc paths and git grep code searches only; no fixture or baseline directory traversal. No scripts will accept photo paths.
12. Vacuous guard: caught by explicit dispatch, reservation, settlement, veto and journal event counts through the production task/flow. Fail new tests before wiring; restore and rerun.
13. Oversized lane: bounded to one journal seam, fallback tests and receipt; no quality redesign or new replay reconstruction.
14. Browser collision: no layout/pixel/UI change planned, so no browser required for journal plumbing. If inspection reveals a visible change, use one ephemeral strict port and stop it.
15. Lost paid receipts: cannot happen because no provider calls or new paid artifacts are permitted.
16. Misstated route: tests cover Ask's layer-program task; no catalogue gain claim, worker rehearsal or Docker run.
17. Landing type errors: caught by typecheck and typecheck:scripts, with callback captures explicitly union-typed.
18. Image leak: cannot happen because explicit staging includes only source/tests and numeric/text receipts.
19. Saved-Look drift: check modified paths against implementation pins; run methodLocalCatalog.test.ts only if covered.
20. Fixture-listing tests: exclude prohibited projectMethodShare/methodLocalCapabilityParity and inspect runtime/worker test loaders before folder runs.

## Revised acceptance

The orchestrator replaces exact historical dispatch certification with the existing 43-capture diagnostic reconstruction. Captures lack atlas/core/protect, predecessor, people and alternative-result state. The integrator runs its capped live smoke on the merged tree; this lane makes no target-gone, held-out or live-quality claim.

## Implementation

Source commit: `2b1970435c86053ce959802c6bd47951aa789d1b`. Pre-mortem commit: `5cbdbb162`. Inherited implementation: `a616c6b85`, `44f93fb58`, `9325ab53e`, `8dd938674`.

- `src/automationRuntime/generalImage/generalImageProgramTask.ts:1059,1065,2060`: connect the flow journal to the current task; report actual shared-ledger reservation and delivered settlement with their amounts. Preserve the current-task fence and use existing activity event types.
- `src/automationRuntime/generalImage/layerProgramFlow.ts:982,1549,1553,1557,1627,2653`: journal union source dispatch from the paid-cache producer (not cached replay), unresolved/protected clipping, product-area rejection, every pending-union rollback including detail loss, and final acceptance after retained local composition succeeds.
- `src/automationRuntime/generalImage/generalImagePaidJournalCopy.ts:3`: keep the added journal sentences in one copy module.
- `src/automationRuntime/generalImage/layerProgramFlow.unionPaid.test.ts:230,296,302`: two actual task/controller cases with synthetic worker returns, two reached admission-veto cases, and five per-layer fallback variants. The inherited twelve union tests remain, including native Keep/protection and cached replay; cached replay now also pins one dispatch journal entry.

Mechanism and scope: this completion adds observation of the existing Ask union path, for any multilayer mark-removal request admitted by that path. It changes no eligibility threshold, prompt, mask, pixels, reservation ceiling, provider, default sharing or catalogue path. Per-layer paid sources use the same reservation/settlement observer; no new model call is added. No quality gain is claimed on either the default or an opt-in route.

## Verification and reached paths

Final checks on the source at `2b1970435`:

| Check | Result |
| --- | --- |
| `npm run typecheck` | exit 0 |
| `npm run typecheck:scripts` | exit 0 |
| Focused union suite | 21 passed |
| Required runtime folder | 53 files, 741 tests passed |
| Required worker folder | 153 files, 2,030 tests passed |
| Runtime + worker subtotal | 206 files, 2,771 tests passed |
| Scope/footprint tests included in final run | 2 files, 15 tests passed |
| Final combined run | 208 files, 2,786 tests passed; 119.88 s |
| Packing | 2 files, 11 passed, 14 deliberately filtered/skipped |

The final folder rerun includes the previously failing reservation-ledger test and is fully green. Final typechecks and the test-folder run used the shared test slot. The final code was committed before these checks completed, and no product/test source changed afterwards.

The new task fixtures run `createGeneralImageTaskController` -> `createGeneralImageProgramTask` -> real `runLayerProgramFlow` -> real shared spend ledger. Only pixel generation and ranking are synthetic; the removal competition is disabled to isolate this seam. Both task cases reach one union dispatch, hold 150,000 micros during the stub call, settle 48,000 micros, clear the hold, retain the receipt and emit exactly one decision. One accepts; the other rejects for the detail-retention veto. These are mocked amounts, not charges.

The two admission cases reach `unionRemovalEvidence` and emit one product-area-cap refusal and one protected-clipping refusal, each with zero source dispatches. Five fallback cases (mixed edit kinds, mixed sections, reframed, parent-dependent, blended) each execute at least three local source calls and exactly one paid source scoped to `s1`, with zero union entries. Their entire comparison raster equals the fixed expected bytes; the reframed case compares the pre-reframe raster, because the existing frame operation changes final pixels.

Failing-first proof on inherited `8dd938674`: temporarily substitute only the two production modules from Git, run the final new tests, restore their bytes in `finally`. Result: **4 failed / 5 passed / 12 skipped**, exit 1; all four missing-journal cases fail, all five fallback cases pass. The corrected final focused run passes **21 union tests**, plus **16 reservation-ledger tests** (37 total). The first draft of the task test threw an assertion inside the worker stub, so that preliminary failure is not used as the final failing-first evidence.

Packing: `npm run engine:guards -- packing` passed **2 files, 11 tests**, with 14 tests deliberately filtered/skipped. It asserts at least **1,500 characters of headroom** for checked entrypoints under the 32,768-character cap; it does not print the exact minimum. This completion adds **0 worker program characters** and **0 provider/model calls**. No latency speedup is claimed or timed.

Browser: real headless Chromium at **1440 × 900**, production `GeneralImageActivityTimeline` with ten synthetic entries built from the production copy module. Keyboard Tab/Enter expands the eight-entry view to all ten, and real mouse input inspects an acceptance entry. All reservation, settlement, rejection and acceptance text is readable, correctly labeled and wrapped; **0 page errors**. This is an isolated activity-component look, not an end-to-end Ask/Keep check or a photo-quality review. The initial page-load wait timed out; the DOM-ready retry completed. Both private ephemeral Vite servers and browsers were stopped. Evidence is ignored `.tmp/g1unionb/journal.png` and `browser.json`; no image is committed.

## What actually went wrong

- Pre-mortem #2/#12: the inherited planner-protect fixture exits during grounding and cannot prove admission journaling. The added clipping fixture uses an excessive reliable protected overlap and reaches the changed admission branch; the existing planner-protect test is preserved separately.
- Pre-mortem #2/#12: the mixed fallback draft used a part absent from the wire scene, so the planner rejected it before any local call. Correcting that fixture yields three or more local calls and one ordinary per-layer dispatch; no product guard was relaxed.
- Pre-mortem #10/#14: the initial browser look revealed that the default experiment event labels paid work as “Local experiment started.” The completion now forwards existing explicit activity event types; task tests assert reservation, settlement, rejection and acceptance event labels.
- The first full folder run returned **207 passed / 1 failed files; 2,785 passed / 1 failed tests**. `imageReservationLedger.test.ts`'s loopback single-writer test expected `ready` but observed `locked`. That worker module and test are byte-identical to the inherited baseline; all 16 tests passed alone. The initial failure is retained in `.tmp/g1unionb/required-folders.log`; no assertion or port guard was weakened, and a port-collision explanation remains an inference.
- Initial typecheck found missing forwarded fixture arguments and a nullable reply/optional goal in the new tests. Those fixture typing errors are fixed; product types were not weakened.

## Decisions

1. Apply the orchestrator's revised evidence rule: the existing 43-capture reconstruction is accepted as $0 diagnostic evidence, not exact historical dispatch certification. The integrator performs the capped merged-tree live smoke; this lane runs no live or paid call and claims no target-gone gain.
2. Keep mixed, reframed, parent-dependent and blended unions on the existing per-layer path. Five regression cases now prove that this does not disable ordinary per-layer dispatch.
3. Use the existing activity event vocabulary for journal entries instead of adding a persisted event type. Shared-ledger reporting applies to both per-layer and union sources, and the journal describes decisions without changing them.

## Plan reconciliation and handoff limits

The sibling plan `~/.gimpshop-worktrees/cx-g1unionplan/.artifacts/g1unionplan.md` is read-only to this lane. Its section 0 file guard must allow the task journal seam, section 5 must replace exact historical certification with the accepted 43-capture diagnostic protocol plus integrator smoke, and its broader mixed/dependent union language must reflect the pinned per-layer fallback. The current brief supplies those overrides; no sibling specification was edited. The original `lanes/g1union.md` is absent here; its exact scheduler copy at `~/.gimpshop-tools/scheduler/lanes/g1union.md` was read.

The inherited capture counts, C07 rejection and all image-quality limitations remain in `.artifacts/g1union.md` and `.artifacts/g1union.json`. No new capture, photo, held-out directory or baseline-photo directory was opened or enumerated. This completion used only synthetic rasters; the prior 1,000 × 1,000 replay is not a 12 MP qualification.

No live smoke, held-out score, default-route quality claim, actual Ask UI Keep/Undo flow, or 12 MP photo review ran. `projectMethodShare.test.ts` and `methodLocalCapabilityParity.test.ts` remain integrator-only because their loaders list photo-fixture folders. None of the modified source files is in `LOCAL_METHOD_IMPLEMENTATION_FILES` or the extra methodLocalCatalog test pins, so no saved-Look digest update or qualification was required.

No ADR, CHANGELOG, PLAN, index, pins, lint, production build, whole repository suite or landing gate was run/edited. The integrator records decisions and runs the merged-tree checks with the gate's required Node 24.20.0; this lane used Node 26.12.1. No dependency added, push made, credentials read, paid receipt produced or image committed. The worktree remains for integration.

No required implementation or offline verification remains. The integrator owns the merged-tree live smoke and landing gates. All processes started by this lane have stopped.

Co-Authored-By: Codex <noreply@openai.com>
