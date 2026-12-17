# ADR 0289 — ADR — Draft — A look asked for on an open crop or turn joins it, keeps to its area through the frame, and adds the white faces the flood missed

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

### The flood's mask, plus the white faces it missed when they are certain

On a light backdrop the product mask is the flood grown inward from the photo's edge through every pixel near the
backdrop's tone. A white product's faces are near that tone, so the flood can take some faces of a white cabinet for
backdrop, and a look then changes some faces and not others. An earlier version of this lane replaced the flood with
its own mask and sent anything unsure to the whole photo. On real shop photos that made the white backdrop grey or
cream on many photos where the flood was fine, and greyed white beside lettering. So the rule now is: never worse than
the flood, by construction.

One function, `lightBackgroundProductMaskV1`, gives the mask for a look asked alone and for one said with a crop or
turn, for the draft, Keep, the audition and the starter thumbnails. It returns the flood's mask exactly, with faces
added only where they are certain:
- **A face** is a region the flood left entirely to the backdrop (coverage 0, so the flood's own soft edge is never
  touched), away from edges, which a backdrop that stops at edges and cannot pass narrow gaps does not reach. Its
  middle tone differs from the backdrop by at least five levels and four more than the backdrop's own spread.
- **Backdrop stays backdrop:** from the edge-bounded backdrop, every pixel in the backdrop's own tone that it reaches,
  however narrow the way, stays backdrop. The white between letters, the gaps between pieces and the white along an
  outline are never added.
- **A face is certain** when it meets edges all round: at most 3% of its rim meets the backdrop with no edge between
  them, and none of that is inside the face. A small enclosed patch (a highlight, a seam) joins it; a wide patch in the
  backdrop's tone ringed by edges is a hole and stays as the flood had it.
- **Per product, all or nothing:** a product (what the edge-bounded backdrop leaves, eight-connected) gets its faces
  only if the flood holds some of it and every face of it is certain. A face that is not, or a patch that runs into a
  face with no edge but cannot join it (glare reaching the backdrop), leaves that product exactly as the flood had it.
- **The rim** of an added face fades by its place between the backdrop and the face beside it, so the backdrop keeps
  its value.
- **A stored subject mask** can only keep a face out where it disagrees; it never adds one, and nothing is downloaded.

A look asked alone always uses this mask. A look said with a crop or turn keeps to the product only when the mask
holds it whole: no face left unsure, no walled patch unlike the backdrop, and at most 2% of the product left out while
unlike the backdrop (or what is left out looks like the backdrop on average). Otherwise it goes on the whole photo, as
one message with a crop did before. A brief that keeps the backdrop white keeps the flood, as before.

## Limits

A turn after a look was kept to the product is refused, as before. A crop with a new area look over a look kept with a
mask is refused, as before; a crop and a look said in one message on a light photo now reach that refusal too, as the
same requests said one after the other already did. An area the person marked, a product shadow or centring with a
turn, and noise reduction with a crop stay refused.

A white product the flood holds none of fully (a faint rim it floods through, or nothing darker than its soft ramp)
stays as the flood had it, and so does a product with any face that is not certain: on the reviewer's 181 shop photos
156 stay identical to before for a look asked alone, and 25 gain the faces they missed. A hole the flood cannot reach stays held, as before. On a
backdrop with grain and a slope that is not clipped to white, faces within a level or two of the backdrop are not
found. Crop placement, look statistics and the recorded role atlas still read the flood. The decision takes about a
quarter of a second at 1500 pixels, once per request; previews reuse it.

## Evidence

The canvas host tests (`creativePartnerCanvasHost.geometryAndDenoise.test.ts`) fail without the change. They hold the
white background at 255, 255, 255 in the draft and in the kept photo for ten orders of a look with a crop or turn, show
a draft framed as the kept photo is (cropped itself, or whole under a frame of the kept shape),
place the mask of an earlier look at the same columns in the draft and the kept photo after a crop or turn, and check
Keep, Undo and Redo in one step. The Ask checker compares the draft a person sees (inside the crop frame when Ask
draws one) with the kept photo and reports a different framing, a white background that changes and a masked look that
moves; the masked photo's earlier look is black and white, strong enough to show a move. Its known sequences hold the
reproductions.

`lightBackgroundProduct.test.ts` and the white cabinet cases in the canvas host tests fail with the flood alone.
They cover a panelled cabinet held whole and a handle's hole left as the flood had it. Rows of caption lettering beside
a product, a faint patch walled in by drawn lines, a coloured product with and without a shadow, a fading face, a
product in a rim the flood floods through and a stored mask that disagrees all keep exactly the flood's mask. A crop on
the fading face puts the look on the whole photo. The checker's `cabinet` photo, a white cabinet on white, fails a kept
look that changes between 3% and 95% of the product.

On the reviewer's 181 shop photos (`darken it` and `make it warmer`, each asked alone, in the app), the result is the
same as before or better by eye at full size, with a third of the photos held back from tuning and the corners of the
white backdrop unchanged on every one.
