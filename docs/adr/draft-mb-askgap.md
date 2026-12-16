# Draft — What a background change takes back from the subject matte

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

Along the outline, a few pixels of lit backdrop are trimmed where the product right behind them is clearly different.

## Limits

- A patch of exactly the backdrop's colour that is neither rectangular, marked nor evenly rimmed is opened. No evidence
  in the picture separates it from a gap.
- A gap shaded by more than the backdrop's noise keeps the old colour, and so does a shadow beside a product of the same
  hue as its floor.
- Batch, saved Looks and Ask's several-photo path still use the shared shadow helper.
