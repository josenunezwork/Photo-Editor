READY 2110d6f4e

## Pre-mortem (written before code or runs)

Scope: one deterministic cause of P02 preview/candidate/native Keep disagreement. Baseline c3a0db04f, branch cx/p02keep, initially clean. Disk preflight: 7.25 GiB free. No paid execution before offline proof; final default-route P02 check has a hard $0.50 cap and uses bench-submit.

1. Collateral saved-program changes: caught by replaying saved inputs against baseline; only the demonstrated failing boundary may change. No quality thresholds or photo-specific routing.
2. Offline misses live step: caught by tracing the archived P02 program, source, atlas and matte through the actual preview and Keep functions, then one default-route live check.
3. Guard disables ordinary edits: caught by existing path replay cases plus explicit hit counters for the changed function. No new blanket refusal.
4. Protected neighbours change: caught by zero exterior/protected-byte assertions on preview and native Keep, including empty and overlapping masks. Protection is never dropped to manufacture an effect.
5. Bundled ideas: cannot happen because this lane changes one diagnosed mechanism; independent grounding/quality findings are reported separately.
6. Predicted pass bar: cannot happen because checks compare exact saved inputs and baseline bytes, not predicted quality gains.
7. Judge failure: cannot affect acceptance because the fix is judged by deterministic execution, pixel equality and publication checks, not model scores.
8. Noise: cannot affect the deterministic regression gate. One live request is a routing/publication smoke only, with no statistical quality claim or interval.
9. Latency/packing/deadline: caught by inspecting added calls and packed-code changes before submission; no additional model turn is planned. Report actual packed budget if touched.
10. Lost report: caught by a committed numeric/text receipt with verdict first and explicit archive paths.
11/11b/11c. Held-out exposure: cannot happen because reads name exact census P02 files; no fixture/baseline directory listing. Any helper written here rejects paths containing holdout or heldout.
12. Vacuous guard: caught by named-function invocation counters in regression evidence; zero reaches disqualifies a claimed guard.
13. Oversized lane: bounded to one cause, targeted replay and required runtime/worker policy suites; follow-ups remain explicit.
14. Port collision: prevented by an OS-assigned free port with strictPort; one final headless browser script and server shutdown.
15. Lost images/receipts: prevented by retaining only text/numeric receipts in Git and copying produced images/raw receipts to the permanent p02keep archive.
16. Wrong route/resources: caught by asserting default Ask route in live receipt; any offline Docker execution uses 512 MiB.
17. Landing types: caught by both typecheck and typecheck:scripts before READY.
18. Committed photo pixels: prevented by explicit-path commits; photo-derived files stay in ignored .tmp or permanent archive.
19. Saved Look pins: caught by methodLocalCatalog.test.ts; changes to its pinned implementations require evidence-backed pin handling.
20/22. Forbidden fixture walks: prohibited tests and lint/gate are integrator-only; test selection is checked for fixture readdir loaders.
21. Uncontrolled spend: prevented by scheduler submission with the stricter $0.50 task cap, existing ledger holds and single-edit abort unchanged.

### Orchestrator refinement pre-mortem (before implementation)

Saved evidence agrees with the hint: `fine-markings` is a `count: all` find within `locker-front`; the masks are exactly equal. Extend the same empty-edit fix upstream to the existing constrained protect retry, not a generic effect repair that could alter the adjustment. A near-full protection is legitimate when useful pixels remain; a regression must prove it is unchanged. Restrict the new classification to direct protect-only count-all finds with a within scope, weighted mask IoU at least 0.9, and a nonempty target wholly consumed by that protection on every affected layer. Do not apply it to target queries, compound protections or unrelated mixed edits. Tests must exercise the saved P02 masks, successful rephrase, repeated full-scope failure, refusal to drop protection/change write scope, and a 90%-overlap protection that leaves valid pixels. Existing safety tests and the original empty-output fallback remain required. No provider/hold/route changes; at most the existing bounded protect repair turn replaces the ineffective draft and later repair.

## Investigation and the contradictory premise

The saved P02 census6 result did not improve progressively. At bdaa4cb97 and c3a0db04f, the saved program and atlas produce the same progressive, final preview and native-reconstructed RGBA as the damaged source: `50901bc9e7c83776f261f6fed1221fda428c98513788479c83622a2c55a2d7c7`.

