# ADR 2108 — Draft ADR — With an area selected, the Move tool moves the pixels in it

Decided 24 December 2026 under the owner's delegation of product decisions. No earlier decision covered it: the
Move tool moved the whole layer and left the outline behind.

## What happens now

- A drag with the Move tool, or an arrow key (Shift: 10 px), cuts out the selected pixels of the active layer and
  moves them with their outline. Option-drag leaves the originals and moves a copy. Soft edges stay soft, and the
  hole is the one Delete leaves. A mask stays where it is.
- A press inside the area takes the active layer's pixels, whatever Auto-select would pick on top of it. Outside
  the area Auto-select chooses the layer as before.
- One drag, or one run of arrow keys, is one History step for the pixels and the outline. Escape or Undo during a
  drag puts everything back and writes no step.
- The same outline can be dragged again without taking what lies under it. This lasts until History holds
  another edit, or another tool is chosen.
- Pixels are never resampled: on a scaled or turned layer the step is rounded to the layer's own pixels.
- Pixels dropped outside a small layer, or past the canvas edge, widen the layer to hold them.

## What still moves whole

Text, shapes, Smart Objects, groups, several selected layers, a layer in a bent perspective, a chosen mask, and a
layer whose every pixel on the canvas is selected. An outline that lies over such a layer goes along with it; an
outline somewhere else stays. A masked layer does not widen, so there the pixels stop at the layer's edge.
