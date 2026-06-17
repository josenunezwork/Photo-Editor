MILESTONE M6a — Correctness fixes & functional completeness (the substance pass before final polish).

READ FIRST: `AGENTS.md` and `GIMP_ALGORITHMS.md`. M1–M5 are complete and working. This pass fixes real
bugs found by adversarial audits and closes functional gaps. Do NOT regress anything. Build must stay clean
(`npm run build`), console error-free. Keep TS strict.

## 1. Audit correctness fixes (do first)
1a. **Gradient dither is unidirectional (CONFIRMED bug).** In `src/tools/paint/gradient.ts` `ditherNoise()`:
   `random = hash - floor(hash)` ∈ [0,1), so `return random / 65536 - 0.5/256` ≈ a constant −0.00195 (always
   negative, negligible variation). Fix to symmetric ±1/512: `return (random - 0.5) / 256;` (GIMP_ALGORITHMS.md §6.6).

1b. **Gradient blend-space color contract (TWO audits flagged a double-gamma).** In `gradient.ts`
   `interpolate()`, the perceptual path mixes sRGB endpoints then applies `srgbToLinearChannel(...)`, and
   `toByte()` is named for a "linearValue". First DETERMINE the color-space contract of the buffer
   `createGradientPixels` produces: trace how those bytes reach the layer texture (the gradient/fill commit
   path in `editorStore.ts` + `ResourceManager`/the stroke-composite shader). Identify whether the layer
   upload treats paint bytes as **linear** or **sRGB**, and what the brush stroke pipeline assumes (the brush
   produces a *coverage* buffer and applies FG color in a shader — check that shader's space). Then make the
   gradient CONSISTENT with that contract for BOTH blend-space options (perceptual interpolates in gamma
   space; linear interpolates in linear space; final stored value in the layer's storage space). Add a
   one-line comment stating the contract. If the current behavior is already consistent, document why and
   leave it; if not, fix it. Verify a smooth FG→BG gradient shows no gamma banding/oversaturation.

1c. **Brush flow accumulation `* flow` (one audit flagged underbuild).** In `src/tools/paint/brush.ts`
   `stampDab()`: `stroke.coverage[index] = current + (flow - current) * dab * flow;`. The trailing `* flow`
   makes dabs underbuild vs the standard build-toward-ceiling `current + (flow - current) * dab`. Check
   against GIMP_ALGORITHMS.md §6.3 (flow vs opacity; per-dab build-up). If it deviates, change to
   `current + (flow - current) * dab` (clamped ≤ flow). Verify a low-flow stroke builds up smoothly with
   overlap (like an airbrush) rather than under-applying.

1d. **Feather sigma (one audit flagged kernel extent).** Confirm the selection feather gaussian uses
   σ = radius/3.5 with kernel extent ≈ 6.5σ (GIMP_ALGORITHMS.md §5.5). Adjust if the truncation makes the
   effective blur radius noticeably off; otherwise leave.

## 2. Selections must clip adjustment/filter nodes (real fidelity gap)
Currently the active selection only clips paint/fill tools. In GIMP, applying an adjustment/filter with an
active selection affects ONLY the selected region. Wire the document selection mask into the op executor
(`src/engine/ops/executor.ts`): each adjustment/filter pass should blend its result through the selection
coverage — `out = mix(original, adjusted, selectionCoverage)` — when a selection is active (no selection =
whole layer). Make sure it composes correctly with the non-destructive node stack and re-renders live.
Verify: select a region, add a strong adjustment (e.g. Invert or Hue-Sat), and confirm only the selected
region changes.

## 3. Free Transform rotation (notable missing capability)
M4's transform is scale/offset only because the layer model lacked a rotation field. Add a `rotation`
(radians or degrees) field to the layer transform (`model/Layer.ts`), render it in the compositor's per-layer
draw (rotate the layer quad about its center; keep correct sampling/filtering), and add rotate handles to the
Free Transform tool (drag outside the corners; Shift to constrain to 15°). Commit as one undoable command.
If this proves too invasive within reason, implement at least non-destructive layer rotation via the transform
tool + compositor (handles can be basic) and document any limitation. (Skew remains optional.)

## 4. Pixelize ratio params (minor, from audit)
Add GEGL's optional `ratioX`/`ratioY` (0.01–1, default 1) to the pixelize op in `engine/ops/registry.ts` and
use them in the shader to shrink the sampled cell within each block (default 1 = current full-block behavior).

## 5. Lasso polygon mode (nice-to-have if quick)
Add polygon lasso (click to add vertices, double-click/Enter to close) alongside the existing freehand lasso,
toggled in the tool options. If time-constrained, skip and note as a limitation.

## Acceptance / verify
- `npm run build` clean; dev boots; zero console errors.
- Gradient renders smoothly with correct color (no gamma banding) and working dither; brush flow builds up
  correctly; feather looks right.
- An adjustment/filter applied with an active selection affects ONLY the selected region.
- Free Transform can rotate a layer (committed + undoable), or the limitation is documented.
In your final message: list changed files, confirm build + the verifications above, and state precisely what
you fixed for 1b/1c/1d (with the determined color-space contract for 1b) and any deferrals.

## Guardrails
- No backend; no canvas2d compositing. Match GIMP_ALGORITHMS.md. TS strict, no `any`. Do not regress M1–M5.
