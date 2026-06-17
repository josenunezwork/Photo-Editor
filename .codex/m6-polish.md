MILESTONE M6 — Polish, keymap, menu wiring, performance, QA. (Final pass — make it cohesive & demo-ready.)

READ FIRST: `AGENTS.md`. Everything from M1–M5 is in place and working. This milestone is about fit-and-finish,
not new subsystems. Do NOT regress existing features. Keep TS strict, build clean, console error-free.

## A. Branding / chrome cleanup
- The app header shows a stale milestone subtitle (e.g. "M2 Layers"/"M1 Engine" under "GIMPshop Web").
  Replace with clean product branding (just the product name + maybe a small version tag) — no milestone tags.
- Window/document title reflects the open document name + dirty marker (e.g. "scene.png — GIMPshop Web").

## B. Full keyboard map (`src/lib/keymap.ts` or similar, bound globally; ignore when typing in inputs)
Photoshop/GIMP-style. At minimum:
- Tools: V=Move, M=Marquee (toggle rect/ellipse), L=Lasso, W=Magic Wand, C=Crop, B=Brush, N=Pencil, E=Eraser,
  G=Gradient/Bucket, I=Color Picker, Z=Zoom, H=Hand, T=Text (if present).
- Edit: Cmd/Ctrl+Z undo, Cmd/Ctrl+Shift+Z (and Ctrl+Y) redo, Cmd/Ctrl+C/V/X where meaningful.
- Select: Cmd/Ctrl+A all, Cmd/Ctrl+D none, Cmd/Ctrl+Shift+I invert.
- Layer: Cmd/Ctrl+Shift+N new layer, Cmd/Ctrl+J duplicate, Cmd/Ctrl+G group, Cmd/Ctrl+E merge-down,
  Delete removes active layer (when not painting).
- View: Cmd/Ctrl+0 fit, Cmd/Ctrl+1 100%, Cmd/Ctrl +/- zoom, Space=temporary Hand.
- Brush: [ and ] decrease/increase size; Shift+[ ] hardness.
- Color: X swap FG/BG, D default colors.
- File: Cmd/Ctrl+O open, Cmd/Ctrl+S save, Cmd/Ctrl+Shift+E export, Cmd/Ctrl+N new.
Show shortcut hints in menus and tooltips (most already have slots). Don't hijack shortcuts while focus is in a
text/number input.

## C. Wire ALL menus to real actions
Audit every File/Edit/Image/Layer/Select/Filter/View/Window/Help menu item — each should either perform its
action or be sensibly disabled (greyed) when not applicable (no dead/no-op enabled items). Image menu: canvas
size/scale, flatten, crop-to-selection; Layer menu mirrors LayersPanel ops; View menu: zoom items, fit, toggle
rulers, toggle panels; Window menu: toggle each panel; Help: an About dialog.

## D. Status bar + feedback
- Live readouts: zoom %, document WxH, cursor x,y, current tool, doc memory estimate, selection state.
- Transient toasts for errors/notable actions (export done, open failed, image too large). Add a small toast system.
- Cursor reflects active tool (crosshair for paint/select, hand for pan, etc.); brush shows a size ring at cursor.

## E. Performance pass
- Profile a large image (e.g. 24MP): ensure compositing, adjustment re-renders, and painting stay smooth.
  Throttle live recompiles to rAF; cache layer post-effect textures by (sourceRev, effectsHash); only
  re-composite on real change. If a single image exceeds GL max-texture-size, downscale-to-fit with a warning.
  (Full tiling is optional/P2 — only if needed to hit smoothness.)
- Avoid per-frame allocations in hot paths (pointer move, render loop).

## E0. Correctness fixes from adversarial audits (do these FIRST — real/likely bugs)
1. **Gradient dither is unidirectional (CONFIRMED bug).** In `src/tools/paint/gradient.ts` `ditherNoise()`,
   `random = hash - floor(hash)` is a float in [0,1), so `return random / 65536 - 0.5/256` is ≈ a constant
   −0.00195 (negligible variation, always negative) instead of symmetric ±1/512 dither. Fix to bidirectional:
   `return (random - 0.5) / 256;` (range ≈ ±0.00195), matching GIMP_ALGORITHMS.md §6.6.
