# 0130 — GPU-Reduced Mask Install Proof and Non-Blocking Local Keep

## Status

Accepted 2026-11-15, decided by the planning session under the owner's delegation. Implemented across
`src/engine/CompositorReadback.ts`, `src/engine/Compositor.ts`, `src/engine/gl/subjectCutoutGpuRefine.ts`,
`src/engine/ops/executor.ts`, `src/engine/ops/programPreparation.ts`, `src/state/editorStore.ts`,
`src/ui/canvas/CanvasView.tsx`, `src/lib/automation/agent/creative/creativePartnerNativePorts.ts`,
`src/lib/automation/agent/creative/creativePartnerNativeResources.ts`,
`src/lib/automation/agent/creative/creativePartnerNativeKeep.ts`,
`src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts`,
`src/ui/canvas/agent/creativePartnerCandidateAdapter.ts`, and `src/ui/canvas/agent/creativePartnerKeptProof.ts`. It
**extends** [0127](0127-non-blocking-full-size-engine-keep.md) § 3 so local Ask layer-mask publication shares the same
GPU reduction pyramid and asynchronous `PIXEL_PACK_BUFFER` + `fenceSync` readback machinery as engine raster Keep, and
**amends** [0129](0129-working-cutout-cache-and-edge-upsampling.md) § 2–3 where full-size cutout readback, canonical
mask digesting, and mask residency verification ran synchronously on the main thread.

## Context

After [0124](0124-gpu-native-identity-for-large-local-drafts.md) and
[0129](0129-working-cutout-cache-and-edge-upsampling.md), keeping an on-device Ask background or area draft on 12–50 MP
photographs still stalled the main thread in one uninterrupted multi-hundred-millisecond to multi-second task:

1. **Synchronous full-size mask readback and CPU compare.** `createMaskResourceOwner` uploaded the full-size `RGBA8`
   layer mask (`96 MB` at 24 MP, `200 MB` at 50 MP) and immediately called synchronous `readMaskPixelsSrgb`
   (`gl.readPixels` over the entire mask FBO) plus a CPU texel-by-texel comparison loop.
2. **Synchronous full-size cutout readback and single-task CPU/GPU bursts.** `subjectCutoutGpuRefine` read the packed
   full-size alpha buffer synchronously via `gl.readPixels`, `reviewedSelectionAlpha8DigestV1` hashed `24–50M` bytes in
   one synchronous loop, `applyMaskedGaussianBlur` retained its `input` and `transparency` `RGBA16F` pool FBOs across
   blur and resolve passes alongside cold shader links on Keep, and `verifyCreativePartnerKeptResult` submitted the
   full-size `before`, `after`, and complement GPU renders back-to-back without yielding between stages.

## Decision

1. **Shared GPU residency pyramid for layer masks.** `CompositorReadback` extends `rgba8MatchFragmentShader` with an
   alpha-mask mode (`uMaskAlpha8`) and exposes `verifyMaskMatchesUploadAlpha8Async`, sharing the exact `8 × 8`
   `texelFetch` validity reduction pyramid (`matchReduceProgram`), `≤ 64 × 64` `PIXEL_PACK_BUFFER` readback, and
   `gl.fenceSync` wait (`verifyInstalledMatchesUploadAsync`) introduced in [0127](0127-non-blocking-full-size-engine-keep.md).
   Every integer texel `[0, W) × [0, H)` verifies that the installed bottom-up `RGBA8` mask texture equals `(v, v, v, 255)`
   against the top-down `R8` canonical `alpha8` upload at `(x, H - 1 - y)`.
2. **Yielded async checked mask install (`installLayerMaskCheckedAsync`).** `Compositor.installLayerMaskCheckedAsync`
   snapshots canonical `alpha8` upfront, uploads 512-row strips to the temporary `R8` reference texture
   (`UNPACK_ALIGNMENT = 1`) and bottom-up `RGBA8` mask texture with task-boundary yields on large photos (`≥ 4 MP`),
   runs `verifyMaskMatchesUploadAlpha8Async`, and disposes any newly allocated mask and carrier resources on any single
   texel mismatch, cancellation, context loss, or mid-await resource replacement before History commits.
3. **Async resource preparation inside exact native Keep.** `CreativePartnerResourceOwnerV1` adds optional
   `prepareAsync(signal)` wired through `createMaskResourceOwner` and `createCreativePartnerNativeResourceRegistryV1`.
   `createCreativePartnerNativeKeepV1` validates project-context currency synchronously before `prepareAsync`, awaits
   `prepareAsync` and `verifyKept`, and re-validates context and document invariants synchronously at the atomic store
   commit tail, rolling back unpublished resources if anything changed.
4. **Non-blocking cutout refinement, digesting, shader warmup, and FBO reuse.** `subjectCutoutGpuRefine` reads packed
   full-size alpha through `PIXEL_PACK_BUFFER` + `gl.fenceSync` with yielded row unpacking; `reviewedSelectionAlpha8DigestAsyncV1`
   yields every 4M bytes; `renderDraftPreview` queues full-size adjustment programs (including `subject-safe-blur-*`)
   onto idle warmup; and `applyMaskedGaussianBlur` releases intermediate `RGBA16F` pool FBOs immediately after their
   consuming pass.

## Consequences

Measured on 12.3 MP (`3036 × 4048`), 24.4 MP (`4032 × 6048`), 48.1 MP (`6204 × 7755`), and 50.0 MP (`6325 × 7906`) real
photographs in Chromium Metal WebGL2 on Apple M5 Pro:

- `"Blur the background"` **Keep** drops from `875.5 ms` → `509.9 ms` at 12.3 MP (`maxLongTaskMs` `443 ms` → `0 ms`),
  `1811.6 ms` → `842.8 ms` at 24.4 MP (`maxLongTaskMs` `840 ms` → `0 ms`), `3035.3 ms` → `1396.6 ms` at 48.1 MP
  (`maxLongTaskMs` `1892 ms` → `70 ms`), and `2535.6 ms` → `1356.9 ms` at 50.0 MP (`maxLongTaskMs` `1732 ms` → `73 ms`),
  with zero main-thread tasks above `100 ms` across all four sizes.
- Every texel of the installed mask is proven identical to the canonical `alpha8` buffer before History commits, failing
  closed with provisional GPU textures disposed on a single-texel perturbation, and full-size composite `SHA-256` hashes
  after **Keep** and after **Undo** are bit-for-bit identical before and after this change.
