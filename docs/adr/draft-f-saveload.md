# Draft ADR: the .gimpshop reader opens what the writer saves

Status: draft (lane f-saveload, 2026-12-07). Decided by the lane under the delegated product rules.

## Context

Three ordinary edits produced a project file that saved without complaint and was then refused on
reopen, so the saved work could not be reached again:

- Duplicate Layer shared the source layer's `effects` and `styles` arrays with the copy, so both
  layers carried the same effect and style ids; the reader refused a repeated effect or style id.
- A raster layer's display `size` is exact geometry (the size fields and Scale Image keep
  fractions, and a layer may be enlarged past the canvas limit); the reader demanded whole pixels
  within the 16,384 px limit for `size` as well as for `sourceSize`.
- An imported stack can carry a layer named ""; the reader required a non-empty name.

## Decision

- Duplicate Layer gives each copied adjustment and layer style a fresh id.
- The reader no longer refuses a repeated effect or style id. The first holder keeps its id and
  each later holder gets a deterministic replacement, so files already saved with repeated ids open
  again. A repeated layer id is still refused: it makes parentage and asset paths ambiguous.
- For a raster layer that states `sourceSize`, `size` may be any positive finite number.
  `sourceSize`, and `size` wherever it stands in for `sourceSize` (older archives, groups,
  adjustments), stay whole pixels within the limit, because those name allocations.
- An empty layer name reads as "Layer" and an empty document name as "Untitled".

## What does not change

The archive layout, manifest fields and version numbers are unchanged; nothing the writer emits
differs except the fresh ids on duplicated layers. Unknown operations, malformed adjustment
parameters, missing assets and repeated layer ids are refused exactly as before.
