# Implementation Plan (`plan4`): Eliminating Letter & Badge Ghosts After Removal on Textured Product Detail

*Baseline: `main` (`8aa2f0452`, post-`p3split` Arm A landing). Evidence: `p3removal.last-message.md`, `p3split.last-message.md`, all 30 live receipts and saved candidate/result PNGs under `~/.gimpshop-worktrees/cx-p3split/.tmp/p3split/` (`live-main`, `live-A`, `live-B`), 1:1 Chromium browser comparisons (`browser/*.png`), rehearsal logs (`rehearsal-{main,A,B}.log`), `code-A` vs `code-B` diffs, and reference-free pixel measurements on those 30 dev outputs. Zero `heldout/` reads; zero engine edits; zero paid calls.*

**Confirmed causes:** (1) Undersized masks from three paths — SAM running before Lab chroma in `resolveFindQuery` (`sceneModelBuilder.ts:1586-1808`) and 2 px single-median `extractSurroundContrastMarkMask` (`sceneModelAnalysis.ts:647-734`) left 5.9%–7.4% (4,293–5,465 px) of red letter rims outside the mask on `T4__r2` (A/B), `L-hard__r2` (A), and `T5__r2` (B); Arm B's `localCompanionDelta` (`+5/+9 px` probe) failed between closely spaced letters on `T3` (−24% mask pixels, leaving the `(dy=+8, dx=-8)` drop shadow unmasked); and neutral engraved bevels (`L-easy`) missed their 4–8 px bright highlight halo; (2) LaMa (`lama_model.py:107`) copied unmasked red rims back across 97.8%–98.5% of the letter interiors (`T4__r2` A, `T5__r2` B) and copied unmasked dark drop shadows across `"Colors"` (`T3` Main/A/B); (3) unmix refused uniform-panel `"Colors"` (`pairedSurfaceSpan >= 25`, `measuredMarkRemoval.py:263`), froze glyph-edge ghosts via uncorroborated `struct_guard` (`unmixOverlayText.py:1688, 2606-2619`), and clipped shadow lifting to `ov_perm` (`unmixOverlayText.py:1594, 1677, 2528`), creating bright-inside / dark-outside 3D emboss relief; (4) `scoreLayerCandidate` (`measuredVerification.ts:1674-1685`) lacked a ghost term (scoring corrupted LaMa above clean `remove-mark`) and `compareLayerProgramVerdicts` (`reviewContract.ts:985-1003`) + asymmetric D4 gating (`reviewContract.ts:584-686`) overwrote 91%-removed `remove-mark` with 98%-red LaMa on `T4__r2` (A) and `T5__r2` (B); (5) `preserve-hf` (`detailTransfer.ts:518`) was a no-op at 1000×1000 dev scale (not the live 1000 px cause) but is a confirmed latent native-Keep ghost re-injector on 12+ MP photos (`detailTransfer.ts:237-322, 775-812`); (6) the ranking contact sheet (`reviewContract.ts:1185-1362`, 384 px tile) missed faint bevel ghosts (`L-easy` 6/6), while full 1:1 review caught every major ghost (`T3`, `T4__r2`, `L-hard__r2`, `L-easy`) but had no residual-guided mask-growth rung and `criticCoverageKernel.ts:1023` ignored `delta === 0` pixels just outside the mask.

**Chosen mechanism:** Whole-footprint masking (`core + chroma-guided AA rim + cross-correlated directional drop shadow + bevel/emboss highlight`, with Lab chroma prioritized/unioned ahead of SAM for coloured marks) + strict exclusion of `preserve-hf` detail transfer from every removal footprint (working and 12+ MP native Keep) + a reference-free `$0` post-removal ghost verifier (`measureMarkGhostCorrelation`: regularized mark-edge contour correlation, normal-vs-tangent ridge excess, outer/inner chroma rim retention, and shifted shadow correlation) wired into candidate scoring, rollback protection, and a bounded (`≤ 2` retries) residual-guided mask-growth-and-redo loop + uniform-panel / shadow-aware unmix cleanup + a live-predictive rehearsal harness (simulating live grounding, competition, 4:2:0 JPEG, emboss/bevel, tight shadow stacks, and 16 MP Keep) verified by a two-stage `$0`-image-API paired dev proof (`12` dev removal photos × up to `4` repeats).

---

## 1. Per-Mechanism Root-Cause Diagnosis (Receipts, Pixels & Code)

Every mechanism below is explicitly labelled **CONFIRMED** (backed by saved live receipts, pixel measurements on `live-{main,A,B}/runs/*/result.png`, and code `file:line`) or **PARTLY CONFIRMED / GUESS** where evidence is incomplete or indirect.

### Summary Table

