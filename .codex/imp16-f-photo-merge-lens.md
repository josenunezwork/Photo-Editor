# IMP16 Lane F — Photography algorithms: Lens Correction op, Exposure Fusion, Focus Stacking

READ FIRST: `AGENTS.md`, then `PLAN.md` (the IMP16 section), then `docs/agents/spec-authoring.md`,
then `docs/agents/gpu-op-recipe.md` (F2 is a GPU op), then `docs/agents/e2e-discipline.md`.
Lanes A–C merged before this lane — rebase onto post-C `main`.

## Why this lane exists

The op portfolio has creative `lens-distortion`/`vignette`/`chromatic-aberration`
(`registry.ts:509,420,595`) but no CORRECTIVE lens op, and no multi-image operation of any kind —
every GPU node is single-texture (`executor.ts` pass signatures) and no command reads more than
2 layers (`mergeDown`'s synthetic 2-layer document, `CanvasView.tsx:5638-5649`, is the maximum).
Exposure fusion and focus stacking are the canonical photography merges the PM-first positioning
wants, and IMP14-D1's `selectedLayerIds` finally provides their input surface.

## Goal

F1 formulas → F2 `lens-correction` GPU op → F3 `Merge Selected as HDR (Exposure Fusion)` +
`Focus Stack Selected Layers` Layer-menu commands over the multi-select set, each producing one
new raster layer. Serial chunks in this order. Or as close as honestly possible; report reality.

## Chunk F1 — GIMP_ALGORITHMS.md sections (land FIRST)

New top-level sections (none exist — verified: zero grep hits for lens/vignette/barrel in the
doc): **§7 Lens & geometric corrections** and **§8 Multi-image operations**. Pinned math
(GEGL master `operations/common-gpl3+/lens-distortion.c`, fetched 2026-08-05):

**§7 Lens correction** — params all −100..100: main (r²), edge (r⁴), zoom, x_shift, y_shift,
brighten; plus GIMPshop CA extension ca_red, ca_blue (−10..10):
```
norm      = 4 / (width² + height²)
centre_x  = width  * (100 + x_shift) / 200 ;  centre_y = height * (100 + y_shift) / 200
mult_sq   = main / 200 ;  mult_qd = edge / 200
rescale   = 2^(-zoom / 100)
brighten_factor = -brighten / 10
# backward remap, dest → source (per output pixel):
ox = x - centre_x ; oy = y - centre_y
r2 = (ox² + oy²) * norm
mag = r2*mult_sq + r2²*mult_qd
rm  = rescale * (1 + mag)
src = centre + rm * (ox, oy)
pixel *= (1 + mag * brighten_factor)^2.4        # vignette correct/apply; skip when brighten = 0
```
CA extension (GIMPshop-defined, documented as such): red and blue channels evaluate the same
remap with `mult_sq_ch = (main + ca_ch) / 200` (green uses main alone) — independent tiny radial
scale per channel; sampling is bilinear (GEGL uses Catmull-Rom 4×4 — record the bilinear
deviation in the doc's fidelity caveat, matching every other Distort op in this repo).
Out-of-bounds source samples → transparent (match the existing lens-distortion op's edge policy;
verify and state it).

**§8.1 Exposure fusion (Mertens–Kautz–Van Reeth 2007)** — N aligned inputs, gamma-domain [0,1]:
per image k, per pixel: contrast `C = |laplacian3x3(gray)|`; saturation `S = stddev(R,G,B)`;
well-exposedness `E = exp(-((R-.5)²+(G-.5)²+(B-.5)²)/(2·0.2²))`;
weight `W = (C+ε)·(S+ε)·(E+ε)`, ε=1e-12 (exponents wc=ws=we=1 fixed in v1); normalize across k.
Fusion: Laplacian pyramid of each input blended per level by the Gaussian pyramid of its
normalized weight; collapse. 5-tap kernel [1,4,6,4,1]/16; depth `floor(log2(min(w,h)))−1`
(cap 8 levels). Alpha: v1 requires effectively-opaque inputs — composite each input over the
document matte? No: state the rule — inputs are read as rendered document-space RGBA; alpha
multiplies the weight (transparent pixels get zero weight; if all k are transparent the output
pixel is transparent). Document this GIMPshop rule explicitly.

**§8.2 Focus stacking** — per image k: sharpness `M = |LoG(gray)|` (Gaussian σ=2 then 3×3
laplacian); winner-take-all `w_k = 1` for argmax, Gaussian-smooth each w (σ=4), renormalize,
then the SAME pyramid blend as §8.1 (shared code). Ties → lowest k (deterministic).

## Ground truth (verified 2026-08-05)

- GPU op recipe: six spots — `AdjustmentOpType` union (`AdjustmentNode.ts:1-60`), shader in
  `src/engine/shaders/ops/distort.ts` (reuse `bilinearGLSL`/`sampleBilinear` from `shared.ts:1-9`;
  the creative `lens-distortion` shader at `distort.ts:111-135` is the structural template),
  registry entry (`registry.ts` — category `'Distort'`, ParamSpec sliders), executor import +
  case + pass method (`executor.ts:300,899` pattern; `const unhandled: never` guard), opSearch
  metadata (`opSearch.ts:124`), catalog-pin regen. Menus/panel/presets auto-derive.
- GLSL is invisible to tsc/vite — in-browser verification is mandatory (gpu-op-recipe Step 5:
  layered sample, extremes, transparent layer, under a selection mask).
- Naming collision hazard: `commandAliases.ts:224,226` already claims "barrel pincushion…" for
  the creative op. Label the new op **"Lens Correction"**, id `lens-correction`… CONFLICT: the
  creative op's type IS `'lens-distortion'`; the new type `'lens-correction'` is free — verify
  with the Step-0 absence grep. Aliases must disambiguate: "fix correct barrel pincushion
  profile de-fringe purple fringing vignette fall-off" and ADD a cross-reference alias to the
  creative one if search confusion shows up in manual testing.
- Multi-layer read: `readCompositePixelsSrgb` accepts a SYNTHETIC document — read each input
  layer rendered alone in document space via `{...currentDocument, layers:[layer], selection:
  null, revision: bumped}` (mergeDown precedent `CanvasView.tsx:5638-5649`) so offsets/rotations/
  masks/effects are honored and all inputs are document-sized. N composite readbacks, 8-bit sRGB.
- Input set: `selectedLayerIds` (`editorStore.ts:323`) via `normalizeLayerOperationIds(document,
  ids, 'property')` filtered to raster layers; commit pattern: new raster layer above the topmost
  input, `uploadPixelsToLayer` + `commitCompletedDocumentResourceCommand`, update
  `selectedLayerIds` afterward (mergeDown precedent, sources untouched).
- Heavy CPU algorithms MUST be dynamically imported at the call site (`await import(...)` —
  precedent `CanvasView.tsx:5026` spatial ops), NOT statically through `wholeLayerFilterRegistry`
  — src/lib is entry-chunk via CanvasView. Bundle gates: entry 340 / boot 520 / total 1050 kB
  gzip (`check-bundle-budget.ts:41-56`).
- No param-dialog convention exists for CPU ops (CLAHE/Dehaze are fixed-param one-click) — F3
  ships one-click with the fixed literature defaults above; the GPU op F2 gets ParamSpec UI free.
- Slow-op UX: `deferHeavyWork` spinner only (no percent, no mid-flight cancel,
  `CanvasView.tsx:4438-4512`) — accept for v1, cap inputs instead: 2 ≤ N ≤ 8 layers (disabled
  menu items outside the range, with disabledReason naming the rule — I283 precedent). Memory:
  N document-sized RGBA8 buffers + float pyramids; state the worst case in the report.
- Op-count pins WILL trip: adding one op ⇒ 59→60. `check-docs.ts:199-205` pins the literal
  strings in `index.html` ("59 non-destructive ops, 61 blend modes" → "60 …") and
  `public/og-image.svg` ("59 operations"). Manual prose: README.md:38,246,666-671 and
  USER_GUIDE.md:1164 (Distort 8→9). Run `npm run stats` and use ITS numbers.
- Layer-menu commands: hand-declared DropdownItems, sideEffect `'reversible-edit'` (undoable new
  layer), disabled+disabledReason wiring, keyboard-reachable disabled tooltips (I283/I290 class).
  No commandManifest changes (generic list/preview/run covers them). Pin regen required.

## Suggested design (deviate with justification, recorded as dated DEVIATIONs)

- F2 shader: one pass, per-fragment three remap evaluations (G with main; R/B with main+ca);
  early-out identity when all params are 0 (uniform flag) to keep the null op byte-stable.
  Params: main, edge, zoom, xShift, yShift, brighten, caRed, caBlue — all sliders, defaults 0.
- F3 modules: `src/lib/exposureFusion.ts`, `src/lib/focusStack.ts`, shared
  `src/lib/imagePyramid.ts` (check `src/engine/ops/gaussianPyramid.ts` first — reuse it if its
  shape fits CPU CarveImage work; record the decision). All pure over
  `{width,height,data:Uint8ClampedArray}` (CarveImage), float32 intermediates.
- F3 commands live beside mergeDown/stampVisible in CanvasView (`runMultiLayerMerge(kind)`), menu
  items in Layer menu below Stamp Visible; palette aliases ("hdr merge exposure blend bracketed",
  "focus stack sharpness depth of field"); History labels 'Exposure fusion merge' /
  'Focus stack merge'.
- New-layer naming: "HDR Merge" / "Focus Stack" (+ smart numbering via the I141 duplicate-name
  helper if present).
- Tests: pyramid round-trip (build+collapse == identity within ε), fusion weight math on
  synthetic 3-exposure fixtures (bright/dark/mid — fused midtone beats every input's clipped
  region), focus decision map on synthetic half-sharp/half-blurred pair, determinism pins,
  alpha-weight rule, N-cap enforcement, layer-commit round trip (apply/undo/redo restores stack
  AND selectedLayerIds — imp14-D1 test precedent), shader math CPU-mirror test for the remap
  polynomial (evaluate the formula in TS against fixture coordinates).

## Constraints

1. F1 doc sections land before F2/F3 code; formulas exact — every constant above appears in code.
2. The creative ops (`lens-distortion`, `vignette`, `chromatic-aberration`) are untouched.
3. F3 never mutates or reorders source layers; one History entry per merge; undo restores the
   exact selection set.
4. Fusion/stacking code loads via dynamic import only — prove it: the bundle-gate entry sourcemap
   must not contain `exposureFusion`/`focusStack`/`imagePyramid` sources (add them to the report;
   if you add a shape-guard prefix for them, justify in the gate's comment style… do NOT edit
   budget constants).
5. 2 ≤ N ≤ 8 inputs; disabledReason names the bound. Document-size caps: existing
   `gpuTextureLimits`/`MAX_RGBA8_BUFFER_BYTES` guards apply — bail with a friendly toast over the
   cap, never OOM.
6. No new deps; no WASM; pure TS + one GLSL shader.
7. Do not touch PLAN.md; regenerate pin/artifacts, never hand-edit; update ALL op-count pins
   (index.html, og-image.svg, README ×3, USER_GUIDE breakdown) from `npm run stats` output.

## File ownership

Owns: GIMP_ALGORITHMS.md §7/§8, `AdjustmentNode.ts` union, `distort.ts` shader,
`registry.ts`/`executor.ts`/`opSearch.ts` entries, `src/lib/{exposureFusion,focusStack,
imagePyramid}.ts(+tests)`, CanvasView multi-layer merge callback + dynamic imports, MenuBar Layer-
menu items, commandAliases rows, op-count doc pins, CHANGELOG/USER_GUIDE, regenerated pin.
Does NOT touch: creative distort ops, wholeLayerFilterRegistry, mergeDown/stampVisible/flatten,
PLAN.md, budget constants.

## Acceptance

- Full gate sweep green: typecheck · build · vitest (totals) · test:e2e (post-C baseline) ·
  test:e2e:agent-run · automation:check · automation:artifacts:check · docs:check ·
  `npx vite-node scripts/check-bundle-budget.ts` (entry must NOT grow by the fusion modules).
- `npm run stats` output quoted; all count pins consistent (60 ops, Distort 9).
- New editor-canary test: open layered sample, multi-select ≥2 raster layers with real input
  (Shift-click precedent from the D1 canary), invoke Exposure Fusion via real menu click, assert
  a new layer exists and Undo removes it; lens-correction canary: add the op, crank main to an
  extreme, `canvasArtifact` stable-frame proof pixels moved, param reset restores.
- In-browser GPU-op verification per gpu-op-recipe Step 5 (report what you looked at).
- Measured worst-case: fusion of 3 layers at 4000×3000 (wall-clock, methodology stated).

## Implementation record (2026-08-05)

> **DEVIATION (implementation, 2026-08-05): `src/engine/ops/gaussianPyramid.ts` cannot be reused.**
> The spec said to "check `src/engine/ops/gaussianPyramid.ts` first — reuse it if its shape fits CPU
> CarveImage work". It does not: that module is pure *planning* math for the GPU large-sigma blur
> (`gaussianAxisLevels`, `gaussianPyramidPlan` — level counts, residual sigmas, and per-level
> dimensions). It never touches a pixel and has no reduce/expand/collapse. `src/lib/imagePyramid.ts`
> was written fresh, and its header says so, so the next reader does not re-open the question.

> **DEVIATION (implementation, 2026-08-05): the merges require *visible* raster layers, not merely
> raster layers.** The spec said the input set is `selectedLayerIds` "filtered to raster layers". But
> every input is read by rendering that layer alone in a synthetic document, and a hidden layer renders
> as nothing — it would silently contribute a fully transparent frame and drag the result toward
> transparency. `multiLayerMergeInputs()` therefore also requires `layer.visible`, and the
> disabledReason says "visible raster layers" so the rule is legible from the menu.

> **DEVIATION (implementation, 2026-08-05): the isolated per-layer read clears `clipToBelow`.** The
> spec pointed at mergeDown (`CanvasView.tsx:5638-5649`) as the precedent for the synthetic document.
> mergeDown reads TWO layers, so a clipping child still has its base present; a one-layer synthetic
> document leaves `clipToBelow` dangling against nothing. The isolated copy sets `clipToBelow: false`
> (and `selection: null`, as mergeDown does) so each input renders as its own pixels.

> **DEVIATION (implementation, 2026-08-05): the input-count cap is not a sufficient memory fence.** The
> spec asked for "2 <= N <= 8 layers" plus the existing `MAX_RGBA8_BUFFER_BYTES` guard, and said to
> "state the worst case in the report". Measuring it showed the guard is the wrong shape: eight
> readbacks of a 12-megapixel document are 384 MB and pass `MAX_RGBA8_BUFFER_BYTES` (512 MB), while the
> measured peak working set for only THREE such inputs was 870 MB RSS. A second fence was added —
> `estimateMultiLayerMergeBytes()` (`pixels x (8N + 31)`, derived per allocation and calibrated against
> that measurement) against `MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES` (1.5 GiB). Both fences run; the
> toast quotes the working-set estimate. No existing budget constant was changed.

> **DEVIATION (implementation, 2026-08-05): §8.2 gained an explicit alpha step the spec did not
> specify.** The spec fixed the focus-stack pipeline as argmax -> smooth -> renormalize, and separately
> required that "alpha multiplies the weight". Those two rules under-specify the order: smoothing a
> binary winner map with sigma = 4 bleeds weight into neighbouring pixels, including pixels where that
> frame has no coverage at all. The implementation re-applies `w_k <- w_k * A_k` AFTER the smoothing,
> and GIMP_ALGORITHMS.md §8.2 was amended to list that step explicitly.

> **DEVIATION (implementation, 2026-08-05): op-count pins live in `scripts/check-docs.ts` too.** The
> spec listed `index.html`, `public/og-image.svg`, README, and USER_GUIDE. `check-docs.ts:199-205`
> holds the *expected* literals, so leaving it alone turned `npm run docs:check` red. Both literals
> there were updated to 60 alongside the documents they guard.

> **DEVIATION (implementation, 2026-08-05): the entry-chunk shape guard was extended, deliberately.**
> Constraint 4 required proving the fusion modules stay out of the entry chunk and invited a shape-guard
> prefix "if you add one, justify it". Three prefixes were added to
> `ENTRY_FORBIDDEN_SOURCE_PREFIXES` in `scripts/check-bundle-budget.ts` with a comment in the gate's
> own style. No byte budget was touched. Verified directly as well: the entry sourcemap contains none
> of the three sources, and each lands in its own lazy chunk.

**Notes that are not deviations.** The `^2.4` exponent the spec pinned for `brighten` is unexplained in
GEGL because GIMP applies that multiplier in sRGB-encoded space while this pipeline composites in
linear light; §7.1 now records that derivation rather than presenting 2.4 as a magic number. The spec
left the alpha rule for §8 open ("state the rule"); §8.4 defines it in full, including that output alpha
is a flat weighted average rather than a pyramid-blended one, because band-limiting a matte rings it.

## Report

Totals; pin delta; bundle deltas + proof fusion modules are outside entry; stats output; fusion/
stack/lens timings; DEVIATIONs; deliberately-not-done (fusion params UI, alignment/registration
of inputs — explicitly out of scope v1, mid-op cancel).
