# ADR 0320 — Draft ADR: sharpening previews are drawn at the photo's size

Decided by: the sharpen-preview lane (product and design decisions are delegated), 2026-12-22.

## Context

While a slider moves, the canvas draws a draft at screen size: it shrinks each layer first and runs the effects on the
small copy. The kept picture does the opposite: effects run on the full photo and the canvas shrinks the result. For
most effects the order hardly shows. Sharpen, Unsharp Mask and Clarity compare a pixel with its neighbours, and the
neighbours differ after a shrink, so between 33 % and 90 % zoom the draft missed the kept picture by up to 13 levels on
average on small print and by up to 45 % in edge crispness on fabric, then jumped when the slider was released.

## Decision

A draft whose visible layers carry an enabled Sharpen, Unsharp Mask or Clarity is drawn at the photo's own size, and
the canvas shrinks it as it shrinks the kept picture (`draftDetailRoute` in `src/engine/askDraftPreview.ts`):

- **Zoomed in** (at most 4 MP visible, and at most half the photo): only the visible part plus the effects' reach.
- **Otherwise, a photo up to 50 MP**: the whole photo, on the main renderer. That is the frame the canvas draws anyway
  when the slider rests, so it reuses the same textures and nothing jumps or is redrawn on release.
- **A larger photo with more than 4 MP visible**: the screen-sized draft, as before.
- **A device that falls behind** (more than 33 ms a frame, 30 a second, twice running): the screen-sized draft, for
  that photo at that zoom.

Each photo-size draft waits for the one before it to finish drawing. Without that the browser queued about six and the
picture trailed the pointer by 60 to 130 ms.

The kept result, exports and drafts without these effects are unchanged, as are drafts at 100 % and above.

## Considered and not taken

- **Strength matched to the shrink.** The edge-safe rule is limited by each pixel's neighbours, so no single strength
  matches lines, print and fabric together.
- **A scale between screen and photo**, to save pixels. Measured worse than the screen-sized draft for light
  sharpening, because the picture is shrunk twice.
- **Photo size in a separate copy at every zoom.** Exact, but it held 730 to 890 MB at 33 % and stalled 50 to 90 ms at
  the start of each drag.

## Consequences

Measured at 1440 x 900 on an Apple M5 Pro, fit to 50 %. On a 24 MP photo a drag draws 60 to 120 frames a second and
follows the pointer within 8 to 37 ms; a frame costs 6 to 19 ms where the screen-sized draft cost 1 to 5 ms. On a 47 MP
photo it draws 40 to 100 a second, and the Unsharp Mask and Clarity radius sliders fall back. At 67 % and above a frame stays under
6 ms, after 20 to 50 ms for the first one.

Photos above 50 MP keep the old mismatch until zoomed in, as does any view a device could not keep up with. The Replace
Background preview keeps the screen-sized draft.
