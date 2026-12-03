READY 09a03ae22 — all required $0 gates and the default-route live A03 smoke passed; browser output review complete.

## Pre-mortem

Recorded in the conversation before implementation or test execution. The assigned checkout was clean at `6967e9d0a` on `cx/cornerplater`; initial free space was 7.5 GiB, exceeding the required 5 GB. The existing fresh continuation checkout fulfilled the requested new-branch step. `origin/main` at `3ce8f6c961811d68b33ec9b627e6408f4547b2f5` merged without conflicts (`c707c79eb`). The specified stale reviewer worktree was already absent; worktree pruning completed. A detached baseline was created inside this lane's ignored `.tmp/cornerplater-main`, with cloned, separate node_modules.

1. Collateral changes are caught by independently measured origin/main A01/P01 output hashes, explicit protection tests, and negated-product byte identity.
2. Offline coverage that misses the step is caught by frozen census5 A03/A01/P01 programs through `adaptResolveMatteForRunner`, plus the real HTTP saved-Look test. The completed live check is a smoke check, not a broad quality score.
3. Ordinary edits being disabled cannot happen through a new admission guard: none is added. Filter/attachment counters and per-kind mask tallies show where the changed policy applies; the 52-case census is not claimed.
4. Damage to protected neighbours is caught by the existing artwork, holes, exclusion, native ROI, fractional footprint and core tests, plus explicit-shadow preservation. The retained 4000 × 4000 Keep case is synthetic.
5. Bundled causes are caught by changing only implicit shadow inheritance in this continuation and forcing its fourth parameter false for ablation.
6. Predicted pass bars are avoided by measuring main hashes independently and preserving the saved-Look ready assertion; a direct 13 ±4 margin assertion was added, not weakened.
7. Model judging failure cannot decide the deterministic gate: no model call or decision is added. One live task cannot establish statistical quality superiority.
8. Noisy measurements are avoided by using saved-pixel hashes and pixel counts. No confidence interval or detectable difference is claimed for a one-photo smoke check.
9. Packing is caught by `engine:guards -- packing`: 11 pass, at least 1,500 characters headroom on checked worker entrypoints, zero added worker Python. Added model-call latency is zero; local runtime overhead is unmeasured.
10. Lost evidence is caught by committed numeric receipts and an explicit pending verdict; raw logs/images live outside git.
11. Accidental held-out access is prevented by exact named source paths and forbidden-path checks. No photo directory or engine-baseline directory was enumerated.
12. Unreached guards are caught by A03 holes=5, attachment=1, core-lock=2, filtered-shadow=1 and saved-Look attachment=1, filtered-shadow=1. The forced-false mutation fails the contact and cast-mask tests.
13. Scope growth is avoided by one semantic fix. The saved-Look test passed, so plate-only salvage was unnecessary.
14. Browser port collisions will be prevented by a free port and strictPort; one browser review completed at 1440 ×900 with a free port and strictPort; browser and Vite are stopped.
15. Lost artifacts are prevented by live output/raw response capture directed into the permanent cornerplate archive; scheduler logs, browser screenshots and numeric receipts are retained. No paid image response exists because none dispatched.
16. Wrong-route claims are avoided: the frozen inputs came from default Ask, but replay does not prove a fresh planner chooses them. The completed live command used the default Codex CLI planner/critic and OpenAI image generation, with no opt-in family or oracle flag.
17. Type drift is caught by both typechecks, which passed.
18. Photo-derived bytes are kept in ignored scratch/permanent receipts and never staged.
19. Saved-Look pin drift is caught by `methodLocalCatalog.test.ts`, 10/10 passing. None of the changed implementation files is in its source-pin lists; no re-pin or digest bump is required.
20. `projectMethodShare.test.ts` and `methodLocalCapabilityParity.test.ts` remain integrator-only because they enumerate fixtures; neither ran.
21. Spend is blocked until all $0 gates pass, then bounded by the evaluator's settled-plus-reserved $1.00 ledger; the $0.50 per-edit abort remains unchanged.
22. Lint/import-tree walks, pins, build and integrator gates were not run.

Observed pre-mortem failures: the inherited candidate had the contact-band regression and a stale A01 baseline expectation. A live harness dry run initially exited zero without executing the CLI entrypoint; requiring an actual evaluation receipt caught it, and `vite-node --script` corrects the invocation. Task admission also caught a two-check rubric before any provider call; it now contains three checks.

## Change and evidence

- `be921fd5a`: failing-first tests. Three cases failed on the merged tree: frozen A03 contactWhite=2,764; synthetic contact protection and fill; implicit cast-shadow mask. Explicit contact protection and both negated-product controls passed.
- `09a03ae22`: `matteExpr.ts:603` adds `fillsShadows=false`, removing only implicit cast/contact-shadow refs when enabled. Explicit protect evaluation is unchanged. `layerProgramFlow.ts:626` passes `!groundedProduct`, preserving the existing negated-product route.
- `matteExpr.ts:171` adds filtered-ref counts and a snapshot-safe per-kind tally of nonzero mask pixels, counted per protection evaluation (overlapping contributions are not deduplicated).
- `cornerPlateA03.test.ts:82` records per-task counter deltas and asserts contactWhite ≤1. `service.planInputs.process.test.ts:270` strengthens saved-Look proof with measured margins and a reached-filter assertion.
- Existing corner-artwork holes, backdrop matching, eroded core and matteWriteScope implementation remain unchanged from the predecessor.

