# Foundation milestones M0–M7

> Archived from `PLAN.md` on 2026-09-02 and editorially revised on 2026-09-12. The entries remain
> oldest first, with their original headings, identifiers, status markers, requirements, measurements,
> deviations, and limits preserved. The original wording is recoverable from `ecf9920c`; status markers
> describe the archive date unless a dated *Status note* says otherwise. For current work, use
> [`PLAN.md`](../../PLAN.md) and its archive index.

This historical record covers the original build: the scaffold; WebGL2 engine; layers and masks;
the GEGL-style adjustment graph; paint and selection tools; import/export and history; and the
correctness, polish, and robustness passes that completed the project as it was first specified.

> **Reading evidence in this archive.** Validation statements record the checks available when the
> milestone closed. They do not establish present-day runtime, deployment, browser, or compatibility
> status. Source-verified, manual, CDP, and browser evidence retain those distinct meanings.

---

## M0 — Scaffold & design system  ✅
*(Closed at the time: a clean build and visually reviewed shell were recorded, and the
`GIMP_ALGORITHMS.md` reference was written. M1 absorbed the remaining follow-up: Radix
`asChild` triggers required `React.forwardRef` primitives.)*

The initial project combined Vite, React, TypeScript, Tailwind, Radix, Zustand, and Lucide. Its
shell comprised a top menu bar, tool-options bar, left toolbar, placeholder central canvas, right
panel dock (Layers, Properties, and History), and status bar. The dark professional theme lived in
`src/theme/tokens.css`, with themed Radix primitives in `ui/primitives`.

**Acceptance requirement:** `npm run build` was clean; `npm run dev` booted; the shell matched the
tokens and presented polished panels and menus with hover and active states. No editing capability
was required yet.

## M1 — WebGL2 engine core & document model  ✅
*(Closed at the time: browser verification recorded correct linear-to-sRGB colour conversion and
alpha blending for a sample image, working pan and zoom, and a clean console. M2 absorbed the
initial fit-to-window timing fix: measuring too early opened a document at 2% until Fit was used.)*

The milestone introduced the GL context and helpers for programs, textures, an FBO pool, and a
fullscreen quad; RGBA16F intermediates with feature-detected fallback; sRGB/linear conversion
helpers; and the `Document`, `Layer`, `Mask`, and `Selection` model. It added a single-layer
compositor and final tonemap/blit with a pan-and-zoom viewport. A sample image and opened files
could become layers; panning used Space-drag or middle-drag, and zoom supported wheel, Fit, and 100%.

**Acceptance requirement:** an opened image rendered with correct colour management; pan and zoom
were smooth; frame rate remained solid; and resizing was safe.

## M2 — Layers, masks & blend modes  ✅
*(Closed at the time: 54 Default and Legacy blend modes, including LCh, were recorded. Browser
checks recorded expected Multiply and Screen behaviour in linear space, multi-layer compositing,
live layer thumbnails and controls, undoable layer operations, wired masks, and the fit-on-load fix.
Pass-through-group isolation and merge-down were later completed in `src/engine/groupCompositing.ts`
and `src/lib/layer/layerMerge.ts`; structural modes remained open in the improvement backlog, with Erase
the only user-facing candidate retained.)*

`LayersPanel` gained add, delete, duplicate, drag reorder, opacity, visibility, locking, renaming,
and groups. Layer masks could be added, edited, applied, and disabled. The compositor blended the
full stack, and each layer could select every GIMP blend mode from the Default linear-light or Legacy
family defined by `GIMP_ALGORITHMS.md`.

**Acceptance requirement:** multi-layer compositing and every blend mode matched the GIMP reference;
opacity, masks, and visibility behaved correctly; drag reorder worked; and layer operations supported
undo and redo.

## M3 — Adjustments & filters (GEGL-style node graph)  ✅
*(Closed at the time with 17 operations: Brightness-Contrast, Levels, Curves, Exposure, Threshold,
Invert, Linear Invert, Desaturate, Posterize, Hue-Sat, Color Balance, Gaussian Blur, Unsharp,
Sharpen, RGB/HSV Noise, and Pixelize. Browser checks recorded a non-destructive three-node stack,
correct Invert and Gaussian Blur behaviour, an interactive Curves widget with linear/perceptual TRC,
per-channel controls and histogram backdrop, a live histogram, and history for each add. Group-scoped
adjustment layers and large-sigma blur were later completed through `adjustmentScope === 'group'` in
Compositor pass-through eligibility and `src/engine/ops/gaussianPyramid.ts`, which removed the σ40 cap; see IMP1.
Bit-for-bit `GeglRandom` noise remained intentionally unimplemented because hash12/Box–Muller shader
noise was judged visually indistinguishable.)*

Each layer gained a non-destructive effect stack and adjustment layers. The required
`GIMP_ALGORITHMS.md` operations were Curves, Levels, Brightness/Contrast, Hue-Saturation, Color
Balance, Exposure, Threshold, Invert, Desaturate, Gaussian Blur, Unsharp Mask, Sharpen, Gaussian
Noise, and Pixelize. The Properties panel edited their parameters live, including curves and level
sliders with a histogram.

**Acceptance requirement:** every operation matched the GIMP mathematics; previews were live; nodes
could be reordered or toggled without baking pixels; and changes supported undo and redo.

