# Background review verification

The deterministic review caught both saved false accepts at draft and native size. Base `60e72296f`, implementation `960b6a39c`, and follow-up fixture and assertion checks `c246da680`.

## Pre-mortem

| Failure | Prevention and observation |
| --- | --- |
| Working drafts acquire warnings | Replayed the 11 visually accepted drafts, the additional model-accepted straighten draft, and 90 clean planted-bank outputs. Zero new flags. |
| Offline assets bypass live review | Replayed the saved selected PNGs through `evaluateProgramMeasuredChecks`. A separate runtime test exercised the real draft-arrival and review sequence with a clean reviewer reply. |
| The check blocks ordinary drafts | These findings are advisory. The runtime test delivered the flagged draft and retained the warning after review. |
| Adjacent pixels change at Preview or Keep | The runtime test compared both outputs byte for byte with a direct render and publication. The measurement reads pixels and returns a location. |
| The checks hide one another's failures | Planted tests score opacity, flat fill, and retained colour separately and assert the exact finding and location. |
| A predicted score becomes a gate | The red replay used the current main baseline and the identical saved inputs. |
| Model disagreement clears measured evidence | The runtime test returned an empty, clean model review and retained the measured finding. |
| Live judge noise obscures the change | The two regressions and all controls were measured offline. |
| The check delays drafts or grows the worker program | The detector samples at most 512 pixels on the long edge for transparency and 1,024 for solid backdrops. Worker program text and requests are outside this change. |
| Evidence is hard to recover | This receipt records the inputs, finding IDs, pixel locations, and replay command. |
| Held-out material enters tuning | The replay reads explicit development IDs. It checks requested and real paths before file reads. |
| A passing guard bypasses the changed code | The runtime logs and replay identify the detector entry point and count eligible samples and positive cases below. |
| The lane expands into renderer repair | A miss remains a keepable draft with a pinned advisory. Renderer repair is separate work. |

The baseline reproduced both false accepts. During verification an incorrect saved-bank filename caused an `ENOENT`. Its correction restored the missing nine controls, which then passed.

## Saved drafts and controls

| Saved draft | Working size | Native size | Finding on both grids | Working box `x, y, w, h` |
| --- | --- | --- | --- | --- |
| S21 candidate 2 | 2048 × 1365 | 5000 × 3333 | `replace-bg:background-residue` | `1408, 653, 12, 113` |
| S22 candidate 1 | 1000 × 1000 | 1000 × 1000 | `transparent-bg:background-flat-fill` | `748, 923, 237, 62` |

S21 contains connected pixels close to the old backdrop beside corrected pixels on the same source backdrop. S22 contains a detached, opaque rectangle with a nearly constant colour. It spans old backdrop and source detail that disappeared. An independent alpha check covers detached opacity where source pixels were clear or still match the old backdrop.

The saved-pair replay dispatched two solid-colour measurements, both flagged, and three transparency measurements. The transparency branch produced two flat-fill findings and zero alpha findings. The planted alpha controls exercised that detection independently.

- Saved sweep controls produced **0/11** flags on visually accepted previews. One reached the transparency branch (S19), and ten had no eligible background edit. S29, the additional model-accepted straighten draft, was outside scope.
- The saved cutout fringe truth bank produced **0/90** flags on ten products over light, dark, and textured sources. The pure detector received 30 transparent and 60 solid-target controls.
- The procedural controls produced **0/14** false flags and **13/13** expected findings. Positive controls include four independently planted old-backdrop gaps, four opaque remnants, four generated rectangles, and opacity regrowth in a source that already had transparency.
- Removal pixel replay is outside this change. Eligibility requires a backdrop operation or a typed backdrop fill as the final layer, and the write path is outside the diff.

The replay reconstructs the backdrop operation and target from the archived receipts and aligns saved source PNGs to their working candidates. The receipts retain the operation and target and omit planner mattes. The flow test independently executes the real renderer, matte resolver, draft arrival and review.

| Preview | Detector median CPU / wall over seven repeats | Max wall |
| --- | --- | --- |
| S21 | 14 / 33 ms | 303 ms |
| S22 | 4 / 4 ms | 69 ms |
| S19 | 4 / 48 ms | 119 ms |

Times exclude PNG decode and resize. This was a shared machine with concurrent lanes, so CPU and elapsed time differ. The earlier cold sweep replay observed up to 641 ms elapsed.

