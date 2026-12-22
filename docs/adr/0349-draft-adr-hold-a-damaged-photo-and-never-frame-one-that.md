# ADR 0349 — Draft ADR: hold a damaged photo, and never frame one that could not be cut out

- Status: accepted (decided by the lane under the owner's delegated product decisions, 2026-12-22)

## Context

`catalogue:fix` reported photos it had damaged as `corrected-partly`, and a few as finished. `marketplace:batch` placed a
photo it could not cut out, backdrop and all, in a white border. In both cases a person had to find the bad files.

## Decision

1. Both commands end every photo as `pass`, `look` or `held`, with a `reason`, next to the existing fields. The mapping is
   in the manual ([catalogue consistency](../manual/catalogue-consistency.md), [catalogue](../manual/catalogue.md)).
2. `scripts/catalogue/photoDamage.ts` compares source and result on the device, on one grid. It looks for missing parts,
   old backdrop, pale parts turned white and ragged lettering. Each finding has a reason, a box and a measure with its limit.
3. `marketplace:batch` writes no picture for a photo it could not cut out, unless the photo already stands on white. A
   damaged cutout goes to `held/<profile>/`, so `images/<profile>/` never contains it.
4. A checker rule that fails leads to `look`, not `held`. Most on-device cutouts miss at
   least one rule or count as uncertain, so holding on them would hold nearly every photo. The rules judge the finished
   picture before JPEG rounding; the written file is compared with that picture, block by block, before it is saved.
5. Runs nested in `catalogue:prepare` keep their own rules. A supplied mask is trusted and not checked for damage.
6. Exit codes keep their meaning. A held photo needs review in `catalogue:fix`, and fails `--on-error fail` in the batch.
7. A picture that an earlier run put in `images/` moves to `held/` when the photo is held now.

## Limits

Set by eye on 305 real photos, three sets (m, s, v). Raising a limit lets the named photo through.

| Limit | Decided by |
| --- | --- |
| `outlineLost` 0.4 | m81 at 0.42 held; clean photos reach 0.15 |
| `clearOutlineLost` 0.9 (cutouts) | s97 at 0.96; lower values hold clean cutouts that dropped a soft shadow |
| `thinOutlineLost` 0.28 (cutouts) | s73 at 0.52, a white lid; s21 at 0.36, a white flower; clean cutouts reach 0.18, a crumb |
| `outsideFrame` 0.15 | s110 at 3.91, a line of text below the new frame |
| `outlineDrawn` 0.3, `outlineDrawnTotal` 1 | s4 at 0.33; v12 at 1.67, cream trousers |
| `lettering` 0.3 | m14 at 0.41, s12 at 0.56 |
| `cutBackdrop` 0.05 | m56, a shadow cut off in a straight line |
| `backdropArea` 0.7 | s11 at 0.76 |
| `whitenedArea` 0.35 | m14 at 0.45; m15, clean, reaches 0.28 |
| `holeOutline` 0.2 (cutouts) | torn labels at 0.25 and 0.33; clean cutouts reach 0.14 |

## Consequences

The check measures outlines and color, not meaning. It holds some good photos (a product that fades out at the frame's
edge, a white paper margin on white) and misses faint losses and a dark fringe left around a cutout (m109 is only `look`).
A full-frame artwork is held by the batch, because it has no backdrop to cut away. Comparing takes well under a second.
