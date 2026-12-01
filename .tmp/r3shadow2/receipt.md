# Studio shadow verification

## Pre-mortem

1. A change to an existing route is caught by the 94-case landing identity replay against the corrected main tree. The changed blend runs only for the typed studio-shadow operation.
2. A replay that bypasses studio shadow is caught by the retained operation type and product crop reads on both grids across the ten saved development photos. The browser also admits a fixture proposal through the planner contract and publishes it through the canvas.
3. A new refusal could block ordinary photos. The compositor adds no refusal rule, and the development run records all admissions and refusals, including the one existing scene refusal.
4. A fractional edge could darken opaque hardware, a protected neighbouring object or an unselected pixel. The raster tests plant these cases at preview and native size, including a noninteger scale change, transparent RGB, and a neighbour that only the native mask covers.
5. Attribution is possible because the fix changes only matte weighting and the eligibility of a soft pixel at the traced base. The support geometry, lighting and source colours used by the solver stay fixed.
6. A speculative gain cannot pass the gate. The comparisons use the linear-light blend on known alpha values and byte equality on identical inputs.
7. Judge disagreement cannot affect this result. The review uses pixel math and native crops without a model judge.
8. Shared-machine contention can affect timing tests. A red worker file is rerun alone under the same runtime on the branch and main, with complete file results recorded.
9. The compositor adds zero model turns and zero packed Python characters. The existing worker cap is 32,768 characters and the worker guard requires at least 1,500 to remain. The planner contract test separately enforces a 48,000-byte schema cap.
10. The result is bound to commit IDs and the recorded file and test totals. The final handoff leads with the landing verdict.
11. The photo script opens explicit filenames from development mailboxes and lockers-1000. It checks the requested and resolved paths against forbidden names and compares each source digest with its saved receipt.
12. Legacy identity is a separate check from exercising the changed renderer. The photo run counts the two product ROI reads in each call to `renderStudioShadowPatch`, and the focused regression is also run against the old renderer so a bypass fails.
13. The lane covers one compositing correction, its ten development rerenders, and the requested landing checks.

## Revisions

The lane merged `2dc86930b` at `8f4d8aced`. Corrected main `eacd3cdfb` has the same tree, `72a12e87c0470e1f6712b8244b2decdc7976495f`. The lane does not descend from `895870c4d`. The conflict-marker scan of `src` and `scripts` found no hits. The compositor change is `5406b1403`.

## Render and browser

Both new regressions failed on the pre-fix renderer. The first left the test pixel at 250 where the linear-light blend requires 240. The second left the traced fractional contour at 250. Both pass with the fix. The focused run passed 55 tests across four files. The same tests exercise opaque and translucent neighbours, a selection edge, transparent RGB and native detail that working pixels cannot represent.

The ten requested 1,000 × 1,000 development photos all produced drafts at 625 × 625 and native Keeps. The unchanged scene admission declined the same eleventh mailbox as the original run. Each positive logged two working and two native product ROI reads, giving ten executions of `renderStudioShadowPatch` on each grid. The fix changed 3,207 fractional edge pixels at preview and 8,233 at native Keep. The saved-crop comparison found zero changes outside the fractional product edge. Zero fully covered product pixels and zero source alpha bytes changed on either grid. The 1:1 crops show the bright boundary reduced on the feet, lower cabinet edges, and pedestal. Median observed preview and Keep times were 75 ms and 46 ms. These are render timings under shared-machine load.

In Chromium at 1440 × 900, the real canvas controller with fixture planner and critic replies reached Ready in 2,241 ms. Keyboard Before worked and a mouse click on Keep added one History entry. The preview wrote zero entries. Kept dimensions were 1,000 × 1,000 and all fully covered product pixels were byte-exact. Undo restored the original composite SHA-256 and History count. The planner schema offered studio shadow at 12,624 characters. No off-origin requests could pass the fixture route.

The supplemental Fishwife sardines carton rendered at 4,496 × 3,297 (14.82 MP). Preview changed 462 fractional edge pixels in 121 ms. Native Keep changed 23,114 fractional edge pixels in 1,391 ms. Fully covered product pixels and source alpha bytes were exact on both grids. The native crop shows a remaining thin light boundary where the added shadow meets the photo's existing hard cast shadow. The albacore carton and three Studio Neat angles were refused by existing scene or renderer admission.

## Checks

Typecheck passed on Node 24.20.0. The runtime folder passed 41 files and 559 tests. The Node 26.12.1 direct packing and wire parity invocation passed 11 tests across two files, with 10 tests skipped by the test-name filter. That packing test executed all four worker guard cases and verified at least 1,500 characters remained. The focused planner test separately exercised schema publication and validated the actual typed studio-shadow proposal.

The full Node 24 worker folder reported `Test Files  3 failed | 143 passed (146)` and `Tests  3 failed | 1875 passed (1878)`. The delivery disconnect and whole-photo adjust plus generative patch tests hit their 30-second deadlines in the folder run. Their files passed when isolated on both revisions. All 11 files from the inherited red list and the additional delivery-gate file were isolated using `npx vitest run <file> --maxWorkers=1` in Bash. The retained main snapshot has the same tree as corrected main.

| Isolated file | Branch on Node 24.20.0 | Main on Node 24.20.0 |
| --- | --- | --- |
| `agyCliProcess.test.ts` | 13 passed (13) in 14.46s | 13 passed (13) in 14.25s |
| `engineSmoke.test.ts` | 8 passed (8) in 9.44s | 8 passed (8) in 9.46s |
| `geminiImageService.collateralGate.test.ts` | 11 passed (11) in 21.77s | 11 passed (11) in 22.63s |
| `geminiImageService.focusWindow.test.ts` | 10 passed (10) in 21.50s | 10 passed (10) in 25.67s |
| `geminiImageService.test.ts` | 43 passed (43) in 24.31s | 43 passed (43) in 30.02s |
| `identityGate.test.ts` | 25 passed (25) in 59.72s | 25 passed (25) in 38.71s |
| `localCritic.test.ts` | 26 passed (26) in 7.18s | 26 passed (26) in 6.96s |
| `service.deliveryGate.process.test.ts` | 17 passed (17) in 5.22s | 17 passed (17) in 5.51s |
| `service.layerProgram.process.test.ts` | 36 passed (36) in 146.24s | 36 passed (36) in 127.07s |
| `service.layerSource.process.test.ts` | 13 passed (13) in 53.42s | 13 passed (13) in 59.12s |
| `service.stopSettlement.process.test.ts` | 16 passed (16) in 7.36s | 16 passed (16) in 8.55s |
| `workerPacking.test.ts` | 1 failed \| 3 passed (4) in 3.53s | 1 failed \| 3 passed (4) in 3.17s |

The isolated packing failure is inherited. Both Node 24 runs produced exactly 1,479 remaining characters for `remove-mark`, 21 below the required margin. The same four tests passed on both revisions under Node 26.12.1. The packing code compresses with Node's bundled zlib and these runtimes report different zlib versions. The studio-shadow compositor runs on-device and emits no Python worker program.