| # | Mechanism | Status | Exact `file:line` on `main` (`8aa2f0452`) | Direct Evidence |
|---|---|---|---|---|
| 1a | Grounding drops 5.9%–7.4% of coloured rims when SAM or `mark-stroke` runs instead of `overlayStrokeFootprint` | **CONFIRMED** | `src/lib/automation/generalImage/sceneModelBuilder.ts:1314-1333, 1586-1831`; `sceneModelAnalysis.ts:647-734, 1005-1088` | `T4__r1` (A, Ready 3/4): `ed=93,426`, `red&~ed=0`, `collar p90=5.7 px`. `T4__r2` (A, Partial 0/4): `ed=72,666`, **`red&~ed=5,226 (7.1%)`**, `collar p90=2.8 px`. Same on `L-hard__r2` A (`5,267 px, 7.2%`), `T4__r2` B (`5,465 px, 7.4%`), `T5__r2` B (`4,293 px, 5.9%`). |
| 1b | Tight-mask directional shadow probe (`code-B`) misses drop shadows on closely spaced multi-line text & multi-panel backgrounds; `measureTextOverlayDilateRadius` also drops rays between letters | **CONFIRMED** | `src/lib/automation/generalImage/overlayStrokeFootprint.ts:273-407, 455-458`; `code-B` `overlayStrokeFootprint.ts:458-518` | `T3__r1`: Main `ed=65,602`, A `ed=64,296`, B `ed=48,961` (**−24%**). B's `localCompanionDelta` probes `x+5*dx, x+9*dx` and returns `0` when hitting the next letter or panel seam (`|a-b| > 0.065`), leaving the `(dy=+8, dx=-8)` shadow outside the mask (`sh=0.166@(8,-8)`). `T3` Main/A still leave `sh=0.131@(8,-6)` / `0.067@(10,-4)`. |
| 1c | Neutral engraved / beveled marks miss their 4–8 px highlight halo | **CONFIRMED** | `src/lib/automation/generalImage/sceneModelAnalysis.ts:647-734`; `matteEdge.ts:137-141` | `L-mailbox-easy` (`234`): initial mask `ed=7,827–8,383 px` (`2 px` dilation) left a 1:1 beveled ghost on `candidate-1` across all 6 runs (Main/A/B). Only an explicit `6–8 px` ring touch-up (`ed=17,745 px`, Turns 6–9) cleared it on Main/A; B's tighter `13,200 px` mask hit `budget-minor` (1/3). |
| 2 | `preserve-hf` detail transfer re-injecting letter high-frequency edges | **PARTLY CONFIRMED** *(NOT the cause at 1000×1000; CONFIRMED latent bug on 12+ MP Keep)* | `src/lib/automation/generalImage/detailTransfer.ts:237-322, 517-518, 775-812`; `sources/compete.ts:239, 285-287`; `layerProgramContract.ts:396` | `detailTransfer.ts:518` only runs `preserve-hf` when `patch.width < roi.width \|\| patch.height < roi.height`. All 5 live dev photos are `1000×1000` (`sameSize === true`), so `preserve-hf` (planned on `live-main` `T5__r2`, `L-hard__r1`) was a no-op there. At 12–48 MP Keep (`patch ~1024 px < roi`), `computeStructureDetailWeights` (`307-317`) sets `tau > 0` wherever `shiftSpread < 4/255` or `corr > 0.4` (soft shadows / correlated ghosts), re-injecting native letter edges (`805-807`). |
| 3a | Unmix refuses uniform-panel translucent words (`pairedSurfaceSpan >= 25`), forcing them into LaMa | **CONFIRMED** | `scripts/generalImageWorker/measuredMarkRemoval.py:258-272` | `T3` `"Colors"` refused `op:remove-mark` in **6/6** runs across Main, A, and B (`"The available methods could not establish a supported removal."`), falling through to LaMa, which produced heavy dark blurry `C o l o r s` smudges (`insideLuma=170–174` on Main/A, `120` on B vs clean panel `~223`). |
| 3b | Unmix `struct_guard` freezes letter-rim ghosts and clipped shadow writeback creates 3D emboss relief | **CONFIRMED** | `scripts/generalImageWorker/unmixOverlayText.py:995-1041, 1291-1334, 1594, 1677, 1686-1689, 2528, 2606-2619` | On `T3` `"Custom"` & `"Available"`, `op:remove-mark` won competition (`ridge=0.166`, `seam=7.4–8.4` on Main/A; **`ridge=0.391`, `seam=28.1–28.4`** on B). Inside `ov_perm`, unmix lifted letter interiors (`insideLuma=228` on B) while leaving unmasked outer drop shadow (`shLuma=196`) untouched, creating embossed letters. `struct_core` (`edge_range5 > 26 \| persistent`) guarded the residual letter rim itself. |
| 4 | LaMa copies unmasked letter rims / shadows back into the entire interior | **CONFIRMED** | `runtime/general-image-worker/lama_model.py:106-108`; `scripts/generalImageWorker/layerSourceExecutor.ts:149-255` | Direct pixel proof: on `T4__r2` (A, `7.1%` red rim outside mask), LaMa (`candidate-2/3`) repainted **`71,970 px` (`97.8%`) solid orange-red** across all 6 letters; on `T5__r2` (B, `5.9%` red rim outside mask), LaMa (`candidate-2`) repainted **`72,023 px` (`98.5%`) orange-red**. On `T3` `"Colors"`, unmasked dark drop shadow around the boundary caused LaMa to smear dark letter silhouettes across the panels. |
| 5a | `$0` candidate scoring lacks a ghost metric and prefers lower `ringΔ` / seam over clean removal | **CONFIRMED** | `src/lib/automation/generalImage/measuredVerification.ts:1408-1480, 1674-1685` | On `T4__r1` (A), `T5__r1` (A), `T5__r2` (A), and `L-hard__r1` (A), `scoreLayerCandidate` scored **corrupted LaMa (`0.722–0.751`) higher than clean `op:remove-mark` (`0.643–0.664`)** because `measureRingContrastMatch` compares interior mean to a mixed white+cabinet ring (`ringΔ=61–122`). On `L-easy` (6/6), `donor` scored highest (`0.938`) despite a 1:1 ghost. On `T3` (B), blotchy `lama` (`0.678`) outscored `remove-mark` (`0.569`). |
| 5b | Verdict comparison + asymmetric D4 gating actively promotes 98%-red LaMa over 91%-removed `remove-mark` | **CONFIRMED** | `src/lib/automation/generalImage/reviewContract.ts:584-686, 985-1003`; `src/automationRuntime/generalImage/layerProgramFlow.ts:1947-1963` | In `CALIBRATED_PRIMITIVE_CALIBRATION`, `protected-detail × patch-op` is `gating: true` while `edit-effect × patch-inpaint` and `surface × patch-inpaint` are `gating: false`. On `T4__r2` (A) and `T5__r2` (B), `candidate-1` (`op:remove-mark`, 91% removed, `redLeft=5–6k`) had a gating `protected-detail` doubt, while `candidate-2` (`inpaint:lama`, **98% red intact**, `redLeft=72k`, `meanAbsDelta=0.75–1.00`) had fewer gating/total doubts. `compareLayerProgramVerdicts` returned `< 0` and replaced `bestExecution` with the 98%-red draft! |
| 6a | Ranking contact sheet misses faint ghosts/bevels | **CONFIRMED** | `src/lib/automation/generalImage/reviewContract.ts:1117, 1185-1362` | On `L-easy` (6/6 runs), ranking turn `T1` (`384 px` single peak-disagreement tile) called `donor` `"seamless… no visible ghosting"`, and `T2` full 1:1 review immediately failed the exact same pixels for visible `'234'` ghost outlines. |
| 6b | Full 1:1 review critic misses ghosts in crops | **REFUTED for major ghosts; CONFIRMED for outer-band `delta===0` & subtle seam/rivet misses** | `src/lib/automation/generalImage/criticCoverageKernel.ts:1016-1054`; `layerProgramFlow.ts:1820-1836` | Full 1:1 review caught **100%** of visible ghosts on `T3` (6/6), `T4__r2` (2/2), `L-hard__r2` (A), `T5__r2` (B), and `L-easy` (6/6) — those survived because the repair ladder retried solvers on the same undersized mask rather than growing the mask. However, `criticCoverageKernel.ts:1023` skips `!insideAnyMatte[i] \|\| delta[i] < 4`, so unmasked shadows/rims outside the mask receive zero ghost-crop weight; and in 4 of 12 critic-`ready` runs (`T4__r1` A, `T4__r2` main, `T5__r2` main/A), the critic missed localized door-seam/rivet damage that the judge failed. |
| 6c | Whether `L-mailbox-hard` / `T5` rivet erasure on B (`T5__r1` B, `L-hard__r1/r2` B) came from `corroborate_stroke_edges` stripping rivet protection inside `stroke_rim` | **CONFIRMED (code) / LIKELY (live)** | `code-B` `scripts/generalImageWorker/unmixOverlayText.py:2617-2625` | B's `struct_core &= ~stroke_rim` stripped `edge_range5 > 26` protection from compact 2D round rivets inside `dilate(stroke_raw, 3)` (which are NOT long 1D lines so `binary_propagation` from `clean_line` cannot re-protect them!). Live judge on `L-hard__r1/r2` B and `T5__r1` B explicitly failed **only** those two rivets under the `'S'` stroke (`"The two middle rivets above the lower lock on door 1P were erased into faint specks"`), whereas A preserved them cleanly. |

**Why Arm B collapsed from 6/10 Ready to 0/10 Ready (exact causal chain):**
1. On `T3`, B's `tightStrokeFootprint` missed the drop shadow (`−24%` mask) → unmix bleached letter cores next to unmasked dark shadows → massive 3D emboss (`ridge = 0.391`, `0/2` Ready).
2. On `T5__r1` and `L-hard__r1/r2`, B's `corroborate_stroke_edges` stripped `struct_core` off compact 2D rivets inside `stroke_rim` → clean text removal but erased 2 rivets (`0/3` Ready).
3. On `T4__r2` and `T5__r2`, stochastic SAM/`mark-stroke` grounding dropped 6%–7% of red rims + asymmetric D4 verdict comparison promoted 98%-red LaMa (`0/2` Ready).
4. On `T4__r1`, tighter mask made `op:remove-mark` refuse (`pairedSurfaceSpan` / residual check) → fell back to LaMa on the 1P label (`0/1` Ready).
5. On `L-easy__r1/r2`, tighter mask (`13,200 px` vs `17,745 px`) left subtle ghosting after a 6 px ring touch-up and hit `budget-minor` (`0/2` Ready).

---

## 2. General Design: Whole-Footprint Removal + Code Verification + Residual-Guided Mask Growth

The design is strictly general across text overlays, watermarks, engraved/embossed lettering, and opaque stickers/badges on smooth, grained, seamed, or multi-panel products (mailboxes, lockers, wood grain, brushed metal, studio/lifestyle photos) — zero per-photo heuristics or thresholds tuned to one image.

