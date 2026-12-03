# Replay parity verification

## Pre-mortem (recorded before implementation and benchmark runs)

1. Existing exact cases regress: caught by per-case digest checks; C08 and C11–C24 must stay exact. Product source and worker files are outside this card.
2. Replay misses the changed step: caught by synthetic source, stale-pick, sequential-base, ROI and metadata tests and the named development captures.
3. Guards disable ordinary inputs: caught by competition, forced-source and stale-pick counters.
4. Protected pixels change: caught by adjacent-product tests through replay and native Keep, with metadata removal/restoration.
5. Padding and ranking effects are confounded: prevented by an independent padding commit and measurement.
6. Predictions become pass bars: prevented by reporting actual parity and residuals without requiring 18/24.
7. Model variance obscures the result: cannot happen in the offline gate; planner, judge and paid calls stay zero.
8. Noisy scores masquerade as gains: caught by deterministic byte and pixel comparisons.
9. Latency or size limits regress: product request size stays unchanged; masks are capped and replay wall time is recorded.
10. Evidence is lost: caught by committed numeric receipts and a verdict-first handoff.
11. Held-out data is exposed: prevented by exact development paths, no fixture directory walks and held-out no-capture assertions.
12. Scope tests pass without exercising protection: caught by actual metadata mask-read counters and deletion/restoration.
13. The card exceeds its budget: independently reviewable commits and explicit unmet gates.

The refusal fallback stays. Legacy captures never acquire inferred product metadata. No provider, browser, port, product hold or saved-Look digest change is intended. The live check is unnecessary if the final diff remains offline replay and dev-only capture.

## Baseline and scope

- Starting commit: `9726d017c52df4d6ce555ed023e3234048360f3c`; clean `cx/replayparity` worktree.
- Corrected card and judge file guards override older plan text. Baseline is 15/24, not 2/24; 18–21/24 is a prediction.
- Allowed source files: `rehearseFrozenSolver.ts`, its test, `frozenReplayCapture.test.ts`, `types.ts`, `run.ts` under `scripts/engine-eval`.
- Image: `sha256:8bed0fd1283eb7f9a1af1ce44e4abc0ab5b0b256f02826e4143d29dcd67f9a8c`; context `colima-gimpshop-image-agent`; memory `512m`.
- Raw images/reports/logs: `.tmp/replayparity/` (ignored; no images committed).

## Implementation and decisions

- `9e1f98502`: padding only. Recorded full-frame and ROI-sized matte bounds are clamped, not re-padded; bbox-derived bounds retain padding. Baseline and padding replay processes loaded these revisions separately.
- `07a72665c`: dev-only authored matte, program turn and working atlas capture.
- `bb65c3f8a`: source-direct replay, stale-pick filtering and cached sequential competition bases. Refused captured/program winners still fall back through competition.
- `306043605`: authored matte replay and actual atlas masks, optional legacy schema, bounded metadata decoding and report counters/traces.

The plan proposed forwarding a previously ignored matte-context argument in `run.ts`. This was deliberately not implemented: changing what the evaluator passes to the renderer is not necessary for observational capture and could change its live pixels.

Recompetition uses authored mattes for both competing and rendering. Source mode retains executed mattes and the written source/detail; absent legacy metadata never becomes inferred product kinds.

No product route, provider choice, paid hold, packed worker program, saved-Look pin, dependency, browser surface, or native Keep algorithm changed. The new data is optional dev capture; no new boot bytes or model-call latency is introduced. Atlas masks are limited to 32, 128 KiB compressed each and 512 KiB compressed total, with omitted IDs recorded.

## Tests and failure probes

- Padding failing-first: 2 failed / 12 passed; recorded 24-pixel ROIs incorrectly expanded to 32. After fix: 14/14 passed.
- Source/sequential failing-first on padding-only code: 5 failed / 14 passed. An initial invalid synthetic source was corrected before this meaningful failure run.
- Capture failing-first: 1 failed / 1 passed; missing `programTurnIndex` (expected repair turn 4).
- Atlas/authored failing-first: 2 failed / 19 passed. Product protection did not run, and competition saw 256 retained pixels instead of 1 authored pixel.
- Initial integrated touched files: **26/26 passed**, 2 files, 36.03 seconds. The final expanded suite is 30/30, recorded below.
- `npm run typecheck`: exit 0.
- `npm run typecheck:scripts`: exit 0.
- Real changed-path coverage includes 2 recorded-ROI layouts, source/captured stale-turn cases, both recompete modes' sequential base, source refusal fallback, authored-mask competition AND execution, and atlas protection at 1×/2× native size. Each atlas case runs with metadata, removes metadata and detects product damage, then restores it and verifies zero damage. Present-metadata execution reports `protectedScopeEvaluatedLayers >= 1`; legacy reports 0. Held-out synthetic task writes no programs, mattes or scene directory.
- Broad policy run: 206 files, **2,807 passed / 5 skipped / 2 timed out**, 127.07 seconds. The timeouts were `identityGate.test.ts` small-person native-resolution test and `service.layerProgram.process.test.ts` native whole-photo-adjust/generative-patch test. Both files and their product/worker dependencies are unchanged from `9726d017c` (no diff in `src/` or `scripts/generalImageWorker/`, no evaluator import in either test). Completed isolated results are recorded below; no timeout or assertion was changed.
- Initial tests/replays used installed Node 26.12.1; isolated timeout checks use installed Node 24.20.0.

