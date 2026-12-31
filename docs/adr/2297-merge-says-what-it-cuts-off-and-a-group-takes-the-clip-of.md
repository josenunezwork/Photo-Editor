# ADR 2297 — Merge says what it cuts off, and a group takes the clip of its layers

Draft, proposed on 28 December 2026 by the lane that built it; brought up to today's code on 31 December, at the owner's request.

**Why.** Merge kept only what lay on the photo. What a layer had past the edge was gone, and nothing said so. Group took layers off the layer they were clipped to:
the lowest lost its clip and the others clipped to that one. In 60 made-up stacks 63 of 132 groupings changed the picture without a word.

**Merge Down, Merge Layers, Merge Group and Merge Visible.**
- The layers are drawn twice: on the photo, and on a canvas that holds all of them. The photo's own pixels are put into the larger picture, so nothing inside the photo
  changes. The merged layer is as large as that canvas, and what lay outside comes back when it is moved.
- The merged layer keeps the photo's size, and the notice says "What lay outside the photo is cut off.", where
  - the picture ends at the photo's edge, as a photo does that is merged with something hanging over it. In a larger layer a blur would draw in the clear pixels past the
    edge and make the photo's edge see-through;
  - the two drawings differ on the photo, as with a vignette that goes by the middle of the canvas;
  - the larger picture does not fit the graphics card or the memory for one document.
- Flatten and the two Stamps stay as they were: they show what is on the photo.

**Group.**
- When all chosen layers are clipped to one layer that stays outside, the group is clipped to it and they are not. The picture stays, and the grouping window lists no change.
- Chosen together with a layer that is not clipped, or clipped to another, a layer still loses its clip, as before. The grouping window names it; the key and the menu do not.
- Ungroup asks first, because it takes the group's clip away.

**What a person may meet.** A filter that goes by the middle of a layer, such as a vignette, goes by the middle of the larger layer, as on any layer larger than the photo. Over a
see-through or soft-edged base two grouped layers that overlap can look a little different, because two clipped layers cover such a base a little more than one group does.
