# ADR — Draft — A look asked for on an open crop or turn joins it, keeps to its area through the frame, and holds a white product whole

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

### A white product is held whole, or the look goes on the whole photo

On a light backdrop the product mask was grown inward from the photo's edge through every pixel near the backdrop's
tone. A white product's faces are near that tone, so the mask took most of a white cabinet, a round product inside a
thin light-grey rim or the lit side of a shaded sphere for backdrop. A look then changed only some faces, with hard
steps between them. This happened for a look asked alone, and now also for one said with a crop.

One function, `lightBackgroundProductMaskV1`, decides the mask for both, and the draft and Keep use the same mask.
It also serves the audition and the starter thumbnails.
- **Where the backdrop stops:** it grows only through pixels that are near the backdrop's tone and not on an edge.
  An edge is a step that stays sharp after a slight blur. Shading and soft shadows change gradually and are not
  edges, so the backdrop flows through them.
- **Gaps in an outline:** the backdrop cannot pass through a gap narrower than about a seventy-fifth of the photo's
  short side.
- **Enclosed regions:** a region the product encloses belongs to the product. The exception is an enclosed patch that
  matches the backdrop and is ringed by a thick band of product: that is a hole, such as a handle's, and stays backdrop.
- **The rim:** pixels next to the backdrop fade by how much they differ from it, so the backdrop keeps its value.
- **Coloured products:** when the old flood already holds every part that differs from the backdrop, as with a coloured
  product, its mask is used unchanged.

A trust test catches what stays unsure. The look goes on the whole photo, as one message with a crop did before,
never on part of the product, when any of these holds:
- backdrop left inside the product's bounds differs from the backdrop, per pixel or on average against the backdrop
  beside it on the same rows;
- a patch of backdrop that differs from the backdrop is walled in by the product;
- the product breaks into pieces closer than a tenth of their joint size.

A subject mask that is already stored may settle a product found unsure; none is downloaded or started. A brief that
keeps the backdrop white keeps the mask it always had.

## Limits

A turn after a look was kept to the product is refused, as before. A crop with a new area look over a look kept with a
mask is refused, as before; a crop and a look said in one message on a light photo now reach that refusal too, as the
same requests said one after the other already did. An area the person marked, a product shadow or centring with a
turn, and noise reduction with a crop stay refused.

On a backdrop that is not clipped to white, with sensor grain and a slope, the mask can still miss a white face that
sits within a level of the backdrop beside it. In that case the face is no different from the backdrop in the pixels.
A product cut by the photo's edge whose tone is that close to the backdrop is not found at all, as before. Crop
placement, look statistics and the recorded role atlas still read the old flood. The decision takes about a quarter
of a second at 1500 pixels, once per request; previews reuse it.

## Evidence

The canvas host tests (`creativePartnerCanvasHost.geometryAndDenoise.test.ts`) fail without the change. They hold the
white background at 255, 255, 255 in the draft and in the kept photo for ten orders of a look with a crop or turn, show
a draft framed as the kept photo is (cropped itself, or whole under a frame of the kept shape),
place the mask of an earlier look at the same columns in the draft and the kept photo after a crop or turn, and check
Keep, Undo and Redo in one step. The Ask checker compares the draft a person sees (inside the crop frame when Ask
draws one) with the kept photo and reports a different framing, a white background that changes and a masked look that
moves; the masked photo's earlier look is black and white, strong enough to show a move. Its known sequences hold the
reproductions.

`lightBackgroundProduct.test.ts` and the white cabinet cases in the canvas host tests fail with the old flood. They
cover a panelled cabinet and a round product in a thin rim held whole, a handle's hole kept as backdrop, a coloured
product with and without a shadow given exactly the old mask, and a fading face or a product in two pieces sent to the
whole photo. The same cabinet is held whole for a look alone and with a crop. The checker's `cabinet` photo, a white
cabinet on white, fails a kept look that changes between 3% and 95% of the product.
