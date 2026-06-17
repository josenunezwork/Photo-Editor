MILESTONE M5 — Import / export, native project format, and the full history system.

READ FIRST: `AGENTS.md`. Builds on M1 (Document/Layer model, ResourceManager, image open in `lib/image`),
M2 (history/command stack), M3 (adjustment nodes), M4 (raster layers/masks). This milestone makes work
persist and undo/redo bulletproof.

## A. Import
- **Open** PNG / JPEG / WebP via: File ▸ Open picker, drag-and-drop anywhere on the canvas, and paste
  (Ctrl/Cmd+V) from clipboard. (M1 added basic open — extend/robustify.) Large images: cap to GL
  `maxTextureSize`, warn if exceeded. "Open as layers" / "Place" adds the image as a new layer in the current
  doc (vs. New from image). EXIF orientation respected if easy (P1).
- **New document** dialog: width/height (px), background (transparent/white/FG/BG), preset sizes, DPI.

## B. Export
- **Export As** dialog (File ▸ Export, Ctrl/Cmd+Shift+E): format (PNG / JPEG / WebP), quality slider for
  JPEG/WebP, dimensions readout, transparency note for JPEG. Renders the FULL composite (all layers/blend
  modes/adjustments, linear→sRGB) at document resolution by compositing into an output FBO and `readPixels` →
  encode via canvas `toBlob`/`OffscreenCanvas`. Download via an anchor. Honor color (no double gamma).
- **Quick export PNG** menu item. Flatten/merge-visible to produce the export buffer.

## C. Native project format (.gimpshop)
- Save (Ctrl/Cmd+S) / Save As: serialize the Document — a JSON manifest (doc size, dpi, layer tree with
  name/type/opacity/blendMode/visible/locked/offset/mask flags/adjustment nodes+params/group structure/active
  layer/selection bounds) PLUS each raster layer's pixels and each mask as PNG blobs, packaged into a single
  ZIP (`.gimpshop`). Use a tiny zip implementation (e.g. `fflate`) — add the dep.
- **Open** a `.gimpshop`: unzip, rebuild the Document + all layer/mask textures via ResourceManager, restore
  adjustment nodes, selection, viewport. Round-trip must be lossless for raster (PNG) + exact for metadata.
- Recent files (localStorage of names; re-open requires re-pick — note the browser limitation).

## D. Full history system (expand M2's stack)
- Robust global undo/redo: deep stack with configurable depth, memory-aware (cap snapshot memory; drop oldest).
  Coalesce continuous gestures (paint stroke, slider drag) into single entries. Correct inverses for raster
  (tile snapshots), model (layer ops/adjustments), and selection changes.
- **History panel** (replace M0 placeholder): live list of real states with labels + icons, the current state
  highlighted; click any entry to **jump** to that state (non-linear undo: re-applying forward/back). "Step
  backward/forward" menu items + shortcuts. Clear history option.
- Edit menu wired: Undo/Redo labels show the next action name (e.g. "Undo Brush").

## E. Status bar + plumbing
- Real document memory estimate, dirty/saved indicator in the title, "unsaved changes" guard on
  close/new/open (beforeunload + in-app confirm dialog).

## Acceptance / verify
- `npm run build` clean, dev boots, **zero** console errors.
- Open (picker/drag/paste) → edit (layers/adjustments/paint) → Export PNG/JPEG/WebP yields a correct,
  color-accurate file at full resolution. New-doc dialog works.
- Save `.gimpshop` then reopen in a fresh load → layers, masks, blend modes, opacities, adjustment nodes,
  groups, and selection are all restored faithfully.
- Undo/redo is robust across EVERY operation type; History panel lists real states and jumping works;
  Edit menu shows action names; unsaved-changes guard fires.

In your final message: list changed/new files, confirm build + clean console + round-trip results, note deferrals.

## Guardrails
- No backend (all client-side; downloads via blob URLs, opens via File API). No canvas2d compositing for the
  export render (composite via WebGL, readPixels, then encode). TS strict, no `any`. Keep M1–M4 intact.
- `.gimpshop` must be self-contained and lossless for raster layers.
