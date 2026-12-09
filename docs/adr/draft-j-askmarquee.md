# Draft ADR: an Ask whole-photo look sits on its own adjustment layer

Status: draft (lane j-askmarquee, 2026-12-08)

## Context

On a one-layer photo, a person asks Ask for a whole-photo look ("warmer") and keeps it. They then draw an ordinary
marquee, and the kept look disappears everywhere outside the selection. It reads as lost work in the most basic
editor flow.

The cause is where Keep put the look. On a pristine or single-layer source (tiers S0 to S2), the owned-graph
compiler appended whole-photo effects to the photo layer itself. The compositor clips any layer's effects to the
live document selection (`Compositor.documentReadsSelectionTexture`, `applyLayerEffects`). The one exception is an
adjustment layer marked `adjustmentSelection: 'ignore'`. Layered and cut-out sources (S3, S4) already gave
whole-photo work its own adjustment layer, and the selection-neutral compiler marks every owned adjustment layer
`'ignore'`. An earlier fix therefore covered layered photos only.

Two designs were considered:

1. **Own adjustment layer.** Give whole-photo Ask work its own adjustment layer on every tier, the shape S3 and S4
   already use.
2. **Bake on Keep.** Write the look into the photo's pixels at Keep.

## Decision

Option 1. When the graph has whole-photo operations and is not in ordered-stage form, the candidate adapter
allocates an adjustment layer for that work on every tier. The selection-neutral compiler then marks it
`adjustmentSelection: 'ignore'`, so a later marquee never clips it. Area-only work still gets no empty
whole-photo layer.

The compiler keeps admitting effects appended to the photo layer on S0 to S2, for callers that still build that
shape (the series host). It refuses a whole-photo layer on a graph that has no whole-photo work. On S2, the
existing-graph preservation check counts the photo layer's effects as owned only when they really were appended
there.

Why not bake:
- After a Keep, Ask steers from the kept graph ("a bit less", "undo that", the kept-undo restore). Baked pixels
  would lose the parameters that steering edits, and the coordinator's kept baseline would no longer describe the
  document.
- Baking needs a full-size pixel write and a raster history entry for every Keep. That is slow on large photos, and
  the streamed S1 tier was built so that it never holds a full-resolution carrier.
- ADR 0106 keeps the Keep non-destructive. A person can still find, tune, hide or delete the look in Layers.

## Consequences

- A kept whole-photo look on a one-layer photo adds one adjustment layer. Layers now shows two rows where it showed
  one. The layer currently takes the document's name, as the S3 and S4 layers already do.
- A later Ask turn on that photo sees a layered (S3) source. That is the path layered photos already take.
- Manual reconciliation, Undo of a Keep and redo are unchanged. Tests now read the look from the owned layer.
- Effects a person applies to a layer through the editor's own menus still follow the live selection. That is
  editor-core behaviour and is outside this decision.

## Tests

- `ownedGraphCompiler.test.ts`: compiles whole-photo work onto its own layer on a one-layer photo, keeps the
  photo-layer form admitted, and refuses an empty layer for area-only work.
- `creativePartnerCandidateAdapter.test.ts`: after Keep on a one-layer photo, the look is on an adjustment layer
  with `adjustmentSelection: 'ignore'`, and after a marquee no layer's effects read the selection.
