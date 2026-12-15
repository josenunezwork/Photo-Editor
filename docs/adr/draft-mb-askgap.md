# Draft — Ask's background replacement takes back backdrop the subject matte holds

## Status

Proposed. Extends [0133](0133-conservative-cutout-details.md) for Ask's background
replacement only.

## Context

The subject matte opens an enclosed gap only when its colour equals the backdrop's average within a few levels. The gap
in a mug's handle is shaded by the mug, so it stayed product and kept the old colour. The darkest part of the floor
shadow differs from the backdrop as much as a product does, so it stayed as a ragged dark slab. Beside clay that shadow
is also warm, so neither a fixed backdrop colour nor a grey shadow describes it.

## Decision

The correction runs when Ask replaces a background, after the matte is made. The matte itself does not change, because
selections, recipes, batch and saved Looks read it too.

A gap is found by its own colour: the backdrop just outside the product seeds a patch and the patch grows by its own
average. It opens only with one of these:

- the backdrop on the far side of a thin part has the same colour, and is not clipped white;
- the part stands off the product's body, as a handle does, and the colours on its two sides differ only as light and
  shadow do.

A rectangle needs the first and must also have a deep side. A patch with marks floating in it, inside an even rim all
the way round, or inside thin neutral walls that could be glass, stays product.

Shadow under the product is released where it runs on from the floor beside it without an edge, stays nearer that
floor's hue than the product's, covers at most 3 % of the product and ends at a clear edge. Untouched backdrop along the
outline is released a few pixels deep, where the product right behind it is clearly different. Photos with a face are
left alone.

## Limits

These keep their pixels: a ring with an even rim, a frame on clipped white, a handle whose joints are much thicker than
its grip, and a gap in a photo where the matte already holds the whole soft shadow, because the handle then no longer
stands free. Colour cannot separate them from a plate, a label or a window.