The sole `front-cleanup` layer applies a Gaussian blur (0.85, opacity 0.38) to `intersect(pick 1, locker-front)` while protecting `fine-markings`. The saved `locker-front` and `fine-markings` masks are identical (320,266 nonzero pixels, SHA-256 `60ad12775e4ea94c5c386dc8bed4712794e7a6f1f0a8c081ecf1ac284b2a3e45`). Subtracting protection empties the edit area. Execution changes zero pixels and builds zero native program steps. The saved critic independently says the front appears unchanged.

Both Keep outcomes are explained:

- Programmatic Keep is invalid at `src/automationRuntime/generalImage/generalImageTaskKeep.ts:128`: the candidate has `review: revise`, so it lacks model acceptance; no publication occurs.
- Human Keep proceeds to the evaluator canvas host at `scripts/engine-eval/run.ts:2571`. With no perspective, local raster or native program step, it returns invalid at line 2574 with **The native LayerProgram operation could not be verified.** The receipt error is **LayerProgram Keep returned invalid. The native LayerProgram operation could not be verified.**

`landed-commits.txt` preserves the requested `git log --oneline bdaa4cb97..origin/main`. Saved-input replay at both endpoints contradicts a rendering/Keep regression introduced in that interval: no such culprit commit was established. Census5 generated a different program (two adjustment steps); its replay changes pixels at both revisions. A fresh planner producing a different program is observed; why it generated that program cannot be causally assigned to one landed commit from these receipts.

## Change and decisions

Implementation commit: `ace2920c1692527d915f0d395c57b879a31f210d`.

- `src/lib/automation/generalImage/measuredVerification.ts:1049`: fail the existing effect check when a layer's editable matte is empty AND the entire result is byte-unchanged with no reframe. The existing memoized whole-output comparison makes this an evidence-triggered repair; mixed useful edits and geometry remain eligible.
- `src/lib/automation/generalImage/layerProgramCopy.ts:61`: explain the empty edit area in ordinary words.
- `scripts/engine-eval/p02KeepReplay.test.ts:28`: explicit saved census5/census6 P02 source, program and atlas paths exercise actual matte resolution, progressive rendering, measured checks and native Keep rendering. These tests skip when those external archives are absent; the integrator must retain the named files to execute them.
- `src/automationRuntime/generalImage/generalImageTaskController.emptyMatte.test.ts:14`: actual controller repair followed by native canvas-host publication; refusal cannot become keepable, successful repair agrees with preview and preserves protected pixels, one History entry and exact Undo.
- `src/lib/automation/generalImage/measuredVerification.test.ts:409`: reliable/unreliable empty-matte cases and mixed-edit/reframe controls.

Decision: an entirely unchanged empty edit is an effect failure, not a new selection permission. Use `about: what` so existing effect repair can propose a real operation without automatically expanding the permitted area; protection, publication authority, provider defaults and spending rules are unchanged.

This general mechanism applies to any adjustment/patch whose requested area is erased by selection/protection. It does not tune blur parameters or grounding to lockers, change renderer bytes, drop protection, or claim to reconstruct lost detail.

## Verification

- Failing first: saved-input replay before the change: 1 passed, 1 failed (empty census6 result was not fast-failed). The same assertion fails on exported bdaa4cb97: 1 passed, 1 failed; progressive/preview/native hashes are identical between revisions.
- Targeted final check: 3 files, 31 tests passed. In saved census5 replay `adaptResolveMatteForRunner` is invoked four times, measured verification once, two native steps; in census6 it is invoked twice, measured verification once, zero native steps. Empty-area guard fires for census6 and not census5. Census5 replay preview/native SHA-256 is `e7cd33f9beacca612d946ab66af79ca14cc6dac26f0ea0a42997327ffce07473` at both revisions.
- Deliberate publication-guard break/restore: removing only the new guard fails both controller tests. Restoring the exact source returns 2/2 passing. Controller counters show one repair in each case, zero publications on refusal and one on valid repair; no image-provider calls.
- Preview/native/measured regression files: **111 passed across three files**, including 1000 px and 4000 px protected-edge Keep tests.
- Whole required folders: `src/automationRuntime/generalImage` and `scripts/generalImageWorker`: **211 passed / 1 skipped files; 2,874 passed / 6 skipped tests; 66.42 seconds**.
- `methodLocalCatalog.test.ts`: **10 passed**. No capability pin or saved-Look digest change; no pinned rendering implementation changed.
- `npm run typecheck`: passed. `npm run typecheck:scripts`: passed.
- `npm run engine:guards -- packing`: **11 passed / 14 filtered-out tests**, two files. No worker packed-program changes, no extra model stage added to successful drafts. A newly detected no-op can use the already-budgeted repair turn; no latency gain is claimed.
- Browser: one Chromium worker, 1440 x 900, real mouse Connect/Use Current Photo and keyboard Enter on Start, actual panel + controller with a synthetic local worker. The changed empty-area explanation is visible, zero Keep buttons, zero page errors; screenshot at `~/.gimpshop-tools/paid-receipts/p02keep/browser-empty-edit.png`. This is a UI/controller check, not a real-photo quality verdict; no layout change. Browser/server stopped.
- Live wrapper dry rehearsal: one P02, phase ready, zero calls/spend; this exercises the offline evaluator fixture, NOT the saved broken planner program. Six capture/disk helper tests pass. Disk floors are 3 GiB to start and 1.5 GiB to stop.