## M4 — Paint & selection tools  ✅
*(Closed at the time with the selection-mask model; replace, add, subtract, and intersect; rectangle
and ellipse marquees; freehand Lasso; fuzzy Select and Select by Color using scanline flood; Select
All/None/Invert/Feather/Grow/Shrink/Border; marching ants; Brush, Pencil, Eraser, Bucket Fill,
Gradient, Color Picker, and mask editing; Move with arrow nudging; Crop; scale transform; and GPU
snapshot undo. A clean build and rendering verification were recorded. M6 later addressed selection
clipping for adjustments, rotation, and polygon Lasso. Paint blend-mode controls existed here, but
the implementation still applied Normal.)*

The planned tool set was Brush, Pencil, Eraser, Bucket Fill, Gradient; rectangle and ellipse
marquees; Free and Polygon Lasso; Magic Wand; Crop; Move; Free Transform with scale, rotation, and
skew handles; Color Picker; and Zoom/Hand. The pressure-ready brush engine used GPU-stamped dabs
with size, hardness, opacity, flow, and spacing. The selection mask supported feathering and
antialiasing, marching ants, and add/subtract/intersect modes. The tool-options bar reflected the
active tool.

**Acceptance requirement:** paint and erase respected selection and masks; Wand flood matched GIMP
threshold semantics; transform was interactive and committed through history; Crop worked; and all
actions were undoable.

## M5 — Import/export & history  ✅
*(Closed at the time with a fflate `.gimpshop` ZIP containing a manifest and PNG layer, mask, and
selection assets; the layer manifest extended `Layer`, preserving adjustments. The recorded surface
also included WebGL-readback PNG/JPEG/WebP export with a quality dialog and JPEG matte; picker, drop,
paste, place, and project opening with a maximum-texture downscale warning; new-document presets, DPI,
and fill; named undo/redo with jump-to-state and clear; dirty tracking and unsaved guards; and status
DPI/memory. The build was clean. `encode.ts` and `gimpshop.ts` were source-verified for symmetric
behaviour; the live file round trip was also source-verified and was not click-tested.)*

The required workflow supported opening PNG, JPEG, and WebP through picker, drag-and-drop, and paste;
exporting those formats through a quality dialog; and saving the native `.gimpshop` JSON-manifest and
layer-blob archive. The global history stack coalesced strokes, while the History panel could jump to a
state. Recent files and the size/preset new-document dialog completed the workflow.

**Acceptance requirement:** an open-to-edit-to-export round trip worked; project save/load retained
layers, masks, and adjustments; undo/redo was robust for every operation; and the History panel
navigated states.

## M6a — Correctness fixes & functional completeness  ✅
*(Closed at the time with symmetric gradient dithering; the documented linear-byte paint contract,
which refuted an audit's double-gamma report; brush-flow build-up; a 6.5σ feather kernel; selection
clipping for adjustment and filter nodes via `mix(original, adjusted, coverage)` while retaining the
no-selection path; layer rotation across model, compositor, transform handles, and undo; Pixelize
`ratioX/Y`; and polygon Lasso. A clean build and console were recorded. Drag-based features were
source-verified because the harness could not click-test drags.)*

## M6b — Polish & QA  ✅
*(Closed at the time with cleaned branding, including removal of the milestone subtitle; a full keymap
for tools, Edit, Select, Layer, View, Brush, Color, and File; wired menus with appropriate disabled
states; status-bar tool, shortcut, cursor, selection, DPI, and memory readouts; toasts; cursors;
performance caching and code-splitting; and an About dialog. Codex CDP QA recorded the sequence
open → place layers → keymap → mask → Curves plus Gaussian → paint/gradient → PNG export → JPEG export
→ `.gimpshop` save and reopen → About, with zero console errors. The historical result was clean
branding, clean console, and correct rendering. Limits remained: P2 tiling, disabled group merge, and
marquee-drag selection not pixel-diff-proven through CDP; M6a's clip path was source-verified.)*

## M7 — Robustness fixes (final bug-hunt)  ✅
*(Closed at the time after 14 confirmed fixes: undo-safe backup → dispose → restore handling for GPU
texture, mask, and LUT leaks during layer, mask, and effect deletion; an FBO-pool cap of 10 per bucket;
WebGL context-loss handling; pointer-release commits for transform scale and Crop; export buffer-size
and ImageData-dimension validation; a blob-URL revocation race; graceful missing `.gimpshop` assets; a
stale `activeEditTarget` guard; and FBO/texture dimension validation. Clean build and console results
were recorded through CDP and manual checks; `deleteActiveLayer` disposal was source-verified.)

---
## ✅ PROJECT COMPLETE — all milestones + robustness pass done & verified.

- 10 checkpoint commits (M0→M7).
- Four adversarial audits: blend §1; adjustments §2–4; selection/paint §5–6 for GIMP fidelity; and a
  holistic robustness bug hunt in which 19 agents found and fixed 14 confirmed bugs.
- The historical conclusion was GIMP-algorithm fidelity and durable handling of GPU leaks and edge cases.

The recorded product surface included a Photoshop-style keymap, wired menus, a performance pass for
large images and potential tiling, onboarding/sample content, an About dialog, micro-interactions,
status-bar zoom/dimensions/cursor/document-size readouts, error toasts, and cross-feature QA.

**Acceptance requirement:** the product felt cohesive and fast, showed no console errors, supported
shortcuts, and was demo-ready. This is a dated completion record, not a current release certification.