```mermaid
flowchart TD
  A["1. Grounding & Whole-Footprint Builder\n(Chroma-first/union for coloured marks +\nCore + AA Rim + Cross-Corr Shadow + Emboss/Bevel)\nStores soft MarkFootprint F alongside matte"] --> B["2. On-Device Removal Execution ($0)\n(detail='none' clamped; exclude F from preserve-hf;\nuniform-panel unmix + rivet-safe struct_guard;\ntiled LaMa / donor / match-ring)"]
  B --> C["3. Reference-Free Ghost Verifier ($0)\nmeasureMarkGhostCorrelation(before, after, matte, F)\n• contourSignedCorr (∇F · ∇L_after)\n• contourRidgeExcess (|∇L·n| vs |∇L·t|)\n• chromaRimRetention (F & outer rim)\n• shiftedShadowCorr (max shift (dy,dx))"]
  C -->|"All 4 checks pass"| D["4. Competition & Rollback Gate\n(Ghost penalty in scoreLayerCandidate;\nnever overwrite bestExecution with worse ghost)"]
  C -->|"Ghost detected & retries < 2"| E["5. Residual-Guided Mask Growth & Redo\n• Outer rim/chroma → union dilate(residualMask, 3)\n• Shifted shadow (dy,dx) → union dilate(shift(F,dy,dx), 3)\n• Interior unmix ghost → switch solver / disable guard on glyph\nClipped to user permission & protect"]
  E --> B
  D --> F["6. Ghost-Aware 1:1 Review & Native Keep\n(Ghost crops include outer 12 px delta=0 band;\nKeep excludes dilate(F, 4) from preserve-hf)"]
```

### 2.1 Whole-Footprint Masking (`core + rim + shadow + emboss`)

1. **Deterministic Chroma Priority / Union in `resolveFindQuery` (`src/lib/automation/generalImage/sceneModelBuilder.ts:1585-1831`):**
   - Today, Step 1 runs SAM (`1586-1771`) and only falls back to `overlayStrokeFootprint` (`1774-1808`) if SAM returns empty. When SAM returns a slightly tight mask (missing 5%–7% of anti-aliased rims), `overlayStrokeFootprint` never runs!
   - **Change:** When `inferRequestedTextBadgeColour([query.noun], { isText: true, isBadge: true })` returns a colour `c !== null` AND the noun denotes text/overlay/watermark/caption/stamp (or badge), compute `chromaMask = extractChromaStrokeMask(source, w, h, c, nearBox)` deterministically:
     - If SAM also returned a mask `samAlpha` (clipped to `withinMask`), **union** `samAlpha` with any 8-connected component of `chromaMask` that overlaps `samAlpha` (or sits inside `nearBox`/`withinMask`), THEN pass the combined core through `buildFullMarkFootprint` (below) — never leaving SAM's un-dilated tight boundary raw!
     - If SAM missed or returned unreliable, use `chromaMask` directly through `buildFullMarkFootprint`.
   - When `query.kind === 'mark-stroke'` (`sceneModelBuilder.ts:1314-1333`) or `find` falls through to `extractSurroundContrastMarkMask` (`1811-1831`):
     - Replace single-scalar surround median (`sceneModelAnalysis.ts:680-696`) when `ringSpread > 28` with the 6-bit RGB surround occupancy grid outlier detector (same primitive already in `operationRemoval.ts:86-132, 213-246`), filtering out 1–2 px dark seams connected to the box perimeter.
     - Pass the extracted core into `buildFullMarkFootprint` (neutral mode) instead of hardcoding `2 px` dilation (`sceneModelAnalysis.ts:716`), so engraved/beveled marks (like `'234'`) automatically capture their bright/dark bevel halo on Pass 1!

2. **Four-Component Whole-Footprint Builder (`buildFullMarkFootprint` in `src/lib/automation/generalImage/overlayStrokeFootprint.ts`):**
   Replace single-radius isotropic dilation and Arm B's brittle `+5/+9` probe with a general four-part footprint builder returning `MarkFootprint { core, softFootprint, alpha, rimRadiusPx, shadowShift, hasEmboss }`:
   - **Component 1 — Core (`core`, `softFootprint` ∈ `[0..255]`):**
     - Chromatic mark: Lab hysteresis `extractChromaStrokeMask` (strict seed + relaxed fringe), plus `softFootprint` = continuous chroma projection along the mark's dominant colour axis (used by the post-removal edge-map verifier!).
     - Neutral/engraved/badge mark: surround-contrast outlier mask + continuous normalized contrast map `softFootprint`.
   - **Component 2 — Anti-Aliased Rim (`rim`):**
     - Isotropic collar scaled to median stroke width `sw` (via bounded distance transform on `core`): **`r_aa = clamp(round(0.35 * sw), 3, 5)` px** (minimum **3 px**, never 2 px, so 4:2:0 JPEG chroma bleed and anti-aliased rims are always strictly inside the mask).
     - **Chroma-tail capture** (when chromatic): inside `dilate(core, 5) \ core`, add every pixel whose projection onto the core's chroma axis exceeds `10%` of core chroma, then dilate that tail by `2 px`. Guarantees `0%` uncovered coloured rim pixels!
   - **Component 3 — Cross-Correlated Directional Drop Shadow (`shadow`):**
     - Why Arm B failed: `localCompanionDelta` rejected rays whenever `x + 5*dx` or `x + 9*dx` hit another letter or panel seam.
     - **General fix (2D cross-correlation against seam-suppressed local luma deficit):**
       1. Estimate local clean panel luminance `L_panel` via morphological grey-closing (radius `11 px`, or `max` over clean non-core surround in a `25 × 25` window) and compute positive darkening deficit `D = max(0, L_panel - L_src)` strictly outside `dilate(core, 1)`.
       2. Suppress long straight structural seams in `D` (pixels where `|L_x|` or `|L_y|` stays high along a 15-px horizontal or vertical run — door dividers/frame rails — zeroed out in `D`).
       3. Downsample `core` and `D` by 2× (fast `< 4 ms` on 1000×1000) and evaluate normalized cross-correlation `C(dy, dx) = sum(core(x-dx, y-dy) * D(x, y)) / (sqrt(sum(core^2) * sum(D^2)) + eps)` over offsets `3 <= hypot(dy, dx) <= 18`! Notice this works even when letters are packed `4 px` apart (`T3`), because pixels where the shifted letter lands on another letter's `core` are simply masked out (`valid = ~core`) while the exposed shadow edges across all letters in the word add constructively!
       4. Confirm a drop shadow when the peak `(dy_s, dx_s)` has `C(dy_s, dx_s) >= 0.18`, mean deficit on shifted pixels `>= 10/255`, AND support spans `>= 3` distinct `24 × 24` spatial blocks (preventing a single dark lock or hinge from triggering).
       5. Measure Gaussian shadow spread `sigma_s` (`1..5 px`) along the outward normal of `shift(core, dy_s, dx_s)` down to `tailDelta = 4/255`.
       6. **Union into `alpha`:** `dilate(shift(core, dy_s, dx_s), ceil(2 * sigma_s) + 3)` intersected with pixels within `maxDist` of `core` (and NOT crossing into protected parts). The `+3 px` clean outer buffer guarantees LaMa's unmasked boundary pixels sit on **clean background**, NEVER on dark shadow pixels!
   - **Component 4 — Emboss / Bevel Highlight (`emboss`):**
     - Compute local brightening excess `B = max(0, L_src - L_panel_low)` (where `L_panel_low` is local median of clean non-core pixels in `25 × 25` ring) outside `core`.
     - Run the exact same 2D cross-correlation over small offsets `1 <= hypot(dy, dx) <= 6` (and isotropic `1..5 px` bevel ring). When confirmed (`C >= 0.18`, mean highlight `>= 6/255`, `>= 3` blocks — catches engraved `'234'` aluminum bevels and 3D embossed lettering), union `dilate(shift(core, dy_e, dx_e), 3)` (or `dilate(core, bevelExtent + 2)`) into `alpha`.
   - **Store `markFootprint` on `ScenePart` / `ResolvedMatte` (`layerProgramTypes.ts`, `sceneModelBuilder.ts`, `matteExpr.ts`):**
     - Attach optional `markFootprint?: Uint8Array` (the soft `0..255` detected source mark footprint `F`, separate from the dilated edit `alpha`) to `ResolvedMatte` so both the ghost verifier (`§2.3`) and the detail-transfer exclusion (`§2.2`) use the exact source mark geometry.

