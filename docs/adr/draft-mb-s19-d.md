# ADR draft: Free Transform stores a perspective only when it bends the layer

- **Status:** Accepted
- **Date:** 2026-12-22
- **Amends:** ADR 0012 (optional layer quad), the interaction half only. The model and the compositor are unchanged.

## Context

ADR 0012 let a handle drag write the optional `quad`. Every corner, side and body drag did so, including a plain
proportional resize. A quad supersedes offset, size and rotation, so a layer that had only been made smaller lost Heal
and Crop Layer, and Fit and Fill could no longer resize it. A drag on empty canvas also resized the layer's box while
the pointer and the hint said it would turn.

## Decision

1. A drag carries the layer by the map between the frame where it started and where it is now. While the sides stay
   square the layer keeps an offset, a size and an angle. It takes a quad only when they do not.
2. Everywhere outside the box turns the layer. The drag that drew a new box from the layer's top-left corner is gone.
3. Moving and sizing line up with the canvas, other visible layers and visible guides. Snap to Guides switches it off;
   Command or Control lets go of the lines during one drag, and Option does so while moving, as with the Move tool.
4. Shift stops a turn at multiples of 15° measured from upright, not from where the drag began.
5. A shape scaled in proportion has its path rewritten, so its edges stay clean. It is stretched when it has a mask or
   would no longer fit its own layer.
6. Arrow keys nudge in Free Transform. Enter with no drag running returns to the previous tool.

## Consequences

Layers saved earlier with a quad from a plain resize keep it; a later transform that leaves the sides square clears it.
Each release is still one Undo step.
