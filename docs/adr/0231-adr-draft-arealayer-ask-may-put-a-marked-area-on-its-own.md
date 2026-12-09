# ADR 0231 — ADR draft (arealayer): Ask may put a marked area on its own layer

Status: draft, proposed by the arealayer lane under the owner's delegation of product decisions. The integrator numbers it.

## Context

With an area marked in Ask (Point, Brush or an editor selection), people ask to "lift this", "put this on its own
layer", "cut this out onto a layer", "duplicate this" or "copy this to a new layer". These are the editor's Layer via
Cut and Layer via Copy, and the usual first step before moving or resizing part of a photo. Ask had no operation for
them, so it refused, and ADR 0230 listed them as not done.

Separately, after a kept "make the background transparent", marking an area left Ask stuck on "The photo changed",
then refused every area edit, and the canvas showed the old background outside the mark. Two causes: the candidate
admission digest refused the now-translucent composite, and the kept transparent-background fill was clipped to the
new editor selection, so outside the selection the photo looked as it did before.

## Decision

- New on-device operation `layer-from-area` with one field, `cut` (0 = duplicate, 1 = lift). It is local only, area
  only, never combined with other edits or protection, and never proposed by a model. On the whole photo Ask asks for
  an area. It is not an amount: strength and "a bit more / less" never apply to it.
- Draft: the photo looks the same. The draft bar says "Lifted to a new layer." or "Duplicated the area." and offers no
  follow-up chips.
- Keep: one History command ("Ask: lifted to a new layer" / "Ask: duplicated the area"). It copies the source pixels
  under the mark at full size into a new raster layer directly above the source ("Lifted Area" / "Area Copy"), with a
  hard edge at 50% mark coverage (no seam when lifted). Lift also clears the source to transparent under the mark.
  The new layer becomes the active, selected layer. Undo removes it and restores the source exactly.
- The source is a single plain, visible, unlocked, full-size raster layer at the bottom of the stack (no mask, clip,
  transform, styles, blend mode or opacity change). Pointwise base effects are copied to the new layer. Layers,
  groups and adjustment layers above are fine: the new layer sits directly above the source, so they composite over
  the same pixels. Refused, before any draft shows, with one sentence saying why and what to do instead (amended
  2026-12-08, liftfix): a bottom layer that is not plain or has a spatial effect (Flatten Image first); a layer
  clipped to the source (it would clip to the new layer instead); a duplicate whose marked pixels are partly
  transparent (it would composite more opaque; lift instead). Keep checks the same rules again.
- A sibling Keep proof checks every pixel: new-layer alpha equals the original inside the mark and 0 outside; for lift,
  new-layer alpha plus remaining alpha equals the original and colour matches; for duplicate, the source is unchanged.
  For both, the visible composite digest must not change. Any mismatch undoes the command and refuses.
- After a Keep, a mark that is still in place shows as an outline, as during the draft, so Ask's area wash never
  tints the kept result. A new mark is washed again.
- Moving or resizing by words stays out of scope. Its refusal now says to put the area on its own layer and drag it
  with the Move tool. "Put it on its own layer" and "Duplicate it" join the area's working examples.
- Kept transparent backgrounds: the admission digest allows translucency when a visible kept transparent
  subject-safe fill is present (and requires visible alpha). Ask-owned proof-stage layers ignore the editor selection
  even when no selection is marked, so a later marquee never clips them.

What still may not happen: no new authority over files or providers; no pixels are written until Keep; Ask never
moves, scales or reorders layers by words.

## Consequences

- A marked object can be lifted or duplicated in one step, then moved with the Move tool.
- Adjustment layers above the photo (a kept transparent background, a kept look) stay above the new layer. A photo
  layer that is not a plain full-size bottom raster (moved, masked, styled, a smart object) is refused before the draft.
- A duplicate of partly transparent pixels is refused before the draft; lifting them is fine.
- With an editor selection as the mark, the editor still limits every layer effect to the selection while it exists,
  so the photo looks different inside and outside the mark before, during and after the draft. That is the editor's
  selection behaviour, not this operation; the kept composite equals the one before Keep in the same view.

## Proof

`layerFromArea.test.ts` (wording, scope, capability, replies), `creativePartnerLayerFromArea.test.ts` (pixel split,
proof, one History step, undo/redo, tamper refusal), and the candidate-adapter and selection-context tests for the
transparent-background fix. In the running app at 1440×900 on drawn photos: selection, Point and Brush marks each
drafted, kept as one History step with the new layer selected, and undid cleanly; on a kept transparent background a
marquee then "blur the face" drafted, kept and undid with the background still transparent.
