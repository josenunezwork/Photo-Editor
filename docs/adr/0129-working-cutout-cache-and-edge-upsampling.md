# 0129 — Per-Version Working Subject Cutouts and Edge-Aware Full-Size Keep

## Status

Accepted 2026-11-15, decided by the planning session under the owner's delegation. It **amends** the large-photo
subject/background implementation of [0106](0106-drafts-preview-keep-applies.md) and extends the per-version caching
discipline of [0124](0124-gpu-native-identity-for-large-local-drafts.md) to local subject and background masks.

## Context

Under [0106](0106-drafts-preview-keep-applies.md), on-device Ask background requests (`"Blur the background"`,
`"Darken the background"`) infer a subject cutout on a bounded working copy and refine the mask at full document size
when Keep runs. On a 24 MP photograph (`4000 × 6000`), however, cold background drafts took ~2.1–2.2 s, Undo followed
by another background request recomputed the cutout from scratch (~1.9 s), and Keep took ~3.4–3.6 s:

- Subject/background preparation was keyed only on the transient `Document` reference and wiped on session
  invalidation, discarding the working cutout across Undo, selection changes, and Ask re-entry on the same rendered
  photo version, and disposing the local segmentation runtime after every inference call.
- Blur-only admission resolved the 24 MP complement mask twice per request and stepped byte-by-byte through generic
  JavaScript iterators across 24M-pixel masks and readbacks.
- Full-size Keep rendered single-layer sources through an extra 192 MB float accumulator during composite sample
  readback, ran 14-tap separable feathering over the 97% of full-size pixels that lie inside uniform mask interiors,
  and downsampled crisp plain-background working cutouts to a 256 px grid before full-size edge refinement (leaving a
  visible halo on studio product shots when darkening the background).

## Decision

1. **Bounded per-document-version working cutout cache.** `createSubjectBackgroundPreparation` caches the working-size
   cutout (`≤ 1500 px` long edge), refinement seed, and featureless-background classification in a renderer-scoped LRU
   (`≤ 8` visual document versions keyed by rendered layer content, ignoring editor selection and non-visual metadata),
   while keeping the local segmentation runtime warm across Ask requests. At most the most-recent version entry retains
   an expanded or full-resolution mask array; older version entries retain only compact working-size buffers.
2. **Method-faithful edge-aware upsampling and GPU refinement on Keep.** Portrait cutouts refine from the model's
   `≤ 256 px` grid using smooth colour-line prototypes (`weight * fraction` and `weight * (1 - fraction)`), with cached
   lookup tables, coarse-cell interior skipping, and active-band separable feathering on the CPU path, and a matching
   WebGL2 refinement plus separable triangular feathering pipeline (`subjectCutoutGpuRefine`) on Keep that samples the
   resident linear-light source texture directly and reads back 4×1-packed alpha bytes instead of reading a full-size
   RGBA8 copy into a worker. Plain-background cutouts retain their unfeathered working-size seed grid (`≤ 1500 px`) when
   upsampling to full size on Keep so studio product contours snap cleanly without coarse-grid or double-feathered
   halos.
3. **Single-pass large-mask algebra and Keep capture reuse.** Complement masks, early-exit admission checks, readback
   verification, and `Uint32Array`-packed RGBA8 mask uploads operate directly on typed arrays without intermediate
   full-size allocations; `Compositor.captureCompositeSample` reads directly from an eligible single-layer source
   texture at `scale === 1` as well as reduced scales; and Keep derives the post-edit native frame digest from the
   proven `after` capture and promotes that capture directly to the cached composite for the committed document
   revision instead of re-compositing the full-size edit twice more.

## Consequences

Cold 24 MP background drafts complete in well under 1.2 s, cached follow-ups, re-entries, and post-Undo requests on the
same visual document version complete in well under 500 ms without recomputing the cutout, and full-size Keep completes
in under 1 s with equal or cleaner 100% zoom edges and unchanged publication, opacity, complement-proof, and Undo
guarantees.
