# Pre-mortem and offline qualification

Implementation: `b8759c5195983b747da24afd3aa408e020e6932a`. Live default-route execution reached the renderer, but person-identity rejection prevented delivery. This is not a READY receipt.

1. Existing good photos change: caught by exact original-main raster comparison on 184 bank rows and 32 unprinted real-photo fit rows. All are identical.
2. Offline proof misses the changed step: caught by `getSubstrateChromaCounts` around `replayContainAssetCrop`, followed by `assetSourcePlugin.execute` cold execution. Tuna reaches `measureSurfaceLight` twice per fit pair, once per measured call; the default live route must separately report its activation count.
3. Tightening disables useful correction: caught by tuna (both fits), six-pixel stripes, working/native replay, and same-chroma contour positives. The two failed locker probes plus ten additional named surfaces have zero activations.
4. Product pixels outside ink change: caught by excluded neighbour, transparent ink and quad exterior assertions at 1x and 4x, both reaching the changed branch. The real-photo fit rows and bank independently measure zero outside/protected writes.
5. Ideas bundled: caught by trigger-only ablation (tuna spread 14) before luma rejection (spread 2). The new contour regression fails at MAE 6.396 before the refinement.
6. Predicted value becomes a gate: cannot happen because the recorded comparison uses main `abcf7debc` on identical inputs. Its measured tuna spread is 74, not the card's predicted 40; 8 is not a gate.
7. Model judging fails for unrelated reasons: cannot affect the offline verdict because it uses pixel equality, spread and a native 1:1 look, not a model judge. The live check is route evidence, with judging skipped.
8. Noise becomes a win: cannot affect the deterministic pixel comparison. No statistical live quality claim, confidence interval or detectable-difference claim is made from one route check.
9. Latency or packing regresses: caught by packing tests (11 passed, at least 1,500 characters headroom). No model call or worker Python is added. In the paired real-photo run, mark took 478 -> 619 ms and contain 428 -> 548 ms; these are single-run observations, about one tenth of a second added per native crop, not a speed benchmark.
10. Evidence lost: caught by this committed record, the numeric receipt and archival copies under `~/.gimpshop-tools/paid-receipts/printbleedr/`.
11. Held-out data touched: prevented by exact development filenames and path plus realpath rejection of heldout/holdout in the real-photo and live setup scripts. No fixture directory was listed or walked. Legacy fixture-walking tests were excluded as instructed.
12. Guards never execute changed code: caught by reached/bypassed counter assertions in stripes, contour, native replay and neighbour tests. The bank deliberately proves bypass identity: reached 0, bypassed 700; it is not claimed as positive print-path coverage.
13. Scope too large: prevented by one rendering item, three product/test files, no provider or planner changes. Follow-up qualification is the scheduled live task and operator-only held-out check.

## Results

- Tuna, 4000 x 4000 source, opaque 220 x 88 badge, original target and matte: spread 74 -> 14 (trigger only) -> 2 (final), both mark and contain. Zero outside/protected writes; Keep equals cold execution.
- Two inherited mixed-material probes: `smb/lockers-1000/65-18-43361RO_f.jpg` and the hardware area of `smb/lockers/60-Business_Lockers2.jpg` now bypass on both fits and match original main byte for byte.
- Additional controls: original mailbox and 29-41361SW controls plus ten explicitly named panels: 01-61362GY-A_f1, 02-62362TN-A_f, 03-63362BL-A_f1, 05-66362GY-A_f, 06-66016TN-A_f, 07-51365GY-A_f, 08-52365TN-A_f1, 09-53365BL-A_f1, 18-aluminum-mailbox-6-doors-standard-system, and 13-vertical-mailbox-6-doors-recessed-mounted-usps-access. Two more controls cover the clear wood grain of 65-18-43361RO_f and the original scoped door of 60-Business_Lockers2. Full paths, photo digests, boxes and outputs are in `printbleed-offline.json`; all 32 unprinted fit rows bypass and match main.
- Default-route insertion bank: 184/184 complete numeric rows equal archived main, including preview/native/cold raster digests. Accepted-worse [], maxOutside 0, maxProtected 0; Keep equals cold 92/92 per route; mark-replace FIT 20/20 and TEST 17/20 per route.
- 83 focused tests passed. Runtime/worker folders: 206 files passed, 2,837 tests passed and 5 skipped. Both typechecks passed. Packing: 11 passed, 14 filtered.
- Browser: 1440 x 900, 960 x 432 native crop at exact 1:1, real clicks and keyboard. Strong pale contours are no longer visible; slight broad tonal variation remains. Both fits match. Browser and private Vite server stopped.
- Saved Look ink-layer and printed-render digests are unchanged because those call sites supply no surface. Source pin refreshed; implementation digest unchanged.

## Decisions and limits

The trigger conservatively requires independent, repeated chroma variation under visible placed ink. It targets multicolour packaging, labels and printed panels; it does not claim semantic recognition of every printed surface or suppression of monochrome print.

Same-chroma print outlines are rejected by median-centred plane residuals before smooth light or grain estimation. This stays inside the inherited substrate mechanism and preserves its bypass bytes.

Actual pre-mortem findings: failures 1 and 3 reproduced in the inherited material probes, failure 6 reproduced as main spread 74, and a same-chroma contour blind spot caused the remaining bleed. The first luma-rejection attempt still had synthetic MAE 3.576 because residual spread was measured around zero; centring it on the median fixed that regression before qualification. Live task validation also caught a two-check rubric before any provider execution; it was corrected to the required three checks.

The original card's absolute spread bar and source line references are superseded by the integrator ruling and this receipt. No ADR, CHANGELOG, PLAN, index or original external lane brief was edited; the integrator records those decisions. `projectMethodShare.test.ts`, `methodLocalCapabilityParity.test.ts`, lint/import walks, build, pins, gate and verify:quick remain integrator-only. No held-out qualification or broad live-quality score was run. The legacy 52-case replay census was not rerun; the specified insertion bank exercises this renderer's actual default paths and reports 700 measurements.

## Final live outcome

Job `5496bd7201f04aedb492e70a20655683` exited 0 after 18.025 seconds, with task phase `partial` and no accepted result. Codex CLI Sol planned the exact requested box and `fit: contain`; the revised renderer activated once (bypassed 0), and the critic rated it clean. The candidate passed its hard checks and measured maxOutsideMaskDelta 0. The interior working-grid spread is 2 (p05 249, p95 251); this is a 1672 x 1672 preview from the same 16 MP photo, using the equivalent 50 x 20 uniform white reference.

The delivery gate rejected `person-identity`, with notes “edited area includes a person”, “visible seam inside the person region”, “edges damaged” and “facial features shifted” (dE p95 10.947, SSIM 0.8488). The photo shows a printed illustrated figure under the requested rectangle. This suggests a target-classification conflict; no baseline live run establishes whether this rejection is a regression. The guard was not bypassed or changed. No accepted result means live Keep is unverified, despite successful deterministic Keep/cold proofs offline.

Total across all three jobs: 2 subscription model calls, 0 paid image calls, $0 settled and $0 held against the $1.00 cap. The worker was stopped and its port closed. All raw evaluator outputs, bench logs, candidate images and measurements remain under `~/.gimpshop-tools/paid-receipts/printbleedr/`. No photo-derived image is committed.

Two integration follow-ups remain: reserve reference pixels in whole-photo request sizing, and investigate delivery-gate targeting for replacement of printed figures while retaining protection for real people. The source and offline evidence are complete; the lane is BLOCKED on accepted default-route delivery. The successful process exit is not reported as product success.