The filter is general: any grounded complete-backdrop recolour should avoid restoring implicit geometric contact/shadow pixels. Explicit shadow retention and `{not: product}` preserve their previous semantics. No prompt, threshold, photo identity or task wording is used in the implementation.

The independent detached origin/main saved-Look run passed 2/2 in 5.42 s. Its A01/P01 replay passed 2/2 in 9.87 s. A01 now hashes to `e2afbbc14fbc0a32d005cd590e45ac1a610434fe30d1f8705919a10c373aa743`; this replaces the brief's older `fa0caf...` because main's output changed before this continuation. The merged pre-fix candidate already has the new main hash. P01 retains `0e75dbbe257cc42327ceaf241024bb1f008c11af373982dd5838be50f1c98f0a`. No expected hash comes from the candidate.

Frozen replay console JSON, 3 passed and 0 skipped:

```jsonl
{"task":"A03","metrics":{"plate":0,"halo":157,"coreDelta":0,"inkDelta":0,"holesDelta":0,"contactWhite":1,"outsideWrites":0,"sha256":"d137a0102813e604fa53149738fca1b12afd264d6bb7ef24a6815d92e4c90fb9"},"negated":{"plate":0,"halo":706,"coreDelta":0,"inkDelta":0,"holesDelta":0,"contactWhite":2764,"outsideWrites":0,"sha256":"ac498144c75c6d154c2c99e8bc9fc083cebde5c5e9272543fec93ceb10f3648f"},"counters":{"holesPathCalls":5,"holesComputed":1,"backdropAttachCalls":1,"coreLockCalls":2,"shadowRefsFiltered":1,"backdropProtectionPixelsByKind":{"logo":12430}}}
{"task":"A01","metrics":{"plate":7074,"halo":6372,"coreDelta":0,"inkDelta":0,"holesDelta":0,"contactWhite":20,"outsideWrites":0,"sha256":"e2afbbc14fbc0a32d005cd590e45ac1a610434fe30d1f8705919a10c373aa743"},"negated":null,"counters":{"holesPathCalls":2,"holesComputed":1,"backdropAttachCalls":1,"coreLockCalls":0,"shadowRefsFiltered":1,"backdropProtectionPixelsByKind":{}}}
{"task":"P01","metrics":{"plate":4967,"halo":4044,"coreDelta":224936,"inkDelta":0,"holesDelta":0,"contactWhite":1698,"outsideWrites":0,"sha256":"0e75dbbe257cc42327ceaf241024bb1f008c11af373982dd5838be50f1c98f0a"},"negated":null,"counters":{"holesPathCalls":1,"holesComputed":1,"backdropAttachCalls":0,"coreLockCalls":0,"shadowRefsFiltered":0,"backdropProtectionPixelsByKind":{}}}
```

On the same merged tree, this fix changes A03 contact-white 2,764 → 1 and halo 263 → 157. Plate remains 0; core/ink/holes/outside writes remain 0. The inherited plate-only/main historical measurements are not presented as fresh main measurements. The negated-product A03 hash remains `ac498144c75c6d154c2c99e8bc9fc083cebde5c5e9272543fec93ceb10f3648f` before and after this fix.

Per-kind backdrop contributions: A03 logo=12,430 pixel contributions (the corner-mark logo); A01={}, P01={}, saved Look={}. No person, label, text, hardware, occluder or glass-pane contributes protection pixels on these backdrop-route replays. A01 attaches but its studio-shadow source does not invoke silhouette refinement; P01 does not attach.

## Verification

All commands that run tests used the shared test slot; packing acquires that slot itself.

| Gate | Result |
| --- | --- |
| Saved-Look first, fixed tree | 2 passed / 0 failed; ready; minimum margin 12 px, within 13 ±4; L18/T12/R18/B12 |
| Frozen A03/A01/P01 | 3 passed / 0 failed / 0 skipped |
| matteExpr, matteEdge, matteWriteScope, layerSourceComposite | 69 passed / 0 failed / 0 skipped |
| Entire runtime/worker folders | 207 files passed; 2,851 passed / 0 failed / 5 skipped; 73.04 s |
| Forced fillsShadows=false | 2 failed / 3 passed / 20 filtered out; restored afterward |
| Restored matteExpr plus methodLocalCatalog | 35 passed / 0 failed / 0 skipped |
| typecheck and typecheck:scripts | exit 0 each |
| packing | 11 passed / 0 failed / 14 filtered out |
| git diff --check | clean |

