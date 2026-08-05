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

Re-verified against the current tree (worktree `imp17-d`, base `4bf55bf`) before any edit.
Anchors in `imp17-sweep-brief.md` were captured at `b320c21`; IMP16 C/F/D/E have landed since.

### Anchor drift (line numbers only — every finding still holds)

| Brief anchor | Current location | Status |
| --- | --- | --- |
| `CanvasView.tsx:5450` "the exact CARVE_CAP pattern" | `CanvasView.tsx:5717-5731` (Content-aware scale) | moved, pattern unchanged |
| §D4 `CanvasView.tsx:5111-5113` synchronous-transaction contract | `CanvasView.tsx:5339-5343` and `5378-5381` | moved, comment text unchanged |
| the shared whole-layer runner | `CanvasView.tsx:5314-5456` (`runWholeLayerPixelOp`) | moved |
| NLM "seven full-image Float64 buffers" | `nlm.ts:57-67` — `accR/accG/accB/wsum/wmax/diff` (n) + `integral` ((w+1)(h+1)) | CONFIRMED |
| NLM "~672 MB scratch, 4.3e9 iterations at 12 MP" | 12e6 px x 8 B x 7 = 672 MB; R=5 -> 120 displacements x 12e6 x 3 passes = 4.3e9 | CONFIRMED |
| Kuwahara per-pixel TypedArray views | `kuwahara.ts:160-165` — six allocations per pixel | CONFIRMED |
| "reachable from the Image menu and batch recipes" | `MenuBar.tsx:2467-2482`, `recipe/recipes.ts:64-87` | CONFIRMED |

### Substantive deviations

1. **"stipple/pixelArt prove it's house style" is half right.** `stipple.ts:26-27,61,68` really does take a
   `workingEdge` long-edge cap and resample. `pixelArt.ts:22,38-45` does *not*: its `targetSize` is a
   cell-grid target for the pixel-art look itself, not a performance bound, and its result is intentionally
   blocky at full res. The load-bearing precedents are therefore `stipple` (`workingEdge`), the CARVE_CAP
   block, and `pixelOps/coverage.ts:161-191` (`RegionFillConfig.cap`) — implemented to match those three.

2. **Item 2's "regenerate affected snapshots" is a no-op: the repository contains no snapshot files.**
   `find . -name '*.snap'` returns nothing and no test uses `toMatchSnapshot`/`toMatchInlineSnapshot`.
   No test pins NLM output bytes either — `nlm.test.ts` is tolerance-based (+/-1, MSE ratios, means) and its
   determinism test compares two runs of the same build. The Float32 narrowing therefore required **no**
   snapshot regeneration and no test was relaxed. The output-rounding change is real but unpinned; it is
   disclosed in the report and in the `nlm.ts` docstring rather than in a regenerated artifact.

3. **`integral` deliberately stays Float64.** Narrowing it would be a correctness bug, not a rounding
   change: the summed-area table reaches N x 3 x 255^2 (~2.8e11 at the cap), far past Float32's 2^24 exact-integer
   range, and the box query subtracts two such large values. Only `accR/accG/accB/wsum/wmax` (the accumulators
   the work order names) plus `diff` were narrowed. `diff` holds integers <= 3x255^2 = 195075, which Float32
   represents exactly, so that half of the narrowing is provably byte-identical.

4. **The runner takes the spec object instead of five positional arguments.** `workingEdge` would have made
   `runWholeLayerPixelOp` a six-positional-parameter callback. `RunWholeLayerPixelOp` is now
   `(spec, options) => Promise<CanvasActionOutcome>` and the bounding itself lives in a pure, testable
   `applyWholeLayerFilter` in `wholeLayerFilterActions.ts`, so the CanvasView edit stays inside the runner
   region and is three lines of substance. The public `CanvasActions` method names and signatures are
   unchanged, so the automation command surface, `recipes.ts`, and the catalog pin are untouched.

5. **Alpha is restored byte-exact after the bounded round trip.** All six capped filters document
   "alpha preserved"; a bilinear down/up round trip would erode soft-edged layers. The runner copies the
   source alpha back over the resampled result, so `workingEdge` is only ever valid on an alpha-preserving
   filter. Recorded as a doc comment on the field.

6. **No user-facing "applied at reduced resolution" toast was added.** Considered and declined: none of the
   three existing bounded paths (CARVE_CAP, stipple, `RegionFillConfig.cap`) disclose their working
   resolution, and adding copy would touch the string surface other lanes are editing. Flagged in the report
   as a follow-up rather than taken unilaterally.

7. **`superpixelMosaic`, `oilPaintImage`, and `surfaceBlur` change effective scale above the cap.** Their
   radius/region parameters are in *working* pixels, so bounding the working resolution makes the effect
   coarser relative to the output on large images. This is inherent to the `workingEdge` approach (stipple
   has the same property) and is documented on the field; it is not a regression that can be tuned away
   without a resolution-relative parameter model.

8. **Item 4 honoured as written.** No Web Workers, no `pixelSort` rewrite, no change to `process()`
   synchronicity — `applyWholeLayerFilter` is fully synchronous, so the readback -> process -> snapshots ->
   history-witness transaction still admits no interleaved event.
