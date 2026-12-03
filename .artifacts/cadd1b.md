# Studio-shadow card offline verification

## Pre-mortem and plan

- A broad regression is caught by the 250 floor control and the five named main/candidate comparisons. The shadow change takes effect at clipped luminance, unsupported columns above the contact base, and scaled native grids.
- A replay that misses Ask's renderer is caught using the saved census5 A01 raster and matte and four legshadow photographs. The test also calls the renderer through publication. Live A01 checks the default planner's selection and delivery.
- Over-clipping is caught by all four measured foot contacts per locker, the rail test, the plinth test, and intentional removal of the new clip. Opaque product, a same-white protected neighbour, native-only detail and permission edges are checked in the focused tests.
- Ablations isolate sweep attenuation, gap admission and native clamp scaling. Gates cover same-input comparisons and hard scope and visibility bars. The forecast census result is outside these gates.
- Pixel measures and 1:1 review decide this targeted raster change. A single live photo supplies delivery and routing evidence. It has no photo-cluster interval or detectable rubric difference.
- The raster adds no model calls and no worker program characters. Packing still clears the 1,500-character test floor. A synthetic 19.2 MP native ROI replay took 111 ms against 61 ms without native scaling in one paired observation.
- The comparison and browser capture live in the permanent archive and only measured data lives in Git. Inputs use exact development paths with held-out path rejection. The historical 52-case bank pins `op:remove-mark` in `resolveRehearsalRemoval`, so it has zero calls to this renderer by construction.
- This commit covers one card. The browser uses a free strict loopback port and shuts down on exit. The live run follows the offline gate with a dedicated ledger capped at $0.50.

## Same-input results

Baseline renderer `abcf7debcc807f76f09073df00bff5c3d2ceea6e`. Implementation `a31d47eb7b4070f39c5d186d9cb17e176a4d5caa`. The source and direct-renderer controls are recorded in the [numeric receipt](cadd1b.json).

| Fixture and strength | Main changed / max drop | Candidate changed / max drop | Additional measurements |
| --- | ---: | ---: | --- |
| census5 A01, 0.4 | Refused | 5,582 / 35 | No writes on the product or corner-mark box |
| census5 A01, 0.5 | 21 / 3 | 5,939 / 44 | Bottom row max drop 6. No writes on the product or corner-mark box |
| census5 A01, 0.8 | 472 / 35 | 6,714 / 71 | Bottom row max drop 10 |
| 92-vented, 0.5 | 107 / 4 | 5,801 / 45 | Foot contact counts 89, 160, 159, 105 |
| 95-vented, 0.5 | 124 / 5 | 6,808 / 53 | Foot contact counts 110, 173, 160, 110 |
| 02-62362TN, 0.5 | 131 / 4 | 6,014 / 46 | Foot contact counts 105, 170, 160, 105 |
| 65-18-43361RO, 0.5 | 335 / 5 | 3,554 / 46 | Zero dark plinth writes and zero writes at or above the base across 186 columns |

All three legged lockers had zero mid-air writes and identical preview and native bytes at the fixtures' native dimensions. Every replay above had zero writes outside its allowed matte and zero changes to opaque product pixels or image alpha. Locker edge pixels with fractional product alpha retain the established compositing model, which writes their backdrop component under translucent coverage. The A01 replay also had zero changes in any product-mask pixel at both gated strengths. The 02 baseline reproduces the legshadow receipt's 131 changed pixels.

The 250 floor control differed from main in exactly 904 pixels. All 904 were writes removed by the gap clip. Replaying without the clip was byte-identical to main. Removing the clip on the three legged lockers caused 230, 235, and 283 mid-air writes. On A01, removing the sweep attenuation alone produced 6,769 changed pixels with a 44-level max drop. The final clip removed 830 of those writes. On the 4× grid, native reach was 142/4,800 against preview reach 35/1,200, an absolute normalized difference of 0.000417. The native arm with unscaled clamps reached 35/4,800.

