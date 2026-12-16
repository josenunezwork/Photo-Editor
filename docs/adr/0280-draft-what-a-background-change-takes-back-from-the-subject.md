# ADR 0280 — Draft — What a background change takes back from the subject matte

## Status

Proposed. Extends [0133](0133-conservative-cutout-details.md) for Ask's background
replacement only.

## Context

The subject matte can hold backdrop: the gap in a mug's handle, or a whole soft shadow beside a vase. A background
change then leaves the old colour there. Blank labels, a toy's pale ears and grey metal rails look much the same to a
rule that reads colour, and cutting those damages the product.

## Decision

Product lost is far worse than old backdrop kept. What the colours do not settle stays product.

The correction runs when Ask replaces a background, after the matte is made. The matte itself does not change, because
selections, recipes, batch and saved Looks read it too. Photos with a face are left alone.

One smooth surface is fitted to the clear backdrop and carried on behind the product. It answers three questions:

- **Gap.** A patch ringed by product opens only where its colour equals the surface within the backdrop's own measured
  noise, and never by more than 1.5 % of its light. Rectangles, patches with marks floating in them, clipped white, the
  middle of an even rim, what thin clear walls enclose, and patches under 1 % of the product stay.
- **Shadow held as product.** It is released only where a change of colour, not of brightness, separates it from the
  product, and where it fades outwards.
- **Shadow to keep.** The light a product takes from its floor is laid on the new colour as a share, so no grey comes
  along. It fades to nothing before the frame. A product without a shadow gets none.

The mask holds product and shadow as one share, and the fill must treat them differently: product keeps its own colour,
shadow only darkens the new one. The fill therefore carries a small map of where the shadow lies, about 128 cells on
the short side. Guessing it from the mask around each pixel left pale streaks at full size and spoiled loose hair. A
fill without a map, or with one that cannot be read, draws as fills always have: faces, brushed areas, photos without a
floor shadow, and older files. Crop, rotate, flip and resize move the map with its mask.

Along the outline, a few pixels of lit backdrop are trimmed where the product right behind them is clearly different.

## Limits

- A patch within the backdrop's noise of its colour, at most 1.5 % of its light away, is opened when it is neither
  rectangular, marked nor evenly rimmed. On a JPEG that takes in product whose colour is about 1 % off, one step of 256:
  a padlock's filled loop, or the cream in a jug. A mug's real gap can be as far off, so a closer limit would shut it.
- A gap shaded by more than the backdrop's noise keeps the old colour, and so does a shadow beside a product of the same
  hue as its floor.
- The slab of floor beside a vase stays in about a third of re-saved copies, as it did before this change.
- Batch, saved Looks and Ask's several-photo path still use the shared shadow helper.