2. **Gradient perceptual blend-space — verify & fix the color space (TWO audits flagged a double-gamma).**
   In `gradient.ts` `interpolate()`, the perceptual path mixes sRGB endpoints (correct) then applies
   `srgbToLinearChannel(...)` to the result, and `toByte()` is named for a "linearValue". Determine the
   color-space contract of the paint-pixel buffer that `createGradientPixels` feeds into (trace how those
   bytes reach the layer texture — does the upload treat them as linear or sRGB, and what does the brush
   stroke-composite shader assume?). Make the gradient CONSISTENT with that contract for BOTH the linear and
   perceptual blend-space options, so a perceptual gradient interpolates in gamma space and a linear gradient
   in linear space, with the final stored value in whatever space the layer texture expects (per
   GIMP_ALGORITHMS.md §6.6 + the M1 linear-storage design). Add a one-line comment documenting the contract.
3. **Brush flow accumulation — verify the `* flow` term (one audit flagged underbuild).** In
   `src/tools/paint/brush.ts` `stampDab()`: `stroke.coverage[index] = current + (flow - current) * dab * flow;`
   The trailing `* flow` makes dabs underbuild vs the standard build-toward-ceiling `current + (flow-current)*dab`.
   Check against GIMP_ALGORITHMS.md §6.3 (flow vs opacity, CONSTANT/INCREMENTAL) and correct if it deviates.
4. **Feather sigma — verify (one audit flagged radius*3 vs 6.5σ truncation).** Confirm the selection feather
   gaussian uses σ = radius/3.5 with an adequate kernel extent per GIMP_ALGORITHMS.md §5.5; adjust if the
   kernel truncation makes the effective blur radius noticeably off.

## E1. Carry-over gaps from M4 (address these)
- **Selections must clip adjustment/filter nodes.** Currently selection only clips paint/fill tools. In GIMP,
  applying an adjustment/filter with an active selection only affects the selected region. Wire the active
  selection mask into the op executor so each adjustment/filter pass blends its result through the selection
  mask (result = mix(original, adjusted, selectionCoverage)). (Medium priority — real fidelity gap.)
- **Free Transform rotation.** M4's transform is scale/offset only because the layer model lacked a rotation
  field. If feasible, add a `rotation` (and optional skew) field to the layer transform, render it in the
  compositor's layer draw (rotate the layer quad about its center), and add rotate handles to the transform
  tool. If too invasive for the time budget, leave as a documented limitation. (Enhancement.)
- Lasso polygon mode (click vertices + double-click close) and per-dab paint blend modes are nice-to-haves
  if time allows; otherwise document as limitations.

## E2. Minor fidelity gap (low priority, from audit)
- Pixelize op lacks GEGL's optional `ratio_x`/`ratio_y` params (shrink the painted cell within each block;
  default 1.0 = full block, which is what's implemented now and is correct). If quick, add `ratioX`/`ratioY`
  sliders (0.01–1, default 1) to the pixelize op in `engine/ops/registry.ts` and use them in the shader's
  block-sampling to shrink the sampled cell. Otherwise leave as a documented known limitation.

## F. Onboarding & finish
- Empty-state already offers New/Open/Sample — keep it crisp; optionally a couple of bundled sample thumbnails.
- About dialog (product, tech, credits to GIMP/GEGL for the algorithms).
- Consistent 150ms transitions on hovers/panels; focus-visible rings; no layout shift; dark scrollbars.
- Final QA sweep: open `samples/scene.png`, build a few layers + masks + adjustments + a paint stroke + a
  selection, export PNG, save/open a `.gimpshop`, exercise undo/redo and the keymap. Fix any rough edges.

## Acceptance / verify
- `npm run build` clean; dev boots; **zero** console errors/warnings.
- Keymap works (and is suppressed in text inputs); every menu item acts or is disabled; toasts appear;
  status bar live; cursors correct; large image stays responsive; About dialog opens.
- A full end-to-end demo flow works without errors.

In your final message: list changed/new files, confirm build + clean console + the QA flow result, note any
remaining known limitations.

## Guardrails
- No backend; no new heavy deps without need. TS strict, no `any`. Do not regress M1–M5. Keep it polished and fast.
