# ADR 2121 — Draft ADR: an outline is checked against the photo before it is released

Status: draft. The integrator numbers it.

## Context

Pictures left as Ready with old backdrop along the product, crumbs of it on a patterned edge, dark slivers, or a torn
grey shadow. The checks could not see them: everything inside the outline counted as product, the ring outside it was
judged by an average over the whole outline, and the pixels of a kept shadow were not judged at all.

## Decision

- `mendOutline` (`src/lib/marketplace/outlineFromPhoto.ts`) reads each side of an outline by the colours deep on that
  side near the same spot. Backdrop that was taken in goes, product that was left out comes back, and only where the
  photo itself steps along the new edge. It runs on the outline before framing, so a draft and its full size agree.
- Backdrop the colour of the new background shows nothing and is not a fault. On white sheets the outline is not cut back.
- Missing product comes back nearly whole or not at all: given back in patches it leaves bumps.
- What is still wrong afterwards is held with its picture, as `background-residual` or `edge-disagreement`.
- An outline that was far off is held with its mended picture, even when the mend looks right.
- Six or more pinholes in the product's own colour are its stitches: they are filled, and the render does not open them.
- Prepare leaves a torn kept shadow out, as Methods already did.
- A rim no deeper than an edge's own softness (2.5 working pixels), as an outline drawn on a model's coarser grid has, may
  be mended but does not itself hold a photo; past that depth little is allowed. A pixel is a fault only when it reads so
  itself, not when its neighbours do. A shallow change that would make the outline longer is a notch, and is taken back.
- A patch in the backdrop's colour stays when it runs on into the product (a highlight, a stripe) or is all that joins two
  parts of it (a band round a thin ring). It counts against the outline only when it has the backdrop's very colour.

## Consequences

- An outline the check finds right keeps its exact bytes.
- A product in the backdrop's own colour cannot be mended this way. It may be held though its outline is right, or leave
  with a thin rim of old backdrop that nobody can tell from it.
- Clear glass and photos with their own transparency are not checked: glass shows the backdrop, and the other outline is
  the vendor's.
