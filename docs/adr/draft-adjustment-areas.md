# Draft ADR: an adjustment belongs to the area it was made in

Status: draft (lane hx-adjustselect, 2026-12-22). A product ruling; the design was approved before it was built.
Supersedes the live clip described in ADR 0248, whose node and layer markers now only say "whole layer".

## Context

The compositor clipped every adjustment by whatever was selected at that moment. Drawing a marquee took a finished Auto
Contrast away outside it, and Deselect spread an adjustment made in a marquee over the whole photo, on screen and in the
exported file, with nothing in History to show why.

## Decision

- An adjustment (`AdjustmentNode`) may carry `area`: a record id and a map from the unit square over the effect's own
  pixels to the record's pixels. No area means the whole layer. The live clip is gone; the renderer reads the selection
  for no adjustment.
- The area is taken from the selection when the adjustment is added, by one helper (`addAdjustments`,
  `stampAdjustmentArea`) that every add path and every preview uses. Select All means no area. Changing settings never
  changes the area; Use Current Selection and Cover Whole Layer do, as one Undo step each.
- A record is 8-bit coverage, cropped to its bounds, in the stored-selection format, and never changes. Adjustments made
  under one selection share it. No area is too large by itself: an area takes at most a quarter of the memory of the
  selection it comes from. All areas of one document together may take 256 MB, one soft area over a 16,384 pixel square;
  past that an add is refused with a message. Opening a file is never refused for this, and never switches one off.
- Records live in a registry beside the document (`adjustmentAreaRecords.ts`), not in a document field: Ask clones documents and
  writes them as JSON on hot paths, and coverage bytes must not travel along. A record lives while a document, an Undo
  step or an open tab still uses it, and only used records are saved. History and open tabs bill them.
- The map covers the unit square, so Image Size and reduced previews need no change. Operations that move pixels inside a
  layer (flips, turns, layer crop, text boxes, Ask's frames) rewrite it through `remapAdjustmentAreas` or
  `rebaseAdjustmentAreas`. `adjustmentAreas.table.test.ts` names each one.
- An adjustment layer or a group moved, sized, turned or flipped together with a photo, as a group or as several selected
  layers, takes its areas along. An adjustment layer moved by itself does not: its area stays on the picture below it,
  because that is what it was made over. Only its linked mask moves. Align and Distribute follow the same rule: selected
  beside its photos, an adjustment layer keeps each area on the photo it lies on.
- When the graphics card refuses an area's texture, the screen may show that frame without the adjustment. Everything that
  reads or bakes pixels goes through `Compositor.composite` or the layer samples, which draw once more and then fail.
- A person's save to Projects does not fail over its picture. The version is stored with every layer and marked
  `withoutComposite`; exports and previews of it have no picture until the photo is saved again. Older builds cannot open
  such a version.
- An adjustment whose record is missing or damaged stays, switched off, and every way of opening the file says so. It is never widened.

## Files

`.gimpshop` version 9 is written when a document has an area, or is saved with a live selection beside a whole-layer
adjustment; older builds refuse it instead of clipping it wrongly. Other files keep their version and bytes. A file below
version 9 meant "clipped by the selection saved with it", so its unmarked adjustments get that selection as their area.
Crash recovery and project versions keep the records beside the document and read older copies the same way.

## Consequences

- Changing the selection renders no layer again. An adjustment with an area costs one mixing pass, as the live clip did.
- A recorded automation reads the area of the adjustment, not what was selected while it was tuned, and no longer asks
  about that selection. An area that has moved since, or was made before the recording's History, says it cannot be repeated.
- Agent adjustments still refuse while something is selected.
- PSD files carry no areas: the exported picture is right, and the adjustment is not editable there, as before.
- Not done: painting the edge of an area, areas inside saved looks, writing areas as PSD masks.