3. **Keep `matteEdge.ts` from Blocking Shadow/Bevel Rims on Removal (`src/lib/automation/generalImage/matteEdge.ts:137-141`, `sources/layerSourceComposite.ts:67-138`):**
   - When `treatment === 'repair'` and `matte.markFootprint` is present (whole-footprint removal), the mask already covers AA rim + shadow + emboss; skip `estimateMatteEdge` shrinking/re-compositing inside `matte.alpha` (`layerSourceComposite.ts:70`) so `matteEdge` cannot re-introduce source foreground edge blend along a shadow boundary.

### 2.2 Strict Exclusion of Detail Restoration (`preserve-hf`) from Removal Footprints

1. **Contract & Competition (`src/lib/automation/generalImage/layerProgramContract.ts`, `sources/compete.ts:239, 285-308`):**
   - For any removal layer (`op: 'remove-mark' | 'remove-corner-mark'`, `inpaint: 'donor' | 'lama'`, `fill: 'match-ring'`), `compete.ts` MUST force `detail = 'none'` on Candidate A (`baseline`) as well as all other candidates (preserving `'match-grain'` only if explicitly requested for uniform-surface grain matching, NEVER `'preserve-hf'`).
   - In `layerProgramContract.ts`, disallow `detail: 'preserve-hf'` on local removal patch layers (normalizing/rejecting in admission so neither planner nor repair can schedule it).
2. **Compositor Defense-in-Depth (`src/lib/automation/generalImage/sources/layerSourceComposite.ts:146-154`, `detailTransfer.ts:237-322, 518, 775-812`):**
   - In `renderLayerSource`: when `classifyCompetitionKind(source) === 'removal'`, clamp `effectiveDetail = detail === 'preserve-hf' ? 'none' : detail`.
   - In `compositeDetailTransferPatch` (`detailTransfer.ts`): accept optional `excludeDetailMask?: Uint8Array | null` (aligned to `roi`). Whenever `needsPreserveHf` is true (e.g., if a multi-purpose or generative layer edits a region containing a removed mark at 12–48 MP Keep scale), force `tau = 0` for every destination pixel where `excludeDetailMask` (dilated by `4 px` at native scale) is non-zero. This mathematically guarantees zero native HF letter/shadow edge re-injection at Keep time!

### 2.3 Reference-Free Post-Removal Ghost Verification & Residual-Guided Mask Growth + Redo

#### A. Reference-Free Ghost Verifier (`measureMarkGhostCorrelation` in `src/lib/automation/generalImage/measuredVerification.ts`)

Given ONLY `(before: Raster, after: Raster, matte: ResolvedMatte, markFootprint?: Uint8Array)` — no clean ground-truth image needed — compute the mark's own edge map `∇F = (fx, fy)` from `F = gaussianBlur(softFootprint, sigma=1.0)` (if `markFootprint` is omitted, derive `F` deterministically from `before` inside `dilate(matte.alpha, 10)` via dominant-chroma or surround-contrast extraction, identical to our prototype validated in §1). Let `B = { |∇F| >= 0.04 }` be the footprint's edge band, unit normal `n_F = ∇F / |∇F|`, tangent `t_F = (-n_Fy, n_Fx)`, `NOISE_FLOOR = 3.0`, and compute four orthogonal metrics (`< 15 ms` on 1000×1000):

| Metric | Exact Formula | What It Catches | Validated Clean Range (Live) | Validated Failure Range (Live) | Trigger Threshold |
|---|---|---|---|---|---|
| **`contourSignedCorr`** | `max( \|∑ fmag·r_n\|, \|∑ fmag·sign(s_n)·r_n\| ) / (√∑fmag² · √(∑r_n² + \|B\|·3²))` where `r_n = ∇L_after · n_F`, `s_n = ∇L_before · n_F` | Intact marks, bleached/darkened letter interiors, strong emboss steps | `0.000 – 0.214` | `0.242 – 0.799` | **`> 0.28`** *(hard-fail `> 0.50`)* |
| **`contourRidgeExcess`** | `mean_B(max(0, \|r_n\| - \|r_t\|)) / (mean_B(\|s_n\|) + 4.0)` plus outer-band (`sdf ∈ [1,6]`) excess ratio over clean ring (`sdf ∈ [10,18]`) | Thin 1–2 px bipolar rims, outlines, and engraved bevel halos whose signed gradient cancels | `0.000 – 0.064` | `0.159 – 0.761` (`T3` B: `0.391`, `T4__r2` B: `0.159`, `L-hard__r2` A: `0.169`) | **`> 0.11`** *(or outer-band bevel ratio `> 1.8` with `mean > 2.5`)* |
| **`chromaRimRetention`** | Fraction of `{ F > 0.20 }` pixels (including **outside** `matte.alpha`!) where `(after · u_chroma - bg_chroma) >= max(10, 0.30 * mark_chroma)` | Missed coloured anti-aliased rims, red blotches, and LaMa-repainted red interiors | `0.0% – 3.3%` | `9.2% – 97.7%` (`L-hard__r2` A: `9.2%`, `T4__r2` B: `15.7%`, `T4__r2` A: `95.5%`, `T5__r2` B: `97.7%`) | **`> 0.05`** *(hard-fail `> 0.25`)* |
| **`shiftedShadowCorr`** | `max_{(dy,dx) ∈ [-14..14], max(\|dx\|,\|dy\|)≥3} \|∑ (∇F_shift · ∇L_after)\| / (√∑\|∇F_shift\|² · √(∑\|∇L_after\|² + N·3²))` on 2× grid, returning `{ score, peakShift: [dy, dx] }` | Unmasked / under-lifted drop shadows and shifted emboss shadows (`T3` `(8,-8)` / `(8,-6)`) | `0.010 – 0.044` | `0.067 – 0.450` (`T3` A: `0.067@(10,-4)`, Main: `0.131@(8,-6)`, B: `0.166@(8,-8)`) | **`> 0.055`** |

The verifier also emits a **per-pixel `residualMask: Uint8Array`** (same ROI as `matte`, padded by `14 px` clamped to frame) marking every pixel contributing to any tripped metric:
- Pixels in `{ F > 0.20 }` with retained chroma (`chromaRimRetention` hits),
- Pixels in `B` (or outer `1..6 px` bevel band) where `|r_n| - |r_t| > max(4.0, 0.20 * |s_n|)` (`contourRidgeExcess` / `contourSignedCorr` hits),
- Pixels in `shift(F > 0.20, peakShift)` where `L_after` still shows local darkening `>= 5/255` (`shiftedShadowCorr` hits).

And it computes a single scalar `ghostScore ∈ [0, 1]` (0 = clean, 1 = severe ghost) plus `passed: boolean` and `severeFailure: boolean` (`chromaRimRetention > 0.25 || contourSignedCorr > 0.50`).

#### B. Candidate Selection & Verdict Rollback Protection

1. **`scoreLayerCandidate` (`src/lib/automation/generalImage/measuredVerification.ts:1619-1723`):**
   - For `kind === 'removal'`, run `ghost = measureMarkGhostCorrelation(before, after, matte, matte.markFootprint)`.
   - If `ghost.severeFailure` (e.g., LaMa repainted 98% red!), set `hardFailureReason = 'Candidate retained strong mark/ghost contour correlation.'` (`passedHardChecks = false`, `compositeScore = 0`) — immediately disqualifying it in competition!
   - Otherwise, add `ghostPenalty = ghost.ghostScore * 0.45` (reducing `ringMatch.colorOffset` weight from `0.20` to `0.10` and `gradientRatioError` from `0.34` to `0.24` so mixed white+cabinet `ringΔ = 61..122` no longer penalizes clean `op:remove-mark` below blurry LaMa!), and include `ghost=${ghost.ghostScore.toFixed(2)}` (plus `rimChr`, `shCorr`) in `summary` so the contact-sheet ranker sees exact ghost numbers.
