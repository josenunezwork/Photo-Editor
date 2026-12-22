# ADR 0315 — Flow builds up within one stroke

Status: accepted (lane s11-q1, 2026-12-21). Decided by the lane, on a brief asking for build-up within a stroke.

## Context

The brush followed GIMP's constant paint mode: coverage in one stroke stopped at the Flow. At the default Flow of
35% a stroke stayed at 35% however long it was scrubbed, so Opacity 100% could not be reached.

## Decision

The first dab over a pixel still lays the Flow. Later dabs in the same stroke keep closing the gap to full coverage,
at a rate divided over the dabs of a pass so that spacing does not change the pace. Opacity still scales the finished
stroke and is never passed. The rule covers every tool that stamps through the shared brush: Brush, Pencil, Eraser,
Clone Stamp, Blur/Sharpen, Dodge/Burn, Sponge and Quick Mask.

Flow 100% keeps the old rule bit for bit, including when pen pressure lowers a dab below 100%.

## Consequences

- At Flow 35%, Spacing 10%, Hardness 80%, one pass gives about 41% (it was 35%), three about 56%, ten about 84%. A 100% hard brush builds faster (46% after one pass).
- Strokes below Flow 100% run through the sequential dab shader, which reads the coverage back.
- Stored documents are unaffected: strokes are saved as pixels.
