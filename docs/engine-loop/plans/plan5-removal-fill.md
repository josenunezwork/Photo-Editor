# Plan 5: Structural Fill for Ghost-Free Removal Over Textured Detail

*Baseline: `main` (`934f3be44`, tiled LaMa landed). Offline benchmark: 52-case `cx/p4fix` rehearsal (`main` routed: mean unsigned ghost `0.3475`, worst group `0.6001` `diagonal-multi-surface`, masked RGB MAE `13.969`). Zero `heldout/` reads; zero paid calls; no code edited.*

**Invariants (non-negotiable):** product pixels outside the mask stay byte-exact (`outsideMaxDelta == 0`, `alphaMaxDelta == 0`); edit scope (`where \ protect`, `userPermissionMask`) is obeyed; advisory measurements rank candidates and never veto Keep (`ADR 0107`); no fixed retry counts (engine stops on judgement); mechanism is general across textured products (brushed metal, painted panels, louvers, vents, wood grain, fabric, packaging).

## 1. Measured Diagnosis: Why the Fill Is Now the Bottleneck

Two mask rounds are exhausted: tight masks ghosted (`0/10` Ready in `p3split` Arm B), and chroma-grown masks gained in `p4ghost2` only by writing outside `near` and onto product (`p4review`), regressing once clipped safe (`p4fix`: ghost `0.3475 → 0.3719`, RGB `13.969 → 15.219`). Computing an **oracle fill** (ground-truth pixels strictly inside `main`'s masks, byte-exact outside) on the 52 `cx/p4fix` cases proves the fill headroom directly:

- **Overall fill headroom (`main` routed → oracle on `main`'s masks):** unsigned ghost `0.3475 → 0.1566` (**−0.1909**, 55% of total error), RGB MAE `13.969 → 4.241` (**−9.728**, 70%), worst group `0.6001 → 0.5053` (`wide`/`diagonal-multi-surface` are hard-floored at `0.5053` by 5 `erodedSam` cases with `coverage 0.00–0.02`; no fill-only change can beat `0.5053` without mask writes).
- **Full-coverage (`cov ≥ 0.90`, 42/52 cases):** `tight-shadow-stack` `0.4527 → 0.0081` (98% fill), `native` 16 MP `0.4288 → 0.0000` (100% fill), `periodic` `0.1668 → 0.0000`, `badge` `0.1566 → 0.0000`.
- **Why current fills fail (measured on `main` full-coverage failures):**
  1. **LaMa destroys high-frequency texture & seam contrast:** error has near-zero correlation with the planted mark (`corr = +0.05..+0.18`), yet high-frequency MAE (`σ = 4`) is 2–6× low-frequency MAE (`tight-shadow-stack-35`: `lo 2.6, hi 15.8`; `periodic-27`: `lo 6.2, hi 32.4`) and gradient energy drops 20–65% (`badge-22`: `25.9 → 9.2`).
  2. **`donorInpaint.py` fails on wide/multi-panel marks:** searches one rigid shift globally (`11/52` refused; `donor` mean ghost `0.4905`, RGB `23.970`).
  3. **`unmixOverlayText.py` delivered `2/23` full-coverage translucent cases:** `erode_it = 4` + `7×7` uniform core (`unmixOverlayText.py:177, 196`) demands ≥15 px stroke width (`pairs = 0` on 32–34 px text), and `pairedSurfaceSpan >= 25` (`measuredMarkRemoval.py:263`) discards valid fits (`diagonal-multi-surface-45`: unmix RGB `10.6` vs LaMa `17.6`).

## 2. Evaluation of Structural Fill Options (a)–(d)

### (a) Stronger on-device neural inpainter than LaMa — **Defer**
- **Candidates (licence-agnostic, 512×512 tiles, `$0` API cost/MP; compute cost = latency + download):**
  - *MAT* (CVPR 2022, Places2): ~230–245 MB FP32 (~65–120 MB INT8/FP16). Sharper texture than LaMa, but attention + modulated convs exceed Docker's 512 MiB CPU cap (`rehearseStructuredRemoval.ts:62`) in pure NumPy; browser WebGPU feasible (~4–12 s/MP, guess) but 120+ MB download, slow WASM (~60–160 s/MP, guess), and does not run in CLI batch.
  - *MI-GAN* (ICCV 2023, Places2): ~28 MB FP32 (~7–14 MB quant). Fits `@litertjs/core` WebGPU/WASM (`package.json:133`, `src/ui/canvas/segmentation-lazy/localUpscaleRuntime.ts:1-15`) and 512 MiB Docker (~0.8–2 s/MP WebGPU / ~6–16 s/MP WASM, guess; vs Big-LaMa measured ~8 s/MP on 1 CPU), but roughly matches Big-LaMa rather than beating it on structured product texture.
  - *CoModGAN / FcF* (~200–350 MB FP32): same 512 MiB / 200+ MB barrier plus higher hallucination of fake product hardware.
  - *SD-1.5 / BrushNet / Flux-Fill* (1.5–6+ GB quant): infeasible in 512 MiB CPU Docker and impractical in browser WASM/WebGPU (20–120+ s/MP, guess).
- **Code paths:** `runtime/general-image-worker/Dockerfile.lama:5-9`, `lama_model.py:12-132`, `lama_region.py:19-74`, `scripts/generalImageWorker/layerSourceExecutor.ts:21-31, 126-255`, or browser runtime beside `localUpscaleRuntime.ts:1-15` + `src/automationRuntime/generalImage/generalImageProgramWorkerSources.ts:193-210`.
- **Verdict:** High build/distribution cost (Docker rebuild + re-pin, or browser-only WebGPU leaving CLI batch unhelped), and every single-shot model still zeroes the mask (`lama_model.py:107`), discarding surviving texture and lacking same-photo surface fidelity.

### (b) Texture-aware fill: LaMa structure + surround PatchMatch / exemplar detail — **CHOSEN FIRST**
- **Mechanism:** Use tiled LaMa (already on `main`, `layerSourceExecutor.ts:149-255`) as a globally coherent low/mid-frequency structural guide `G` across seams and shading, then synthesize crisp texture strictly from clean unmasked surround (`~dilate(mask, 2)`) via multi-scale PatchMatch / guided exemplar matching. Match candidate surround patches against `G`'s low-frequency tone + surround boundary gradients, clamp alien high-contrast hardware patches (rejecting donor patches whose interior gradient exceeds the local surround p95), and fuse LaMa's low-frequency structure with synthesized patch high-frequency detail via Laplacian bandpass + screened harmonic boundary transfer (reusing `_harmonic_illumination_transfer` from `donorInpaint.py:88-172`).
- **Code paths:** New host-shipped helper `scripts/generalImageWorker/textureFill.py` (pure NumPy/SciPy inside existing `cx-lama1-v4`, zero Docker rebuild, under `bootstrap.py:16` 32 kB char limit via `scripts/generalImageWorker/pythonPreludes.ts:6-61`); `scripts/generalImageWorker/donorInpaint.py:88-172`; `scripts/generalImageWorker/layerSourceExecutor.ts:16-31, 149-255, 294-425`; `src/lib/automation/generalImage/layerSourceProtocol.ts:10-16, 71-76`; `src/lib/automation/generalImage/layerProgramTypes.ts:79-85`; `src/lib/automation/generalImage/sources/inpaintSource.ts:208-226`; `src/lib/automation/generalImage/sources/compete.ts:284-309`; `src/lib/automation/generalImage/layerProgramRepair.ts:221-265`; `src/automationRuntime/generalImage/generalImageProgramWorkerSources.ts:171-210`.
- **Why first:** Attacks the measured dominant failure (`hi_mae` 2–6× `lo_mae`, gradient collapse) across **all** mark classes (opaque badges, periodic vents, emboss bevels, shadowed text, 16 MP crops), runs offline at `$0` on both screen and CLI batch with zero Docker rebuild, and needs no planner schema change (competes automatically in `compete.ts:284-309`, avoiding `lessons.md` §8 planner-choice traps).
- **Honest limits:** Cannot recover unique non-repeating detail hidden beneath semi-transparent overlays (e.g., printed label copy in `native-49` or a unique lock plate under red ink); cannot alter unmasked pixels on the 10 low-coverage cases.

### (c) Reconstruct rather than fill: pixel-level unmixing — **Build second (complementary)**
- **Mechanism:** Estimate per-pixel `(O, α(x))` for semi-transparent / flat overlays (`C = (1 - α)U + αO`) without `erode_it = 4` / `7×7` uniform-core constraints, inverting `U = (C - αO)/(1 - α)` where `α ≤ 0.85` so unique underlying texture survives, and delegating opaque cores/drop shadows to (b).
- **Code paths:** `scripts/generalImageWorker/unmixOverlayText.py:63-273, 1686-1710, 2594-2622`, `scripts/generalImageWorker/measuredMarkRemoval.py:258-272`, `src/lib/automation/generalImage/sources/opSource.ts:156-200`, `compete.ts:284-308`, `generalImageProgramWorkerSources.ts:151-170`.
- **Why second, not first:** Physically zero gain on opaque badges, periodic vents, emboss bevels, and opaque drop-shadow cores (20/52 cases); prior patches to the 2,840-line unmixer either caused rivet loss (`p4ghost`) or no-oped (`p4ghost2`). Best added once (b) handles opaque/shadow regions cleanly.

### (d) Paid masked-patch image model at full quality — **Already on `main`; do not depend on default spend**
- **Already implemented:** `scripts/generalImageWorker/openAIImageService.ts:131-161, 288-306` (`planOpenAIFocusWindow` sends a magnified `1024–1536` crop at `quality='high'`), `src/automationRuntime/generalImage/generalImageProgramTask.ts:838-965` (`enforceServiceCandidatePixelLock` composites strictly inside `serviceMask` under consent + reservation ledger), and `src/lib/automation/generalImage/layerProgramRepair.ts:427-439, 600` (escalates reviewed `inpaint`/`remove-mark` defects when `imageServicesAllowed !== false`).
- **Default-spend requirement:** `GeneralImageTaskPanel.tsx:301`, `GeneralImageSendCard.tsx:278`, and `generalImageSessionSetup.ts:47` default `allowImageServices = false` (`maxImageCostMicros = 0`). Flipping default spend or default upload is strictly the **owner's decision** (`AGENTS.md`), and `$0.05–$0.09`/edit (`ledger.md:237-238`) breaks `$0` offline/batch workflows. This plan works completely without changing that default. (Optional future polish for opted-in users only: set `inwardFeatherPx: 0` on repair masks at `generalImageProgramTask.ts:949-952` / `pixelLock.ts:1250` and send 1:1 native crops on 12+ MP photos.)

## 3. Implementation Steps for Option (b) (In Order)

1. **Port the 52-case rehearsal harness cleanly:** Bring `scripts/engine-eval/rehearseStructuredRemoval.{ts,py}` from `cx/p4fix` onto `main` (rehearsal harness only, zero mask/grounding changes) and verify reproduction of `main` (`0.3475` ghost / `0.6001` worst / `13.969` RGB / `0` exterior violations).
2. **Build `scripts/generalImageWorker/textureFill.py` (pure NumPy/SciPy):**
   - Input: `source` (RGBA), `guide` (tiled LaMa output), `mask` (bool). Output: `pixels` (`output[~mask] = source[~mask]`, alpha untouched) + advisory measurements (`patchMatchMae`, `textureRatio`, `fallbackUsed`).
   - Multi-scale pyramid (2× coarse → 1× native, `7×7` patches) running 4–5 vectorized PatchMatch propagation + random-search iterations (or windowed FFT block-matching on small masks) restricted strictly to valid surround centers where the entire `7×7` patch lies in `~dilate(mask, 2) & (alpha >= 240)`.
   - Objective: weighted L1 on `guide` low-freq RGB + synthesized neighbor coherence + local gradient energy clamp (rejecting surround patches with >2× surround p95 gradient so locks/rivets/numbers are not copied).
   - Fusion: combine `guide` low-frequency (`σ = 3–5 px`) with PatchMatch high-frequency (`patch - low(patch)`) and finish with screened harmonic boundary transfer (`_harmonic_illumination_transfer` from `donorInpaint.py:88-172`) so seams stay continuous without blurring texture.
   - Verify peak RAM `< 350 MiB` (inside 512 MiB Docker cap) and runtime inside `cx-lama1-v4` without Numba runtime JIT (container mounts `/tmp` `noexec`).
3. **Wire as an on-device competition source (no planner wire change):**
   - Add `'texture-fill'` to `GENERAL_IMAGE_WORKER_LAYER_SOURCES` (`layerSourceProtocol.ts:10-16`) and `'texture'` to `Source['inpaint']` (`layerProgramTypes.ts:82`), negotiated via `X-Gimpshop-Layer-Sources`.
   - In `layerSourceExecutor.ts:149-255, 294-425`: run `executeTiledLama` to get `guide`, then run `textureFill.py` on the padded crop in one experiment (reusing tiled LaMa's output so LaMa never runs twice when competing—or passing `guide` in-process inside the host orchestrator).
   - Propose `{ inpaint: 'texture' }` in `compete.ts:284-309` and `layerProgramRepair.ts:221-265` alongside `lama`/`donor`/`remove-mark`/`match-ring`, ranked by advisory `scoreLayerCandidate` (`measuredVerification.ts:1674-1685`, never vetoing Keep), keeping `layerProgramContract.ts:619` provider schema untouched initially so planner snapshots stay intact and routing never depends on planner tool choice.
4. **Preserve native Keep parity & safety invariants:** Ensure `layerSourceComposite.ts:20, 54-158` (`edgeTreatment` = `'repair'`) and `operationPlanRunner.ts:213-293` write byte-exact exterior pixels at 12–16 MP (`detail: 'none'` inside mark), and verify `scripts/catalogue` matches 30/30 digests.
5. **Offline proof → 1:1 visual check → live qualification:** Run the 52-case rehearsal, inspect 1:1 crops on real 12+ MP dev photos (mailboxes, lockers, store photos) in Chromium (1440×900; Preview/Keep/Undo), then if passed, run `$0`-image-API paired dev live check and standard sequential dev + fresh held-out scoring (`ledger.md:5-11`).

## 4. Offline Proof, Pass Thresholds & Stop Conditions

Run `scripts/engine-eval/rehearseStructuredRemoval.ts` against `gimpshop/general-image-worker:cx-lama1-v4` on the 52 dev cases (`outsideMaxDelta == 0`, `alphaMaxDelta == 0` required on all 52).

| Metric (52-case `cx/p4fix` rehearsal) | `main` (`934f3be44`) | Oracle fill floor (measured) | Pass threshold (advance to live) | Stop threshold (halt & pivot) |
| --- | ---: | ---: | ---: | ---: |
| Mean unsigned ghost (`unsignedGhostOutlineRatio`) | `0.3475` | `0.1566` | **`<= 0.295`** (≥27% headroom) | `> 0.320` |
| Worst group unsigned ghost | `0.6001` | `0.5053` | **`<= 0.575`** (no group `> +0.02`) | `> 0.600` or any group `> +0.03` |
| Masked RGB MAE | `13.969` | `4.241` | **`<= 11.8`** | `> 13.0` |
| Full-coverage (`cov ≥ 0.90`, 42 cases) unsigned ghost | `0.2366` | `0.0051` | **`<= 0.175`** (`stack <= 0.30`, `badge/periodic <= 0.12`) | `> 0.210` or `< 0.03` gain on ≥2 of `stack/badge/periodic` |
| Delivery / exterior violations / median wall time | `52/52` / `0` / — | `52/52` / `0` / — | `52/52` / `0` / **`<= 8 s`** (`< 512 MiB`) | `< 52/52`, any violation, OOM, or `> 15 s` |

**What result means STOP:** Hit any Stop threshold above, OR 1:1 visual inspection shows visible patch-tiling seams or copied alien hardware even if offline MAE improves (preventing `p4ghost2`-style offline/live divergence). On stop, pivot directly to **(c) clean per-pixel unmixing** for translucent marks (pairing with LaMa on opaque cores), or re-evaluate **(a)** MAT in a dedicated higher-RAM / WebGPU worker.

## 5. Measured Claims vs Guesses

- **Measured:** `main` 52-case baseline (`0.3475 / 0.6001 / 13.969`), `p4fix` regression (`0.3719 / 0.7358 / 15.219`), oracle fill floor on `main`'s masks (`0.1566 / 0.5053 / 4.241`; full-coverage `0.0051`) and per-group fill headrooms (`tight-shadow-stack 0.4527 → 0.0081`, `native 0.4288 → 0.0000`), LaMa frequency decomposition (`lo_mae 2.6 vs hi_mae 15.8` on `stack-35`, `6.2 vs 32.4` on `periodic-27`, `corr +0.05..+0.18`), `donor` refusal (`11/52`), `unmix` delivery (`2/23` full-cov translucent; `diagonal-multi-surface-45` unmix `10.6` vs LaMa `17.6`), existing paid focus-window & `allowImageServices = false` code paths, Big-LaMa `2.04 s` median / `311 MiB` peak at 512 px (`lessons.md` §8), paid edit cost (`$0.05–$0.09`, `ledger.md:237-238`).
- **Guesses (unverified until implemented & timed):** PatchMatch + LaMa fusion ghost reduction (`<= 0.295`), pure-NumPy PatchMatch runtime (`<= 8 s`) and peak RAM (`< 350 MiB`) inside 512 MiB Docker without Numba JIT, whether `scoreLayerCandidate` (`measuredVerification.ts:1674-1685`) picks `texture` over `lama` without tuning, MAT/MI-GAN/CoModGAN/diffusion model sizes and WebGPU/WASM latencies, and whether offline rehearsal gains translate to live dual-judge and fresh held-out gains.
