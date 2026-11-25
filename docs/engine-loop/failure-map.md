# Engine Dev Failure Map & Token Sinks

Evidence: **870 dev receipts** across four arms — **A2** (`b0e43295b`, Sol pre-v2, 228), **v2int1d** (`3a9ee4d4c`, Sol v2, 207), **N1** (`887f3f166`, Neon v2, 228), **neonfam** (`cx/neonarm1-fam`, Neon + `overlay-text,old-badge,color-variant` typed, 207). Zero `heldout/` reads; zero model calls.

| Arm | Trials | Non-del | Failed checks | Ready false-accept | Partial+pass | Tokens |
|---|---:|---:|---:|---:|---:|---:|
| A2 | 228 | 40 | 150/621 | 32/120 (26.7%) | 5 | 52.51M |
| v2int1d | 207 | 23 | 152/609 | 29/109 (26.6%) | 7 | 47.84M |
| N1 | 228 | 22 | 97/675 | 50/179 (27.9%) | 7 | 58.80M |
| neonfam | 207 | 4 | 109/675 | 55/170 (32.4%) | 5 | 50.00M |
| **Total** | **870** | **89** | **508/2,580** | **166/604 (27.5%)** | **24** | **209.16M** |

## 1. Root Causes (All 89 Non-Deliveries & 508 Failed Checks)

**RC1 — Overlay structure & stroke gates block neutral margin captions** (`overlay-text`: **27 non-del** [A2:9, v2:9, N1:9, nf:0], **0 failed checks**).
For gray captions (`E04`/`E05`/`H04`), `inferRequestedTextBadgeColour` returns `null`; with no `detectedFootprint`, `src/automationRuntime/generalImage/generalImageTaskController.ts:3288-3328` passes `footprint=null` to `src/lib/automation/generalImage/overlayStructureGate.ts:75,186-191`, which marks every pixel "outside footprint" and rejects the clean removal (`hardChecks:'failed'`). Meanwhile `scripts/generalImageWorker/overlayPaidMask.ts:58-74` returns `null`, causing `scripts/generalImageWorker/service.ts:3701-3710` to refuse paid edits (`overlay-strokes-unavailable`: 25× A2, 12× v2, 11× N1). Typed `remove-mark` in `neonfam` delivered 9/9.
*Receipts:* `N1/runs/E04-one-margin-caption__r1.json`, `v2int1d/runs/E05-both-margin-captions__r1.json`, `A2/runs/H04__r1.json`.

**RC2 — Framing allowlist gap, no-enlargement cap & sub-pixel shift** (`framing`: **42 non-del** [15 pre-v2 A2 `D-frame-*` + 27 compound `E08`/`E09`/`H10`: A2:9, v2:9, N1:9, nf:0], **12 failed checks** [nf:9 margin, v2:3 `D-frame-extend` softening]).
(a) `src/lib/automation/generalImage/operationRegistry.ts:177-188,234-238` disables `old-badge` in `GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST`, blocking compound `remove-corner-mark+frame`; legacy cannot resize (`planner-unsupported`). (b) Enabling `old-badge` (`neonfam`) delivered 9/9, but all 9 failed `check-2` because `src/lib/automation/generalImage/localFrameRunner.ts:147-154` clamps `scale=Math.min(idealScale,nativeScale,shadowScale)` (35% margins on 320 px `E08`/`E09`; 11–12% on `H10`). (c) At `scale=1`, fractional `centerX/Y` resampled `D-frame-extend`, softening brushed metal (`budget-minor` 3/3 in `v2int1d`).
*Receipts:* `N1/runs/E08-square-single-locker__r1.json`, `neonfam/runs/E08-square-single-locker__r1.json`, `neonfam/runs/H10__r1.json`, `v2int1d/runs/D-frame-extend__r1.json`.

