# Draft: Lock Transparent Pixels keeps coverage for every pixel tool

Decided by the neon5 lane, 2026-12-25 (delegated design choice).

## Decision

With Lock Transparent Pixels on, Gradient, Healing Brush (Sampled and Spot), Clone, Blur, Sharpen, Smudge and Liquify
no longer refuse the layer. Each does its own work, and then the layer's coverage (alpha) is put back from the
stroke's backup, bit for bit, in one rule (`src/ui/canvas/pixelOps/keepCoverage.ts`). The tool's straight color is
kept where it painted; where the tool emptied a pixel, or the pixel was empty, the old pixel stays whole, so nothing is
pulled in from empty surroundings.

## What may now happen

These tools change the colors of a layer whose transparency is locked. One stroke or one gradient is still one History
step, and one Undo removes it.

## What still may not

The coverage of a locked layer does not change. Eraser still paints the background color. A fully locked layer, or one
in a locked group, still refuses with its Unlock button.

## Known limits

The coverage is put back when the stroke ends; the live preview during a drag can show coverage change for that drag.
Spot Healing works on 8-bit pixels for its dabs, as it does on any layer, so its kept coverage is exact at 8 bits.
