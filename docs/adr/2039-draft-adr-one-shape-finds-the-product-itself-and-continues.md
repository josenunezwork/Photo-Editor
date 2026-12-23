# ADR 2039 — Draft ADR: one shape finds the product itself and continues milder backdrops

Date: 2026-12-22

Status: Draft

## Context

`catalogue:one-shape` (ADR 0350) held about two thirds of the photos in three real sets. Most holds were right: scenes,
people and products cut by the frame, textured cloth. Some were not: a plain backdrop with a slow fade, JPEG noise, or a
product close to the photo's edge. The product box also took in captions and cast shadows, which moved the product off
the middle.

## Decision

- The command has its own product finder. Backdrop is what can be reached from the photo's edge without a sharp change
  and stays near one smooth fade over the photo. What is left is sorted into product, cast shadow and lettering.
- The product alone is centered and sized. Shadow and lettering stay in the picture. When they would leave it, the photo is
  moved or made smaller, and the photo is `look` with that reason.
- The strip that a backdrop is continued from gets shallower, from a tenth of the canvas down to 6 pixels, until it is
  plain. The check for a line along the join keeps its limit. A new check refuses soft patches such as cloth and stains.
- Only fine grain is repeated outward, from a new place along the edge each time. Soft marks beside the edge are not.
- A faint line along the outermost 4 pixels of a photo is painted over with the backdrop beside it, only when no pixel of
  it differs by more than 8 of 255 steps, and the row reports it as `frameLine`. Anything stronger may be product, lettering
  or a border and is never painted over. Everything else inside the photo's frame is the scaled photo, unchanged.
- After the backdrop is continued, the color on both sides of every join is compared over the whole photo, including what
  the fit left out. A change of more than 3 steps over 16 pixels makes the photo `look`.
- The search for backdrop starts only from edge pixels near the smooth fade, so a gray part that runs out of the photo is
  held as touching the edge and not taken for shadow.
- There is no `--allow-crop`. A photo larger than the shape is already cropped to it, and only through backdrop.

## Consequences

- Every photo is placed by the new rules, so pictures from an earlier run are made again once.
- Photos whose shadow or a faint watermark sets the size are `look`, not `pass`.
- Hair or cloth that reaches the photo's edge, a product standing on a hard shadow at the edge, and thin lines inside the
  photo's border are still held.
