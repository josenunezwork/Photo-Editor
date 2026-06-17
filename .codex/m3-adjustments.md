MILESTONE M3 — Non-destructive adjustments & filters (the GEGL-style node graph).

READ FIRST: `AGENTS.md`; `GIMP_ALGORITHMS.md` **§2 (Tone/Point Ops)**, **§3 (Hue-Sat/Color-Balance/
conversions)**, **§4 (Spatial Filters)** — implement EXACTLY that math. Builds on M1 (engine/compositor,
`AdjustmentNode` type, effect stack on Layer) and M2 (blend dispatcher, history/command system).

## A. Op framework (`engine/ops/`)
- Define an **op registry**: each op = `{ type, label, category, params: ParamSpec[], passes(ctx) }` where
  `ParamSpec` describes a UI control (`name, kind: 'slider'|'curve'|'levels'|'choice'|'checkbox'|'angle',
  min,max,step,default, …`). `passes` renders the op as ONE OR MORE WebGL shader passes (ping-pong via the
  FboPool) operating in **linear** unless the algorithm specifies perceptual (e.g. some tone ops) — honor the
  space stated per op in GIMP_ALGORITHMS.md.
- Op execution slots into the compositor's per-layer pipeline: after a layer's source texture is fetched, run
  its enabled `effects: AdjustmentNode[]` in order (each node → its op's passes) BEFORE the blend step.
  **Adjustment layers** (`type:'adjustment'`) apply their op to the *composited backdrop below them* (clip to
  group/below) — implement as an op that reads the current accumulator. (If full adjustment-layer scoping is
  heavy, P0 = per-layer effect stack; adjustment-LAYERS that affect everything below = P1, but include at least
  a basic version.)
- Editing any param re-runs only what's needed and re-composites live (rAF-throttled). Caching: memoize a
  layer's post-effects texture keyed by (sourceRev, effectsHash) so unrelated edits don't recompute everything.

## B. Operations to implement (match the reference math + color space exactly)
Tone/point (§2): **Brightness-Contrast**, **Levels** (per-channel in/out black/white + gamma; with histogram),
**Curves** (smooth spline LUT per channel + value; build a 256/1024-entry LUT on CPU, upload as a 1D/2D LUT
texture, sample in shader), **Exposure** (black-level + stops, linear), **Threshold**, **Posterize**,
**Invert** (linear & perceptual variants), **Desaturate** (modes: Luminance/Luma/Lightness/Average/Value),
**Hue-Saturation** (§3.2, per-channel R/Y/G/C/B/M + master, HSL), **Color Balance** (§3.3,
shadows/mids/highlights + preserve-luminosity).
Spatial (§4): **Gaussian Blur** (separable two-pass FIR; map std-dev/size→kernel per the reference; correct
edge handling), **Unsharp Mask** (`base + amount*(base - gaussian(base))` + threshold), **Sharpen**,
**Noise** (RGB gaussian + HSV), **Pixelize** (block average).
All must be **non-destructive nodes**, reorderable and toggleable, with correct undo/redo via the command system.

## C. Properties panel UI (`ui/panels/PropertiesPanel.tsx`)
Replace the M0 placeholder with the live editor for the selected layer's effect stack / selected adjustment:
- A stack list of the active layer's adjustment nodes (drag to reorder, eye to toggle, delete), plus an
  "Add adjustment / filter" menu (grouped by category) that appends a node.
- For the selected node, render its controls from its `ParamSpec`:
  - **Curves widget**: interactive multi-point curve editor on a histogram backdrop, per-channel (Value/R/G/B),
    draggable points, smooth interpolation — this is a showpiece, make it polished.
  - **Levels widget**: input/output sliders over a histogram with black/gamma/white triangles + numeric fields.
  - Sliders/number inputs/choice dropdowns/angle dials for the rest, all themed primitives, all live.
- Compute and display a **histogram** of the active layer (luminance + per-channel) — sample the layer texture
  (downscaled) to a typed array and bin it; reuse for Levels/Curves backdrops.
- Live preview while dragging; commit one undoable command per gesture (coalesce drags).
- Wire the **Filter** and **Image ▸ Adjustments** menus to add the corresponding nodes.

## Acceptance / verify
- `npm run build` clean, dev boots, zero console errors.
- Each op visibly matches its GIMP behavior and the documented color space (e.g. linear blur, curves on the
  right channel); Curves & Levels widgets are interactive over a real histogram; live preview is smooth.
- Nodes are non-destructive: toggle/reorder/delete and the image updates correctly; everything undoable.
- A 12–24MP image stays responsive (cache so dragging one slider doesn't recompute unrelated layers).

In your final message: list changed/new files, confirm build + clean console, list which ops are fully
implemented and which (if any) fell back, and note deferrals.

## Guardrails
- No backend; no canvas2d compositing (canvas2d only for histogram readback / LUT prep if convenient).
- Math/color-space MUST match GIMP_ALGORITHMS.md — no invented simplifications. TS strict, no `any`.
- Keep M1/M2 contracts intact; everything reorderable/undoable; don't bake adjustments destructively.