2. **Prevent Worse-Ghost Rollback Inversion (`src/automationRuntime/generalImage/layerProgramFlow.ts:1947-1964`, `src/lib/automation/generalImage/reviewContract.ts:985-1003`):**
   - In `layerProgramFlow.ts:1947-1963`, when `evaluatingRepair && bestExecution`: compute `ghostAfter` vs `ghostBest` across the repaired removal layer(s). If `ghostAfter.severeFailure` OR `ghostAfter.ghostScore > ghostBest.ghostScore + 0.08` (e.g., `chromaRimRetention` jumped from `9%` to `95%`), **roll back unconditionally** before `compareLayerProgramVerdicts` can promote a worse-ghosted draft due to asymmetric D4 `gating` counts!
   - Also in `compareLayerProgramVerdicts` (`reviewContract.ts:993-1002`), treat `'edit-effect'` / `'intent'` failures describing an unremoved mark on a removal layer as at least equal priority to `'protected-detail'` when `gating(a) !== gating(b)` so a no-op / 98%-intact draft never outranks a partial removal.

#### C. Closed-Loop Residual-Guided Mask Growth & Redo (`refineRemovalMaskAndRedo` in `src/lib/automation/generalImage/sources/compete.ts` & `layerProgramFlow.ts`)

Inside `runLayerCompetition` (strictly for `kind === 'removal'`, `$0` on-device, capped at **`MAX_GHOST_REDO_PASSES = 2`**, respecting `protect` and `userPermissionMask` byte-for-byte):
1. After evaluating the initial candidate pool and selecting the best passing candidate `best` (via `$0` score before spending a reviewer contact-sheet call!):
2. Inspect `best.score.ghost`:
   - **If `best.score.ghost.passed === true`:** proceed directly to ranking/output (0 extra compute on already-clean removals!).
   - **If `best.score.ghost.passed === false` and `pass < 2`:**
     - **Case 1 — Exterior residual (`residualOutsideMaskPx > 0` or `chromaRimRetention > 0.05` or `shiftedShadowCorr > 0.055`):**
       - Build `nextAlpha = union(currentMatte.alpha, dilate(residualMask, 3))`; if `shiftedShadowCorr > 0.055`, also union `dilate(shift(F > 0.2, peakShift), 3)`.
       - Clip `nextAlpha` strictly to `~protectMask` and `userPermissionMask`, and bound growth to `<= 2.2×` original mask area (never bloating over the whole photo or adjacent unrelated hardware).
       - Re-run the layer's on-device removal candidates on `nextMatte` (`detail: 'none'`, `detail` restoration excluded from `F`), keeping the better-scoring candidate (strictly improving `ghostScore` without creating outside violations)!
     - **Case 2 — Interior-only residual (`residualOutsideMaskPx === 0`, e.g., unmix left an embossed rim or flat-panel `'234'` donor left a bevel ghost):**
       - If the winning candidate was `inpaint: 'donor'` on a low-spread panel (`ringSpread <= 18`) and `contourRidgeExcess > 0.08`, expand `nextAlpha` by `4 px` (clearing the outer bevel halo) and include `fill: 'match-ring'` + `inpaint: 'lama'` — solving `L-mailbox-easy` cleanly on Pass 1 instead of burning 7–9 turns!
       - If `op: 'remove-mark'` won with interior ghost (`contourRidgeExcess > 0.11`), re-run with `unmixOverlayText.py`'s corroborated stroke-edge guard enabled (`§2.4`) and compete directly against `inpaint: 'lama'` (now with clean shadow-free exterior!).
3. Update the winning layer's effective matte (recording the residual-grown matte on the layer's `nativeReplay` / `ResolvedMatte` so Keep at 12–48 MP applies the EXACT same grown matte at native resolution!).

### 2.4 Unmix & Residue Cleanup Fixes (`measuredMarkRemoval.py`, `unmixOverlayText.py`)

Fixing the two confirmed bugs in `op:remove-mark` WITHOUT Arm B's rivet-erasure regression:
1. **Allow uniform-panel translucent unmix (`scripts/generalImageWorker/measuredMarkRemoval.py:258-272`):**
   - Relax `pairedSurfaceSpan >= 25` to also accept `hasOpacityAnchor == 1 && residualChromaP95 <= 10.0 && abs(medianLuma(unmixed[mask]) - medianLuma(rgb[far])) <= 14.0` (the safe part of Arm B, fixing `"Colors"` on `T3` so it unmixes instead of refusing into LaMa!).
   - Also pad `dispatchWorkerMarkRemoval` (`generalImageProgramWorkerSources.ts:153`) from `48 px` to `96 px` so `_uot_estimate_overlay` and `_uot_fit_dark_shadow` see adjacent contrasting panels/seams even on a single-word crop.
