# Draft ADR: a kept Ask look is not clipped by a marquee drawn later

Status: draft (lane j-askmarquee, 2026-12-08)

## Context

On a one-layer photo, a person asks Ask for a whole-photo look ("warmer") and keeps it. They then draw an ordinary
marquee, and the kept look disappears everywhere outside the selection. It reads as lost work in the most basic
editor flow.

On a pristine or single-layer source (tiers S0 to S2), Ask Keep appends whole-photo effects to the photo layer. The
compositor clips every layer's effects to the live document selection at render time
(`Compositor.documentReadsSelectionTexture` and both effect paths). The one exception was an adjustment layer marked
`adjustmentSelection: 'ignore'`. Layered and cut-out sources (S3, S4) already put whole-photo work on such a layer,
and the selection-neutral compiler marks it.

Three designs were considered:

1. **Own adjustment layer.** Give whole-photo work its own `'ignore'` adjustment layer on every tier, as S3 and S4 do.
   This was built first. Review (agy Neon, round 1) found four real problems:
   - A kept photo re-admits as S4, which locks out crop, straighten, denoise, subject and background work, mark
     removal and model-origin Ask.
   - The frame-subject and product Keeps assume a one-layer anchor. One silently dropped the look layer; the other
     refused.
   - A later crop Keep in the same session duplicated effect ids across layers, which breaks `.gimpshop` parsing.
   - A whole-photo draft made under a live selection changed pixels outside it, so the complement proof refused Keep.
   Each fix would reach a different subsystem.
2. **Bake on Keep.** Write the look into the photo's pixels. After a Keep, Ask steers from the kept graph ("a bit
   less", "undo that", manual reconciliation of the kept values, the kept-undo restore), and baked pixels lose the
   parameters all of these edit. It also needs a full-size raster write per Keep, which the streamed large-photo
   tier was built to avoid. ADR 0106 keeps Keep non-destructive.
3. **Mark the photo layer's effects whole.** Keep the document shape exactly as it is, and extend the existing
   `adjustmentSelection: 'ignore'` marker from adjustment layers to raster layers: a raster layer carrying it renders
   its effects without the live selection clip.

## Decision

Option 3.

- **Compositor.** `documentReadsSelectionTexture` and the raster-layer effect path skip the selection clip for any
  layer marked `'ignore'`. Before, the skip applied to adjustment layers only.
- **Ask.** The selection-neutral compiler marks the photo layer `'ignore'` when a whole-photo look is appended to it
  and no selection was live while drafting. With a live selection, the look keeps following that selection, as
  before; the complement proof depends on this. The frame installer carries the marker on crop and straighten turns,
  and the frame's trailing look layer is marked too.
- **`.gimpshop`.** The marker is now accepted on raster layers as well as adjustment layers. Writing it already
  raised the manifest to the version that carries it, so an older reader never silently drops it.

## Consequences

- The document shape, layer count, effect ids, re-admission tier, manual reconciliation, Undo and redo are unchanged.
  Only one layer property is added.
- Effects a person later adds to that same photo layer from the editor's own menus also ignore a marquee. That is
  consistent: the layer's look was kept whole.
- Raster layers without the marker behave as before. Effects added from the editor's menus to an unmarked layer
  still follow a live selection drawn later. That is editor-core behaviour outside this decision.
- If a selection is live while drafting, the kept look stays tied to that selection, as it was before this change.

## Tests

- `creativePartnerSelectionContext.test.ts`: a selection-free whole-photo compile marks the photo layer, and is
  otherwise identical to the plain compiler; under a live selection nothing is marked.
- `creativePartnerCandidateAdapter.test.ts`: after Keep on a one-layer photo, the photo layer carries the marker, and
  after a marquee no layer's effects read the selection.
- `creativePartnerCanvasHost.geometryAndDenoise.test.ts`: a crop turn's photo layer and frame layer both carry it.
- `gimpshop.selectionIgnore.test.ts`: the marker round-trips on a raster layer.
- Browser: kept "much warmer" on a one-layer sample photo stays across the whole canvas with a marquee drawn. Clearing
  only the marker brings back warmth inside the marquee only.