## Baseline

The full supplied baseline vector reproduced byte-for-byte: **15/24 exact** in **396,591 ms**. C01–C10 diffs: `14806, 7410, 41746, 1241, 2045, 13595, 20523, 0, 57711, 22209`; C11–C24 all zero. Canary outside-box counts are retained as baseline measurements, not misrepresented as zero.

Policy-folder breakdown: `src/automationRuntime/generalImage` has 53 files, 776 passed and 5 skipped; `scripts/generalImageWorker` has 153 files, 2,031 passed and 2 timeouts. The isolated unchanged identity-gate file passed 25/25 in 33.82 s; its formerly timed-out case took 16.447 s.

The plan's synthetic ROI example expected a 24→40 expansion, but the current `DEFAULT_MATTE_BAND_PX` is 4, so the observed defect was 24→32. No band-width constant changed.

## Source result and remaining legacy fidelity

Source mode is **15/24 exact**, preserving C08 and C11–C24 (15/15). It executes 32 written removal sources with zero competitions and zero paid/model/judge calls, in 191,382 ms. The predicted 18–21/24 was not achieved and was not used as a pass bar.

C03 changes from 41,746 to 4,475 pixels different from the live capture; C09 changes from 57,711 to 5,407. C02 increases from 7,410 to 7,997 solely with the padding correction, so fewer mismatching pixels must not be presented as a universal or product-quality gain.

C03 has one layer, `usto-cleanup`, at repair turn 6; its old turn-2 pick was **donor**, not LaMa. The final layer is `op:remove-mark`, `detail: none`, protected by pick 4. C09 has one layer, `remove-overlay`, at repair turn 4; the stale turn-2 pick was LaMa, while the final layer is `op:remove-mark`, `detail: none`, protected by `mailbox-details`.

Both receipts record an applied `host:competition-alternative:<layer>:baseline`. `layerProgramFlow.ts` caches the actual competition candidate raster, crop, alpha, native replay and native ROI at lines 2325–2341; written source parameters alone do not include those pixels or replay objects. These legacy captures contain only the executed matte, no authored matte or atlas metadata. Both photos are 1000×1000 at working AND native size, so their residual is not explained by a working/native resolution change. Per-layer residual coverage is recorded separately; which missing candidate/matte state accounts for each byte has not been established from these legacy receipts alone. No legacy product masks were guessed to improve the numbers.

The isolated unchanged worker LayerProgram file also passed **36/36** in **116.15 s** (Node 24.20.0, one Vitest worker). Together with the original broad run, the assembled policy evidence is **2,809 passed / 5 skipped / 0 unresolved failures** across 206 files. This is a broad run plus two isolated file retries, not a second clean full-folder run. The broad-run timeouts did not reproduce with the isolated Node 24 setup; changing concurrency and Node version does not establish which caused the timeouts.

All 4,475 C03 residual pixels lie inside the fully opaque mask of its only layer, `usto-cleanup`; all 5,407 C09 residual pixels lie inside the fully opaque mask of `remove-overlay`. There are no residual pixels elsewhere in either photo. The missing legacy candidate/matte state is a replay limitation; the particular missing component causing each byte difference has not been established. B-pen/native Keep snapping is unchanged and no snapping-fix claim is made.

## Independent review corrections

`22a189ee5` addresses review findings within the same guarded files:

- An incomplete or size-capped atlas keeps the positive retained execution allowance for an unknown explicit protection; it never fabricates its geometry or zeros the entire layer merely because a metadata file exists.
- Competition's local-removal scope exists only for actual local removal and intersects the solver's input alpha with the write limit before candidate scoring.
- The protection counter records actual non-target captured product/edge-mask consultations between the final executor's per-layer callbacks. It does not reconstruct a hypothetical protected scope after execution or attribute one layer's reads to another. This measures consultation, not a guarantee that every omitted protection is reconstructed.
- Authored filenames reserve every executed matte name and add another `.authored` suffix on collision. The loader does not mistake a different layer's executed `mark.authored.png` for `mark`'s authored matte.
- Per-layer matte lookup prefers the parsed expression's identity, preventing two layers with identical expressions but different captured masks from sharing the final layer's mask.
- Exact parity now also requires the full raster digest, including alpha. Existing baseline, padding and source exact counts are unchanged by this stricter criterion.

