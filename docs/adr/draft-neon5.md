# Draft: Lock Transparent Pixels keeps coverage for every pixel tool

Decided by the neon5 lane, 2026-12-25 (delegated design choice).

## Decision

With Lock Transparent Pixels on, Gradient, Healing Brush (Sampled and Spot), Clone, Blur, Sharpen, Smudge and Liquify
no longer refuse the layer. Coverage (alpha) is kept bit-for-bit in one rule (`src/ui/canvas/pixelOps/keepCoverage.ts`):
after the tool writes (and after any deferred frame flush on release), alpha is restored from the stroke's backup, empty
or emptied pixels are restored whole so nothing creeps in from empty surroundings, and tools that composited with plain
`srcOver` (Gradient, CPU Clone) recover exact straight color via `after.rgb * after.a + before.rgb * (1 - after.a)` so
no dark or light rim appears at half-transparent edges. Healing with Sample All Layers skips empty pixels and blends
straight color, and restores exact RGBA16F pre-dab alpha tiles before readback and History capture. Smudge skips empty
pixels and preserves alpha on every dab directly in `SmudgeStroke`.

## What may now happen

These tools change only the colors of a layer whose transparency is locked, keeping bit-exact RGBA16F coverage through
History and Undo. One stroke or one gradient is still one History step, and one Undo removes it.

## What still may not

The coverage of a locked layer does not change. Eraser still paints the background color. A fully locked layer, one in a
locked group, or a History Brush stroke on a layer whose origin was blank still refuses in one sentence with a one-press
Unlock button.

## Follow-up in `src/engine/` (closed to this lane)

Live previews stay locked up to 4 MP for Gradient and 2 MP of active warp bounds for Liquify (and at every size for
Smudge, GPU Clone, GPU Blur/Sharpen, and Healing). Above those sizes, or on full-layer 24 MP Gradient commits (~1 s
readback), zero-readback GPU handling needs `src/engine/` updates:
- `src/engine/gl/gradientFill.ts:76-82,154` and `src/engine/Compositor.ts:5648`: use `paintedUnder(dst)` and
  `uChannelWrite.a` via `paintWithinTransparencyLock`.
- `src/engine/Compositor.shaders.ts:95`: keep `dst.a` (and keep `dst` whole when warped alpha is 0) in `warpFragmentShader`.
- `src/engine/Compositor.shaders.ts:670-675,710`: use `paintedUnder(dst)` and `uChannelWrite.a` in `paintImageFragmentShader`.
