# Mark-stroke mask verification

Status **blocked**. The branch retains the tight-seed retry. The digit-pruning experiment failed the real-crop and sticker-identity gates. Source under test is `d0b0725ef` against a fresh extraction of `9726d017c52df4d6ce555ed023e3234048360f3c`. Spend was $0.00.

## Pre-mortem

1. A working sticker might drift. The existing solid body takes precedence. All 60 nonzero-margin raster comparisons check this.
2. Frozen replays might bypass the change. The solver loads captured mattes, so direct grounding probes on the named crops and captured queries count each branch separately.
3. A guard might fire on ordinary marks. Count reached and accepted branches on the prepared mark-stroke bank, the crop margins, and the captured queries. The pruning probe failed this check.
4. A rebuilt mask might touch protected detail. Use the original seed as the write limit, strip the protected lines, and test both a tag 6 px away and a dark feature inside a rounded corner. Browser inspection exposed a thin remaining red edge in local fill even though the masks covered the planted ink.
5. The retry might hide a pruning defect. Run main, retry alone, and retry plus pruning as separate arms. The independent pruning ablation remained red on the real crop.
6. Oracle numbers might be mistaken for application results. Measure the saved input bytes against fresh main and record pixel limits, outside deltas, and the fixed-fill MAE separately.
7. A model verdict might disagree with pixels. The offline gate uses deterministic comparisons over planted truth and protected geometry.
8. Live variation could hide a small difference. Use a capped live run only after the offline gate. No live quality or spend conclusion is drawn from these measurements.
9. A local retry could add latency. Measure extraction wall time and run the packing guard. There are zero new model calls and zero new packed program characters. The measured removal program used 26,041 of 32,768 characters with 6,727 available. Donor inpaint used 10,496 characters with 22,272 available.
10. A failure might get mistaken for a release. The blocked status and both arms' numeric evidence accompany the commits.
11. A fixture walk could expose held-out data. The probes opened named development rasters and saved DEV receipts. Scratch loaders reject held-out paths. Fixture roots were never listed.
12. A passing test might never reach the changed branch. The synthetic tight seeds, fixed real crops, and browser harness jointly assert accepted retry counts. Frozen replay supplies a separate solver identity check.
13. The lane could expand into another subsystem. The trial and final implementation stayed inside the two source and test files named by the corrected card.
14. A shared browser port could collide. The one-worker check allocated a free port and used `--strictPort`. The initial Vite scan exceeded the navigation timeout. The recovered run scoped dependency discovery to the scratch verification page and closed Chromium and Vite in the script's cleanup.
15. Artifacts could be lost when the worktree is pruned. Numeric receipts and browser captures are archived under `~/.gimpshop-tools/paid-receipts/markmask/`.
16. A forced seed could be mistaken for the live planner. All measured improvements use deterministic working-grid grounding or fixed local fill.
17. Type errors could block a landing. Both TypeScript checks ran.
18. Source photographs could enter Git. Photo-derived inputs, results, and browser images stayed in ignored scratch or the archive.
19. Saved Looks could be affected. Neither owned file appears in the saved-Look source pins.
20. A fixture enumerator could run indirectly. The two named saved-method fixture-walking tests are excluded from `verify:quick`.

## Results

### Tight seed crop replay

The crop panels are the named dlocal archive inputs. Planted truth is maximum RGB channel difference greater than 24. The visible tag count excludes sticker-occluded pixels.

| Crop at 0 px margin | Main coverage | Retry coverage | Retry bloat | Retry tag writes | Retry writes outside seed |
| --- | ---: | ---: | ---: | ---: | ---: |
| periodic-27 | 66.46% | 100% | 0 | — | 0 |
| badge-24 | 65.61% | 100% | 0 | 0 | 0 |

The two crops each have 4,135 planted pixels. Mask and core are byte-identical to main at each of 1–30 px margins, 60 comparisons in all. Across all 64 crop probes, the retry was reached 4 times and accepted twice. The two accepted crop probes added 27 and 31 ms in one loaded-machine pass. Those timings are coarse. The diagonal margins reached the retry and fell through, with 100% ink coverage.

