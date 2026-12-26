# Draft: Shader-level Lock Transparent Pixels for every pixel tool

Decided by the owner's reading of neon5, 2026-12-25.

## Decision

With Lock Transparent Pixels on, Gradient, Healing Brush (Sampled and Spot), Clone, Blur, Sharpen, Smudge and Liquify
work directly on the layer from the first pixel on, with no post-stroke CPU readback or jump on release.

One integer uniform, `uKeepAlpha` (default `0`, leaving every unlocked stroke bit-for-bit identical), holds the lock in
the shaders:
- `src/engine/gl/gradientFill.ts` (`gradientFillFragmentShader`): when `uKeepAlpha == 1`, empty pixels (`dst.a <= 0`)
  stay whole and covered pixels blend straight color `mix(dst.rgb, paint.rgb, clamp(paint.a * opacity, 0.0, 1.0))` with
  `dst.a` kept verbatim, avoiding dark or light rims at soft edges.
- `src/engine/Compositor.shaders.ts` (`paintImageFragmentShader`): the same straight-color rule on `uMode` 0 and 1
  (CPU Gradient fallback and CPU Clone) and exact `dst.a` preservation on `uMode == 3` (Smudge, CPU Blur/Sharpen, and
  Spot/Sampled Healing, shaded into a rect-sized scratch target when replacing against the live layer to avoid feedback).
- `src/engine/Compositor.shaders.ts` (`warpFragmentShader`): Liquify leaves empty pixels whole, resamples via
  premultiplied `sampleBilinear`, keeps `dst.a`, and keeps `dst` whole where nothing arrives (`moved.a <= 0`).
- `src/engine/gpuPaint.ts` (`paintCloneCoverageFragmentShader`): empty pixels (`dst.a <= 0`) stay whole under
  `uKeepAlpha == 1`.

`paintWithinTransparencyLock` (`src/state/transparencyLock.ts`, wired in `CanvasView.tsx`) wraps `applyGradient`,
`applyImage`, `applyImageRegion`, and `applyDisplacementWarp` with `channelTarget.keepAlpha = true` for locked layers
(never masks, and bypassed via `paintPastTransparencyLock` for whole-layer filters). Two small CPU guards match the
shaders: `SmudgeStroke` skips empty pixels (`c3 === 0`) so empty surroundings never dilute the pickup, and Sample All
Layers Healing blends straight color without `blendHealPixelOver`. `discardUnchangedFullDrawable` compares on the GPU via
`beginSelectionEditDifference` so a 24 MP locked cut-out does not stall scanning empty tiles on release.

## What may now happen and what still may not

All eight tools recolor a locked layer while keeping RGBA16F/RGBA8 coverage bit-identical mid-drag, on release, and
across Undo/Redo, selections, and layer masks. Eraser still paints the background color. Full layer locks, locked groups,
and History Brush on a blank-origin locked layer still refuse in one sentence with a one-press Unlock button.
