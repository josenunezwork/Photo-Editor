# 0127 — Non-Blocking Full-Size Publication and GPU Residency Proof for Engine Keep

## Status

Accepted 2026-11-15, decided by the planning session under the owner's delegation. Implemented across `src/engine/CompositorReadback.ts`, `src/engine/Compositor.ts`, `src/lib/automation/generalImage/pixels.ts`, `src/lib/automation/generalImage/wholePhotoScale.ts`, `src/lib/automation/generalImage/wholePhotoScaleWorkerClient.ts`, `src/automationRuntime/generalImage/generalImageTaskController.ts`, `src/ui/canvas/agent/generalImage/generalImageCanvasHost.ts`, `src/ui/canvas/agent/generalImage/generalImageCanvasSafety.ts`, `src/ui/automation/agentRun/generalImage/GeneralImageCompareView.tsx`, and `src/ui/automation/agentRun/generalImage/GeneralImageCanvasResult.tsx`. It **amends** [0123](0123-whole-photo-engine-scaling.md) § 3 where whole-photo Keep streamed `512`-row strips through one worker with synchronous `gl.readPixels` strip readbacks and verified installed full-size layer textures by reading the entire `RGBA16F` layer back to the CPU.

## Context

Under [0123](0123-whole-photo-engine-scaling.md), keeping an image-engine result on a 12.5 MP (`3060 × 4080`), 24.2 MP (`6016 × 4016`), or 48.0 MP (`8000 × 6000`) photograph blocked the browser main thread in three places and took `2.27–7.74 s` end-to-end on Apple M5 Pro Metal WebGL2:

1. **Redundant main-thread base64 and overlay work.** `keep()` decoded `source` and `candidate` multiple times across change counting, sparse overlay derivation, SHA-256 hashing, and canvas publication, and eagerly rendered `Changes` / `Protected` inspection data URLs when mounting the post-Keep details view (`~185–200 ms` main-thread tasks).
2. **Serial strip readback and single-worker composition.** `512`-row synchronous `gl.readPixels` calls stalled the main thread for `192–1120 ms` cumulatively while a single Web Worker rebuilt the working-grid change plan (`210–282 ms`) and serially upsampled strips (`720–3740 ms`).
3. **Full-frame CPU readback inside `installLayerPixelsChecked`.** Uploading a 24–48 MP `RGBA16F` layer and immediately reading back `96–192 MB` via synchronous `gl.readPixels` plus a JavaScript comparison loop froze the main thread in one uninterrupted `356–1955 ms` task.

## Decision

1. **Single-pass yielded preflight and lazy inspection overlays.** `prepareGeneralImageKeepAsync` decodes `source` and `candidate` once in yielded slices, counts changed pixels, builds the sparse overlay in the same pass, and hands decoded `candidateBytes` directly to `crypto.subtle.digest`. `GeneralImageCompareView` computes `Changes` and `Protected` data URLs lazily when those inspection tabs are selected.
2. **Cached working-grid change plan, async PBO strip readbacks, and pooled worker composition.** Screen-stage preview (`renderGeneralImageScaledPreview`) caches the IEEE-754 bit-identical working-grid change and detail weights (`Float64Array` sRGB-to-linear LUT shared with the worker) per `GeneralImageSourceBinding`, eliminating duplicate plan construction on Keep. Publication streams `256`-row strips through WebGL2 `PIXEL_PACK_BUFFER` + `gl.fenceSync` (`readCompositeRegionPixelsSrgbAsync`) overlapped across a bounded worker pool (`≤ 6` workers) with zero-copy `ArrayBuffer` transfers and off-thread sparse-overlay verification.
3. **Chunked texture upload and exhaustive GPU pyramid residency proof.** `installLayerPixelsCheckedAsync` uploads `sRGB8 → RGBA16F` layer data in yielded row bands and verifies exact GPU residency (`verifyTextureMatchesUploadRgba8Async`) by comparing `linear_to_srgb(installed)` against a temporary `RGBA8` upload texture at every integer texel `[0, W) × [0, H)` via `8 × 8` `texelFetch` reduction passes down to a `≤ 64 × 64` PBO + `fenceSync` readback. Any single channel mismatch or GL error propagates through the pyramid, disposes the provisional texture, and fails closed before History commits.
4. **Delayed on-photo progress.** Fast Keeps (`≤ 300 ms`) show no extra chrome; Keeps exceeding `300 ms` display the Ask working sheen and an `"Applying full-size edit…"` percentage pill over the photo until History commits.

## Consequences

Measured on 12.5 MP, 24.2 MP, and 48.0 MP real photographs in Chromium Metal WebGL2: Keep completes in `549–624 ms` (12.5 MP), `702–850 ms` (24.2 MP), and `1058–1241 ms` (48.0 MP) with **zero** main-thread tasks above `50 ms` (`maxTask ≤ 43.7 ms`), **zero** differing RGBA8 bytes (`SHA-256` identical across `49.9 MB`, `96.6 MB`, and `192.0 MB` composites before and after Keep and Undo), one History command, and exact Undo.