2. **Rivet-safe stroke-edge corroboration (`scripts/generalImageWorker/unmixOverlayText.py:1686-1689, 2596-2622`):**
   - Why Arm B erased 2 rivets on `T5__r1` and `L-hard__r1/r2`: B did `struct_core &= ~stroke_rim` unconditionally, stripping `edge_range5 > 26` off compact 2D rivets inside `stroke_rim` because `binary_propagation` only preserved long 1D lines (`persistent`).
   - **Fix:** Compute `rivet_hw = _uot_source_hardware_mask(src_f, stroke_raw.astype(np.float32), plate_mask=plate_guard)` (already in `unmixOverlayText.py:786-833` — specifically built to detect compact tangential-contrast/achromatic rivets and locks WITHOUT triggering on the letter's own contour normal!). Then strip ONLY edges aligned with the stroke normal that are NOT corroborated by `clean_line` AND NOT in `rivet_hw | plate_guard`:
     ```python
     # Protect both 1D seams continuing outside the stroke AND 2D compact rivets/locks/plates.
     stroke_normal_rim = ndimage.binary_dilation(stroke_raw, iterations=3) & ~ndimage.binary_erosion(stroke_seed, iterations=2)
     clean_line = persistent & ~ndimage.binary_dilation(stroke_normal_rim, iterations=4)
     corroborated_lines = ndimage.binary_propagation(clean_line, mask=persistent)
     rivet_hw = _uot_source_hardware_mask(src_f, stroke_raw.astype(np.float32), plate_mask=plate_guard)
     struct_core = (struct_core & ~stroke_normal_rim) | corroborated_lines | (rivet_hw & struct_core)
     ```
   - And in `_uot_fit_dark_shadow` (`unmixOverlayText.py:998-999`), allow clean reference sampling at `distance >= 18` (with `variance < 64`) when `distance >= 23` yields `< 128` samples (e.g., compact single-word crops like `T3` `"Colors"`).

### 2.5 Ghost-Aware Critic Crops & Contact Sheet (`criticCoverageKernel.ts`, `reviewContract.ts`)

1. **`rankCropsWithOptions` (`src/lib/automation/generalImage/criticCoverageKernel.ts:1015-1054`):**
   - Extend the ghost-crop weight map beyond `insideAnyMatte[i] && delta[i] >= 4` to also scan `outerBand = dilate(insideAnyMatte, 12) \ insideAnyMatte` (where `delta === 0`!), populating weights from `measureMarkGhostCorrelation`'s `residualMask` whenever any removal matte is present. This guarantees missed rims and unmasked shadows receive a dedicated 1:1 critic crop!
2. **`buildCandidateContactSheet` (`src/lib/automation/generalImage/reviewContract.ts:1185-1283`):**
   - Accept optional `focusMask?: Uint8Array` (the union of candidate `residualMask`s) and add `focusWeight` inside `selectPeakDisagreementCrop` so the 384 px contact sheet locks onto ghost/rim differences (and displays each candidate's `ghost=` score in the prompt summary).

---

## 3. Exact Files & Functions to Change or Add

| File | Change | Exact Functions / Types |
|---|---|---|
| `src/lib/automation/generalImage/layerProgramTypes.ts` | Modify | Add optional `readonly markFootprint?: Uint8Array` to `ResolvedMatte`. |
| `src/lib/automation/generalImage/overlayStrokeFootprint.ts` | Modify | Add `buildFullMarkFootprint(rgba, width, height, core, options)` combining stroke-width-scaled AA collar (`clamp(round(0.35*sw), 3, 5)`), chroma-tail capture (`>= 10%` chroma within 5 px + 2 px pad), 2D cross-correlated seam-suppressed directional shadow (`measureCrossCorrelatedShadow`), and 2D cross-correlated bevel/emboss highlight (`measureEmbossBevelCompanion`); return `{ core, softFootprint, alpha, radiusPx, shadowShift, hasEmboss }`. Keep legacy `growTextOverlayMask` compatible for badges. |
| `src/lib/automation/generalImage/sceneModelAnalysis.ts` | Modify | Upgrade `extractMarkComponentMask` and `extractSurroundContrastMarkMask` to use 6-bit RGB surround occupancy grid when `ringSpread > 28`, reject perimeter-connected 1–2 px seams, and return `{ mask, core, softFootprint, bounds }` grown through `buildFullMarkFootprint`. |
| `src/lib/automation/generalImage/sceneModelBuilder.ts` | Modify | (1) In `resolveFindQuery` (`1585-1831`), when `inferRequestedTextBadgeColour` finds a named overlay colour, run `extractChromaStrokeMask` and union overlapping components with SAM (never leaving SAM raw), then grow via `buildFullMarkFootprint`. (2) In `mark-stroke` (`1314-1333`) and `overlay-text` (`780-826`), propagate `softFootprint` onto the registered `ScenePart` so `resolveMatte` attaches `markFootprint`. |
| `src/lib/automation/generalImage/matteExpr.ts` | Modify | Carry `markFootprint` through `resolveMatte` (`338-421`) onto `ResolvedMatte` (cropped to `roi`, upsampled cleanly on `native-roi`). |
| `src/lib/automation/generalImage/detailTransfer.ts` | Modify | Add optional `readonly excludeDetailMask?: Uint8Array | null` to `DetailTransferCompositeInput`; force `tau = 0` inside `dilate(excludeDetailMask, 4)` whenever `needsPreserveHf` runs (`775-812`). |
| `src/lib/automation/generalImage/sources/layerSourceComposite.ts` | Modify | (1) Clamp `detail: 'preserve-hf'` → `'none'` when `classifyCompetitionKind(source) === 'removal'`. (2) Pass `excludeDetailMask: matte.markFootprint` into `compositeDetailTransferPatch`. (3) Skip `estimateMatteEdge` shrinking when `treatment === 'repair' && matte.markFootprint`. |
| `src/lib/automation/generalImage/layerProgramContract.ts` | Modify | Reject `detail: 'preserve-hf'` on local removal patch layers in `layersAdmitted`. |
| `src/lib/automation/generalImage/measuredVerification.ts` | Modify | Add `MarkGhostCorrelationMeasurement` and `measureMarkGhostCorrelation(before, after, matte, markFootprint?)` (4 metrics + `ghostScore`, `passed`, `severeFailure`, `peakShift`, `residualMask`). Integrate into `scoreLayerCandidate` (`1619-1723`) for `kind === 'removal'`: hard-fail on `severeFailure`, add `ghostScore * 0.45` penalty, reduce mixed-ring `colorOffset` weight (`0.20 → 0.10`), report `ghost=` in `summary`. |
| `src/lib/automation/generalImage/sources/compete.ts` | Modify | (1) Force `detail: 'none'` on removal baseline + all variants (`239, 285-308`). (2) Add `growMatteFromGhostResidual(matte, ghost, protect, permission)` and bounded (`≤ 2` passes) closed-loop `refineRemovalMaskAndRedo` inside `runLayerCompetition` when `best.score.ghost && !best.score.ghost.passed`. (3) Pass residual `focusMask` into `buildCandidateContactSheet`. (4) Return `effectiveMatte` on `LayerCompetitionResult` so grown mattes replay identically at native Keep! |
| `src/lib/automation/generalImage/reviewContract.ts` | Modify | (1) Accept optional `focusMask` in `buildCandidateContactSheet` / `selectPeakDisagreementCrop` (`1185-1362`). (2) In `compareLayerProgramVerdicts` (`985-1003`), ensure unremoved-mark `edit-effect` regressions cannot be outranked by fewer `protected-detail` doubts on a no-op/repainted draft. |
| `src/lib/automation/generalImage/criticCoverageKernel.ts` | Modify | Extend `rankCropsWithOptions` (`1015-1054`) ghost-crop finder to include the `12 px` outer footprint band (`delta === 0` unmasked rims/shadows) weighted by `measureMarkGhostCorrelation`. |
| `src/automationRuntime/generalImage/layerProgramFlow.ts` | Modify | (1) Persist competition's `effectiveMatte` (from residual-guided mask growth) into execution/Keep cache (`1404-1420`). (2) At `1947-1964`, add hard rollback guard: if a removal repair increases `ghostScore` by `> 0.08` or triggers `ghost.severeFailure`, roll back immediately regardless of verdict doubt counts. |
| `src/automationRuntime/generalImage/generalImageProgramWorkerSources.ts` | Modify | Increase `dispatchWorkerMarkRemoval` context padding (`153`) from `48 px` to `96 px`. |
| `scripts/generalImageWorker/measuredMarkRemoval.py` | Modify | Relax line `263` (`pairedSurfaceSpan >= 25`) to accept uniform-panel unmix when `hasOpacityAnchor == 1`, `residualChromaP95 <= 10`, and unmixed interior median luma matches `far` within `±14/255`. Pass `corroborate_stroke_edges=True` to `refine_overlay_residue`. |
| `scripts/generalImageWorker/unmixOverlayText.py` | Modify | (1) Export `hasOpacityAnchor` when `report_opacity_evidence=True` (`1826`). (2) Implement rivet-safe `corroborate_stroke_edges` in `refine_overlay_residue` (`2606-2619`) preserving `_uot_source_hardware_mask` + `plate_guard` + outside-corroborated `persistent` lines while stripping self-guarded glyph rims. (3) Add fallback `distance >= 18, variance < 64` window in `_uot_fit_dark_shadow` (`998-999`). |
| `scripts/engine-eval/rehearseStructuredRemoval.{py,ts}` | Modify | Upgrade rehearsal harness per §4 (new planted groups, JPEG Q85 4:2:0, live grounding + competition + 16 MP Keep simulation, unsigned & worst-group ghost metrics). |

---

## 4. Why the Existing Rehearsal Ghost Metric Ranked Arms Wrong — and How to Fix It

### 4.1 Why Rehearsal Ranked `A (0.0358) < B (0.0363) < main (0.0365)` While Live Ranked `main (22/36) > A (20/36) > B (7/36)`

1. **Simulated perfect detector core skipped live grounding (`rehearseStructuredRemoval.ts:93-101`):** `makeStructuredRehearsalMask` passed `ink >= 0.8 * peak` directly into `overlayStrokeFootprint` — completely bypassing `sceneModelBuilder.resolveFindQuery` (SAM vs Lab chroma vs `extractSurroundContrastMarkMask`), which caused all 4 red-rim / 98%-red failures on `T4__r2`, `L-hard__r2`, and `T5__r2`.
2. **First-delivered routing skipped live competition & rollback (`rehearseStructuredRemoval.ts:177-212`):** The rehearsal picked the first solver in `['remove-mark', 'donor', 'lama', 'fill']` that returned pixels (`if (!routed) routed = method`), never calling `renderLayerSource` (`matteEdge` + `detailTransfer`), `scoreLayerCandidate`, `compete.ts`, or `compareLayerProgramVerdicts`.
3. **Synthetic planting lacked the hardest live ghost modes (`rehearseStructuredRemoval.py:46-69`):**
   - No **emboss / engraved bevel highlight** (`L-easy` `'234'`),
   - No **closely spaced multi-line shadowed text** (`T3` `"Custom Colors Available"` where inter-letter gaps break `+5/+9` shadow probes),
   - No **diagonal multi-surface translucent text crossing dark product + white margin** (`T4`/`T5`/`L-hard`),
   - No **JPEG Q85 4:2:0 re-encoding** (real photos have 2–3 px chroma bleed beyond stroke edges; clean PNG composites have 0 px),
   - No **working-to-native Keep upscaling** on the 16 MP `native` photos (so `preserve-hf` ghost re-injection was never tested).
4. **Signed ghost metric & unweighted global mean masked regressions (`rehearseStructuredRemoval.py:127-142, 198-206`):** `ghost_edge_residual` took `abs(sum(template_edges * residual_edges)) / energy` (a signed sum where thin bipolar rims/bevels partially cancel), and averaging across all 36 cases let B's `uniform` + `wide` drops (`0.0195 → 0.0022`) hide B's `shadow` regression (`0.0796 → 0.0939`, coverage `96.6% → 88.3%`).

### 4.2 Exact Changes to `scripts/engine-eval/rehearseStructuredRemoval.{py,ts}`

1. **Planted Corpus Additions (`rehearseStructuredRemoval.py`, 36 → 52 cases, all on dev photos only, `dev_path` enforced):**
   - **`tight-shadow-stack` (6 cases):** 3-line stacked italic translucent text (`"Custom\nColors\nAvailable"`-style spacing, inter-letter gap `3–8 px`, strong dark drop shadow at `offset=(6..10, -8..8)`, `sigma=2.0`, `opacity=0.65`) over multi-door mailboxes/lockers, **re-encoded via JPEG Q85 (4:2:0 subsampling)** after planting.
   - **`emboss-bevel` (6 cases):** Neutral dark-core engraved/embossed numerals & lettering with a `2–4 px` bright bevel highlight on one side and `2–4 px` dark bevel shadow on the opposite side over brushed metal and painted doors (testing `L-easy`-class neutral bevels!).
   - **`diagonal-multi-surface` (4 cases):** Large diagonal translucent coloured text spanning dark/metallic product doors, interior cavities, small white labels/rivets, AND pure-white studio margin, re-encoded via JPEG Q85 4:2:0.
   - Also apply JPEG Q85 4:2:0 round-trip to existing `shadow` and `wide` groups so chroma subsampling bleed matches real product listings.
2. **Live-Fidelity Execution Path (`rehearseStructuredRemoval.ts`):**
   - Replace `makeStructuredRehearsalMask` with **real grounding simulation**:
     - Coloured groups (`shadow`, `tight-shadow-stack`, `uniform`, `wide`, `diagonal-multi-surface`): run through `resolveFindQuery` (`find` with colour noun) AND on half the cases inject a simulated **eroded SAM mask** (`erode(ink > 128, 2)`) to verify that our chroma-union + residual-growth loop recovers 100% of missed rims!
     - Neutral/engraved group (`emboss-bevel`): run through `mark-stroke` (`extractSurroundContrastMarkMask` → `buildFullMarkFootprint`).
     - Opaque groups (`badge`, `periodic`): run through `mark-stroke` / badge mask path.
   - Replace first-delivered routing with **real `runLayerCompetition` (`compete.ts`)** (with `scoreLayerCandidate` + `measureMarkGhostCorrelation` + closed-loop `refineRemovalMaskAndRedo` + `renderLayerSource`), using the `$0` measured winner (no judge/critic API call).
   - On the 4 **`native` (12–16 MP) cases**: run competition on a `1024 px` working downscale and then composite onto the **native 16 MP crop** via `compositeDetailTransferPatch` (verifying `detail` exclusion at native Keep scale!).
3. **Predictive Ghost Metrics (`rehearseStructuredRemoval.py`):**
   - Keep `maskedRgbMae`, `ciede2000`, `edgeMagnitudeMae`, `outsideMaxDelta`, `coverage`.
   - Add:
     - **`unsignedGhostOutlineRatio`:** `mean(|∇(recovered - reference) · n_truth|) / mean(|∇(marked - reference) · n_truth|)` over `band` (does NOT cancel on thin rims or bipolar emboss!).
     - **`shadowCoverage` & `rimCoverage`:** fraction of planted shadow pixels (`truth > 4 & ink == 0`) and rim pixels (`dilate(ink > 4, 2) ^ erode(ink > 4, 2)`) covered by the final effective mask.
     - **`refFreeGhostScore`:** output of `measureMarkGhostCorrelation` (verifying that the production reference-free verifier tracks ground-truth `unsignedGhostOutlineRatio` with Spearman `ρ >= 0.80`!).
     - **`worstGroupGhost` & `p95Ghost`:** report per-group mean AND p95, and **fail rehearsal if ANY single group regresses** (no averaging away `shadow` / `tight-shadow-stack` / `emboss-bevel` regressions!).
4. **Retrospective Calibration Gate (Mandatory Step 0 for Codex):**
   - Run the upgraded rehearsal on saved revisions `main` (`8aa2f0452`), pre-A `main` (`9e5244239`), and Arm B (`8e5e143d1` / `code-B`) **before** testing Plan 4 changes.
   - **Pass condition for the rehearsal harness itself:** upgraded rehearsal MUST rank `main / A` strictly better than `B` on `tight-shadow-stack`, `emboss-bevel`, and `worstGroupGhost` (reproducing live `main/A >> B`). Only then use it to gate Plan 4!

---

## 5. Tests & Offline Verification Plan

Run through the shared slot limiter (`~/.gimpshop-tools/scheduler/slot run --class test -- npx vitest run …`):

1. **Unit tests (TypeScript — fast, deterministic, `$0`):**
   - `src/lib/automation/generalImage/overlayStrokeFootprint.test.ts`:
     - Closely spaced multi-line text (`4 px` gap) with `(dy=+8, dx=-8)` drop shadow: `buildFullMarkFootprint` achieves `shadowCoverage >= 95%` (fails on Arm B's `+5/+9` probe!).
     - Engraved/beveled neutral lettering (`±3 px` bright/dark bevel): `buildFullMarkFootprint` captures bevel halo (`>= 95%` coverage).
     - Coloured stroke with 4:2:0 chroma bleed: `0` uncovered coloured rim pixels (`chromaRimRetention === 0`).
   - `src/lib/automation/generalImage/measuredVerification.test.ts`:
     - `measureMarkGhostCorrelation` cleanly separates: (a) clean removal (`all 4 metrics below threshold`, `passed=true`), (b) 1–2 px thin coloured rim (`chromaRimRetention > 0.05`, `contourRidgeExcess > 0.11`, `passed=false`), (c) bleached/embossed letter outline (`contourRidgeExcess > 0.11`, `passed=false`), (d) shifted dark drop shadow (`shiftedShadowCorr > 0.055`, recovers `peakShift` within `±2 px`), (e) 98%-repainted LaMa (`severeFailure=true`, `scoreLayerCandidate.passedHardChecks=false`), and (f) clean flat aluminum with sensor noise (`passed=true`, no divide-by-near-zero false alarm!).
   - `src/lib/automation/generalImage/detailTransfer.test.ts`:
     - 4× working-to-native Keep composite with `detail: 'preserve-hf'` and `excludeDetailMask`: proves `tau === 0` inside `dilate(excludeDetailMask, 4)` (0 HF ghost re-injection) while preserving native HF outside the exclusion mask.
   - `src/lib/automation/generalImage/sources/compete.test.ts`:
     - Closed-loop `refineRemovalMaskAndRedo`: starts with an undersized mask leaving a red rim / shifted shadow → Pass 1 trips `measureMarkGhostCorrelation` → grows mask strictly along `residualMask` / `peakShift` (respecting `protect` and `userPermissionMask` byte-for-byte!) → Pass 2 passes clean; stops at `≤ 2` passes.
     - Removal layers never propose `detail: 'preserve-hf'`.
   - `src/lib/automation/generalImage/sceneModel.test.ts`:
     - `resolveFindQuery` with coloured overlay noun + tight SAM mock unions overlapping Lab chroma strokes and grows via `buildFullMarkFootprint` (`0` missed rims).
   - `src/lib/automation/generalImage/reviewContract.test.ts` & `src/automationRuntime/generalImage/layerProgramFlow.test.ts`:
     - Repair rollback guard rejects a LaMa candidate with `severeFailure` / worse `ghostScore` even when it has fewer `gating` doubts than `bestExecution` (direct regression test for `T4__r2` A and `T5__r2` B!).
     - `rankCropsWithOptions` emits a 1:1 crop over `delta === 0` unmasked shadow/rim residuals in the outer `12 px` band.
2. **Python unit tests (`python3 -m unittest scripts/generalImageWorker/test_measured_mark_removal.py`):**
   - Uniform-panel translucent unmix accepts `hasOpacityAnchor == 1 && residualChromaP95 <= 10 && |Δluma| <= 14` and rejects opaque stickers.
   - Rivet-safe `corroborate_stroke_edges`: strips a letter-shaped rim ghost (`edge_range5 > 26`) while **preserving** a compact 2D dark/specular rivet inside `stroke_rim` (direct regression test for Arm B's `T5__r1` / `L-hard` rivet erasure!).
3. **Policy & contract suites (mandatory whenever `src/automationRuntime/generalImage` or `scripts/generalImageWorker` is touched):**
   - `npm run typecheck`
   - Full `src/automationRuntime/generalImage` and `scripts/generalImageWorker` Vitest folders (via slot limiter), plus `scripts/engine-eval/test_rehearse_structured_removal.py`.
   - Byte-for-byte catalogue parity check (must stay `0` diffs).
4. **Offline Rehearsal Targets (`rehearseStructuredRemoval.ts`, 52 cases, `$0`):**
   - `outsideMaxDelta === 0` on **52/52** cases (100% exterior & alpha parity, including 16 MP Keep).
   - `tight-shadow-stack`: `shadowCoverage >= 95%`, `unsignedGhostOutlineRatio <= 0.12` (vs `> 0.35` on `main` / `B`).
   - `emboss-bevel`: `unsignedGhostOutlineRatio <= 0.10`, `refFreeGhostScore` pass rate `>= 5/6`.
   - `diagonal-multi-surface` (including eroded-SAM cases): `rimCoverage === 100%`, `chromaRimRetention <= 0.03`.
   - **Zero group regressions** on `shadow`, `uniform`, `wide`, `badge`, `periodic`, `native` vs `main` (`8aa2f0452`).
   - Spearman correlation between `refFreeGhostScore` and ground-truth `unsignedGhostOutlineRatio` `>= 0.80`.

---

## 6. Minimal-Cost, Statistically Powered Live Proof (Separating Real Gain from `13/18` vs `7/18` Noise)

### 6.1 Variance Analysis from `p3split`

On the 5-task mailbox panel (`18` checks/repeat), identical code (`Arm A`) swung from **`13/18` (`72.2%`) to `7/18` (`38.9%`)** — a `33.3 pp` swing driven by stochastic grounding + rollback inversion on `T4` (`3/4 → 0/4`), `L-hard` (`3/3 → 1/3`), and `T5` (`4/4 → 3/4`).
- Empirical per-task-repeat SD across those high-variance removal tasks is `σ_w ≈ 0.30` rubric points.
- With only `N = 5` tasks × `R = 2` repeats (`10` trials/arm), the paired standard error of `candidate − main` is `SE ≈ √2 · (0.30 / √2) / √5 = 0.134`, giving an 80%-power detectable difference (`2.4865 · SE` at two-sided `α = 0.10`) of **`+0.33` rubric points** — far too noisy to separate a real `+0.15` to `+0.25` gain from chance.

### 6.2 Two-Stage Paired Proof Design (`$0.00` Paid Image API Spend)

All Plan 4 improvements are **100% on-device** (`paidImageCalls: 0`, `imageServicesAllowed: false`, judged by subscription agy Gemini Neon — identical `$0` image-API protocol to `p3split`). To maximize statistical power per wall-minute and prevent overfitting to the 5 mailbox tasks, expand the dev removal cohort to **`N = 12` distinct dev source photos** (`39` rubric checks per repeat):
- **5 dev mailbox/text tasks (18 checks):** `T3-mailbox-text-02`, `T4-mailbox-text-04`, `T5-mailbox-text-39`, `L-mailbox-easy`, `L-mailbox-hard`
- **3 dev badge tasks (9 checks, regression guard):** `T6-badge-55`, `T7-badge-57`, `T8-badge-65`
- **4 dev mark-removal tasks from `devMarkRemovalCases.json` (12 checks, textured/seamed/translucent generalization):** `R01-grey-grille-price-tag`, `R03-blue-door-joins-stock-label`, `R04-wood-door-seam-price-tag`, `R12-see-through-inventory-caption`

| Stage | Scope | Trials / Arm | Paid Image Cost | Est. Wall Time (4 workers) | Paired SE / 80%-Power Detectable Diff | Gate / Stop Rule |
|---|---|---:|---:|---:|---|---|
| **Stage 0 (Offline Rehearsal)** | 52 synthetic dev cases (incl. 16 MP Keep + eroded SAM) | 52 (offline) | `$0.00` | ~3 min | Deterministic | Must beat `main` (`8aa2f0452`) with **0** group regressions, `0` exterior violations, and retrospective `main/A >> B` confirmed. Otherwise stop and fix before any live call. |
| **Stage 1 (Paired Dev Screen)** | 12 dev removal photos × **2 repeats** (paired vs `main` `8aa2f0452`) | 24 (78 checks) | `$0.00` | ~18–22 min | `SE ≈ 0.085`, `DD ≈ 0.21` | **Futility stop** if paired rubric gain `< +0.04` OR `Ready` count `< main` OR any badge task (`T6/T7/T8`) drops `> 1` check vs `main`. (Kills an Arm-B-like regression after 24 trials instead of running Stage 2.) |
| **Stage 2 (Paired Confirmation)** | Add **+2 repeats** on the same 12 dev photos → total **4 repeats** paired vs `main` (`8aa2f0452`) | +24 → **48 total** (156 checks) | `$0.00` | ~18–22 min | **`SE ≈ 0.055–0.060`**, **`DD ≈ 0.14–0.15`** *(and lower if grounding determinism cuts `σ_w` from `0.30` to `~0.15`, yielding `DD ≈ 0.08`!)* | **Promote to held-out qualification** only if ALL acceptance targets below pass. |
| **Stage 3 (Browser 1:1 Inspection)** | 1440×900 Chromium 1:1 inspection (`T3/T4/T5/L-easy/L-hard` + 2 `16 MP` native Keep/Undo checks) | 7 visual checks | `$0.00` | ~2 min | Direct pixel inspection | Visually confirm 0 embossed letter reliefs, 0 dark unmasked shadows, 0 coloured rims, intact rivets/seams, and exact Keep/Undo at 16 MP. |
| **Stage 4 (Fresh Held-Out Qualification)** | Standard operator-run sequential score / fresh held-out cohort (`docs/engine-loop/ledger.md`) | Operator-run | Per ledger cap | Per ledger | Photo-cluster 90% CI `> 0` on fresh held-out | Required before permanent acceptance (per `AGENTS.md` / `lessons.md`: dev-only gains count as unproven). |

### 6.3 Concrete Stage 2 Acceptance Targets (vs Protocol-Matched `main` `8aa2f0452`)

1. **Primary paired score:** Candidate minus `main` (`8aa2f0452`) 90% photo-cluster bootstrap lower bound **`> 0`** across the `12` distinct dev removal photos (`48` paired trials, `156` checks/arm, `$0.00` paid image calls).
2. **Delivery & Ready rate:** `48/48` delivered (`0` crashes / `0` unsupported) and `Ready` count strictly `> main` (target `>= 75%` Ready on the 5 mailbox tasks vs `60%` on `main`).
3. **Ghost & variance elimination (the mechanism proof):**
   - `T3-mailbox-text-02`: mean judge checks **`>= 2/4`** across 4 repeats (up from `0/4` on `main`), with `0` embossed relief / dark `"Colors"` smudge failures.
   - `T4-mailbox-text-04`, `T5-mailbox-text-39`, `L-mailbox-hard`: **`0/12`** catastrophic grounding-miss / 98%-red LaMa trials (eliminating the `0/4` and `1/3` cliff that caused the `13/18 → 7/18` swing!).
   - `L-mailbox-easy`: `4/4` Ready (`12/12` checks) in median **`<= 3` critic/repair turns** (down from `6–9` turns on `main`).
   - `T6/T7/T8` badges: **`0` regression** vs `main` (`>= main` total passes).
   - `R01/R03/R04/R12` textured/seamed/translucent fixtures: **`>= main`** on every task, confirming generalization beyond mailbox text.
4. **Invariants:** `0` outside-matte pixel violations, `0` catalogue parity diffs, `<= 15%` median delivered latency overhead vs `main` (expected **faster** overall because `L-easy` and ghost-retry loops avoid wasted 6-turn critic ping-pong).
