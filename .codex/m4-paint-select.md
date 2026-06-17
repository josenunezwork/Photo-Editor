MILESTONE M4 — Paint tools, selections, transform, crop.

READ FIRST: `AGENTS.md`; `GIMP_ALGORITHMS.md` **§5 (Selections/Fuzzy-Select/Bucket/Feather/Marching
ants)** and **§6 (Paint engine, brush dabs, gradient)** — match that math/semantics. Builds on M1
(engine, compositor, ResourceManager, Selection model), M2 (history/command system, masks), and M3 is
independent (can land before or after). Painting is **destructive** to the target raster layer/mask, so
each stroke is one history command with a tile-snapshot undo.

## A. Selection system (`tools/select/`, `model/Selection.ts`, `engine`)
- Document selection = a single-channel float **mask** (0..1; 1 = selected; partial = AA/feather), stored in
  ResourceManager, document-sized. `null` selection means "all". Add combination ops (Replace/Add/Subtract/
  Intersect) per §5.7, driven by the tool-options New/Add/Sub/Intersect toggle (already stubbed in the bar).
- **Marquee** (rectangle, ellipse): drag a shape; antialiased edge; Shift = square/circle, Alt = from center.
- **Lasso** (free + polygon): free draws a path while dragging; polygon clicks vertices, double-click/Enter to
  close; rasterize the polygon to the mask with AA.
- **Magic Wand / Fuzzy Select** (§5.1–5.2): on click, flood-fill from the pixel by the GIMP similarity metric
  (threshold 0..255, "select by" composite/R/G/B/H/S/V, contiguous toggle) using a CPU queue/scanline flood on
  a typed-array readback of the layer; produce the AA soft edge per §5.2's ramp. Tool options: threshold,
  contiguous, sample-merged, antialias, feather.
- **Select menu**: All (Ctrl/Cmd+A), None (Ctrl/Cmd+D), Invert (Ctrl/Cmd+Shift+I), Feather (§5.5 = gaussian
  blur of mask, radius→σ=radius/3.5), Grow/Shrink/Border (§5.6), Select by Color (§5.4).
- **Marching ants** overlay (§5.8): render an animated dashed contour of the selection over the canvas (a 2D
  overlay canvas above the WebGL canvas, or a shader). Subtle, performant, animated.
- Painting/fill/filters MUST be clipped by the active selection mask.

## B. Paint engine (`tools/paint/`, `engine/brush`)
- **Brush dab stamping** (§6.1–6.3): along the pointer path, stamp dabs spaced at `spacing%` of brush size,
  interpolating between samples; soft radial **hardness falloff** (§6.2); distinguish **opacity** (per-stroke
  ceiling) vs **flow** (per-dab build-up) with CONSTANT vs INCREMENTAL accumulation. Render the stroke into an
  offscreen stroke-coverage buffer, then composite onto the target layer in the layer's space (linear), clipped
  to selection. Pressure-ready (use pointer `pressure` when present).
- **Brush** (AA soft), **Pencil** (hard edge, no AA), **Eraser** (paints transparency on a normal layer, or
  background color on the base; §6.4), **Bucket Fill** (§5.3/6.5: fill contiguous/similar region or selection
  with FG color/pattern, threshold + AA), **Gradient/Blend tool** (§6.6: linear/radial/conical/reflected;
  FG→BG and FG→transparent; interpolate in linear or perceptual per option; optional dithering).
- Tool options bar reflects each tool: size, hardness, opacity, flow, spacing, mode (blend mode for the paint),
  and brush-specific extras. Wire the FG/BG color swatches (with a color picker popover) — the **Color Picker /
  Eyedropper** tool sets FG (Alt = BG) by sampling the composite.
- Painting into a **layer mask** when the mask is the active edit target (from M2's mask thumbnail selection).

## C. Move, Transform, Crop (`tools/transform/`)
- **Move**: drag the active layer (updates layer offset); arrow-key nudge; snap optional.
- **Free Transform**: bounding box with 8 scale handles + rotate (outside corners) + Shift-constrain; commit on
  Enter, cancel on Esc; apply via a sampled transform pass (good interpolation). Skew optional (P1).
- **Crop**: drag a crop rect with handles + rule-of-thirds overlay; Enter commits (resizes the document and
  layers); Esc cancels.
- All of the above are single undoable commands.

## D. History integration
Every destructive op (each brush/eraser/bucket/gradient stroke, fill, transform commit, crop, selection change)
is ONE command pushed to the M2 history stack with a correct inverse (tile snapshot of affected region for
raster ops; store/restore selection mask for selection ops). Coalesce a continuous stroke into one command.

## Acceptance / verify
- `npm run build` clean, dev boots, **zero** console errors.
- Brush/pencil/eraser paint smoothly with correct hardness/opacity/flow; strokes clip to the active selection;
  painting into a mask works. Bucket fill and all gradient shapes work. Color picker sets FG/BG.
- Marquee/lasso/wand produce correct selections with AA + marching ants; Add/Sub/Intersect modes work;
  Select All/None/Invert/Feather/Grow/Shrink work; wand threshold behaves like GIMP.
- Move/Free-Transform/Crop are interactive, committed correctly, and undoable. Everything undoable/redoable.

In your final message: list changed/new files, confirm build + clean console, list which tools/selection ops
are fully implemented vs fell back, and note deferrals.

## Guardrails
- No backend; no canvas2d compositing (an overlay 2D canvas for marching-ants/handles UI is allowed; pixel
  edits go through WebGL into layer textures). Match GIMP_ALGORITHMS.md §5/§6. TS strict, no `any`.
- Keep M1/M2/M3 intact and non-regressed. Destructive edits must be undoable via tile snapshots.