The instrumented candidate made 14 calls to `renderStudioShadowPatch` across the saved, control and synthetic grids. The prior sweep would have zeroed 116,999 eligible shadow evaluations, the gap guard skipped 89,309 evaluations, and one raster render exercised a scale above 1. The 250 floor count includes only 904 avoided RGB changes among its 6,146 eligible skips. The 52-case removal bank was outside the executed scope since it supplies `op:remove-mark` exclusively.

The five real comparisons showed visible floor shadows and no visibly worse result on balance. On A01 and the legged fixtures, the darker shadow makes a thin unshadowed fringe around some feet easier to see. The rear foot remains untreated. The real fixtures top out at 1 MP. The 4× parity scene is procedural.

## Checks

- Failing-first on the baseline renderer. 14 passed and 6 failed. The legged fixture failures were 107, 124, and 131 changed pixels, the 0.4 sweep was refused, the 0.5 sweep dropped at most 2 levels, and native reach was 0.007292 versus 0.029167 in preview.
- Restored candidate. 20 passed with no skips. The deliberate gap-clip removal failed all three selected locker tests.
- `npm run typecheck` and `npm run typecheck:scripts` exited 0.
- `npm run engine:guards -- packing` passed 11 with 14 filtered out. This covers the wire and worker packing and runs zero studio-shadow raster calls.
- `src/automationRuntime/generalImage` plus `scripts/generalImageWorker` passed 2,837 tests in 206 files, with five skips.
- Chromium rendered the paired A01 crop at 100% in the editor at 1440 × 900, with the Ask pane open and mouse and keyboard input to set zoom. This checks the appearance of the rendered pixels. The live check separately exercises Ask's default planner.
- Browser Keep and Undo for live Ask were outside this receipt. The optional rear-foot follow-up and fresh held-out qualification were outside the executed scope.

Permanent 1:1 crops, browser capture, and replay sources live under [offline-a31d47eb7](/Users/josenunez/.gimpshop-tools/paid-receipts/whiteshadow/offline-a31d47eb7).

## Live A01 on the default route

Scheduler job `f3d4d5aae0df464fad5da0e522ac507f` ran revision `c53b3634994ebc4767cbc24a9889a407a1c1bce8`. The first submitted job exited 0 before entering the evaluator and left empty logs and no ledger. A missing-output-argument probe reproduced the no-op and confirmed the evaluator starts with `vite-node --script`. The retried job exited 0 with one delivered trial and a settled and held balance of $0.00 under the $0.50 cap.

Codex CLI (`gpt-6.2-sol`) selected the same `op:studio-shadow` at strength 0.5 with top-front light. OpenAI image generation was enabled. The run used three planner and review turns and made zero paid image calls. First progressive draft arrived at 4.959 seconds and the run ended at 16.884 seconds. It published a 1,000 × 1,000 result via the evaluator's simulated human confirmation after programmatic Keep returned `invalid`.

The live source, product mask and permission matte match the saved census5 inputs. The published raster matches the offline candidate byte for byte. Native changes rose from 21 to 5,939 pixels and max drop from 3 to 44 levels. The bottom row drops by up to 6 levels. Product, corner-mark box, outside-matte and image alpha writes are all zero.

The native crop shows a visible shadow where the census5 floor looked unchanged. The live result remained `partial`. A white rim is still visible between several feet and their shadows, and the rear feet lack contact. The reviewer identified both issues. One recovery left the same pixels, and the worker refused the proposed ground-composite repair. This run demonstrates default-route delivery and a visible floor change on A01. It supplies no formal visual rubric estimate or photo-cluster interval.

[Live native 1:1 crop](/Users/josenunez/.gimpshop-tools/paid-receipts/whiteshadow/live-a01-c53b36349/A01-native-1to1.png) · [Evaluator receipt](/Users/josenunez/.gimpshop-tools/paid-receipts/whiteshadow/live-a01-c53b36349/runs/A01.json) · [Spend ledger](/Users/josenunez/.gimpshop-tools/paid-receipts/whiteshadow/live-a01-c53b36349/budget-ledger.json)
