# Draft ADR (neon193): Chained NGF Focus-Stack Alignment and Depth-Ordered Bokeh-Veil Peeling

- **Status:** Draft (decided in lane `neon193`)
- **Amends:** `GIMP_ALGORITHMS.md` §8.2 (Focus Stacking) and §8.5 (Focus-Stack Alignment)

## Context
Two failure modes prevented `Layer > Photographic Merge > Focus Stack` from producing clean results on handheld and multi-plane 3–5 shot focus brackets:
1. **Direct star-topology Harris/RootSIFT alignment** matched every focus slice directly against a single reference frame. Across 3–5 focal steps, opposite ends of the stack share few crisp Harris corners, and out-of-focus foreground silhouettes produce false keypoints, leaving handheld stacks unaligned or bent (`doubleEdge` up to 14.5 px, `edges` down to 0.03).
2. **Wide-sigma `|LoG(2)|` sharpness + 4-level Laplacian-pyramid compositing** (§8.2) failed around depth occlusions: wide gradient/LoG kernels pick the out-of-focus bokeh skirt outside high-contrast foreground silhouettes, Laplacian-pyramid coarse bands bleed blurred foreground colors across sharp backgrounds, and optically the sharp background slice itself carries a premultiplied-alpha bokeh veil `alpha * (FG - BG)` cast by out-of-focus foreground objects.

## Decision
1. **Chained Normalized Gradient Field (NGF) registration (`src/lib/align/focusStackAlign.ts`):**
   - `alignForPhotographicMerge('focus-stack', images)` anchors at the middle slice (`count >> 1`) and chains adjacent pairs outward (`ref -> ref±1 -> ref±2 ...`), composing exact 4-DOF similarity transforms `(dx, dy, angle, scale)` to accommodate focus breathing and handheld shake.
   - Each adjacent pair minimizes the coarse-to-fine 3-level NGF objective `1 - max(0, n_A · R(-theta) n_B(T(x)))^2` with band-limited gradient interpolation normalized after lookup (avoiding integer-grid cusps) and a noise-scaled denominator `eps = max(0.0015, 0.8 * meanGrad)`.
   - Stationary (tripod) pairs whose fitted transform has `< 0.50 px` displacement or negligible NGF improvement (`rel < 0.0040` and `dScore < 0.0013`) snap to exact identity so nothing is bent. Unrelated scenes (`overlap < 0.45` or `signedAgreement < 0.16`) are refused cleanly with a plain notice and left unbent.
   - Peak memory stays bounded by releasing each link's downscaled working buffers before moving to the next link.
2. **Fine-scale guided compositing + depth-ordered bokeh-veil peeling (`src/lib/pixelOps/focusStack.ts`):**
   - Replace wide `|LoG(2)|` + 4-level Laplacian pyramid blending in `focusStack` with fine local energy sharpness `sqrt(G_{1.1}(LoG_{1.0}^2))`, a streaming edge-preserving guided filter (`r = 2, eps = 0.00025`, excluding forced alignment-hole pixels from contested statistics), and direct linear-light compositing.
   - Infer near-to-far occlusion order directly from local contrast asymmetry across dominant-frame boundaries (no assumption on near-first vs far-first capture order).
   - For each background layer `k0`, peel verified foreground bokeh veils using matched-scale masked frame differences `M_{k0}(I_{k0}) - M_{k0}(I_{k1})` projected onto each nearby in-front layer `k1`'s local rim contrast, strictly inside `dom === k0`. Foregrounds remain untouched and fine background texture is preserved.
   - `focusSharpness` and `focusStackWeights` retain their existing exported contracts.

## Consequences
- Handheld and tripod 3–5 shot focus brackets up to 24 MP align to `< 1.3 px` at corners without bending tripod shots and refuse unrelated scenes.
- Depth-edge bokeh halos and double edges drop sharply while preserving sharp foreground silhouettes, background detail, alpha-hole isolation, and WASM-vs-JS `<= 1/255` parity.
- Streaming scratch reuse keeps 24 MP runtime faster than baseline (~7–10 s vs 16–20 s).
- Exposure Fusion, Less Noise, and Take People Away paths are unchanged.