The five full-folder skips are all in `src/automationRuntime/generalImage/layerProgramFlow.test.ts`: `C08 B1 saved protect grounding replay direct`, `rephrase`, `rename`, `drop`, and `partial`. Packing's 14 filtered-out cases are outside its `engine wire parity|worker entrypoint packing` selector; the complete delivery-gate file ran in the full-folder gate. Grounded-product-cutout tests are unchanged and pass. Unit tests ran under Node 26.12.1; the live harness uses the installed Node 24.20.0. No full integrator gate or verify:quick claim is made.

## What the code contradicted

The requested sequential cast-shadow pixel test already passed before this fix. `layerProgramRunner.ts:1797` supplies the current raster to layer 2, so its source includes layer 1's white fill. The test now proves both the missing implicit cast-shadow mask (red before the fix) and retained white output; only the former is a failing-first claim. The synthetic contact pixel test and real saved Look establish the actual observed regression.

The older planning file's section 5.1 requires retaining contact-shadow inheritance. This continuation brief supersedes that requirement: update that section to exclude implicit cast/contact protection on complete backdrop fills while retaining explicit protection and the negated-product route. The sibling plan was not edited. No repository specification needs repair.

## Decisions

Backdrop-part fills do not inherit shadow edge protection. Shadows stay protected only when named in protect, or on the `{not: product}` route.

The corrected single-task harness dry run produced an actual evaluation receipt: 1 trial, ready, zero paid calls and $0 settled, under Node 24.20.0. The dry-run worker was stopped by the evaluator.

## Live startup receipt

Bench job `d3bb45e17491408fab6dfbd97d1faf4e` exited 1 before worker pairing. The explicit `--compute-slots 1` override conflicted with an occupied host pool using another limit (`computePool.ts:74`). No A03 task ran, no provider dispatch occurred, and the shared ledger has $0 settled, $0 held and no entries. The corrected command omits this flag, allowing the constructor to inherit the occupied pool's limit. Concurrency remains one task; the $1.00 ledger, source, provider routes and product code are unchanged. This shared-resource configuration failure is an additional pre-mortem outcome. Raw scheduler stdout/stderr/result are archived in `bench-startup-failure/` under the permanent evidence root.

## Live result and browser review

Corrected bench job `65daa2cad2ca4313b706e2896d28e647` exited 0 at revision `383b92377` (product implementation `09a03ae22`). Default Codex CLI planner and critic used `gpt-6.2-sol`; OpenAI `gpt-image-2.6-sunburst` was enabled. One A03 task reached ready in 15.060 s; the progressive draft arrived in 5.347 s. Three model turns ran. The first review noted thin top/base fringes, the existing `host:adjust-matte:ring-expand` repair ran, and the second review was clean. Programmatic native Keep published successfully.

No paid image call dispatched. The retained $1.00 ledger has **$0 settled, $0 held, zero entries** across both submissions. The judge passed 3/3 checks, but shares the critic model; this is not independent blinded qualification or a statistical quality win.

The final live raster's RGBA SHA-256 is `d137a0102813e604fa53149738fca1b12afd264d6bb7ef24a6815d92e4c90fb9`, exactly the frozen replay output. Recomputed live metrics are plate=0, halo=157, contactWhite=1, coreDelta=0, inkDelta=0, holesDelta=0. Its background corner is [238,238,238,255]. The final saved program uses the supported backdrop-plus-own-ring expression and explicit product/logo protection, exercising the intended default route.

A real headless Chromium comparison ran through one private Vite server at 1440 ×900, with four mouse clicks and one keyboard activation. Full-photo and 1:1 top-edge, base and logo views showed no broad white contact strip, rectangular logo plate or restored shadow; small light edge pixels remain, consistent with the 157-pixel halo metric. Zero page errors occurred. The left pane compared the passing frozen result to the live result, and the first full view showed the original source. This was an image-comparison page, not an editor Keep/Undo interaction. Browser and server stopped; the server required an explicit final SIGTERM during cleanup and both recorded PIDs were confirmed absent.

The complete live source, programs, mattes, candidate and final rasters, planner/critic and judge receipts, scheduler outputs, browser screenshots, and measurement script are retained under the permanent evidence root. No images are committed. Worker-generated runtime artifacts were moved into ignored scratch and copied to the permanent archive; no sibling artifacts were touched.

## Remaining limits

The assigned implementation and required verification are complete. No broad or held-out quality gain, 52-case census, 12 MP photographic judgment, or editor browser Keep/Undo is claimed; the explicitly named development photos are 1000 ×1000 and the large native tests are synthetic. The integrator still owns lint, pins, docs checks, production build and landing gates; this lane did not run them. No dependencies, ADR, changelog, PLAN, index or pin edits were added. Nothing was pushed. The old cornerplate failure receipt remains historical evidence and is superseded by this report and receipt.

Permanent evidence root: `/Users/josenunez/.gimpshop-tools/paid-receipts/cornerplate/cornerplater-3ce8f6c96/`.

Co-Authored-By: Codex <noreply@openai.com>
