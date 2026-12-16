# ADR 0284 — Draft ADR: noise reduction works on the photo's own pixels

Status: draft (lane mb-denoise, 2026-12-16)

## Context

"Denoise" cleaned a copy of the photo reduced to 1024 px and enlarged it again. On a large photo the enlargement lost
more detail than the noise had cost: the result was further from the clean photo than the noisy one. The cap existed
because the kernel was too slow at full size. Its strength was a fixed number, so it also softened photos that had no
noise, and it treated colour noise like texture.

The same whole-layer runner ignored the active selection, while the dialog said "Respects active selection".

## Decision

1. **Full size.** `photoDenoise` is non-local means on the photo's own pixels, in `native/filters2-wasm` with a
   JavaScript fallback. It has no working-size cap.
2. **Strength comes from the photo.** `measurePhotoNoise` reads the noise per brightness, for lightness and colour
   separately, from the flattest twentieth of the photo's 8 px blocks. Grain that runs one way (wood, ribs, brushed
   metal) is read at its calmer direction. The dialog's `h` scales that measurement; 32 means "as much as was measured".
   A photo without noise hardly changes.
3. **Colour is cleaned harder than lightness**, each with its own match weights.
4. **No seams by construction.** Channels are integer opponent values, so patch sums are exact and a row does not
   depend on the strip or worker band it was computed in. The page measures the noise once and gives it to every band.
5. **Saved recipes keep the old result.** A recipe step and an agent photo action name no parameters. They get
   `savedDefaults`, whose `savedKernel: 1` selects the old kernel, and go on covering the whole layer.
6. **Ask uses the same filter.** Keep hands every pixel to it; the draft cleans a 1792 px picture (896 before) with the
   same window and its own noise measurement; at 896 px it smoothed texture that Keep leaves. The old kernel stays for saved recipes only.
7. **Selections.** `clipsToSelection` in `wholeLayerFilterParams.ts` is one switch per filter. Where it is set, the
   filter still reads the whole layer and only the selected part is written, blended by the selection's own softness.
   - `mb-denoise` added the switch and enabled it for `denoiseImage`.
   - `mb-filterselect` (2026-12-16) enabled it for the remaining 9 local/positional filters (`surfaceBlur`,
     `anisotropicSmooth`, `tvDenoise`, `medianDenoise`, `inkSketch`, `oilPaintImage`, `halftoneImage`,
     `crosshatchImage`, `generateNormalMap`) plus `superpixelMosaic` and `lowPolyImage`, whose regions/triangles are
     local and clip cleanly at hard and feathered selection edges.
   - `pixelSortImage` was changed to `selectionClippable: false` ("Runs on full layer"): it sorts contiguous luminance
     spans across the entire row or column, so clipping the whole-layer output drags unrelated pixels from far outside
     the selection into it.
   - Every filter's dialog claim (`selectionClippable`) now matches its actual clipping behaviour (`clipsToSelection`).
   - **Scope belongs to the filter window.** Only the person at the filter window (`PhotoActionDialog` Apply and live
     preview in `PhotoActionPreviewHost`) passes `selectionScope = 'selection'` and clips to the active selection (using
     the same `mergeInsideSelection` blend in both Apply and preview). Parameterized callers of `WholeLayerFilterActions`,
     `runWholeLayerPixelOp`, and `wholeLayerFilterCoverage` must supply their selection scope explicitly
     (`'selection' | 'whole'`), and parameterless or saved-recipe calls fail closed to `'whole'`.

## Consequences

- A new recipe saved with "Denoise" also gets the old kernel, because a recipe stores no parameters. Giving recipes the
  new one needs a new action id, not a changed default.
- The dialog's preview measures the noise in its reduced picture and uses the full match window. Shrinking has already
  averaged most of the noise away there, so the preview shows less of the benefit than the full-size result.
- Fine lightness noise on strong texture (leather, weave) is kept rather than risk the texture.
- `filters2.wasm` grows from 94.5 to 108.7 kB (40.6 kB gzip). No limit was raised.
- Recipes, project batches (including reopened saved project snapshots that carry a leftover selection), and agent
  `apply-photo-action` steps always run with `selectionScope = 'whole'` for Denoise and all 11 newly clipped filters,
  producing exact whole-layer pixels regardless of any active or saved selection.
- Headless parameterized `run-editor-command` calls (`menuPhotoActionCommand`) name no selection of their own and pass
  `selectionScope = 'whole'`; only the filter window (Apply and live preview) clips to the active selection.
