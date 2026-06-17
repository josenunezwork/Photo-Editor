MILESTONE M6b — Final polish, keymap, menu wiring, performance & QA. Make it cohesive and demo-ready.

READ FIRST: `AGENTS.md`. M1–M5 + M6a (correctness fixes, selection-clips-adjustments, transform rotation)
are done. This is fit-and-finish — NO new subsystems, do NOT regress. Build clean, console error-free, TS strict.

## A. Branding / chrome
- Remove the stale milestone subtitle under "GIMPshop Web" in the header (it currently shows e.g.
  "M5 Project I/O"). Use clean product branding (product name, optional small version tag) — no milestone tags.
- Window/document `title` reflects the open doc name + dirty marker (e.g. "scene.png* — GIMPshop Web").

## B. Full keyboard map (`src/lib/keymap.ts`, bound globally; SUPPRESS when focus is in text/number inputs)
Photoshop/GIMP-style:
- Tools: V Move, M Marquee (cycle rect/ellipse), L Lasso, W Magic Wand, C Crop, B Brush, N Pencil, E Eraser,
  G Gradient (Shift+G Bucket), I Color Picker, Z Zoom, H Hand, T Text (if present).
- Edit: Cmd/Ctrl+Z undo, Cmd/Ctrl+Shift+Z & Ctrl+Y redo.
- Select: Cmd/Ctrl+A all, Cmd/Ctrl+D none, Cmd/Ctrl+Shift+I invert.
- Layer: Cmd/Ctrl+Shift+N new, Cmd/Ctrl+J duplicate, Cmd/Ctrl+G group, Cmd/Ctrl+E merge-down.
- View: Cmd/Ctrl+0 fit, Cmd/Ctrl+1 100%, Cmd/Ctrl +/- zoom, Space = temporary Hand.
- Brush: [ ] size; Shift+[ ] hardness. Color: X swap FG/BG, D default colors.
- File: Cmd/Ctrl+O open, Cmd/Ctrl+S save, Cmd/Ctrl+Shift+E export, Cmd/Ctrl+N new.
Show shortcut hints in menus + tooltips. Don't hijack browser-critical combos while typing in inputs.

## C. Wire ALL menus to real actions
Audit every File/Edit/Image/Layer/Select/Filter/View/Window/Help item — each must either perform its action
or be sensibly disabled (greyed) when N/A. No dead enabled items. Image menu: canvas size/scale, flatten,
crop-to-selection. Layer menu mirrors LayersPanel. View menu: zoom items/fit/toggle rulers/toggle panels.
Window menu: toggle each panel. Help: About dialog.

## D. Status bar, feedback & cursors
- Live readouts: zoom %, doc WxH, cursor x,y, active tool, memory, selection state.
- Toast system for errors/notable actions (export done, open failed, image too large).
- Cursor reflects active tool (crosshair for paint/select, hand for pan, move arrows for move); brush shows a
  size ring at the cursor over the canvas.

## E. Performance pass
- Profile a large image (e.g. 24MP): compositing, adjustment re-renders, and painting must stay smooth.
  Throttle live recompiles to rAF; cache layer post-effect textures by (sourceRev, effectsHash); only
  re-composite on real change. Downscale-to-fit + warn if a single image exceeds GL max texture size.
- No per-frame allocations in hot paths (pointer-move, render loop). (Full tiling optional/P2.)

## F. Onboarding, About & micro-polish
- Keep the empty-state (New/Open/Sample) crisp.
- About dialog: product, tech stack, and credit to GIMP/GEGL for the algorithms.
- Consistent 150ms transitions, focus-visible rings, dark scrollbars, no layout shift.

## G. Final end-to-end QA (do this and report results)
Run a full flow and fix rough edges: open `samples/scene.png` (and try `samples/colorchart.png`,
`samples/overlay-light.png`) → build 2–3 layers with different blend modes → add a layer mask → add Curves +
Gaussian Blur adjustments → make a selection and apply an adjustment (only selected region changes) → paint a
brush stroke and a gradient → free-transform/rotate a layer → export PNG and JPEG → save a `.gimpshop` and
reopen it (verify layers/masks/adjustments/selection restored) → exercise undo/redo + the keymap.

## Acceptance / verify
- `npm run build` clean; dev boots; **zero** console errors/warnings.
- Keymap works (suppressed in inputs); every menu item acts or is disabled; toasts appear; status live;
  cursors correct; large image responsive; About opens; the full QA flow completes without errors.
In your final message: list changed files, confirm build + clean console + the QA-flow result, and list any
remaining known limitations.

## Guardrails
- No backend; no new heavy deps without need. TS strict, no `any`. Do not regress M1–M5/M6a. Polished & fast.