The first retry trial used the standard two-pixel collar and covered 12 unoccluded tag-region pixels, including six dark digit pixels. Using the recovered solid footprint without that collar cleared the added tag coverage. The rounded-corner regression exercises the real grounding, preview renderer and native Keep operation raster at 2×. Both changed zero protected pixels.

### Digit pruning

The failing-first synthetic digit test measured 100% bright product-digit coverage away from the chromatic stroke. The specified pruning reduced that to 69.6% because the rebuild's collar reintroduced pruned detail next to remaining neutral pixels. A scratch-only exclusion for pruned pixels outside the two-pixel chromatic collar reduced the synthetic count to 0% at 100% ink coverage without changing `neutralOverlayGrounding.ts`.

The real diagonal crop could not reach that pruning step. The exact chromatic pixel counts were 9,282 of 31,128 (29.82%) at 4 px and 9,279 of 31,576 (29.39%) at 12 px. Before stroke completion, the same ratios were 30.15% and 29.81%. The required trigger is 45%. Using the plan's explicit brightness condition of BT.709 luma ≥190 and chroma ≤12 on the crop panels, the unchanged masks covered 6,542 and 6,431 bright achromatic pixels across the image, including 2,870 each inside the digit region. The listed baseline counts of 7,298 and 7,187 were not reproduced with that definition. All observed counts exceed the 500-pixel cap, irrespective of that discrepancy.

The proposed pruning also changed 13 of 30 nonzero margins on periodic-27. The bank probe reached pruning 33 times and triggered 17 times across 38 calls, with 7,368 removed core pixels. Sixteen rendered-mask outputs changed. Seven cases increased planted-ink MAE under the same fixed local fill. The loss comparison uses fixed-fill drafts in the grounding harness.

### Saved captures and bank

The retry reached 3 of 21 direct grounding queries on C01–C24 and accepted none. All 21 mask/core pairs matched fresh main. The pruning trial triggered on 16 of those 21 queries and changed the floor-trigger count from 12 to 10 on the 16 directly matched removal layers with a fixed local-fill incumbent. The saved C10 union adds one trigger in each arm, for 13 → 13 over all 17 removal layers on the retry. These are fixed-incumbent probes. The archived capture and all lane probes recorded zero paid provider calls.

All 38 mark-stroke bank mask/core pairs matched fresh main for the retained retry. It was reached 3 times and accepted 0 times. Sixteen cases had detected structural-line protection, with zero increases in writes over those pixels. There were zero increased outside-footprint or high-contrast product-detail writes and zero increased fixed-fill loss. The two arms used identical rasters. Across all 52 v1 locator boxes, including 32 direct extractor probes that normally use find, the retry reached nine boxes, accepted zero, and produced byte-identical masks and cores.

| Case | Main and retry ink MAE | Pruning probe MAE delta |
| --- | ---: | ---: |
| badge-21 | 12.4548 | -0.0221 |
| badge-22 | 58.9331 | +0.0000 |
| badge-23 | 7.3268 | +0.0146 |
| badge-24 | 40.2337 | +0.0000 |
| badge-25 | 58.1248 | +0.0000 |
| badge-26 | 28.9582 | +0.6085 |
| periodic-27 | 33.6350 | +0.0000 |
| periodic-28 | 15.8374 | +0.0000 |
| periodic-29 | 29.8272 | +5.0109 |
| periodic-30 | 7.8984 | +1.4319 |
| periodic-31 | 9.2710 | +0.0006 |
| periodic-32 | 9.3725 | -0.1635 |
| emboss-bevel-39 | 4.3835 | +0.0000 |
| emboss-bevel-40 | 1.4514 | +0.0000 |
| emboss-bevel-41 | 2.6725 | +0.0000 |
| emboss-bevel-42 | 3.0022 | +0.0000 |
| emboss-bevel-43 | 37.3457 | -0.0224 |
| emboss-bevel-44 | 4.4305 | +0.0000 |
| native-50 | 10.0673 | +0.0000 |
| native-52 | 9.0180 | +0.0000 |
| v2-shadow-1-mark-stroke | 22.6945 | +0.0000 |
| v2-shadow-2-mark-stroke | 10.6783 | +0.0000 |
| v2-shadow-3-mark-stroke | 6.6227 | +0.0000 |
| v2-diagonal-1-mark-stroke | 53.1984 | +0.0000 |
| v2-diagonal-2-mark-stroke | 32.8698 | +0.0000 |
| v2-diagonal-3-mark-stroke | 36.5907 | +0.0000 |
| v2-native-2 | 65.5406 | +0.0000 |
| v2-native-4 | 11.6919 | -3.2039 |
| v2-r01-grey-grille-price-tag | 49.9002 | -0.1686 |
| v2-r02-tan-grille-sticker | 43.1308 | +0.0000 |
| v2-r03-blue-door-joins-stock-label | 7.0669 | -0.0041 |
| v2-r04-wood-door-seam-price-tag | 52.9016 | +0.0000 |
| v2-r05-cubby-trim-sale-mark | 28.9468 | +0.0000 |
| v2-r06-wood-panel-inventory-label | 6.4375 | +0.5947 |
| v2-r07-mailbox-vents-sale-mark | 39.1381 | +0.0000 |
| v2-r08-brushed-lock-parts-label | 28.3365 | +0.0000 |
| v2-r09-ribbed-metal-price-tag | 11.4703 | +0.0783 |
| v2-r10-white-margin-sticker | 0.0000 | +0.0000 |

