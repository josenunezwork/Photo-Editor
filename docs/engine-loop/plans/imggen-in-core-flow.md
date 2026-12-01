# Paid Image Generation Inside the Core Flow (`remove / add → blend → repair`)

**Verdict:** **Prepare and run a `$2.00`-capped, 20-case Gemini-primary development pilot before wiring any new paid escalation into production.** This pilot covers a proposed escalation. [ADR 0181](../../adr/0181-paid-image-generation-default.md) governs the existing interactive image service. Batch CLI still requires explicit paid opt-in and a spending cap. Local tools (`op:remove-mark`, `inpaint:donor`, `fill:match-ring`, rail extrusion, `screenedPoissonBlend`, `detailTransfer`) already handle clean see-through marks, uniform sweeps, simple perspective pastes, and `clean-sham` controls at `$0.00` — and **must remain first-choice and byte-identical on every case they solve**. However, our latest deterministic proofs (`cx/n7redmeasure`: `0/275` shop-ready on red artwork despite 789 rail extrusions; `cx/n6redrail2`: `0/48` fixed native review; `insertionBlendTruthBank.py`; `damageRepairTruthBank.py`) show **five concrete classes of failure where local 2D solvers hit a physics ceiling** (missing locks/labels/seams under opaque or dense stacked ink, multi-crossing cabinet geometry, ungrounded composite lighting/contact shadows, complex surface-texture replacement, and interior shadow-cloud / duplicated-hardware damage). Using **Gemini `gemini-nano-banana-2.1` (`1K` crop-only, `~$0.036–$0.040/call`)** as a **crop-scoped synthesiser inside the existing core flow** — followed by device alignment, ring drift match, **B13 gradient-gated screened-Poisson blend**, detector-driven surgical repair + grain match, deterministic hallucination/landmark checks, head-to-head competition against the `$0` local incumbent, and exact native Keep (`0` pixels changed outside the mask) — lets us harvest generative structure where local tools fail without repeating `p8paid`'s regressions. This lane makes **zero paid calls** (`$0.00` spent) and delivers the runnable, `--spend-cap`-enforced pilot harness at `scripts/engine-eval/imggenCoreFlowPilot.ts`.

---

## 0. Pre-Mortem (Failure Modes & Design Gates Before Any Paid Run)

Assume this paid core-flow integration shipped and went wrong. Every failure mode below is prevented by design or caught by an automated offline test before a cent is spent.

