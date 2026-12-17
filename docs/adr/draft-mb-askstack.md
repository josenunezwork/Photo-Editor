# ADR — Draft — A look asked for on an open crop or turn joins it, and keeps to its area through the frame

## Status

Proposed by lane mb-askstack, decided under the owner's delegation on 2026-12-16. Extends
[0134](0134-crop-straighten-geometry.md) and [0165](0165-ask-uses-the-alpha-of-cutout-photos.md) for Ask drafts.

## Context

A person asks "rotate it 3 degrees" and, with that draft still open, "add a vignette" or "make it warmer", or the
other way round. Said one after the other, the second request was merged into the draft and sorted by kind, so the
look came before the frame and lay on the old frame. Two kinds of look could not be carried through the frame change:

- On a light background a look asked for alone is kept to the product through a mask, so the white background stays
  white. Only a crop could carry that mask; a turn could not.
- On a layered photo a vignette, grain or pixel pattern is laid out from the frame's edges, which a draft drawn on the
  old frame cannot show.

A first version of this change spread a product look over the whole photo to put it after the frame. That turned a
white background yellow or grey in the draft and in the kept photo. Its preview also moved and squeezed the mask of a
look kept earlier, instead of cutting it as Keep does.

## Decision

A look kept to an area stays on that area through a crop or a turn. The draft cuts the area's mask onto the new frame
with Keep's own geometry transform (`cutAreaMaskOnFrameV1`), and Keep cuts it with the same function, so the draft and
the kept photo agree pixel for pixel. This holds in either order, and in one message on a white backdrop, where a look
over the whole photo would tint the white. On any other backdrop a crop or turn said with looks in one message lays
them over the whole photo on the new frame, as before.

One function, `creativeAssignmentDraftCropFrameV1`, decides how a draft is framed, for both the picture the adapter
shows and the crop frame Ask draws. A frame and looks kept in the order asked are shown as Keep makes them, cropped and
turned, with no crop frame; any other crop is shown on the whole photo with the crop frame over it. A draft the adapter
cannot frame that way is refused rather than shown otherwise. Before this, a crop and a product look said in one message
showed the whole photo with no frame, and Keep then cropped it.

A vignette, grain or pattern still joins the frame in the order asked, laid out on the new frame over the whole photo.
The masks of looks kept earlier are cut onto that frame for the draft by Keep's geometry code
(`cutLookMasksOnFrameV1`), on copies the preview owns, so the earlier look sits where Keep will put it.

A turn keeps an area look this way only while the photo has no masked look yet. Native Keep takes such a mask away
before it is published, and its proof of a turned photo just under 3 MP reads long enough for the recovery copy to put
the mask back. The Keep then cannot roll back. A turn over a masked look is refused as it was before this change, and
the kept photo is left alone.

A photo with a see-through background is drawn in place, so its turned background cannot be shown on a preview of the
new frame. A turn there with a vignette, grain or pixel pattern stays refused, and Ask says why: turn it and Keep, then
ask for the look.

## Limits

A turn after a look was kept to the product is refused, as before. A crop with a new area look over a look kept with a
mask is refused, as before; a crop and a look said in one message on a light photo now reach that refusal too, as the
same requests said one after the other already did. An area the person marked, a product shadow or centring with a
turn, and noise reduction with a crop stay refused.

## Evidence

The canvas host tests (`creativePartnerCanvasHost.geometryAndDenoise.test.ts`) fail without the change. They hold the
white background at 255, 255, 255 in the draft and in the kept photo for ten orders of a look with a crop or turn, show
a draft framed as the kept photo is (cropped itself, or whole under a frame of the kept shape),
place the mask of an earlier look at the same columns in the draft and the kept photo after a crop or turn, and check
Keep, Undo and Redo in one step. The Ask checker compares the draft a person sees (inside the crop frame when Ask
draws one) with the kept photo and reports a different framing, a white background that changes and a masked look that
moves; the masked photo's earlier look is black and white, strong enough to show a move. Its known sequences hold the
reproductions.
