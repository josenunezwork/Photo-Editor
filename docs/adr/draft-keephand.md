# ADR draft — A project photo's picture is what its stored layers show, and Keep checks against that

- Status: accepted
- Date: 2026-12-29
- Decided by: the coordinator, on the owner's delegation

## Decision

A layer that is painted on holds half-floats; a project stores it in 8 bits. The stored picture of a photo is therefore
drawn from copies of the layers in the 8 bits that are stored (`src/ui/canvas/snapshot/storedLayersPicture.ts`), not from
the layers on the screen. A 16-bit photo stored with its 16-bit copies keeps the picture of those. If the copies cannot be
drawn, the photo is saved all the same, with the picture of its live layers.

Keep still compares to the bit. When the photo on the screen does not match its stored picture, Keep compares once more:

- the photo drawn from its own layers in 8 bits equals the stored picture: it is the photo that was stored;
- or, for a picture stored before this change: that drawing equals the stored version drawn anew from its own layers, to
  the bit, **and** the stored picture is no more than one level off with the same transparency. Where the photo has
  Highlights, the stored picture may be further off: until 29 December 2026 they drew light above white another way.

## What still may not happen

One level of difference alone never lets a photo through: a photo really edited by one level differs from its stored
layers and is refused. Nothing stored is rewritten by the comparison.
