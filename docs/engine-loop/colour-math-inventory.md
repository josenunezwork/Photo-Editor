# Colour maths inventory

Baseline `40bf5141d`. Locations below refer to that revision. The inventory covers tracked implementation code, including GLSL embedded in TypeScript, the sandbox runtime and command-line tools. Captured replays, fixtures and assertions that deliberately duplicate an oracle are excluded.

## What the baseline reproduces

- The exact CIELAB splice uses `216 / 24389` and `24389 / 27`. The rounded `0.008856` splice has a right-hand jump of `3.2794e-7` in normalized `f(t)`. The near-exact `0.008856451679` splice in measured verification also uses a rounded slope.
- On a 16 × 16 × 16 sRGB lattice plus a dense 0–26 shadow cube, replacing the existing Lab calculation changes the largest coordinate by `0.00485627` in collateral verification, `0.00016415` in busy-scene cutout (including float32 rounding), and `1.64e-7` in measured verification. These are coordinate differences in sampled colours. Their effect on threshold outcomes is unqualified, so these migrations remain pending.
- The baseline has at least three sRGB→XYZ matrices in the plan's own examples. The canonical Lindbloom D65 matrix starts with `0.4124564`, the collateral gate's skimage matrix with `0.412453`, and the defringe bench matrix with `0.4124`.
- BT.601 luma on encoded channels, BT.709 luma on encoded channels and BT.709 luminance on linear channels measure different quantities. At half-scale encoded red they return `0.1495`, `0.1063` and `0.0455051465` respectively. The fixed-point byte proxy and the D65 matrix's more precise luminance row are distinct too.
- The existing TypeScript agent, TypeScript collateral gate and NumPy marketplace CIEDE2000 pass the 34 [Sharma, Wu and Dalal supplementary pairs](https://hajim.rochester.edu/ece/sites/gsharma/ciede2000/dataNprograms/ciede2000testdata.txt) at the publication's four-decimal precision. The shared core uses the agent and marketplace implementations.

## Locations and migration status

BT.709 and BT.601 identify coefficients. The input may be encoded bytes, normalized sRGB or decoded linear RGB, as the surrounding expression specifies. The left column gives the file, and each formula's parentheses give its baseline source lines.

| Baseline file | Formula and lines | Migration status |
| --- | --- | --- |
| `runtime/general-image-worker/appearance.py` | BT.709 weights (15) · sRGB decode (34) · sRGB encode (106) | Recolour path inside the pinned worker image. |
| `runtime/general-image-worker/compositing.py` | sRGB decode (82, 83) · sRGB encode (85) | Pinned worker image follow-up. |
| `runtime/general-image-worker/perspective.py` | sRGB decode (116) · sRGB encode (130) | Pinned worker image follow-up. |
| `scripts/cameraIntake/appearanceIcc.ts` | sRGB decode (156) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/catalogue/consistency.ts` | BT.709 weights (478) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/dataMerge/qualify.mjs` | sRGB decode (77) · sRGB encode (79) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/dataMerge/render.mjs` | sRGB decode (116) · sRGB encode (117) · BT.709 weights (125) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/engine-eval/compare.ts` | sRGB decode (324) · exact CIELAB knee (339) · D65 XYZ matrix or Y row (346, 347) | Evaluator or replay metric. Preserve historical comparability. |
| `scripts/engine-eval/forge.ts` | sRGB decode (90) · sRGB encode (95) · D65 XYZ matrix or Y row (103, 104, 642, 657) · exact CIELAB knee (106) · CIEDE2000 (114) · BT.709 weights (586, 607, 1255) | Evaluator or replay metric. Preserve historical comparability. |
| `scripts/engine-eval/forgeKillTests.ts` | BT.709 weights (978, 1065) | Evaluator or replay metric. Preserve historical comparability. |
| `scripts/engine-eval/forgeReviewCalibration.ts` | BT.601 weights (550) | Evaluator or replay metric. Preserve historical comparability. |
| `scripts/engine-eval/imageIo.ts` | BT.601 weights (269) | Evaluator or replay metric. Preserve historical comparability. |
| `scripts/engine-eval/measures.ts` | BT.709 weights (34) | Evaluator or replay metric. Preserve historical comparability. |
| `scripts/engine-eval/prepareCutoutFringe.py` | sRGB decode (25) · sRGB encode (30) | Evaluator or replay metric. Preserve historical comparability. |
| `scripts/generalImageWorker/collateralGate.ts` | sRGB decode (111) · rounded CIELAB knee (112) · D65 XYZ matrix or Y row (116, 117, 377) · CIEDE2000 (124) | Legacy skimage matrix and rounded curve affect reported Lab and can affect threshold decisions. |
| `scripts/generalImageWorker/compositeQuality.ts` | BT.709 weights (54) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/generalImageWorker/contactShadow.py` | sRGB decode (17) · sRGB encode (22) · BT.709 weights (32, 191, 381, 429, 610) | R1-L5 worker path. Linear and encoded metrics have distinct purposes. |
| `scripts/generalImageWorker/defringeComponentBench.py` | sRGB decode (38) · sRGB encode (43) · D65 XYZ matrix or Y row (48) · BT.709 weights (48) · rounded CIELAB knee (50) | Preserve recorded bench metrics. Its four-decimal matrix is a third XYZ matrix. |
| `scripts/generalImageWorker/defringeSubjectEdges.py` | BT.709 weights (24) · sRGB decode (34) · sRGB encode (39) | R1-L5 worker path. |
| `scripts/generalImageWorker/donorInpaint.py` | BT.709 weights (397) | Packed helper follow-up. Prove dtype parity and headroom at each entry point. |
| `scripts/generalImageWorker/geminiFrameMapping.ts` | sRGB decode (17) · sRGB encode (21) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/generalImageWorker/generativeDetailRestoration.ts` | sRGB decode (31) · exact CIELAB knee (33) · sRGB encode (40) · Oklab (48) · BT.709 weights (181, 199) · D65 XYZ matrix or Y row (353, 354) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/generalImageWorker/generativeDriftCorrection.ts` | sRGB decode (35) · sRGB encode (39) · exact CIELAB knee (41) · D65 XYZ matrix or Y row (45, 46) · BT.709 weights (90) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/generalImageWorker/glassRecess.py` | BT.709 weights (8, 1348) · sRGB decode (23) · sRGB encode (28) | Packed helper follow-up. Prove dtype parity and headroom at each entry point. |
| `scripts/generalImageWorker/harmonizeSubject.py` | D65 XYZ matrix or Y row (16, 17) · sRGB decode (35, 163) · exact CIELAB knee (37, 44) · sRGB encode (46, 389) | R1-L5 worker path. Contains both the Lab transfer pair and a second LUT/inverse pair. |
| `scripts/generalImageWorker/identityGate.ts` | sRGB decode (362) · exact CIELAB knee (369) · D65 XYZ matrix or Y row (370, 371) · BT.709 weights (694, 727) · BT.601 weights (728) | Person-identity and delivery thresholds. Coordinate with the lane changing that path. |
| `scripts/generalImageWorker/localCritic.ts` | BT.601 weights (107) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/generalImageWorker/localDetailGuard.ts` | BT.709 weights (199, 200) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/generalImageWorker/marketplaceCutout.py` | sRGB decode (55) · sRGB encode (60) · D65 XYZ matrix or Y row (69, 70) · exact CIELAB knee (73) · CIEDE2000 (77) | Moved transfer, Lab and ΔE00. Kept clipping, NumPy dtypes, reference white and evaluation order. |
| `scripts/generalImageWorker/measuredMarkRemoval.py` | BT.601 weights (104) | Assigned removal path. |
| `scripts/generalImageWorker/mergeCandidateRegions.py` | BT.709 weights (11, 243) · sRGB decode (17) · sRGB encode (23) | Packed helper follow-up. Prove dtype parity and headroom at each entry point. |
| `scripts/generalImageWorker/operationLocalSkillProgram.py` | sRGB decode (55) · D65 XYZ matrix or Y row (56) · exact CIELAB knee (57, 59) · sRGB encode (62) | Packed helper follow-up. Prove dtype parity and headroom at each entry point. |
| `scripts/generalImageWorker/productFrame.py` | sRGB decode (72) · sRGB encode (77) | Packed helper follow-up. Prove dtype parity and headroom at each entry point. |
| `scripts/generalImageWorker/recolorToTarget.py` | D65 XYZ matrix or Y row (66, 69) · sRGB decode (74) · sRGB encode (78) · exact CIELAB knee (84, 794, 795, 861) · CIEDE2000 (88) · BT.709 weights (669) | Assigned recolour path. Retain the existing target Lab and luminance definitions. |
| `scripts/generalImageWorker/refineMaskEdges.py` | BT.709 weights (22) | Packed helper follow-up. Prove dtype parity and headroom at each entry point. |
| `scripts/generalImageWorker/samBankRegularity.ts` | BT.709 weights (123, 176, 248) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/generalImageWorker/samMaskCleanup.ts` | sRGB decode (300) · exact CIELAB knee (306) · D65 XYZ matrix or Y row (313, 314) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/generalImageWorker/service.ts` | BT.709 weights (371, 384, 410, 469, 480) | Assigned worker service. |
| `scripts/generalImageWorker/unmixOverlayText.py` | sRGB decode (8) · exact CIELAB knee (32, 33) · D65 XYZ matrix or Y row (40, 41) · BT.709 weights (50) · BT.601 weights (747) | Assigned removal path. Retain float32 math and the JPEG BT.601 weights. |
| `scripts/graphicsPack/render.ts` | sRGB decode (54) · sRGB encode (64) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/marketplaceBatch/iccConvert.ts` | sRGB decode (86) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/photoCrops/qualifyOracle.py` | sRGB decode (47) · sRGB encode (53) | Follow-up. Verify caller domain and output parity before migrating. |
| `scripts/studioAssets/pixels/visibility.ts` | BT.709 weights (53) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/automationRuntime/generalImage/generalImageBestEffortDelivery.ts` | sRGB decode (423) · exact CIELAB knee (426) · D65 XYZ matrix or Y row (431, 432) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/automationRuntime/generalImage/generalImageProgramTask.ts` | BT.709 weights (277) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/engine/Compositor.ts` | BT.709 weights (663) | GLSL or CPU rendering parity follow-up. |
| `src/engine/LayerStyleRenderer.ts` | sRGB decode (290) | GLSL or CPU rendering parity follow-up. |
| `src/engine/blendReference.ts` | sRGB decode (60) · sRGB encode (65) · BT.709 weights (422) | GIMP parity reference. Preserve its encode knee and channel handling. |
| `src/engine/histogram.ts` | BT.709 weights (30) | GLSL or CPU rendering parity follow-up. |
| `src/engine/shaders/blend.ts` | D65 XYZ matrix or Y row (139, 140) · near-exact decimal CIELAB knee (154, 159) | GLSL GIMP parity. Preserve the decimal knees and shader precision. |
| `src/engine/shaders/blendParityHarness.ts` | sRGB encode (30) | GLSL or CPU rendering parity follow-up. |
| `src/engine/shaders/common.ts` | sRGB decode (17) · sRGB encode (22) · BT.709 weights (68) | GLSL GIMP parity. Preserve the wider encode knee and shader precision. |
| `src/engine/shaders/ops/blur.ts` | BT.709 weights (349) | GLSL or CPU rendering parity follow-up. |
| `src/engine/shaders/ops/color.ts` | BT.709 weights (257, 345, 367, 411, 412, 415, 451) | GLSL or CPU rendering parity follow-up. |
| `src/engine/shaders/ops/maskedColorFill.ts` | BT.709 weights (118, 119) | GLSL or CPU rendering parity follow-up. |
| `src/engine/shaders/ops/noise.ts` | BT.709 weights (55) | GLSL or CPU rendering parity follow-up. |
| `src/engine/shaders/ops/pixel.ts` | BT.709 weights (129, 158, 190) | GLSL or CPU rendering parity follow-up. |
| `src/engine/shaders/ops/shadowsHighlights.ts` | exact CIELAB knee (16, 17) | GLSL or CPU rendering parity follow-up. |
| `src/engine/shaders/ops/stylize.ts` | BT.601 weights (58, 79, 106, 142, 164) · BT.709 weights (126) | GLSL or CPU rendering parity follow-up. |
| `src/engine/shaders/ops/tone.ts` | BT.709 weights (127, 137, 144) | GLSL or CPU rendering parity follow-up. |
| `src/lib/automation/agent/agentColorDifference.ts` | sRGB decode (28) · exact CIELAB knee (31, 32) · D65 XYZ matrix or Y row (59, 60) · CIEDE2000 (78) | Moved transfer, Lab and ΔE00. Existing exports delegate to the canonical module. |
| `src/lib/automation/agent/agentImageInspection.ts` | sRGB decode (45) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/agent/creativePartner/photoStatistics.ts` | sRGB decode (43) · sRGB encode (44) · BT.709 weights (200, 219) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/agent/creativePartner/referenceLookDerivation.ts` | BT.709 weights (110, 125) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/agent/creativePartner/regions/draftScopeFollowUp.ts` | BT.709 weights (123, 177) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/agent/creativePartner/tonePolicy.ts` | sRGB decode (22) · sRGB encode (23) · BT.709 weights (51) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/agent/project/projectSeriesMeasurements.ts` | D65 XYZ matrix or Y row (24) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/capability/capabilityScoring.ts` | BT.601 weights (1987) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/catalogueSetSummary.ts` | BT.709 weights (136, 195) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/criticCoverageKernel.ts` | BT.601 weights (191, 730, 731, 732, 1026) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/detailRetention.ts` | BT.709 weights (34) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/detailTransfer.ts` | BT.709 weights (268, 269, 345, 793, 794, 795) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/findingScopedFootprint.ts` | BT.709 weights (708, 722) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/groundingConfirmation.ts` | BT.709 weights (153) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/layerProgramAdjustments.ts` | sRGB encode (22) · sRGB decode (27) · BT.709 weights (350, 361, 391, 400, 447, 455, 489, 520, 521, 536) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/layerProgramKeep.ts` | no independent colour formula in scope | Assigned to another lane. |
| `src/lib/automation/generalImage/layerProgramRunner.ts` | no independent colour formula in scope | Assigned to another lane. |
| `src/lib/automation/generalImage/matteEdge.ts` | BT.709 weights (331, 333) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/measuredVerification.ts` | BT.601 weights (283, 300) · sRGB decode (1284) · D65 XYZ matrix or Y row (1291, 1292) · near-exact decimal CIELAB knee (1294, 1295, 1296) · BT.709 weights (1398, 1636, 1637) | Near-exact decimal curve affects scoring, including the recolour path. The three Y calculations measure different quantities. |
| `src/lib/automation/generalImage/methodLocalOperations.ts` | BT.709 weights (108, 123, 151) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/operationDeviceSkill.ts` | BT.709 weights (17) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/overlayStrokeFootprint.ts` | sRGB decode (40) · exact CIELAB knee (46) · D65 XYZ matrix or Y row (106, 107) · BT.709 weights (257) | Assigned removal path. Float32 decode and Lab inputs. |
| `src/lib/automation/generalImage/productReviewMeasurements.ts` | BT.709 weights (59) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/regionMeasurement.ts` | BT.709 weights (49, 50) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/roleProgram.ts` | sRGB decode (1007) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/sceneModelAnalysis.ts` | BT.709 weights (150, 159, 160, 255, 266, 267, 357, 855, 872, 913) | R1-L4 scene analysis. |
| `src/lib/automation/generalImage/sceneModelBuilder.ts` | BT.709 weights (489, 490) | Assigned scene-model path. |
| `src/lib/automation/generalImage/sources/compete.ts` | uses scoring functions in measuredVerification.ts (457) | Assigned to another lane. |
| `src/lib/automation/generalImage/upscaleRaster.ts` | BT.601 weights (15) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/wholePhotoScale.ts` | BT.709 weights (562, 563, 1341, 1342) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/generalImage/wholePhotoScaleWorkerClient.ts` | sRGB decode (148) · sRGB encode (149) · BT.709 weights (431, 432) | Serialized worker body has no module import scope. |
| `src/lib/automation/studio/evaluators/designColorMetrics.ts` | BT.709 weights (58, 62) · D65 XYZ matrix or Y row (80) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/studio/evaluators/designRenderSampling.ts` | sRGB decode (70) · BT.709 weights (77) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/studio/memory/tasteMemory.ts` | BT.709 weights (213) · sRGB decode (211) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/automation/studio/references/computeReferenceFacts.ts` | BT.709 weights (252) · sRGB decode (85) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/color/color.ts` | sRGB decode (14) · sRGB encode (19) · BT.709 weights (76) | Moved transfer and encoded BT.709. Retains the existing clamp behavior. |
| `src/lib/color/colorContrast.ts` | BT.709 weights (72) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/library/photoMeasurements.ts` | BT.709 weights (34) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/marketplace/brandMarks.ts` | BT.601 weights (203, 1842, 2179, 2200, 2213) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/marketplace/busySceneCutout.ts` | D65 XYZ matrix or Y row (54, 55) · rounded CIELAB knee (57) | Float32 LUT and rounded curve affect the mask distance map. |
| `src/lib/marketplace/color.ts` | sRGB decode (14) · sRGB encode (22) | Canonical TypeScript module. Byte decode and encode preserve their floating-point operation order. |
| `src/lib/marketplace/toneAnchorEvidence.ts` | BT.709 weights (59, 227) | Moved linear BT.709. The integer byte proxy still uses the original approximation. |
| `src/lib/marketplace/toneMatch.ts` | BT.709 weights (77, 99, 153, 276) | Moved linear BT.709. Preserves coefficients, multiplication order and quantization. |
| `src/lib/pixelOps/canny.ts` | BT.709 weights (34) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/pixelOps/clahe.ts` | BT.709 weights (40, 174) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/pixelOps/crosshatch.ts` | BT.709 weights (30) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/pixelOps/imagePyramid.ts` | BT.709 weights (305) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/pixelOps/kuwahara.ts` | BT.709 weights (36) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/pixelOps/lowPoly.ts` | BT.709 weights (252) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/pixelOps/normalMap.ts` | BT.709 weights (25) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/pixelOps/pixelProvenance.ts` | sRGB decode (377) · D65 XYZ matrix or Y row (385, 386) · near-exact decimal CIELAB knee (388) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/pixelOps/pixelSort.ts` | BT.709 weights (30) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/pixelOps/stipple.ts` | BT.709 weights (38) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/pixelOps/xdog.ts` | BT.709 weights (42) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/platform/appearance.ts` | BT.709 weights (81) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/selection/subjectBackgroundFill.ts` | BT.601 weights (715, 716, 939, 940) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/selection/subjectMattePreparation.ts` | BT.709 weights (208, 243) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/lib/shell/scopes.ts` | BT.709 weights (62) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/state/editorStore.ts` | BT.709 weights (7683) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/tools/paint/brushTip.ts` | BT.709 weights (35) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/tools/select/livewire.ts` | BT.709 weights (88) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/ui/automation/agentRun/creative/partner/askSetCompare.ts` | sRGB decode (75) · exact CIELAB knee (81) · BT.709 weights (126) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/ui/automation/agentRun/creative/partner/askSetLook.ts` | sRGB encode (47) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/ui/canvas/agent/agentSelectionInspectionPair.ts` | BT.601 weights (45) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/ui/canvas/agent/partner/askSetWorkerOps.ts` | BT.709 weights (147, 200, 206) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/ui/canvas/agent/partner/askStarterThumbnails.ts` | BT.709 weights (487, 488, 497) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/ui/panels/properties/CurvePhotoPicker.tsx` | BT.709 weights (33) | Follow-up. Verify caller domain and output parity before migrating. |
| `src/ui/projects/project-methods-lazy/projectMethodFlow.ts` | BT.709 weights (79) | Follow-up. Verify caller domain and output parity before migrating. |

## Cutout replay

The isolated marketplace helper produced identical alpha, RGB foreground and measurement digests on 12 of 12 paired inputs against `40bf5141d`. The inputs were ten named E15 development photos and two procedural cases. Every candidate case called `srgb8_to_lab`, `linear_rgb_to_lab`, `lab_curve`, `delta_e2000_lab` and `linear_to_srgb`. [Per-case digests and call counts](colour-math-cutout-proof.json).

## Verification receipt

The tests ran on `1d67b30b1` using the shared test limiter. TypeScript application and script checks passed. The non-browser Vitest run ended with:

```text
Test Files  463 passed (463)
     Tests  7297 passed (7297)
```

| Folder or test | Files | Tests |
| --- | ---: | ---: |
| `scripts/generalImageWorker` | 147 | 1,866 |
| `src/automationRuntime/generalImage` | 39 | 539 |
| `src/lib/automation/agent` | 251 | 4,629 |
| `src/lib/marketplace` | 18 | 197 |
| `src/lib/color` | 7 | 62 |
| `scripts/catalogue/roleProgramParity.test.ts` | 1 | 4 |

The E15 test verified 30/30 saved-look and 30/30 role-program output digests. The isolated NumPy process parity test compared 1,000 RGB colours across 12 outputs at a maximum allowed error of `1e-5`. Comparing the original TypeScript agent functions to the moved functions on the 4,096-colour lattice gave exact Lab and CIEDE2000 values. The isolated marketplace source-list test ran 8/8 tests across one file.

The worker packing check exercised 54 payloads and measured a minimum of 1,938 UTF-16 units of headroom on `remove-mark` against the 1,500-unit floor. Its selected Vitest run ended with `Test Files  2 passed (2)` and `Tests  11 passed | 10 skipped (21)`. The Python module loads in the marketplace child, outside the worker packer.

The identity guard's catalogue phase independently matched all 30 saved-look and 30 role-program PNGs against the Git archive of `40bf5141d` with an empty allow-list. In-process profiler windows spanning the first two role-program batches recorded 19,277,322 calls to `linearToSrgb` and 46,307,034 calls to `encodeLinear`. [Paired catalogue digests and coverage windows](colour-math-catalogue-proof.json).

The focused Vitest run ended with `Test Files  2 passed (2)` and `Tests  36 passed (36)`. The isolated Python suites ended with `Ran 6 tests in 0.018s` / `OK` for colour math and `Ran 9 tests in 3.526s` / `OK` for the marketplace cutout and child process.

The first full identity attempt timed out in both revisions on the second retained mailbox case. The catalogue-first retry completed that case and its predecessor with matching scene, matte, draft and native Keep digests. In the second case, after the first case's profiler reset, the candidate called `linearToSrgb` 16,184 times.

The removal replay qualified 74 of 94 cases against `40bf5141d` with an empty allow-list. All 74 had identical receipts and executed `linearToSrgb` and `encodeLinear`. The verification gap is six retained cases, seven historical cases and seven physics-v2 cases. The original and scoped attempts encountered timeouts and sandbox exits with code 137. The remaining retries were stopped after the 4 GiB worker VM and shared test pool stayed saturated. [Removal digests, call counts and the exact pending cases](colour-math-removal-proof.json).

The follow-up ran all 20 pending removal cases serially on merge `5818b9a33`. Nineteen matched `40bf5141d` in every field, bringing the historical comparison to 93 of 94 with the 74 earlier matches. The lone difference was `L-mailbox-hard` in the draft and native Keep pixel digests. Its original colour-math replay matched `40bf5141d`, and its merged replay matched the main parent `60e72296f`. Main’s opaque-ink protection accounts for the changed pixels. All 20 merged replays reached `linearToSrgb` and `encodeLinear`. [Follow-up receipts and worker pixel comparisons](colour-math-removal-follow-up.json).
