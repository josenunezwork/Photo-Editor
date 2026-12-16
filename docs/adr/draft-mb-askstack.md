# ADR — Draft — A look asked for on an open crop or turn joins it in the order asked

## Status

Proposed by lane mb-askstack, decided under the owner's delegation on 2026-12-16. Extends
[0134](0134-crop-straighten-geometry.md) and [0165](0165-ask-uses-the-alpha-of-cutout-photos.md) for Ask drafts.

## Context

A person asks "rotate it 3 degrees" and, with that draft still open, "add a vignette" or "brighten it", or the other
way round. Said in one message, Ask makes one compound in the order asked: the frame changes first and the looks after
it are laid out on the new frame, over the whole photo, and the draft is the cropped photo itself. Said one after the
other, the second request was merged into the draft and sorted by kind, so the look came before the frame and lay on
the old frame. Two things then could not be carried through the frame change, and the draft was refused:

- On a light background a look asked for alone is kept to the product through a mask. Only a crop of a photo whose
  own layers it merely moves can cut that mask along. A turn cannot, and neither can a crop of a photo that already
  holds a masked look, whose mask the crop must cut.
- On a layered photo a look is a layer the size of the frame. A crop lays a vignette, grain or pixel pattern out again
  from the new edges, which a draft drawn on the old frame cannot show.

## Decision

When the sorted draft would hold one of those, a follow-up that joins a frame change and looks keeps the order the
requests were asked in, which is the compound one message makes. Its looks lie on the new frame over the whole photo,
Keep applies it as one History command, and the draft shows what Keep makes. Where the sorted draft can be kept, it
stays as it was: a look kept to the product through a crop on a plain photo stays on the product.

In the ordered draft's preview, a look layer that has a mask is moved and turned whole with the photo, as the turn's
own preview shows it, because a preview cannot cut a mask as Keep does. A vignette, grain or pattern held in such a
masked layer is still refused with a crop, as before.

A photo with a see-through background is drawn in place whatever its layer's place is, so its turned background
cannot be shown on a preview of the new frame. A turn there with a vignette, grain or pixel pattern stays refused, and
Ask now says why: turn it and Keep, then ask for the look. The same holds when both are asked in one message. A request refused on an open draft names such a reason
after saying the earlier draft is still there.

## Limits

A look on an area the person marked, a product shadow or centring with a turn, and noise reduction with a crop stay
refused as before. The same compound said in one message on a photo with a see-through background, turned with a
warmer or brighter look, still shows a draft that differs from the kept photo; that is older than this change.

## Evidence

The canvas host tests (`creativePartnerCanvasHost.geometryAndDenoise.test.ts`) fail without the change and cover both
orders, Keep, Undo and Redo on a photo with a masked look and on a light product photo. The Ask checker's known
sequences hold the reproductions.
