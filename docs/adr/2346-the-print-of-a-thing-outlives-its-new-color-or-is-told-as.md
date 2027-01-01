# ADR 2346 — The print of a thing outlives its new color, or is told as lost

Status: proposed (1 January 2027)

## Context

`cg.recolor` reads white words on a pale gray box as light of the box. In navy they came out at a tenth of the contrast that white on navy has, and the result said it was fine. Black words on a white box turned navy sink in the same way.

## Decision

- After the new color the thing is searched for print (`print_kept.py`): spots with a steep, nearly closed edge that stand off from what is round them by more than its own unevenness. The dark words in a light label do not count against its edge.
- Where ink and thing differ in color (`TINTED`), how much of a pixel is ink is asked of its color and its light together, and the quieter of the two counts for more. Cases: white words on linen, whose weave has the light of ink and not its color; a white flower on sand, whose folds are as light; a white label with navy words on sand.
- At the rim of a print that is laid back stands the color of the ink beside it and not that of the photo, so no thread of the old cloth shows.
- A light print that would stand off clearly more in its own color is taken out of the photo, the thing gets its color without it, and the print is laid back in the color and light it had.
- That is done only where all of the print was found: 95 % of its border is steep (`EDGED`). Cases that pass: white words on a lamp shade, a speckled mug and a folded box. Cases that do not: a label that a gleam runs into, on a vase and on a ball, and words under a gleam. Those stay as they came out and are told.
- A dark print is never laid back: a hole, a seam and a shade look just like one. With less than 45 % of its contrast left (`GONE`) it is told with its box. Cases: black words on white turned navy and black, red words turned wine, small words on a ribbed vase.
- A spot in the color of the thing itself is its shine or its shade (`SHADE`) and no print. Cases: the shadow of laces on a red shoe, folds of a blue backpack, fur.
- A broad faint shine is not told. In its numbers it is the same as the lighter side of a box or a soft fold, so each plain box would get a doubt.

## Consequences

A recolor takes 0.1 to 2 seconds longer, and twice as long where a print is laid back. Not found, and so not told: a print in a lighter or darker shade of the thing's own color, a label that is hardly lighter than its box where folds cross it, and words that are smaller than a 25th of the thing. Also open, and not told: on coarse linen a large word with a drawing above it is still lost, where a smaller word alone stays; and on a speckled mug the white letters get a ragged rim and now and then a thread, because speckles at their edge are taken for a part of them. The same function in the box programs does not do this.