The supplied 54-program identity bank was not located via explicit known prepared paths; no fixture/baseline directory was searched. This lane used its two named saved-program replays plus measured/preview/native and runtime tests. This establishes byte parity for those saved programs, not all 54; census5's saved query write-scope resources are not fully archived, so its result is explicitly a program/atlas replay rather than reconstruction of every original grounding side channel. Tests that enumerate photo folders (`projectMethodShare.test.ts`, `methodLocalCapabilityParity.test.ts`) remain integrator-only and were not run.

## Pre-mortem outcomes and limits

Item 12 caught a real design hazard during development: classifying the empty target as `about: where` invoked automatic ring expansion and fabricated a changed draft. The controller regression exposed it; the committed change uses effect repair and never takes that expansion path. Item 2 also mattered: source/atlas/program replay disproved the assumed improved preview; no pixels were recovered by the fix.

No held-out directory was listed or read. At the offline gate no paid call had run; the subsequent live receipt below settles image spend at zero. No photo-derived file is committed. No ADR, changelog, PLAN, pin, lint, build or full landing gate was produced. No source/spec file remains knowingly broken; the generic unsupported-request banner still suggests text/image tools even for this empty adjustment, a separate existing copy issue.

## Live handoff

One P02 default-route request, hard cap $0.50 enforced by the existing evaluator reservation ledger, no altered hold or retry policy. Planner/critic use the same `codex-cli/gpt-6.2-sol` route as census6; OpenAI image service remains available by the shipping default. The observer records empty-area guard hits without changing routing. This one request is a routing/Keep smoke, not a statistical quality experiment; no confidence interval or quality gain is asserted.

The scheduler command pins the final receipt commit and calls `.tmp/p02keep/benchmark.sh` directly. Its exit trap copies the entire output/raw responses to `~/.gimpshop-tools/paid-receipts/p02keep/p02keep-live/` with `cp -cR`. The subsequent result and review are recorded below; the launch was initially held pending that evidence.


Initial scheduler job `18ca45d92e6a4e33bd9e9a528d67093c` exited 2 at the clean pinned-worktree check because submission supplied the wrong full revision. No output bundle was created, and neither the keys launcher nor provider execution was reached; the corrected submission reads HEAD directly from Git. This is a launcher correction, not a second live request.


## Orchestrator refinement result

Implementation commit: `2110d6f4e`.

The upstream fix now detects a direct protect-only `count: all` query whose weighted-mask IoU against its `within` scope is at least 0.9 AND whose protection completely consumes every affected nonempty target. `protectionConsumesScope` in `layerProgramGrounding.ts` classifies that result as missing; `layerProgramFlow.ts` supplies the atlas so the existing constrained protect retry runs. That retry only permits a changed noun and corresponding query-ID rename; it refuses dropped protection, new write scope, changed source, query scope/count changes and failed re-grounding. The original empty-output effect check remains the final no-op safeguard.

The hint agrees exactly with the named census6 masks. Applying IoU alone was deliberately avoided: the new seven-case matrix includes 90%-overlap protection with a useful remainder and a mixed sibling; both retain the original behavior. Target queries, compound protection, count-one queries and overlap below the floor also remain unchanged. This is not a new segmenter and does not promise that the model can always find the fine details.

Latest full run includes both mandated folders plus the grounding, saved P02 and capability tests: **214 files passed / 1 skipped; 2,905 tests passed / 6 skipped; 65.21 seconds**. The mandated folders alone account for **2,879 passed / 6 skipped** (five new flow cases); the three extra files contribute 26 passing tests. Method capability pins still pass unchanged. Both typechecks pass.

