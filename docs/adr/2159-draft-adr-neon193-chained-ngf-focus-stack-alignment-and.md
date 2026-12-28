# ADR 2159 — Draft ADR (neon193): Chained NGF Focus-Stack Alignment and Physics Bokeh Un-Compositing

- **Status:** Draft (decided in lane `neon193`)
- **Amends:** `GIMP_ALGORITHMS.md` §8.2 (Focus Stacking) and §8.5 (Focus-Stack Alignment)

## Context
Two failure modes prevented `Layer > Photographic Merge > Focus Stack` from producing clean results on handheld and multi-plane 3–5 shot focus brackets:
1. **Direct star-topology Harris/RootSIFT alignment** matched every focus slice directly against a single reference frame. Across 3–5 focal steps, opposite ends of the stack share few crisp Harris corners, and out-of-focus foreground silhouettes produce false keypoints, leaving handheld stacks unaligned or bent (`doubleEdge` up to 14.5 px, `edges` down to 0.03).
2. **Wide-sigma `|LoG(2)|` sharpness + 4-level Laplacian-pyramid compositing** (§8.2) failed around depth occlusions: wide gradient/LoG kernels pick the out-of-focus bokeh skirt outside high-contrast foreground silhouettes, Laplacian-pyramid coarse bands bleed blurred foreground colors across sharp backgrounds, and optically the sharp background slice itself carries a premultiplied-alpha bokeh veil `alpha * (FG - BG)` cast by out-of-focus foreground objects.

## Decision
1. **Chained Normalized Gradient Field (NGF) registration (`src/lib/align/focusStackAlign.ts`):**
   - `alignForPhotographicMerge('focus-stack', images)` anchors at the middle slice (`count >> 1`) and chains adjacent pairs outward (`ref -> ref±1 -> ref±2 ...`), composing exact 4-DOF similarity transforms `(dx, dy, angle, scale)` to accommodate focus breathing and handheld shake. Each composed transform is checked for sanity (`invertHomography` + `isSaneHomography`) before acceptance, falling back to direct `ref -> src` if a chain link drifts.
   - Each adjacent pair minimizes the coarse-to-fine 3-level NGF objective `1 - max(0, n_A · R(-theta) n_B(T(x)))^2` with band-limited gradient interpolation normalized after lookup (avoiding integer-grid cusps) and a noise-scaled denominator `eps = max(0.0015, 0.8 * meanGrad)`.
   - Stationary (tripod) pairs whose fitted transform has `< 0.50 px` displacement or negligible NGF improvement (`rel < 0.0040` and `dScore < 0.0013`) snap to exact identity so nothing is bent. Unrelated scenes (`overlap < 0.45` or `signedAgreement < 0.16`) are refused cleanly with a plain notice and left unbent.
   - Peak memory stays bounded at `N + 1` resident frames by releasing each consumed input immediately after building its downscaled pyramid and warping.
2. **Fine-scale guided compositing + optical bokeh un-compositing (`src/lib/pixelOps/focusStack.ts`):**
   - Replace wide `|LoG(2)|` + 4-level Laplacian pyramid blending in `focusStack` with fine local energy sharpness `sqrt(G(LoG^2))`, foreground-color-guided moat reclamation and 3×3 isolated-speckle removal, a streaming edge-preserving guided filter (`r = 2, eps = 0.00025`, zeroing forced alignment-hole pixels before both passes so borders stay unbiased), and direct linear-light compositing within `<= 38 B/px` peak working arrays (strictly below `estimateMultiLayerMergeBytes`'s `39 B/px`).
   - Infer near-to-far occlusion order directly from local contrast asymmetry across dominant-frame boundaries (deterministic regardless of near-first vs far-first input order).
   - For each background layer `k0` and each in-front layer `j` in front-to-back order, fit the Gaussian optical PSF `(sigma, strength)` against uncontaminated cells where `I_j` holds clean defocused background, and invert `BG = (I_{k0} - strength * FG_blur) / (1 - strength * alpha)` in linear light.
   - `focusSharpness` and `focusStackWeights` retain their existing exported contracts.

## Consequences
- Handheld and tripod 3–5 shot focus brackets up to 24 MP align cleanly without bending tripod shots and refuse unrelated scenes.
- Depth-edge bokeh halos, foreground moat speckles, and double edges drop sharply while preserving sharp silhouettes, background detail, alignment-hole isolation, and layer-order symmetry.
- Streaming scratch reuse keeps peak working arrays under `estimateMultiLayerMergeBytes`'s `39 B/px` and 24 MP runtime comparable to baseline (~14–22 s including chained NGF alignment and bokeh un-compositing).
- Exposure Fusion, Less Noise, and Take People Away paths are unchanged.