**RC3 — `product-hue` identity gate & occluded-background cleanup** (`background`: **4 non-del** [`H09` 1/arm], **49 failed checks** [37 `E07`/`H09`: A2:14, v2:13, N1:6, nf:4; 12 `E06`/`D-frame-gray`: A2:6, v2:6]).
`scripts/generalImageWorker/identityGate.ts:78,2044-2075,2301` (`productHueDeP95:5`) and `scripts/generalImageWorker/deliveryGate.ts:148-168` gate the whole product mask during background replacement, including occluded stand/chair pixels and warm ambient cast (`H09` `dePixelP95=9.0–11.2`, 29 gate fails across 4 arms; `E07` 4×). Delivered failures are occluder smears (`E07`/`H09`) and uncut inner holes (`E06`).
*Receipts:* `N1/runs/H09__r1.json`, `v2int1d/runs/E07-locker-bank-white__r1.json`, `v2int1d/runs/E06-grommet-white__r1.json`.

**RC4 — Straighten locks onto perspective horizontals** (`straighten`: **4 non-del** [A2:3, v2:1], **8 failed checks** [v2:2, N1:3, nf:3 — 8/8 delivered `E14` failed `check-1`]).
`src/tools/autoStraighten.ts:55-61` chooses `horizontalScores` when `max(V)<=0.8*max(H)`. Offline Sobel on `59-High_School_3_Tier.jpg` measures verticals at `0.0°` and receding hallway lines at `+2.0°`. `proposeStraighten` rotated `+2.0°`, tilting lockers to **`-2.25°`**; `src/lib/automation/generalImage/operationPlanRunner.ts:197-209` re-checked `measureGeneralImageTilt`, saw `H=0.0°`, and passed.
*Receipts:* `N1/runs/E14-straighten-crop__r1.json`, `v2int1d/runs/E14-straighten-crop__r1.json`, `neonfam/runs/E14-straighten-crop__r2.json`.

**RC5 — Local upscaler softness & 320 px honesty stop** (`upscale`: **12 non-del** [`H06` 3/arm], **24 failed checks** [`T10`: A2:9, v2:9, N1:3, nf:3 — 0/12 pass]).
`scripts/generalImageWorker/modelContract.ts:946-969` (`formatUpscaleHonestyMessage`) stops 320 px detail-invention requests (`H06`). On `T10`, `src/lib/automation/generalImage/upscaleRaster.ts:82-120` (`renderGeneralImageUpscale`) clamps LiteRT luma residuals to 2×2 bilinear `[low,high]` (`±36`), leaving blurry 3.1× enlargements.
*Receipts:* `N1/runs/H06__r1.json`, `N1/runs/T10-upscale-02__r1.json`, `v2int1d/runs/T10-upscale-02__r1.json`.