The review regressions failed before these corrections. The expanded touched suite passed 30/30 before the final reserved-name variation, and the final run is recorded in the final validation section. The 54-case input audit found no repeated matte expressions, no reserved-name collisions, no atlas metadata, and no authored files. Therefore these late corrections do not alter the in-flight legacy replay pixel measurements; only future metadata-bearing captures and the explicit synthetic edge cases exercise them.

## Remaining qualification boundary

Framed post-layer captures still use the legacy original-grid capture convention. Fully qualifying their reconstructed post-reframe matte/atlas coordinates would require recording each layer's execution grid and transform; that is a follow-up, not claimed by these results. This does not waive any of the named card's saved-case or protection tests. No paid cassette, `--jobs`, native Keep snapping, provider default, saved-Look pin, ADR, changelog, plan, index or generated artifact was changed.

## Final code validation

- Final implementation commit: `570373f2a` (following `22a189ee5`). Case-folded filename reservations and reader lookup cover `mark` versus `mark.Authored` on case-insensitive filesystems; generated receipt paths remain relative.
- Final touched suite: **30 passed / 30**, 2 files, **20.58 s** (`final-casefold-tests.log`). The mixed-case regression first failed all 3 selected cases.
- Both final typechecks exited 0 (`final-casefold-script-types.log`, `final-casefold-types.log`).
- Independent read-only reviewer confirmed the bounded corrections and the final mixed-case collision fix. No reviewer tests were substituted for executed test evidence.
- No new product-route code changes occurred after the policy run/retries. The latest changes are evaluator capture/replay only.
- The first replay arms loaded the pre-review replay implementation. The committed 54-case input audit proves that none has metadata, authored masks, duplicate expressions, or colliding authored names; those are the only pixel paths affected by the final review corrections. The additional exactness check was separately verified against full raster digests on baseline/padding/source, with the same 15/24 result.

## What actually happened from the pre-mortem

Tests caught an initially invalid synthetic program before its result was used, two broad-run timeouts required isolated reproduction, and independent review found metadata incompleteness, mask-identity, input-scope and filename-collision cases missing from the first implementation. Each implementation finding received a failing regression before repair. The predicted parity count did not arrive; the report preserves that outcome. No paid or model call, held-out fixture walk, product-route edit, or missing-data inference was used to change the measurements.

## Recompetition and padding ablation

Padding alone changes six output digests: C02, C04, C05, C06, C07 and C10. Its wall time is 419,081 ms and exact parity remains 15/24. Its aggregate digest is `cca4e57249a5b0675ada224eba6620c04a32db3ebcfde632bf7c6065aa6791c9`. Full old/new per-case digests are in the measurement tables.

Captured mode runs 28 competitions, ignores 10 stale picks (one each on C03 and C09), and remains 15/24 exact in 775,621 ms. Its output digests change on C01, C02, C04, C05, C06, C07 and C10. Some recompetition outputs are farther from the captured live result; this is reported, not treated as a product-quality gain. `off` does not consume ranking picks, so its stale-pick counter is zero by definition.

The card's zero accepted-worse requirement applies to accepting product changes: this diff changes no product rendering or acceptance route. The offline diagnostic differences above must not be substituted for a zero-loss quality claim. All saved captures lack metadata, so product-detail protection is qualified by the non-vacuous synthetic metadata tests, not by these legacy photos.

## Final-code gate after merging origin/main (Opus continuation)

Codex hit its weekly quota before writing a final message; Claude Opus continued in the same worktree, merged origin/main (no conflict; no evaluator file touched upstream) and re-ran the gate on the merged tree. Numbers: `.artifacts/replayparity-final-gate.json`.

- typecheck exit 0; typecheck:scripts exit 0; touched tests 30/30 (2 files, 12.17 s).
- abrun3 `source`: 15/24 exact, all 24 output digests byte-identical to the earlier source arm (so the late review fixes did not move legacy pixels). C01–C10 diff vs live: 2143, 7997, 4475, 1068, 1788, 14, 20491, 0, 5407, 1878 (sum 45,261 vs baseline 181,286). 93 s.
- hardten B1–B3 C01–C10, `source`: 1/10, 1/10, 0/10 = 2/30 exact. `captured` (default mode, new code): 0/10, 1/10, 0/10 = 1/30, stalePicksIgnored 14/14/15. B1 C08 has no captured result to compare.
- protectedScopeEvaluatedLayers 0 on every legacy capture, each flagged "legacy: atlas metadata absent" (expected: no capture carries atlas metadata).
- Paid, model and judge calls: 0.