```sh
BACKGROUND_REVIEW_SWEEP_DIR=<sweep-out> BACKGROUND_REVIEW_PLANTED_DIR=<fringe-fixtures> \
  npx vitest run --maxWorkers 2 src/lib/automation/generalImage/backgroundReviewMeasurements.test.ts \
    src/lib/automation/generalImage/measuredVerification.test.ts \
    src/automationRuntime/generalImage/layerProgramFlow.test.ts \
    scripts/engine-eval/replayBackgroundReview.test.ts
```

```text
Test Files  4 passed (4)
     Tests  131 passed (131)
```

The follow-up path check passed separately and in the 26-file recheck. It also rejects raw forbidden components that would otherwise disappear during path normalization. `npm run typecheck` passed on Node 24.20.0 after the integration assertion was made null-safe.

## Folder checks

```sh
npx vitest run --maxWorkers 4 src/lib/automation/generalImage \
  src/automationRuntime/generalImage scripts/generalImageWorker scripts/engine-eval
```

| Folder | Initial direct result |
| --- | --- |
| `src/automationRuntime/generalImage` | 39 files passed, 536 tests passed |
| `scripts/generalImageWorker` | 133 files passed, 13 failed. 1,844 tests passed and 30 failed. |
| `src/lib/automation/generalImage` | 166 files passed, 7 failed. 1,563 tests passed, 30 failed and 1 todo. |
| `scripts/engine-eval` | 49 files passed, 6 failed, 1 skipped. 360 tests passed, 8 failed, 1 skipped. |

```text
Test Files  26 failed | 387 passed | 1 skipped (414)
     Tests  68 failed | 4303 passed | 1 skipped | 1 todo (4373)
```

The initial worker run reported timeouts and downstream assertion failures with concurrent lanes active. All 13 worker files that failed passed in the Node 24.20.0 recheck, covering 248 tests. The recheck used two workers and a 120-second default test timeout. Five tests for consent, spending, and Keep also passed in isolation on both the base and the candidate. The two reported main failures in `layerProgramTypes.test.ts` and `methodLocalCatalog.test.ts` reproduced in the exported base checkout.

The 26-file recheck reported **24 files passed, 2 failed** and **518 tests passed, 5 failed, 1 todo**. Four failures in `methodLocalRunner.test.ts` reproduced in isolation on both arms as timeouts or capability deadlines. The real-photo test in `methodLocalCapabilityParity.test.ts` hit its 180-second timeout in isolation on both arms.

Four heavy cases in `methodLocalMarginText.catalogue.test.ts` hit their 480-second limits in the direct folder run. In isolation, the 43-mailbox case passed on both main and the candidate in 287.43 and 345.70 seconds. The three larger cases still have the initial timeout result.

The direct folder run passed all four worker-packing tests and seven wire-parity cases selected by the packing guard. The worker packing assertions enforce at least 1,500 characters of remaining headroom. The standalone `npm run engine:guards -- packing` invocation stayed queued behind the shared test slots and was stopped at closeout.

## Browser

At 1440 × 900, Chromium displayed the existing review panel with the measured S22 verdict. Tab and Enter focused the opaque rectangle, and a mouse click cleared the highlight. This mounted the production panel against the saved draft. The runtime integration test separately covered draft arrival followed by a clean reviewer reply.

## Catalogue parity

Both E15 arms matched their committed output digests across three repeats of ten named development photos. The default saved look passed **30/30** and the role program passed **30/30**.

The original cases timed out at their 180- and 90-second limits on the shared machine. A temporary copy of `scripts/catalogue/roleProgramParity.test.ts` raised those two per-test limits to 720 seconds and kept the same assertions, inputs and expected digests. The two arms finished in 366.14 and 186.71 seconds on Node 24.20.0 with Python 3.11 and NumPy 1.26.4. The runner removed the temporary file.

```text
Test Files  1 passed (1)
     Tests  2 passed | 2 skipped (4)
```

## Saved input checksums

```text
5e031d96613bf6d93a51cdf8c7359ce97ba52cdd2e181bdd5bb917825820f1b6  runs/S21/source.png
ed1cffe6736773580f8b8b004132f976384ae421f0ec443ca0dda95531d7c433  runs/S21/candidates/candidate-2.png
ff418b64e6986fbed9df8dea9811d47ca1a6a3cf08866671af503bf2ab4f7f0f  runs/S21/result.png
11f76198db4608576d0c3dc540a8f139988f526bf3db93bb89974317350cda1f  runs/S22/source.png
6407dd18af476af31923e61e7cd7261225497afa94bc6b10cb5e8cec9dc5529e  runs/S22/candidates/candidate-1.png
6407dd18af476af31923e61e7cd7261225497afa94bc6b10cb5e8cec9dc5529e  runs/S22/result.png
```
