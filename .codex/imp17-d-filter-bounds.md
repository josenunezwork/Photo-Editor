# IMP17 Lane D — bound the CPU filters (sweep B3)

Read `.codex/imp17-common.md` + `AGENTS.md` first. Brief: `imp17-sweep-brief.md` §B3, §D4–D6.

## Owned surface
`src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts`, `wholeLayerFilterActions.ts`, the runner
region of `CanvasView.tsx` (the CARVE_CAP area only — nothing else in that file), and the
filter libs: `src/lib/nlm.ts`, `bilateral.ts`, `totalVariation.ts`, `anisotropic.ts`,
`slic.ts`, `kuwahara.ts` (+ their colocated tests).

## Work items (re-verify anchors first)
1. Add `workingEdge` to `WholeLayerFilterSpec` + downsample/resample in the shared runner —
   the CARVE_CAP house pattern (stipple/pixelArt prove the style) — for the O(N·window) set:
   denoise/NLM (worst: seven full-image Float64 buffers, ~672 MB scratch, 4.3e9 iterations at
   12 MP — frozen tab for minutes, reachable from the Image menu and batch recipes), oilPaint
   (kuwahara), surfaceBlur (bilateral), tvDenoise, anisotropic, superpixel (slic). Per-filter
   `workingEdge` caps asserted in unit tests (written, unrun).
2. Narrow NLM accumulators to Float32 — output rounding changes; disclose in your report and
   regenerate affected snapshots deliberately (do not silently update).
3. The 10-line byte-identical Kuwahara hoist (per-pixel TypedArray views hoisted out of the
   loop). Byte-identical is the requirement — no numeric change.
4. Explicitly NOT in scope: Web Workers (the runner documents its synchronous transaction
   contract — readback → snapshots → history witness with no interleaved events; see brief
   §D4); pixelSort rewrite (§D5 — the proposed key packing was arithmetically broken).

## DEVIATIONS
(record here)
