# ADR 2113 — Draft ADR — A masked layer widens with the pixels moved out of it

Decided 24 December 2026 under the owner's delegation of product decisions. Amends ADR 2108, whose last sentence
said that a masked layer does not widen and the moved pixels stop at its edge.

- Selected pixels dropped past the edge of a masked layer widen the layer and its mask together, as they already
  widen a layer without a mask. One Undo brings both back.
- In its new room the mask goes on with the value it has at its edge: a mask that shows at the edge shows what was
  dropped there, and one that hides there goes on hiding. Nothing that was already in the picture changes, a soft
  mask edge included.
- A mask that was moved on its own already hides past its own edge, and its new room does too. When such a mask is
  also feathered the layer still does not widen, because the soft edge would move.