Non-vacuous reach evidence: saved P02 invokes the resolver twice in each archive; only census6 yields `missingProtects: [fine-markings]`. The seven guard cases log actual atlas read counts; only the empty consumed-target case requests retry. Five flow cases log two initial resolver calls and, when re-grounded, a third; successful rephrase and already-grounded paths match the exact same expected progressive and native bytes. Failed rephrase, dropped protection and changed scope produce no preview or candidate.

The final 1440 x 900 browser check uses the actual panel/controller with a count-all protect query and a local resolver returning the scope mask. It reaches the constrained repair and then visibly reports the unresolved protected details, with zero Keep buttons and no page errors. Screenshot: `~/.gimpshop-tools/paid-receipts/p02keep/browser-protect-scope.png`; browser and server stopped. The existing generic unsupported banner noted above is not used on this scoped-grounding outcome.

Decisions: preserve legitimate large protection by requiring complete target consumption in addition to high scope overlap. Retry identification within the existing authority-preserving protect repair rather than changing the requested operation or widening its permitted area.

The upstream guard was deliberately disabled after the full run: the saved census6 assertion and four repair-path cases failed (5 failed / 2 passed). Restoring the exact bytes returned all seven selected cases to passing; packing again passes 11 tests with 14 excluded by its filter. These checks ablate upstream retry independently of the original downstream empty-output safeguard.


## Final live result and acceptance scope

**READY for integration of the empty-protect retry and empty-output safeguard.** Product commits are `ace2920c1` and `2110d6f4e`; the live source revision is `12f62c88d731e0a52229ad8e5d7f49adc4eaf227`. Only replay tests and receipts changed after that live source.

Scheduler job `30e132def9c4405ea3aed7db254410ae` exited 0. One fresh P02 default-route request reached ready/accepted; programmatic Keep published and the evaluator saved the native result. The evaluator did not need a separate human Keep attempt (that path is covered by the native controller tests). First progressive draft: **9.893 s**, final ready: **24.037 s**, total: **24.403 s**. Three subscription model turns; **zero image calls, $0 settled, $0 held**, $0.50 ledger cap. The engine and both private browser server ports are closed.

The new plan used clarity plus Gaussian blur and no protect query. Consequently **emptyEditAreaHits=0 and protectScopeHits=0**. This live check proves default-route delivery and publication, not live activation of the repaired case or a causal quality gain. Saved census6 replay and the guard ablations exercise the repaired case; saved census5 is the unchanged control.

The selected candidate and native Keep are byte-identical (RGBA SHA-256 `2c72709449778e6de631bacaa919a6bde0e3844ee1b935568c41e0620569fcbf`) and differ from the source at **72,352 of 1,000,000 pixels**. The third explicit saved-program test now independently reconstructs native Keep from the captured adjustment masks and matches that same hash. Its ordinary program/atlas replay has internally identical progressive/preview/native pixels, but differs from the live output because the atlas alone does not record the retained adjustment mask refinements. An initial assertion treating atlas-only replay as the complete live publication failed; replay was corrected to use the actual captured publication masks. No production code was changed to make that comparison pass. The live progressive frame itself was not archived; progressive-to-Keep parity is asserted in offline execution and repaired-flow tests, not falsely claimed from a missing live frame.

Whole-image and exact 410 x 380 crop inspection show subtle smoothing with residual blockiness and stepped seams. Framing and visible door/lock structure remain recognizable. This is not a full restoration claim, a rubric score or a statistically measured gain. Only the explicitly named saved real 1000 x 1000 P02 image was used; no 12 MP image-quality qualification or held-out inspection was performed.

Permanent archive: `~/.gimpshop-tools/paid-receipts/p02keep/p02keep-live/`. The raw engine journal and reservations are retained separately at `engine-56042/`; comparison image is `live-source-left-keep-right.png` (source left, Keep right), alongside the browser screenshots. All were retained outside Git, and the benchmark archive was copied with `cp -cR` and compared byte-for-byte by its exit trap. The final numeric receipts are `live-summary.json` and `live-pixel-receipt.json`. No provider image reply exists because no image call occurred.

Final additional replay: **3/3 passed**; scripts typecheck rerun after adding the captured-live case. No existing specification needs repair. The integrator still owns lint, pins, build and landing gates, the forbidden fixture-walking tests, and broader identity/quality qualification. No push was performed.