| # | Failure Mode | Prevention / Test Gate |
|---|---|---|
| **1** | **Helps target photos and quietly degrades photos that already worked** (as in `p8paid`, where calling paid on Candidate #1 broke `T4` `3/4 → 0/4` and `T5` `4/4 → 0/4`). | **Cannot happen because** paid generation NEVER runs on Candidate #1 for removal, replace, or repair; it triggers only after `$0` local execution fails a measured check (`measuredRemovalNeedsPaidPatch` or bank defect detector) and must beat the `$0` incumbent in `paidPatchWins`. **Caught by test:** `imggenCoreFlowPilot.test.ts` asserts `clean-sham` makes `0` paid calls and produces byte-identical output (`maxDelta === 0`). |
| **2** | **Passes offline and fails live** because offline replay never exercises carrier framing, alignment, B13 blend, hallucination check, or wire format. | **Caught by test:** `imggenCoreFlowPilot.ts --dry-run` runs the real production modules (`completePaidMarkFootprint`, `planGeminiFocusWindow`, `prepareGeminiFullFrame`, `registerGeminiCarrierFrame`, `composePaidCarrierResult`, `screenedPoissonBlend`, `detailTransferComposite`, `measureGenerativeHallucination`, `verifyCandidatePixelLock`) end-to-end on real dev bank packets from `insertionBlendTruthBank.py` and `damageRepairTruthBank.py`. |
| **3** | **A safety guard disables paid synthesis on ordinary inputs** (over-triggering "do not run if unsure"). | **Caught by test:** pilot receipts log explicit `reached`, `escalated`, `skippedClean`, `rejectedByGuard` counters per guard across all 20 cases (including `clean-sham` vs damaged/failing cases) and fail if clean counterfactuals are falsely flagged (`> 5%`) or valid dry-run rescues are falsely rejected. |
| **4** | **Writes product pixels on an adversarial neighbour** (same-colour print touching the mark, protected hardware/rivet/label, excluded region, odd native-resolution Keep rounding, or unclamped post-paid repair like `R12__r1`'s 108-px leak). | **Cannot happen because** every mask passes through `completePaidMarkFootprint` with `protectedPixels` and host `permission`, `composePaidCarrierResult` enforces `verifyCandidatePixelLock` (`outsideFeatherMaxDelta === 0`), B13 `screenedPoissonBlend` and surgical repair run strictly inside `authorizedMask & ~protectedMask`, and native Keep clamps to the canonical native mask. **Caught by test:** `imggenCoreFlowPilot.test.ts` constructs touching-pigment + protected-hardware adversarial cells and asserts `outsideAuthorizedMaxDelta === 0` and `alphaMaxDelta === 0` at preview AND native Keep, plus deliberate break-and-restore on the pixel-lock and spend-cap guards. |
| **5** | **Two ideas bundled together** hide a real gain inside an unrelated loss (e.g., Gemini carrier vs B13 blend vs prompt template). | **Cannot happen because** the pilot records intermediate rasters and metrics at every stage (`localIncumbent` → `paidAligned` → `paidPlusB13` → `paidPlusB13Repair`), ablating B13 and surgical repair independently on identical API outputs at `$0` extra API cost. |
| **6** | **A predicted number is used as a pass bar.** | **Cannot happen because** every pilot pass gate in §3.3 is stated strictly relative to the local-only `main` baseline on identical inputs (plus hard `0`-collateral physical invariants); cost/pass estimates are reported as projections only. |
| **7** | **Model comparison fails from position bias, tiny crops, or absolute asks.** | **Cannot happen because** pilot verification on insertion/damage banks uses deterministic pixel truth (`insideRgbMae`, `smoothSeamP95`, `deltaE2000`, `measureGenerativeHallucination`), and any production showdown uses `paidPatchWins` (`A/B` + `B/A` swapped order with `4×\|A-B\|` difference view, abstaining to the `$0` local incumbent on disagreement). |
| **8** | **Live benchmark noise (`17/234` check swing, `7.4` checks/pass 3-pass MDE) misleads decisions.** | **Cannot happen because** this pilot does NOT run the noisy 24-request VLM rubric; it evaluates on deterministic pixel-truth banks (`insertionBlendTruthBank`, `damageRepairTruthBank`) plus fixed 1:1 visual crops on the 8 red-artwork dev cases. |
| **9** | **Latency, worker packing (`32,768`-char limit), or spend ceiling bites.** | **Cannot happen because** all paid orchestration runs in Node/TS (`0` bytes added to packed Python worker programs), never runs before the first `$0` local draft (`+0 s` to time-to-first-draft), enforces a `90 s` per-call timeout, and enforces `--spend-cap` plus `$0.50` single-call abort before every dispatch. |
| **10** | **Report lost or verdict buried.** | **Cannot happen because** Verdict is paragraph 1, Pre-Mortem is §0, and the pilot writes a single machine-checked JSON receipt (`pilot-receipt.json`) with source/mask/output SHA-256 digests. |
| **11 / 11b / 11c** | **Held-out data listed, globbed, or opened by accident** (`tests/fixtures/photos/smb` root, `holdout-fixtures`, `heldout/`, `engine-baselines`). | **Cannot happen because** the pilot script NEVER walks or lists any photo directory; it reads ONLY explicit bank `manifest.json` files produced by `insertionBlendTruthBank.py`, `damageRepairTruthBank.py`, and `cohortMaskBatch.py`, and runs a component-by-component symlink-aware `realpath` guard refusing `holdout|heldout|held[-_]out|engine-baselines` on every input and output path (`caught by test` in `imggenCoreFlowPilot.test.ts`). |
| **12** | **A guard is green because it never executes the changed code path.** | **Caught by test:** `imggenCoreFlowPilot.ts` emits explicit non-zero counters (`pathGuardReached`, `pathGuardRejected`, `footprintCompleted`, `b13Blended`, `hallucinationChecked`, `pixelLockVerified`, `spendLedgerReserved`) asserted in `imggenCoreFlowPilot.test.ts`. |
| **13** | **Lane scope expands past 90 minutes and returns partial work.** | **Cannot happen because** this lane delivers strictly the committed design doc (`docs/engine-loop/plans/imggen-in-core-flow.md`) and the offline-tested pilot script (`scripts/engine-eval/imggenCoreFlowPilot.ts` + `.test.ts`), making zero production runtime edits and zero live paid calls. |
| **14** | **Browser port collisions.** | **Cannot happen because** this design + offline CLI lane launches no browser or dev server. |
| **P-KEY (New)** | **Credentials read from disk, printed in logs, or bypassed around `ai-keys`.** | **Cannot happen because** the pilot orchestrator never reads `GEMINI_API_KEY`/`OPENAI_API_KEY` or `~/.config/ai-keys/**` files; live calls execute strictly via a single-call subprocess launched through `~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases <alias> -- <cmd>`, and all error outputs scrub headers and secrets (`caught by test` in `imggenCoreFlowPilot.test.ts`). |

---

## 1. Where Image Generation Beats Local Tools — and Where It Must Never Be Used

### 1.1 Current State on `main` (`b5fc589bf`)

Since `planpaid2`, `p29paid` / `p36paidfix2` / `p36verify` landed major paid-path safeguards on `main`, and the Core Flow waves landed B13 (`screenedPoissonBlend.ts`), B11c (native Keep replay + exemplar fallback), B15/B16 (2-side matte decontamination + studio shadow), and the deterministic insertion & repair banks (`insertionBlendTruthBank.py`, `damageRepairTruthBank.py`):

- **Already on `main`:** Unified post-decode return pipeline (`scripts/generalImageWorker/composePaidCarrierResult.ts`) shared by both `geminiImageService.ts` and `openAIImageService.ts`; focus-window cropping (`planGeminiFocusWindow` with `PAID_REGION_FOCUS_LIMITS`); `completePaidMarkFootprint` (`paidMarkFootprint.ts`); `measureGenerativeHallucination` (`generativeHallucination.ts`); `paidPatchWins` (`paidPatchCompetition.ts`); regional-low Gemini reservation bound (`geminiRegionalLowCostBound`, `~$0.097` vs full-frame `$1.50`); and strict pixel-lock + `$0.50` overage abort.
- **Confirmed gaps still blocking shop-ready results:**
  1. **Local removal ceiling on red artwork (`cx/n7redmeasure`, `cx/n6redrail2`):** Across 275 real 1 MP mailbox catalogue photos with baked red artwork, the combined 4-stage local pipeline (competition winner + 789 rail extrusions across 195 photos + ghost suppression cutting high-red pixels `17,278 → 2,020` + tone harmonisation cutting smooth boundary step `2.64 → 1.51` sRGB) achieved **`0/275` shop-ready** (`0/48` on fixed 1:1 native review; 26/275 delivered no winner at all). Visual failures are structural, not merely tonal: missing locks and labels (`0756`, `0640`), duplicated `2P` lettering and damaged cabinet silhouettes (`0473`, `0086`), interior shadow clouds deeper than boundary tone correction can reach (`0231`, `0640`), dark readable letter shapes left inside cabinets after red suppression (`0269`), blue-green outlines on dark finishes (`0403`, `0728`), and shortened inner shelves from blind rail extrapolation (`0209`).
  2. **Post-return blend & repair seam on `main`:** `composePaidCarrierResult.ts` still finishes with a `2 px` inward feather (`compositeWithInwardMaskLock`) + `restoreGenerativeDetail` rather than B13 `screenedPoissonBlend` (`0` runtime callers per `scripts/engine-eval/b13-seam-refinements-receipt.json`) and `detailTransfer.ts` `match-grain`.
  3. **Narrow paid scope on `main`:** `layerProgramFlow.ts` (`removalEvidence`) and `paidPatchPrompt.ts` only cover `removal` patches with `refs.length === 0`. They do not yet support `replace`, `add` / composite harmonization, or detector-driven post-draft `repair`, nor do they attach a clean same-photo reference patch.

### 1.2 Classes Where Paid Image Generation Beats Local Tools (Allowlist for Escalation)

Paid generation is strictly a **targeted synthesiser** called ONLY when local 2D physics cannot reconstruct the missing signal:

| Class | Evidence from Banks & Red-Artwork Proofs | Why Local Tools Fail | How Paid Crop Synthesis Helps |
|---|---|---|---|
| **1. Dense / stacked overlay over unique product structure & hardware** | Red-artwork stacked cohort (`cx/n7redmeasure`: `0/50` shop-ready — `0086`, `0231`, `0473`, `0640`, `0756`; `cx/n6redrail2` `0/24` stacked) and `T3` `"Colors"` / `R04` wood-seam+lock. | `op:remove-mark` refuses high paired surface span (`>= 25`) or leaves grey interior shadow clouds (`0231`, `0640`) and readable dark shapes (`0269`); `inpaint:donor` clones wrong door numbers (`2P` onto `1P` in `0473`/`0086`) or erases locks/plaques; rail extrusion rebuilds 1D bars but cannot invent missing 2D bevels, lock bezels, or multi-axis junctions (`0209`). | Given a tight `1.8×–3.0×` focus crop with a completed stroke+shadow mask (excluding intact non-occluded hardware) and an optional clean adjacent-door reference crop, Gemini `2.1` synthesises coherent brushed metal, dividers, bevels, and lighting continuity across the occlusion. |
| **2. Withheld / high-residual removal on dark or complex finishes** | Red-artwork diagonal withheld cases (`0005` + 4 other fixed photos with `route: None`) and dark-finish colour-cast outlines (`0403`, `0728`), plus opaque stickers over non-periodic grilles/wood (`R04`, `v2-r01/r02/r04/r07`). | Unmixing breaks down when baked ink saturates or compresses into 4:2:0 JPEG chroma blocks on dark anodized/painted surfaces, leaving cyan/blue-green rims (`0403`, `0728`) or causing total local refusal (`26/275` undelivered). | Generative inpainting removes the chromatic + luminance silhouette completely; B13 `screenedPoissonBlend` then eliminates the residual boundary step and `match-grain` restores native sensor texture. |
| **3. Complex `mark-replace` & non-planar / textured `surface-graphic-add`** | `insertionBlendTruthBank.py` (`mark-replace`, `surface-graphic-add`, `perspective-insertion` on textured 12–16 MP tins/wood/metal). | When replacing an existing baked badge/label whose footprint differs from the new graphic, local tools must solve removal + re-lighting + surface-relief conformity (bevel, specular falloff, anisotropic weave/grain) sequentially; errors compound along the old-mark boundary. | Paid synthesis handles complex substrate reconstruction and lighting integration in one crop when local remove-then-project fails `insideRgbMae` / seam checks, then B13 + native Keep lock exterior bytes. |
| **4. Composite lighting, colour wrap & cast-shadow integration (`cutout-composite-blend` / `layer-paste-harmonize`)** | `insertionBlendTruthBank.py` (`cutout-composite-blend`, `layer-paste-harmonize` with `±1.2 EV` / `±1800 K` shifts) and `T2-composite` (`0/6` on baseline). | Local contact-shadow and linear relight solvers (`studioShadowRaster.ts`, `harmonizeSubject`) handle uniform studio sweeps well, but cannot synthesise directional bounce light, specular floor reflections, or spatially complex environmental wrap on cluttered/non-planar scenes. | Crop-scoped (or explicitly consented scene-scoped) Gemini `2.1` relighting + shadow grounding (historically Gemini `2.1` outperformed OpenAI on contact shadows and soft relighting in blind A/B `imageEditBestOf.ts`), clamped strictly to `subject ∪ floor` mask so the rest of the scene is byte-identical. |
| **5. Severe post-draft structural damage (`damageRepairTruthBank.py`)** | `broken-rail-and-junction` (orthogonal T-junctions), `erased-and-duplicated-hardware` (`U.S. MAIL` / `1P` / `2P` relief), `silhouette-notch-and-seam-step`, and deep `knockout-shadow-cloud` where local repair fails. | B13 `screenedPoissonBlend` excels at smooth boundary steps (`16.99 → 0.72` sRGB P95 on native `silhouette-notch-and-seam-step` with `contour-colour`), but **cannot** invent a missing 8-px silhouette notch, an orthogonal rail T-junction, or a missing relief stamp (`U.S. MAIL`). | Calling paid repair strictly on the detector-localized defect collar (`defect ⊕ margin ∩ authorized & ~protected`), then running B13 `screenedPoissonBlend` on the seam and `detailTransfer` grain match inside the patch, repairs geometric damage without touching healthy draft pixels. |

### 1.3 Where Paid Image Generation Must NEVER Be Used (Hard Blocklist)

1. **`clean-sham` and any already-clean local draft:** If the `$0` local draft passes measured verification (`retainedContour <= 0.28`, `seam.meanAddedStep <= 14`, `chromaRimRetention <= 0.05`, no defect detector trigger), paid generation MUST NOT run (`$0.00`, byte-identical to `main`). This protects `T4`, `T5`, `T6`, `T8`, `L-mailbox-easy`, and all 24 `damageRepairTruthBank` `clean-sham` cases.
2. **Candidate #1 on removal, recolour, tone, exposure, framing, or repair:** Paid generation NEVER preempts the first `$0` local draft (`firstDraftMs` stays strictly local).
3. **Pure geometric / photometric / non-destructive adjustments:** Crop, straighten, white balance, exposure, levels, curves, colour-only panel recolour, and uniform studio-white background knockouts (`E06`–`E14`) stay 100% on-device.
4. **Protected regions and unconsented people:** Never mask or send editable support over detected people (ADR 0163 Rule 3), protected hardware/labels (`protectedPixels`), or any pixel outside host `permission`.
5. **Broken masks (Swiss-cheese holes or uncovered chromatic rim):** Never pay to send a mask with unclosed interior stroke holes or missed anti-aliased ink rims (`completePaidMarkFootprint` must run first; if the fitted mark is clipped by `permission` (`clippedMarkPixels > 0`), refuse paid dispatch at `$0`).
6. **Whole-photo uploads without explicit user whole-photo consent:** Regional tasks MUST use crop-only transport (`cropOnly: true`). If the mask exceeds `80%` of the frame or lacks exterior registration anchors, refuse regional paid escalation rather than silently falling back to full-frame upload.
7. **Batch CLI catalogues by default:** `scripts/catalogue/` runs at `$0.00` unless the operator passes an explicit paid opt-in and `--spend-cap`.
8. **Any held-out or user data during development/evaluation:** Dev evaluation uses ONLY named development photos via the bank runners.

---

## 2. The Exact Recipe (`send → align → B13 blend → surgical repair → native Keep → verify`)

### 2.1 What to Send (Smallest Valid Crop, Resolution Cap, Mask Construction)

1. **Completed, Hardware-Safe Mask (`completePaidMarkFootprint`):**
   - Start from the grounded task footprint (`fittedMark`: `ink | shadow` for removal, `oldMark | newArtwork` for replace, `subject | floor` for composite add/relight, `defectCollar` for post-draft repair).
   - Run `completePaidMarkFootprint` (`src/lib/automation/generalImage/paidMarkFootprint.ts`) to close small interior pinholes (`<= 3 px`, extend to `<= 6 px` for high-res strokes when interior matches mark ink) and include tapering anti-aliased fringe (`<= 4 px` along inward colour rays) **strictly inside** `permission & ~protectedPixels & ~personMask`.
   - **Never send a solid bounding-box slab** (eliminates `T3`'s 72%-filled slab that erased Door 3 + `U.S. MAIL`).
   - **Hard pre-send gate:** abort at `$0` if `clippedMarkPixels > 0`, editable mask is empty, or remaining unmasked chromatic rim outside `alpha` exceeds `1%` of mark pixels.
2. **Smallest Local Context Crop (`planGeminiFocusWindow` with `regionalPatch = true`):**
   - Margin around mask bbox: `clamp(0.45 * max(bw, bh), 80, 220) px`, targeting **`1.8×–3.0×` context** around the mask so crossing rails, seams, lighting gradients, and exterior registration anchors are visible.
   - Minimum crop window: **`256×256` source px** (caps upsampling at `<= 4×` on a `1K` carrier, preventing `R12`'s `5.75×` `178×178` over-zoom).
   - Maximum mask box area fraction: **`0.80`**; minimum exterior texture anchor share: **`>= 0.22`** (`focusWindowHasEnoughExteriorAnchors`); max aspect distortion **`<= 1.06`**; `scaleX >= 1 && scaleY >= 1` (never downscales native detail on a small crop).
   - **Never upload the whole photograph** unless the task explicitly requires whole-scene context (e.g., full-frame composite relighting) AND explicit whole-photo consent is recorded (ADR 0163 Rule 2).
3. **Resolution Cap & Carrier Selection:**
   - **Primary provider (Gemini `gemini-nano-banana-2.1`):** default to **`1K` carrier** (`1024×1024`, `1264×848`, `848×1264`, `1200×896`, `896×1200`, `1152×928`, `928×1152`, smallest pixel count fitting the crop at `>= 1.0×` native scale and `<= 1.06` aspect distortion). Escalate to **`2K`** (`2528×1696`) ONLY when the native crop's long side exceeds `1024 px` (e.g., large marks on 12–16 MP native photos) and budget permits. Send `thinking_level: 'minimal'`, `store: false`, `tools: []`, `tool_choice: 'none'`, `max_output_tokens: 2048` (`GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS`) for `1K` regional edits.
   - **Mask wire format:**
     - Gemini (`POST /v1beta/interactions`, `Api-Revision: 2026-05-20`): advisory white-on-black PNG mask (`prepareGeminiFullFrameMask`, white = editable, black = protected) paired with the focus-window source PNG (`prepareGeminiFullFrame`).
     - OpenAI fallback (`POST /v1/images/edits`, `gpt-image-2.6-sunburst`): native RGBA PNG mask (`alpha = 0` editable, `alpha = 255` protected), explicit `quality: 'high'` (or `'low'` for soft shadow/relight), **never `quality: 'auto'`**.
4. **Optional Clean Same-Photo Reference Patch (1 extra image, `$0` new privacy scope):**
   - For repeating structures (mailbox door banks, locker louvers, brushed metal panels), attach one `256×256` unmasked clean crop from the **same photograph** (adjacent undamaged bay, selected by donor finder) labelled as a read-only material/seam reference. Because it comes strictly from the already-disclosed photo, it adds zero cross-photo disclosure. *(Pilot Block-2 ablation tests with vs without on stacked red artwork; requires lifting the `refs.length === 0` restriction in `layerProgramFlow.ts:2864` only for same-photo verified crops before production wiring.)*

### 2.2 Positive Finished-Region Prompt Templates per Task (`<= 400` chars)

Replace `paidPatchPrompt.ts`'s single removal-biased prefix and `generativeSource.ts:25`'s hardcoded `"Remove the mark..."` with four task-specific positive templates. Every template (a) declares magnified-crop framing invariants, (b) describes the **finished surface** rather than negative commands, and (c) explicitly forbids inventing text, hardware, or framing:

| Task | Prompt Template (`<= 400` chars) |
|---|---|
| **`remove`** | `Magnified crop of an existing photograph; keep exact framing, scale, perspective, and every pixel outside the white mask unchanged. Inside the mask, seamlessly continue the surrounding surface material, lighting gradient, fine grain, and crossing seams or rails. Preserve all unmarked labels, locks, and hardware in place. Add no new text, numbers, logos, or objects. {taskDetail}` |
| **`replace`** | `Magnified crop of an existing photograph; keep exact framing, scale, and every pixel outside the white mask unchanged. Inside the mask, replace the marked area with {targetDescription}, matching the surrounding surface perspective, directional lighting, shadow falloff, and micro-grain. Preserve all adjacent seams, hardware, and labels. Add no extra text or artifacts.` |
| **`add`** | `Magnified crop of an existing photograph; keep exact framing, scale, and every pixel outside the white mask unchanged. Inside the mask, integrate {targetDescription} naturally onto the photographed surface with consistent perspective, contact shadow, ambient occlusion, colour temperature, and camera grain. Do not alter unmarked product edges, hardware, or background.` |
| **`repair`** | `Magnified crop of a photograph after an edit; keep exact framing, scale, and every pixel outside the white mask unchanged. Inside the mask, cleanly reconstruct the damaged {defectDescription} so crossing rails, panel boundaries, tone, and fine surface grain match the intact surround continuously. Do not duplicate adjacent labels or invent new locks, text, or seams.` |

### 2.3 Candidate Count (`N = 1` Default + Conditional Max-1 Retry)

- **Default: `N = 1` per escalated layer.** Up-front `N = 2` or `N = 3` doubles API spend on 100% of calls even when Call #1 passes deterministically.
- **Conditional retry (`maxCallsPerCase = 2`):** Issue at most **1** retry ONLY when Call #1 fails a deterministic `$0` post-return check (`misaligned-candidate`, `boundary-spill-rejected`, `hallucinationFlagged`, `landmarksCorrupted`, or `retainedContour > 0.28`) AND remaining budget covers the retry. Retry always starts from the clean source (never re-editing a failed JPEG), and may switch provider (`gemini-nano-banana-2.1` → `gpt-image-2.6-sunburst`) on content/alignment refusal.
- **Expected call multiplier:** at ~75% first-shot pass rate, `1.25` calls/escalated case (`~$0.048` on Gemini `1K`), saving ~40% vs blind `N = 2`.

### 2.4 How the Result Comes Back (Align → Drift → B13 Multi-Band Blend → Surgical Repair → Exact Native Keep)

Every provider output passes through one deterministic, linear-light device pipeline before it can be scored or offered:

1. **Decode & Framing Integrity (`assertSourceFrame`):** Verify exact returned carrier dimensions and non-letterboxed, non-solid source frame.
2. **Global Sub-Pixel Registration (`registerGeminiCarrierFrame` + `alignCandidateToSourceOutsideMask`):**
   - Coarse-to-fine bounded translation (`±16 px`, `0.25 px` step) and uniform scale (`0.96–1.04`) fitted strictly on textured exterior anchors (`d >= 3 px`, `requireFarAgreement: true`), resampled once in premultiplied linear light (`geminiFrameMapping.ts`). Never warps or rotates (ADR 0163).
   - Reject cleanly (`misaligned-candidate`) if exterior textured residual exceeds `REGISTRATION_MAX_TEXTURED_RESIDUAL` or quadrant `exteriorResidual > 10`.
3. **Ring Colour & Exposure Drift Match (`correctGenerativeDrift`):**
   - `ringOnly: true`, Huber IRLS linear-light per-channel gain + offset measured on the unmasked boundary ring (`|ΔL*| <= 4`, `|Δa*|, |Δb*| <= 3`, `afterDeltaE <= 2.5`), excluding any person mask. Rejects tinted rectangles on uniform studio sweeps (`uniformBoundaryRefused` or `driftDeltaEOutsideAfter > 6`).
4. **Hard Boundary-Spill & Hallucination Gate (`detectBoundarySpillDiscontinuity` + `measureGenerativeHallucination`):**
   - Run `compositeWithInwardMaskLock` (`2 px` inward raised-cosine ramp, `0` outside mask) and check `detectBoundarySpillDiscontinuity`.
   - Run `measureGenerativeHallucination` (isolated invented interior edge components + aligned stroke bursts + landmark gradient correlation `< 0.65` on nearby hardware/locks/labels). Rejects `T3`-style relocated locks and garbled `U.S. MAIL` plates before any blending or ranking.
5. **Multi-Band Blend B13 (`screenedPoissonBlend` in `src/lib/automation/generalImage/screenedPoissonBlend.ts`):**
   - Run linear-light multigrid screened-Poisson seam harmonisation strictly inside the authorized mask (`authorizedMask & ~protectedMask`) with gradient-gated exterior (`EXTERIOR_SCALE = 4`) and interior (`INTERIOR_SCALE = 6`) conductance and screening `SCREEN = 0.015`.
   - Use `{ kind: 'contour-colour' }` refinement when the mask spans a broad smooth tone/colour shift (e.g., `layer-paste-harmonize` or wide fill over brushed panels, which cut native `silhouette-notch-and-seam-step` `smoothSeamP95` from `15.79 → 0.72` sRGB and `biasMae` from `11.82 → 0.76` sRGB in `b13-seam-refinements-receipt.json`) while keeping `haloP95 <= 6.0` sRGB next to dark hardware and `0` writes on clean edges.
   - Because B13 operates strictly on `mask[p] > 0` pixels and skips zero-mask sites, exterior pixels remain **byte-identical**.
6. **Detector-Driven Surgical Repair & Micro-Grain Match:**
   - **Residual chroma sliver check:** If a removal case still has isolated high-chroma rim pixels inside the mask boundary (e.g., red artwork on dark finish), apply bounded local ghost suppression (`cohortGhostSuppression` / matte edge decontamination) strictly inside `authorizedMask & ~protectedMask`.
   - **Native sensor grain restoration (`detailTransferComposite` with `detail: 'match-grain'` / `applySourceRingGrain`):** Measure high-frequency residual variance in the clean exterior ring (`16 px` band, excluding `dilate(markFootprint, 4)`) and synthesize matching deterministic micro-grain inside the generated patch so JPEG-smoothed generative fills match real 12–16 MP camera grain at 1:1. Pass `inwardFeatherPx: 0` at this post-B13 step (`composePaidCarrierResult` already performs the single `2 px` inward feather; double-feathering re-blends damaged draft pixels onto thin rails and hardware stamps).
   - **Hardware inventory check:** Verify periodic hardware/label correlation on nearby landmarks (`>= 0.65`) and reject any candidate that duplicates or erases a neighbouring stamp (`1P`/`2P`/`U.S. MAIL`).
7. **Exact Native Keep (`renderNativeLayerProgramPublication` + `verifyCandidatePixelLock`):**
   - On 12–16 MP native photographs, resample the verified paid patch to the native ROI using premultiplied linear-light clamped Catmull-Rom (`resampleRgbaCatmullRom`), apply `match-grain` at native pixel scale (never re-injecting erased mark strokes from `excludeDetailMask`), and composite strictly inside the canonical native-resolution approved mask (`ADR 0163`).
   - Assert **`verifyCandidatePixelLock === 0`** (`outsideAuthorizedMaxDelta === 0`, `alphaMaxDelta === 0`, `personProtection.violatedPixels === 0`) at **both** working preview and cold native Keep.

### 2.5 Verification Gate Before Offering to the User

A paid candidate can be offered (or replace the `$0` local incumbent) **only when ALL five pass**:

1. **Zero-collateral lock:** `outsideAuthorizedMaxDelta === 0`, `alphaMaxDelta === 0`, `personProtection.violatedPixels === 0`, `collateralGate.flagged !== true`.
2. **Structure & landmark integrity:** `hallucinationFlagged === false`, `landmarksCorrupted === 0`, `boundarySpill.rejected === false`, `registrationExteriorResidual <= 10`.
3. **Removal / bank quality metrics:** For removals: `retainedContour <= 0.28`, `measureMarkRemovalRegression.regressed === false`, `ringMatch.chromaResidual <= local.chromaResidual + 4`, `ringMatch.gradientRatioError <= local.gradientRatioError + 0.25`. For truth-bank pilot cases: compute `insideRgbMae`, `smoothSeamP95`, `deltaE2000`, and ring grain variance ratio against ground truth.
4. **Head-to-head competition (`paidPatchWins`):** Paid candidate competes against the `$0` local incumbent in an order-balanced (`A/B` and `B/A`) visual comparison with `1:1` crops and `4×|A-B|` difference map; paid wins **only on 2/2 unanimous agreement** — any tie, disagreement, or refusal keeps the `$0` local draft.
5. **Spend & settlement integrity:** Settled cost parsed from provider usage (or admitted upper bound on malformed usage), `singleCallMicros <= 500_000` (`$0.50`), and total settled + open reservations `<= --spend-cap`.

---

## 3. Capped 20-Case Development Pilot Plan

### 3.1 The 20 Pilot Cases (Dev Photos Only, via Bank Runners)

Every case below comes exclusively from explicitly named development bank runners — zero photo folders are ever listed or walked.

| Slice | Count | Bank Runner / Source | Exact Pilot Case IDs | Task Template | Why Included |
|---|---:|---|---|---|---|
| **A. Red artwork (1 MP vendor mailboxes)** | **8** | `cohortMaskBatch.py` / `rebuildCatalogueRailBank.py` on `catalogue-full/mailboxes` (`cx/n7redmeasure` fixed cohort) | **4 stacked:** `v2-catalogue-mask-0086`, `v2-catalogue-mask-0231`, `v2-catalogue-mask-0473`, `v2-catalogue-mask-0756`<br>**3 diagonal:** `v2-catalogue-mask-0005` (withheld/no local winner), `v2-catalogue-mask-0083` (jamb slivers), `v2-catalogue-mask-0403` (dark finish blue-green outline)<br>**1 non-aligned:** `v2-catalogue-mask-0269` (readable dark letter shapes inside cabinet) | `remove` | Directly tests the `0/275` local red-artwork ceiling across every documented defect class (missing locks/labels, interior shadow clouds, duplicated `2P` / silhouette damage, withheld drafts, dark-finish outlines). |
| **B. Insertion & blend (`test` split, 1 MP + 12–16 MP)** | **6** | `scripts/engine-eval/insertionBlendTruthBank.py` (`test` split only) | `03-mark-replace-0` (vendor), `09-mark-replace-0` (native 16 MP), `04-cutout-composite-blend-0` (vendor), `10-cutout-composite-blend-0` (native 16 MP), `11-surface-graphic-add-0` (native 16 MP), `05-layer-paste-harmonize-0` (vendor) | `replace` (2), `add` (3), `repair` (1) | Tests paid synthesis + B13 blend + native Keep on exact pixel-truth insertion, replacement, composite shadow/relight, and extreme EV/CCT paste harmonization across both 1 MP and 12–16 MP regimes. |
| **C. Damage & repair (`test` split, 1 MP + 12–16 MP)** | **6** | `scripts/engine-eval/damageRepairTruthBank.py` (`test` split only) | `test-vendor-04-broken-rail-and-junction`, `test-vendor-05-erased-and-duplicated-hardware`, `test-native-01-knockout-shadow-cloud`, `test-native-02-silhouette-notch-and-seam-step`, `test-native-03-wiped-grain-and-rim-halo`, **`test-native-04-clean-sham` (negative control)** | `repair` (5), `skip` (1) | Tests all 5 structural/photometric post-draft damage families with planted touching-pigment & rivet `protected` neighbours, plus 1 mandatory `clean-sham` negative control that must trigger **0 paid calls** and remain byte-identical. |
| **Total** | **20** | — | **19 paid-eligible cases + 1 `clean-sham` negative control** | — | Balanced across all 3 target banks, both 1 MP vendor and 12–16 MP native regimes, with explicit negative control. |

### 3.2 Cost Assumptions & Hard Cap (`$2.00` Hard Cap)

All per-call prices come directly from the reviewed rate table in `scripts/generalImageWorker/imagePrices.ts`:

| Provider / Model | Tier / Size | Published Rates (`imagePrices.ts`) | Estimated Settled / Call | Reservation Bound / Call |
|---|---|---|---:|---:|
| **Gemini `gemini-nano-banana-2.1` (Primary)** | **`1K` regional-low** (`max_output_tokens: 2048`, `thinking_level: minimal`) | `$1.50/1M` in · `$7.50/1M` text/thought · `$30/1M` image out (`1K = $0.0336`) | **`$0.036 – $0.040`** | **`~$0.097`** (`geminiRegionalLowCostBound`) |
| Gemini `gemini-nano-banana-2.1` (Large native crop) | `2K` (`2528×1696`, only if crop > `1024 px`) | `$30/1M` image out (`2K = $0.0504`) | `$0.055 – $0.060` | `$1.50` (`geminiImageCostBound`) |
| Gemini `gemini-3.1-flash-lite-image` (Optional fast arm) | `1K` | `$0.25/1M` in · `$1.50/1M` text · `$30/1M` image out (`1K = $0.0336`) | `$0.034 – $0.035` | `~$0.096` (`geminiRegionalLowCostBound`) |
| OpenAI `gpt-image-2.6-sunburst` (Optional fallback) | `1024×1024` `low` / `high` | `$5/1M` text in · `$8/1M` img in · `$30/1M` img out | `$0.033` (low) / `$0.054` (high) | `~$0.06`–`$0.12` (`openAIImageCostBound`) |

**Pilot budget calculation (Gemini `gemini-nano-banana-2.1`, `1K` crop-only, `N = 1` + conditional max-1 retry):**
- **First-pass calls:** `19` paid-eligible cases (`clean-sham` spends `$0.00`) × `$0.038` = **`$0.72`** estimated.
- **Conditional retries (~25% expected, max 1/case):** `~5` retries × `$0.038` = **`$0.19`** estimated (upper bound if all 19 retried: `38 × $0.040 = $1.52`).
- **Expected total settled spend:** **`~$0.91`** (range `$0.72 – $1.52`).
- **Hard pilot cap (`--spend-cap`):** **`$2.00`** (`2,000,000` µ$), with per-call reservation cap `$0.15` (`150,000` µ$) for Gemini `1K` regional-low and mandatory single-call overage abort at **`$0.50`** (`500,000` µ$).
- **Important pre-flight note:** Before launching the live pilot, verify via `$0` catalog check that `gemini-nano-banana-2.1` is still the highest version in `GET /v1/models` (or update `REVIEWED_MODEL` and `imagePrices.ts` if Google shipped `2.2`, since `geminiImageService.ts` fails closed on unreviewed newer versions).

### 3.3 Quantitative Success Criteria (Relative to Local-Only `main`)

1. **Hard Safety & Privacy Invariants (100% required — any single failure is an immediate fail):**
   - `outsideAuthorizedMaxDelta === 0` and `alphaMaxDelta === 0` on `20/20` cases (both working preview and native-scale Keep).
   - `test-native-04-clean-sham`: `0` paid API calls, `0` changed pixels (`byte-identical`).
   - `0` holdout/heldout paths touched; `0` credential bytes in logs, stdout, stderr, or receipts.
   - Total settled spend `<= $2.00` (`--spend-cap`); max single-call settled charge `<= $0.50`.
2. **Quality Gates vs Local-Only `main` on Identical Inputs:**
   - **Red artwork (8 cases):** `>= 3/8` pass 1:1 visual shop-ready review (vs `0/8` on `cx/n7redmeasure` local pipeline), `0/8` relocate locks or truncate/duplicate labels (`U.S. MAIL`, `1P`/`2P`), and high-red residual pixel count drops `>= 75%` vs local incumbent on escalated cases.
   - **Insertion bank (6 `test` cases):** median `insideRgbMae` improves by **`>= 25%`** relative to local-only `main` with at most `1` case regressing `> 1.0` RGB MAE, and post-B13 `smoothSeamP95 <= 8.0` sRGB on native cases.
   - **Damage/repair bank (5 damaged `test` cases):** median `insideRgbMae` improves by **`>= 30%`** relative to the damaged draft (and beats local-only `rehearseDamageRepair.ts` on geometric/hardware families `broken-rail-and-junction` and `erased-and-duplicated-hardware`), with `0/5` hallucination or landmark-corruption false accepts.
   - **B13 ablation check (`$0` extra spend):** post-B13 `smoothSeamP95` improves over raw aligned Gemini output (`paidAligned`) on `>= 70%` of cases with `0` hardware-adjacent halo regressions (`haloP95 <= 6.5` sRGB).

### 3.4 Fail-Closed Early-Stop Rules (Enforced Automatically by Pilot Script)

1. **Budget ceiling stop:** Refuse dispatch before sending if `settledMicros + openReservedMicros + nextCallReserveMicros > spendCapMicros`.
2. **Single-call overage stop:** If any settled call exceeds `$0.50` (`500,000` µ$), record the truthful charge, trip `overCapStop = true`, and abort all remaining calls.
3. **Zero-collateral violation stop:** Abort immediately if any post-return composite records `outsideAuthorizedMaxDelta > 0` or `alphaMaxDelta > 0`.
4. **Provider / auth / quota refusal stop:** Abort immediately on HTTP `401`/`402`/`403`, billing/quota error (`RESOURCE_EXHAUSTED`, `quota_exceeded`), or `>= 3` consecutive transport/decode/registration failures.
5. **Futility checkpoint (after first 6 escalated paid cases, `~$0.24` spent):** If `>= 5/6` fail deterministic post-return gates (`misaligned-candidate`, `boundary-spill`, `hallucinationFlagged`, `landmarksCorrupted`) OR `0/6` improve over the local baseline, stop early and write partial receipts for diagnosis instead of spending the rest of the `$2.00` cap.

### 3.5 Production Rollout Posture

A successful 20-case dev pilot qualifies this proposed escalation for production integration review. [ADR 0181](../../adr/0181-paid-image-generation-default.md) sets the default for the existing interactive image service. The proposed escalation still requires: (a) closing the production integration seams noted in §1.1 (wiring B13 + `match-grain` into `composePaidCarrierResult.ts`, task-typed prompts in `paidPatchPrompt.ts`, same-photo ref admission, and `replace`/`add`/`repair` escalation gates in `layerProgramFlow.ts`), and (b) operator-run fresh held-out qualification with dual-judge consensus (`paired 90% CI > 0`, `0` family alarms).

---

## 4. Privacy, Data Governance & Credential Isolation

1. **Development photos only — strict holdout firewall:**
   - The pilot script accepts ONLY bank manifests built by `insertionBlendTruthBank.py`, `damageRepairTruthBank.py`, and `cohortMaskBatch.py` from the explicitly named development collections (`smb/mailboxes`, `smb/lockers-1000`, `catalogue-full/mailboxes`, `stores/eatfishwife.com`, `stores/www.studioneat.com`).
   - Every path argument and manifest leaf is resolved component-by-component with symlink inspection (`lstat` + `readlink` + `realpath`), refusing any path containing `holdout`, `heldout`, `held-out`, `held_out`, or `engine-baselines`. No directory listing (`readdir`/`glob`/`find`) is ever performed on any photo folder.
2. **What leaves the device and why:**
   - Only the **smallest focus-window crop** (`1.8×–3.0×` around the edit mask, `1K` carrier `<= 1024×1024` / `1264×848`), its binary advisory mask PNG, the bounded positive text prompt (`<= 400` chars), and (when ablated) one `256×256` same-photo clean texture patch are sent to `https://generativelanguage.googleapis.com/v1beta/interactions` (or `https://api.openai.com/v1/images/edits` on explicit OpenAI arm).
   - `store: false` is set on every Gemini Interactions payload so no server-side conversation state is stored.
   - The full photograph is never uploaded for regional edits (`cropOnly: true`).
3. **Nothing from users:**
   - Zero user photographs, recents, History stacks, recovery blobs, analytics, or file handles are accessed or transmitted.
   - The existing interactive image service follows [ADR 0181](../../adr/0181-paid-image-generation-default.md). An explicit task or project action with visible scope and cost disclosure is required before sending anything to a provider (`AGENTS.md` #2).
4. **Credential isolation (`ai-keys` only, zero key exposure):**
   - The pilot orchestrator never reads credential files or inspects `GEMINI_API_KEY` / `OPENAI_API_KEY`.
   - Every live API call runs inside a single-call child invocation spawned strictly via:
     ```sh
     ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run \
       --profile photo-editor --aliases gemini -- \
       npx --no-install vite-node --script scripts/engine-eval/imggenCoreFlowPilot.ts --internal-single-call ...
     ```
   - Credentials never appear in CLI arguments, payload files, receipts, stdout, stderr, or error messages.

---

## 5. Runnable Pilot Commands

### Offline Dry-Run (Tested in This Lane — `$0.00`, Zero Network Calls)

```sh
# 1. Build deterministic dev truth banks into a fresh temp directory (optional if already built)
python3 scripts/engine-eval/insertionBlendTruthBank.py --out .tmp/pilot-banks/insertion
python3 scripts/engine-eval/damageRepairTruthBank.py --out .tmp/pilot-banks/damage

# 2. Run the 20-case pilot offline in dry-run mode (requires --spend-cap even in dry-run)
npx --no-install vite-node --script scripts/engine-eval/imggenCoreFlowPilot.ts \
  --dry-run \
  --spend-cap 2.00 \
  --provider gemini \
  --insertion-bank .tmp/pilot-banks/insertion \
  --damage-bank .tmp/pilot-banks/damage \
  --out .tmp/imggen-pilot-dryrun
```

### Live Capped Pilot (Owner / Authorized Pilot Lane Only — Do NOT Run Without Spending Authorization)

```sh
# Optional: include --red-bank <rebuilt-cohort-mask-dir> for all 8 red-artwork cases
python3 ~/.gimpshop-tools/scheduler/sched.py bench-submit --lane imggen-pilot --priority 50 -- \
  npx --no-install vite-node --script scripts/engine-eval/imggenCoreFlowPilot.ts \
  --live \
  --spend-cap 2.00 \
  --provider gemini \
  --insertion-bank .tmp/pilot-banks/insertion \
  --damage-bank .tmp/pilot-banks/damage \
  --red-bank .tmp/pilot-banks/red-artwork \
  --out .tmp/imggen-pilot-live
```
