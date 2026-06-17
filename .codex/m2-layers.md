MILESTONE M2 — Layers, masks, groups, full blend-mode compositing, and the undo/redo foundation.

READ FIRST: `AGENTS.md` (contracts) and `GIMP_ALGORITHMS.md` **§1 (Blend / Layer Modes)** — implement
the blend math EXACTLY as specified there. M1 (engine, compositor with isolated `drawLayer`, ResourceManager,
Document/Layer model, zustand store, CanvasView) is in place — extend it, don't rewrite it.

## Pre-step (M1 bug to fix first)
On opening a document (sample OR a real file), the view opens at ~2% zoom with the image jammed in the
top-left, because `fitToWindow` is computed before the canvas/host has its measured size (host ≈ a few px
at mount → zoom = hostW/imageW ≈ 0.02). Clicking "Fit" afterward correctly shows ~66%. FIX: defer the
initial fit until the canvas has real dimensions — e.g. call `fitToWindow` from the ResizeObserver once a
non-zero size is known, or in a rAF/`requestAnimationFrame` after the document is set, and guard against
zero/NaN sizes. After the fix, opening the sample or a file should immediately fit-and-center. Verify.

## A. Blend modes (the core of this milestone) — per GIMP_ALGORITHMS.md §1

1. **Mode registry** (`engine/blendModes.ts`): for every supported mode define
   `{ id, label, family: 'default'|'legacy', group, blendSpace: 0|1|2 (linear|perceptual|lab),
   compositeAtop: boolean, fIndex }`, taken from the §1.4 table. Group them for the UI dropdown like
   GIMP/Photoshop (Normal; Darken group: Darken/Multiply/Burn/Linear-burn; Lighten group:
   Lighten/Screen/Dodge/Addition; Contrast group: Overlay/Soft-light/Hard-light/Vivid/Linear/Pin/Hard-mix;
   Inversion: Difference/Exclusion/Subtract/Grain-extract/Grain-merge/Divide; Component:
   Hue/Saturation/Color/Luminosity(=Value)/Luminance). Provide both Default and Legacy families.

2. **GLSL implementation** (`engine/shaders/blend.ts`): implement the canonical `blend(base, layer, opacity, mode)`
   dispatcher from §1.6 — the per-channel `applyF` functions (§1.1), the component modes (§1.2: HSV Hue,
   HSV Saturation, HSL Color, HSV Value→"Luminosity", Luminance), the blend-space conversions
   (linear↔perceptual via the global srgb helpers; Lab via lin2lab/lab2lin), and the UNION vs CLIP_TO_BACKDROP
   compositing equations EXACTLY as written. Inputs are linear straight-alpha. Clamp the unclamped modes
   (addition/subtract/grain*/linear-burn) as noted. Implement Legacy by forcing perceptual blend+composite
   space and routing legacy-Overlay to soft-light (the documented GIMP bug). Dissolve uses a deterministic
   hash of pixel coords (not fract(sin)).
   - Priority: ALL per-channel modes (both families) + the 4 HSV/HSL component modes + Luminance are P0.
     LCh modes (need Lab) are P1 — implement if straightforward; otherwise register them but fall back to the
     nearest HSL component mode with a `// TODO LCh` and DO NOT crash.
   - Pass the mode's `blendSpace`/`compositeAtop`/`fIndex` as uniforms (ints), or codegen per-mode programs —
     your choice; favor a single über-shader with int branches unless perf demands codegen.

3. **Compositor**: replace M1's Normal-only `drawLayer` with a pass that uses the active layer's blend mode via
   the dispatcher, modulated by `opacity × maskSample`. Composite the **full stack bottom→top**. Verify a
   Multiply layer over a transparent region reveals the raw layer (per §1.3), not black.

## B. Layer model & groups
- Extend `model/Layer.ts` & `Document.ts`: support **groups** (`type:'group'`, `children` via parentId +
  `collapsed`), per-layer `blendMode`, `opacity`, `visible`, `locked`, `name`, and **mask** state
  (`hasMask`, `maskEnabled`, `maskLinked`).
- **Group compositing**: render a group's children into a sub-accumulator, then blend that result as one layer
  using the group's blend/opacity/mask (**isolated** group). Implement `pass-through` mode if feasible
  (children blend directly against the outer backdrop) — otherwise register it and treat as isolated with a TODO.
  Support nesting.
- **Masks**: each masked layer has a single-channel (R) float mask texture in ResourceManager. Compositing
  multiplies layer opacity by the mask sample (in linear/coverage terms). For M2: support **Add mask**
  (white=reveal-all, black=hide-all, or from current selection), **enable/disable**, **delete**, **apply**
  (bake mask into layer alpha), and show a mask thumbnail. (Painting INTO masks arrives in M4 with the brush.)

## C. Undo/redo foundation (introduce here; M5 expands it)
- Add a command/history system `state/history.ts`: a `Command { label, do(), undo() }` stack with
  `push/undo/redo`, max depth, and `canUndo/canRedo`. Integrate with the editor store.
- Route ALL mutating layer ops through commands: add/delete/duplicate/reorder/rename, visibility, lock,
  opacity change (coalesce rapid slider drags into one command), blend-mode change, mask add/delete/enable,
  group/ungroup. Ctrl/Cmd+Z / Ctrl/Cmd+Shift+Z bound. (Raster-stroke history & the History *panel* navigation
  come in M5; for now the existing History panel may show command labels read from this stack.)

## D. LayersPanel — full editing UI (make it feel like Photoshop/GIMP)
Replace the M0 placeholder with a fully functional panel:
- Top: blend-mode **Select** (grouped, with separators) + opacity **Slider**/NumberInput bound to active layer;
  a "lock" row (lock pixels/position/alpha — at least lock-all) and fill-opacity optional.
- Layer list: each row = visibility eye toggle, **live thumbnail** (render a downscaled layer preview to a small
  texture/canvas), name (double-click to rename inline), mask thumbnail (when present), blend/opacity reflected,
  lock icon. Active layer highlighted; click to select; shift/ctrl multi-select optional.
- **Drag-to-reorder** (pointer-based; insertion indicator line). Dragging into/out of a group re-parents.
- Footer toolbar buttons: add layer, add group, add mask, duplicate, merge-down, delete, move up/down.
  Right-click context menu mirrors these. All actions go through the command/history system.
- Groups render with indentation + a collapse chevron.

## Acceptance / verify
- `npm run build` clean (tsc strict + vite), `npm run dev` boots, **zero** console warnings/errors.
- Create several layers (and a group), assign different blend modes, opacities, and masks; compositing is
  correct and updates live. Spot-check that Multiply/Screen/Overlay/Soft-light/Difference/Hue/Color/Luminosity
  look right and that Multiply darkens within the backdrop silhouette (CLIP_TO_BACKDROP) while Normal extends it.
- Reorder layers by drag; toggle visibility/lock; rename; duplicate; delete; group/ungroup — all undoable
  (Ctrl/Cmd+Z) and redoable, with correct re-composite each time.
- Masks: add white/black/from-selection mask, disable/enable, delete — compositing respects them.

In your final message: list changed/new files, confirm the build + clean console, list exactly which blend modes
are fully implemented vs fell back (LCh/pass-through), and note anything deferred.

## Guardrails
- No backend; no canvas2d compositing (canvas2d only for thumbnails if convenient). TS strict, no `any`.
- Keep the M1 engine contracts (Compositor, ResourceManager, model-without-GL-handles). Math MUST match
  GIMP_ALGORITHMS.md §1 — do not invent simplified blend formulas.
- Keep changes additive; don't regress M0/M1 (open image, pan/zoom, color management, empty state).
