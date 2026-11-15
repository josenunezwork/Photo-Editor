# 0120 — GPU-Reduced Native Identity and Complement Proof for Large Local Drafts

## Status

Accepted 2026-11-15, decided by the planning session under the owner's delegation. It **amends** the implementation
section of [0106](0106-drafts-preview-keep-applies.md) where large local sessions streamed every native tile back to the
CPU for source-identity hashing and regional complement comparison.

## Context

Under [0106](0106-drafts-preview-keep-applies.md), on-device Ask drafts preview at screen resolution while Keep applies
at full size. On photographs above `CREATIVE_MAX_SOURCE_PIXELS_V1` (3,000,000 pixels), however, `admitSource` and
`verifyKept` still read back the entire full-resolution float composite tile-by-tile to the CPU (180–732 MiB on 12–48 MP
photographs, or double that for regional Keep) and ran pure-JavaScript SHA-256 over those bytes. On a 24 MP photo that
cost ~3.9 s before the first draft appeared; on a 48 MP photo it cost ~6.1 s. Every path that compares a streamed source
digest against a CPU `captureCreativeNativeSnapshot` (`prepareManualDemonstration`, `acceptManualDemonstration`,
`captureProviderImage`, `freezeProtection`, `captureComparison`) already refuses `capacity` above 3,000,000 pixels.

Meanwhile, zooming to 100% while reviewing a draft on a 24–48 MP photo resampled and filtered the entire full-resolution
document on every preview frame.

## Decision

1. **Exhaustive GPU native reduction above 3 MP for local sessions.** When `localPreview` is true and the document
   exceeds `CREATIVE_MAX_SOURCE_PIXELS_V1`, native source-identity hashing (`digestCreativePartnerNativeFrameV1`),
   per-layer source opacity checks (`creativePartnerRawSourceIsOpaqueV1`), and kept regional complement verification
   (`proveCreativePartnerKeptComplementV1`) evaluate every integer texel `[0, W) × [0, H)` on the GPU via `texelFetch`
   pyramid passes (`≤ 8×` per pass down to `≤ 256 × 256`) inside the existing capture lease and residency witnesses:
   - Every native texel is checked for IEEE-754 finiteness, half-float range, and exact unit opacity; any single
     non-opaque or non-finite pixel anywhere in the photograph propagates invalid alpha through the pyramid and fails
     closed.
   - Regional complement verification compares `before`, `after`, and the full-resolution region coverage at every
     integer texel on the GPU, requiring finite samples, identical alpha everywhere, and identical RGB wherever coverage
     is zero before reading back the bounded `≤ 256 × 256` validity grid.
   - The bounded reduced native pyramid (`≤ 1 MiB`) is read back in one `readPixels` call and hashed with domain-framed
     SHA-256 (`cp-gpu-native-source-v1`) to produce the session's 64-hex `sourceDigest`.
2. **Unchanged below or at 3 MP and on model-origin paths.** Documents at or below `CREATIVE_MAX_SOURCE_PIXELS_V1` and
   all non-`localPreview` captures retain byte-identical whole-frame / tiled SHA-256 digests so manual demonstration,
   provider image capture, frozen protection, and model-origin proofs are untouched.
3. **Visible-region draft refinement at high zoom and cached photo analysis.** When zoomed into a large photo so the
   scaled draft exceeds the viewport, `renderDraftPreview` crops to the visible region plus spatial-filter halo and pan
   overscan, anchoring coordinate-dependent shaders (`vignette`, `film-grain`) to the full scaled document frame. Reduced
   256 px photo statistics are cached per `(renderer, document version)` so follow-up requests and Undo reuse them
   without re-reading the GPU.

## Consequences

Cold on-device Ask drafts appear in well under 1 s at 12–48 MP without relaxing opacity, finiteness, residency-witness,
regional complement, or single-History Keep/Undo guarantees, and 100% zoom refinement stays crisp and interactive.