**RC6 — Missing 3D glass capability & multi-pane `image-edit` refusal loop** (`glass`: **0 non-del**, **103 failed checks** [A2:25, v2:29, N1:26, nf:23 — #1 check-fail class]).
`scripts/generalImageWorker/glassRecess.py:365-400,1102` caps Fresnel sheen at `peak_lin<=0.020` and uses 2D dimming, failing `interior-realism`/`glass-plausibility` on 100% of `T1`/`T13`/`L-glass-easy`/`L-glass-hard`. `generalImageTaskController.ts:6372-6380` refuses multi-pane `image-edit` (`prepareGeneralImageSinglePanePixels`) without hiding `image-edit`, causing **30 dead turns on `T1-glass` in `v2int1d`** (32 A2) and 8 on `L-glass-hard`.
*Receipts:* `v2int1d/runs/T1-glass__r1.json` (T19–T23 loop), `N1/runs/T1-glass__r1.json`, `N1/runs/L-glass-medium__r1.json`.

**RC7 — Composite seam, contact-shadow & lighting helpers** (`composite`: **0 non-del**, **89 failed checks** [A2:24, v2:23, N1:21, nf:21]).
`scripts/generalImageWorker/defringeSubjectEdges.py:175` leaves bright rim halos (`L-grounding-hard/medium`) and unmasked top bands (`T2`); `scripts/generalImageWorker/contactShadow.py:80,486` produces vertical shadow cutoffs (`H08`) and speckled seams (`L-grounding-easy/hard`); `scripts/generalImageWorker/harmonizeSubject.py:181` lacks directional overhead relighting (`T2`).
*Receipts:* `N1/runs/L-grounding-hard__r1.json`, `N1/runs/H08__r1.json`, `v2int1d/runs/T2-composite__r1.json`.

**RC8 — Recolor hardware-rim & specular-edge masking** (`color-variant`: **0 non-del**, **47 failed checks** [A2:22, v2:12, N1:5, nf:8]).
`scripts/generalImageWorker/recolorToTarget.py:311-483,756` (`_rct_auto_hardware_mask`) uses binary dilation that leaves jagged uncolored fringes around handles (`T11` failed `hardware-preserved` **12/12**), seams (`T12`/`E12`), and lock bezels (`E13`/`H07`), or tints hinges when `protect_hardware=False` (`E13` in `neonfam`).
*Receipts:* `neonfam/runs/T11-recolor-92__r1.json`, `neonfam/runs/T12-recolor-95__r1.json`, `neonfam/runs/E13-gray-cover-slate__r1.json`.

**RC9 — Colored overlay/surface text residue & strict structure gate** (`overlay-text`: **0 non-del**, **82 failed checks** [74 `T3`/`T4`/`T5`/`L-mailbox-medium/hard`: A2:27, v2:24, N1:12, nf:11; 8 `H03`/`L-mailbox-easy`: 2/arm]).
`scripts/generalImageWorker/service.ts:4020-4026` (`paidOverlayStructurePasses`) rejects paid edits (`overlay-structure-changed`: 9× `nf`, 4× `N1`, 2× `A2`), forcing noisy local passes with shadow ghosts and broken plate borders (`T3` fails 12/12). `overlayPaidMask.ts:17-55` (`findShadowResidue`) misses seamed/curved shadows.
*Receipts:* `v2int1d/runs/T3-mailbox-text-02__r1.json`, `neonfam/runs/L-mailbox-medium__r1.json`, `N1/runs/T5-mailbox-text-39__r1.json`.

**RC10 — Mark-removal LaMa louver smear, mask bleed & corner specks** (`mark-removal` **56 failed checks** [A2:8, v2:16, N1:13, nf:19]; `old-badge` **17 failed checks** [A2:4, v2:5, N1:4, nf:4]; **0 non-del**).
`src/lib/automation/generalImage/operationRemoval.ts:38-105` + `runtime/general-image-worker/lama_region.py` inpaint the full planner box, smearing vent louvers (`R03`/`R07`) and seams (`R01`); loose fall-through masks erase hinges/cubby items (`R02`/`R05` 8/9 fails). `MARK_EDGE_PADDING=3` (`src/lib/automation/generalImage/operationSceneFacts.ts:41`) misses bottom-edge specks (`F01` 9/12, `E02` 3/3 `nf`).
*Receipts:* `N1/runs/R03-blue-door-joins-stock-label__r1.json`, `N1/runs/R05-cubby-trim-sale-mark__r1.json`, `v2int1d/runs/F01-corner-specks__r1.json`.

**RC11 — Exposure under-lift vs rectangular handle masks** (`exposure`: **0 non-del**, **15 failed checks** [A2:6, v2:5, N1:2, nf:2]).
Sol under-lifts or hits Sol-judge luma disagreement (`v2int1d/runs/E10-brighten-dark-blue__r1.json`: `82.3/85` measured pass, Sol fail). Neon (`N1/runs/E10-brighten-dark-blue__r2.json`) passes brightness but paints rectangular handle masks (`check-2` fails 4/6).

**RC12 — Judge noise on byte-identical catalogue PNGs** (`catalogue`: **0 non-del**, **6 failed checks** [A2:3, v2:3 `E15` `check-1`]). Evaluation defect; fixed by deterministic whiteness check (`ledger.md:86`).

**Cross-cutting amplifiers:** Critic false-accepts hit **166/604 Ready trials (27.5%)** (`mark-removal` 32, `glass` 28, `color-variant` 16, `exposure` 15, `composite` 15, `straighten` 6); 24 passing trials ended `partial`. `model-call-limit` (`src/lib/automation/generalImage/types.ts:44`, `maxModelCalls=24`) ended 32 A2 and 40 v2int1d trials (`budget-minor` 3); `deadline-none` ended 9 N1 and 2 neonfam trials. `scripts/generalImageWorker/agyCliProvider.ts:61-62,371` accumulates ACP history to `250_000` tokens/turn (41k→219k).

## 2. General Fixes, Proof Mode, Reach & Risk

*Reach = distinct dev trials in `v2int1d+N1+neonfam` (642; `+A2` in parentheses).*

| Cause | General fix | Proof mode | Reach | Risk |
|---|---|---|---:|---|
| **RC1** | Use admitted mask/bbox in `overlayStructureGate.ts:186` & `overlayPaidMask.ts:71` (`colour===null`), or route to `remove-mark`. | Det. (replay) | 18 (27) | Low |
| **RC2** | Allow `remove-corner-mark+frame` (`operationRegistry.ts:177`); ≤4× scale (`localFrameRunner.ts:153`); integer shift (`scale≈1`). | Det. (ground truth) | 30 (45) | Low |
| **RC4** | Prefer verticals (`autoStraighten.ts:55`); reject roll if `\|bestV-bestH\|>1.5°`; validate same axis (`operationPlanRunner.ts:208`). | Det. (tilt oracle) | 9 (12) | Low |
| **RC8** | Soft chroma+luma guided rim matting (`recolorToTarget.py:355-481`); specular seam recovery excluding chrome. | Det. (crop proof) | 21 (36) | Med |
| **RC10** | Intersect box with mark component (`operationRemoval.ts`); skip LaMa on vents; widen corner sweep (`operationSceneFacts.ts:41`). | Det. (synth/crop) | 50 (60) | Med |
| **RC3** | Exclude occluded/edit masks from `productHue`, relax white-product `de_p95` (`identityGate.ts:78,2044`); hole-aware matting. | Det. gate + model | 17 (27) | Med |
| **RC6** | Hide `image-edit` after `singlePaneCrop` refusal (`generalImageTaskController.ts:6377`); frame-locked whole-bank glass edit. | Det. guard + cap. | 51 (69) | High |
| **RC7** | Fix spill (`defringeSubjectEdges.py`) & lateral falloff (`contactShadow.py`); cap `region` at 2 before bounded `image-edit`. | Det. + model | 37 (50) | Med |
| **RC9** | Exempt flat-panel shadows (`service.ts:4020`), widen `findShadowResidue`, lock plates (`runPostEditOverlayPlateRestore`). | Det. gate + model | 33 (50) | Med |
| **RC11** | Route subject exposure to shadow-separated `masked-tone` with calibrated linear EV lift. | Det. (luma/crop) | 9 (15) | Low |
| **RC5** | Upgrade `upscaleRaster.ts:82-120` to edge-preserving SR or fidelity-checked generative upscale. | Capability | 9 (12) | High |
| **RC12** | Deterministic whiteness/size substitution for catalogue `check-1`. | Det. | 3 (6) | Zero |

## 3. Top 8 Fixes Ranked by Reach ÷ Effort

1. **RC1 — Offline proof: Yes** | Reach 18 (27), XS. Fixes 9/9 margin-caption non-deliveries/arm; saves ~390k tok/trial.
2. **RC2 — Offline proof: Yes** | Reach 30 (45), S. Fixes 9/9 compound framing non-deliveries (`v2`/`N1`), 9/9 margin fails (`nf`), 3/3 `D-frame-extend` softenings.
3. **Session & loop caps — Offline proof: Yes** | Reach 60+, S. Prune superseded images / cap `agyCliProvider.ts:62` at 90k tok; cap `region` at 2; hide `image-edit` after `singlePaneCrop` refusal (`generalImageTaskController.ts:6377`). Cuts 35–55% Neon tokens, 38 dead glass turns, `deadline-none` exits.
4. **RC4 — Offline proof: Yes** | Reach 9 (12), XS. Axis-aware `proposeStraighten` turns 0/8 delivered `E14` into upright crops.
5. **RC10 — Offline proof: Yes** | Reach 50 (60), M. Tight mark-component mask + vent guard + corner sweep fixes `R01`/`R02`/`R03`/`R05`/`R07` and `F01`/`E02`.
6. **RC8 — Offline proof: Yes** | Reach 21 (36), M. Guided rim matting fixes `T11` 12/12 fringes & `T12`/`E12`/`E13`/`H07`, unlocking `recolor-surface` (2.2× fewer tok).
7. **RC3 — Offline proof: Yes** | Reach 17 (27), S. Occlusion-aware `product-hue` unblocks `H09` (4 non-del, 29 gate fails) while keeping coloured-product safety.
8. **RC7 — Offline proof: No (live score)** | Reach 37 (50), L. Fixes composite rim spill & shadow cutoffs and curbs #1 token sink (`composite`).

## 4. Top 10 Token Sinks (v2int1d + N1 = 106.65M Tokens)

These 10 trial types burn **53.37M tokens (50.0% of v2+N1)** for ~0.48 mean rubric:

| # | Trial type | v2+N1 tok (avg; Sol/Neon) | Turns | Rubric | Cheapest logical change |
|---:|---|---:|---:|---:|---|
| 1 | `L-grounding-hard` (`composite`) | 5.62M (936k; 686k/1.19M) | 18.8 | 0.33 | Prune prior images (`agyCliProvider.ts`, 90k cap); `region`≤2; stop after 2 flat repairs. |
| 2 | `L-grounding-medium` (`composite`) | 5.30M (883k; 555k/1.21M) | 18.3 | 0.50 | Same 90k cap; skip local tweaks once bounded `image-edit` fails seam check. |
| 3 | `H08` (`composite`) | 5.45M (908k; 579k/1.24M) | 19.0 | 0.72 | Fix `contactShadow.py` falloff; stop when critic reports no gain over prior draft. |
| 4 | `E12-tan-locker-navy` (`color-variant`) | 5.19M (866k; 560k/1.17M) | 19.3 | 0.72 | Fix `recolorToTarget.py` rim matte; enable `recolor-surface` (~35k vs 866k). |
| 5 | `T2-composite` (`composite`) | 4.41M (735k; 625k/844k) | 17.0 | 0.50 | Cap `region`≤2; `planner-complete` after 1 local + 1 `image-edit` fail lighting. |
| 6 | `T3-mailbox-text-02` (`overlay-text`) | 4.35M (725k; 510k/941k) | 18.3 | 0.33 | Skip repeat BV on unchanged finding; fix `overlayStructureGate` false rejects. |
| 7 | `H09` (`background`) | 3.91M (652k; 439k/866k) | 14.3 | 0.22 | Fix `product-hue` on occluded/white cutouts; stop if paid cap hit & gate fails twice. |
| 8 | `E07-locker-bank-white` (`background`) | 3.74M (623k; 628k/619k) | 15.5 | 0.39 | Stop Python repaint loops on occluded geometry once paid `image-edit` cap is spent. |
| 9 | Multi-pane `glass` (`T1`/`T13`/`L-hard`) | 8.87M (493k; Sol ≤737k) | 14.9 | 0.52 | Hide `image-edit` after `singlePaneCrop` refusal (38 turns); stop after 2 failed `glass_recess`. |
| 10 | `R12` (`mark-removal`) & `E05` (`overlay-text`) | 4.19M (699k) + 2.34M (390k) | 16.5/7.7 | 0.67/0.00 | RC1 makes `E04`/`E05`/`H04` 2-turn fills (~48k, 1.00 rubric); tighten `R12` unmix. |
