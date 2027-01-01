# ADR 2299 — Merge says what it cuts off, and a group takes the clip of its layers

Draft, proposed on 28 December 2026 by the lane that built it; brought up to today's code on 31 December, at the owner's request.

**Why.** Merge kept only what lay on the photo. What a layer had past the edge was gone, and nothing said so. Group took layers off the layer they were clipped to:
the lowest lost its clip and the others clipped to that one. In 60 made-up stacks 63 of 132 groupings changed the picture without a word.

**Merge Down, Merge Layers, Merge Group and Merge Visible.**
- Where something can reach past the photo, the layers are drawn twice: on the photo, and on a canvas that holds what they, their shadows, glows, outlines and effects can
  reach. The photo's own pixels are put into the larger picture, so nothing inside the photo changes. The merged layer is as large as what was drawn there, and what lay
  outside comes back when it is moved.
- What lies outside is read from those pixels, not from the size of the layers. Where a mask hides it all, the merged layer keeps the photo's size and nothing is said.
- The merged layer keeps the photo's size, and the notice says "What lay outside the photo is cut off.", where
  - the picture ends at the photo's edge, as a photo does that is merged with something hanging over it. In a larger layer a blur would draw in the clear pixels past the
    edge and make the photo's edge see-through;
  - the two drawings differ on the photo, as with a vignette that goes by the middle of the canvas;
  - the larger picture does not fit the graphics card or the memory for one document. Then 256 pixels round the photo are looked at, and a layer that reaches further counts
    as cut off.
- A blur that lies over a photo which fills the canvas repeats the photo's edge. Nothing lay outside there, so nothing is said.
- Flatten and the two Stamps stay as they were: they show what is on the photo.
- Where effects or styles are merged into pixels, the photo is compared before and after, also when nothing foresaw a change. If it changed and nothing else was said, the
  notice says "The photo looks different.", with Undo. Words with Bevel & Emboss are such a case, by 20 of 255 levels.
- Merge and Group speak of a changed photo from 16 of 255 levels, one number in `looksDifferent.ts`. Of 15 notices on clipped layers 12 were about changes of 14 levels or
  less, which nobody sees.

**Group.**
- When all chosen layers are clipped to one layer that stays outside, the group is clipped to it and they are not. The picture stays, and the grouping window lists no change.
- Chosen together with a layer that is not clipped, or clipped to another, a layer still loses its clip, because a layer in a group cannot be
  clipped to one outside it. The grouping window names it. The key, the menu and the Layers panel compare the photo before and after, and say "The photo looks different",
  with Undo, when its pixels changed. They do the same when a group passes a layer that lay between its own.
- Ungroup asks first, because it takes the group's clip away.

**What a person may meet.** A filter that goes by the middle of a layer, such as a vignette, goes by the middle of the larger layer, as on any layer larger than the photo. Over a
see-through or soft-edged base two grouped layers that overlap can look a little different, because two clipped layers cover such a base a little more than one group does.

**Known limits.**
- Pixelize lays its blocks by the place on the canvas, and a merge keeps the blocks as they lie. The photo is the same before and after, so nothing is said. But the merged
  layer, moved later or on a larger canvas, does not lay its blocks anew as the layer with the effect did: with blocks of 40 that was up to 2,400 pixels and 115 of 255
  levels. This holds for every effect that goes by the place on the canvas.
- Words with an Outer Glow that hang over the edge are cut off, and the notice says so, though they would fit.
