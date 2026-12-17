# ADR 0248 — Draft ADR: a kept Ask look is not clipped by a marquee drawn later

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

Four designs were considered:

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
3. **Mark the whole photo layer.** Extend `adjustmentSelection: 'ignore'` from adjustment layers to raster layers.
   This was built second. Review (agy Neon, round 2) found it too coarse:
   - A later Ask edit under a marquee on the marked layer also went unclipped, so its Keep was refused (the
     complement proof saw pixels change outside the selection).
   - An area-only edit marked the layer, so the person's own effects on it stopped following a marquee.
   - Three Keep paths (destructive Keep, full-size subject/frame/shadow Keep, product draft) rebuild the photo layer
     and dropped a layer-level flag.
4. **Mark each kept node.** Add an optional `selection: 'ignore'` to the effect node itself. Only the nodes Ask
   appended for a selection-free whole-photo look carry it; every other node on the layer still follows the live
   selection.

## Decision

Option 4.

- **Model.** `AdjustmentNode.selection?: 'ignore'`.
- **Render.** The effect executor skips the selection clip for a marked node, and the node's cache hash includes the
  marker. `Compositor.documentReadsSelectionTexture` does not read the selection for a layer whose enabled effects
  are all marked.
- **Ask.** The selection-neutral compiler marks the photo layer's own new effects (`affectedEffectIds`) when no
  selection was live while drafting. With a live selection nothing is marked, and nodes kept earlier keep their
  marker. The person's manual effects are never marked. Because the marker lives inside the effect, every Keep path
  that copies the effect array keeps it. The frame's trailing look layer is an adjustment layer marked `'ignore'`.
- **`.gimpshop`.** Effects are saved whole, so the marker is written; the parser accepts only `'ignore'`. A file that
  carries it is written at manifest version 6 or later. A reader older than version 6 refuses it. A version 6 or 7
  reader that predates this change accepts it and drops the node marker, so the kept look falls back to following a
  later marquee (the behaviour before this change); no pixels are lost.

## Consequences

- Document shape, layer count, effect ids, re-admission tier, manual reconciliation, Undo and redo are unchanged.
- A kept whole-photo look stays whole under any later marquee; a later Ask edit under a marquee is clipped to it and
  keeps normally (browser-checked).
- If the person steers a kept node under a live selection, the steered node is a new draft and is not marked: it
  follows that selection, as before this change.
- Editor-menu effects are unchanged.

## Tests

- `creativePartnerSelectionContext.test.ts`: a selection-free compile marks only its own nodes; a live selection marks
  nothing and leaves earlier markers; manual effects are never marked.
- `creativePartnerCandidateAdapter.test.ts`: after Keep on a one-layer photo, the look node carries the marker, and
  after a marquee no enabled unmarked node remains.
- `creativePartnerCanvasHost.geometryAndDenoise.test.ts`: a crop turn keeps the marker on the photo node and marks the
  frame layer.
- `gimpshop.selectionIgnore.test.ts`: the node marker round-trips; a malformed marker is refused.
- Browser: kept "much warmer", then a marquee: warm everywhere. "Much brighter" under the marquee drafts and keeps
  inside the marquee only, with warmth unchanged outside.