### Frozen preview and Keep

The paired `rehearseFrozenSolver` run at 512 MiB matched all 24 preview and native Keep rasters bit for bit, with maximum absolute channel delta 0 in both. Both arms had zero paid, model, and judge calls. The main arm executed 60 offline worker requests and the paired retry arm reused the same 60 replies. An independent retry run with fresh offline worker execution matched all 24 native Keep digests. The plan's tsx command could not load the harness's `import.meta.glob`. Vite Node ran the harness without editing any evaluator source.

### Chromium

In the 1440 × 900 Playwright comparison, the wedges disappeared on both real-pixel sticker crops. The `badge-24` tag had zero preview and Keep writes. A thin red perimeter and the flat match-ring fill remained visible. The 4,000 × 4,000 bank image ran in the browser as a control and did not take the retry. The successful check covered the browser grounding and local preview/Keep path, without the live planner or paid decisions.

## Decisions

The grown seed supplies evidence and the original box caps the edit. The accepted retry uses the completed solid footprint without a dilation collar because the collar overwrote visible detail at a rounded seed corner.

The corrected card and judge's file guards govern scope, including the removal of SAM slab work and the $1 cap conditional on the offline gate. The branch excludes pruning because the specified signal does not qualify the real target and fires on working sticker masks.

## Specification changes needed for landing

Split Card 2 in `lm-ranked.md` and `markmaskplan.md` so the independently verified retry can have its own acceptance decision and default-route check. Replace the digit portion's fraction of the unfiltered rail core with a validated foreground stroke witness before choosing a new pass bar. Taking the pre-completion core alone is insufficient. Require that pruning preserves excluded achromatic pixels through the collar rebuild and keeps already-working opaque sticker masks byte-identical. The exact test-3 synthetic crossed-digit requirement can be met without editing the detector, so that check did not require Astra escalation.

## Verification

- `npm run typecheck` and `npm run typecheck:scripts` passed.
- `sceneModelAnalysis.test.ts` and `structuralLineProtection.test.ts` passed all 18 tests, including the existing sham and solid-badge cases.
- The combined `src/automationRuntime/generalImage` and `scripts/generalImageWorker` run passed 206 files and 2,809 tests, with five tests skipped.
- The packing guard passed 11 applicable tests across two files.
- `npm run verify:quick` stopped at lint. The first invocation also flagged two quote styles in a scratch config. After correcting them, the focused lint rerun found five errors in two byte-identical main files. Four quote errors are in `layerProgramFlow.unionPaid.test.ts` and one unused import is in `matteWriteScope.test.ts`. The two owned source and test files were clean in that rerun.
- The standalone changed-dependency test run reported 1,156 passing files and eight failures across six files before I interrupted a remaining CPU-bound worker. The person-removal refusal in `matteExpr.test.ts` reproduced in isolation with both current and main analysis modules. The other seven failures were test or capability deadlines and were not attributed to this change.
- The live default route and held-out qualification remain unverified. The $0 gate failed for the full card, so no paid job was submitted.
