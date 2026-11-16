# ADR 0143 — Decisions taken while landing the MAGIC9 lanes

Status: Accepted — decided by the planning session under the owner's delegation.

## Decision

These product and budget decisions were taken by lanes or at merge on 2026-11-15 and 2026-11-16 and are
recorded here once, so that no later round treats the old behaviour as the rule.

Weight and loading
- Photoshop file interop loads on first use, not at install. Install precache limit 1,460 kB.
- First-use code outside Ask may total 780 kB gzip (was 720): it is paid only by the person who opens that feature.
- Boot limit 680 kB and entry limit 320 kB (were 700 and 340). Projects, recovery review, Color Range, the document
  finder, selection-outline and wand calculations, async readback and the Undo spill store load on first use.

Ask
- A background request on a photo with no clear subject falls back to a whole-photo treatment and says so (amends 0140).
- Private subject masks admit every on-device treatment; an explicitly marked area replaces white-background protection.
- The subject worker is a classic worker warmed at idle.
- The product catalogue treatment set was cut to the ones that pass the real-photo audit (amends 0132).

Editor
- Free Transform: a corner drag scales; perspective is an explicit Distort mode (amends 0012).
- Duplicate Layer acts immediately; Apply Mask and other successful operations return to the photo with a notice.
- Notifications: two visible cards at most, eight seconds each, resolved conditions retire, history is unbounded.
- Curves has presets, an on-photo picker and an Alpha channel; the graph comes before presets.
- Layer masks: backslash shows the mask as an overlay; mask commands carry explicit ids.
- Inspector effects show a strength pill; a duplicated effect takes a numbered name.
- Pro dock: a person-placed divider is never moved; with an adjustment selected the Inspector is offered its editor's
  height and Layers keeps two rows below 760 px of dock, three above. Layers search, filters and Layer Tools sit behind
  Find. Adding an adjustment selects only the new layer unless a multi-selection was deliberate.
- PNG export favours speed: about 75% faster for about 13% larger files.
- Opening a large photo shows a base image first; edits wait for the full pixels.
- Opening another photo pages the current document to local storage; the fixed per-tab byte refusal is removed.
- Image Size, Flip and Rotate on large documents run tiled with native half-float Undo on disk; Rotate 180° is added.
  An enlargement the GPU cannot allocate is refused before anything changes.
- Recovery stores pixels content-addressed and incrementally and honours the origin quota; a document that stops being
  protected gets its own notice, retired when protection returns.
- Raster edits leave every texel outside their retained Undo tiles bit-identical; paint passes sample nearest and skip
  zero coverage.
- Brush size reaches 1,000 px.

## Reason

Each item removes a refusal, a wait or a blocking dialog met on real 12–50 MP photographs, or keeps start-up weight
inside its limit without removing a feature.

## Consequences

Speed claims above are lane measurements, not gate measurements. The two engine-layer imports of the tile codec from
`src/ui/canvas/pixelOps` are a known layering debt to be removed by moving the codec under `src/lib`.
