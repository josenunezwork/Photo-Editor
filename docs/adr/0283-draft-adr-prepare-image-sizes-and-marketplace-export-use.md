# ADR 0283 — Draft ADR — Prepare Image Sizes and Marketplace export use clamped linear-light Lanczos-3

## Status

Proposed. Decided by lane `mb-resample`.

## Context

Prepare Image Sizes (`src/lib/export/pngSizePack/process.ts`, `scripts/graphicsPack/render.ts`) and Marketplace export
(`src/lib/marketplace/render.ts`, `scripts/marketplaceBatch/pipeline.ts`) both resize through one shared module,
`src/lib/marketplace/resample.ts`. Previously `resampleComposite` and `resampleSourceOpaque` reduced photos with a
separable tent filter (`radius = 1 / scale`), which averaged beyond a pixel's footprint and visibly softened small
print, vents, fabric weave and engraved metal compared with the app's normal export (`src/lib/export/resize.ts`,
clamped Lanczos-3 in premultiplied linear light).

At the same time, several pinned or saved-version paths read `src/lib/marketplace/resample.ts`:

- Saved Looks (`LOCAL_METHOD_IMPLEMENTATION_FILES` in `src/lib/automation/generalImage/methodLocalCatalog.ts`) read
  `resampleAxisWeights`, `resampleFramingRgba` (box-area integration) and `resampleSourceOpaque` via
  `src/lib/selection/subjectBackgroundFill.ts`.
- Graphics Pack, Photo Crops, Catalog Cards, Product Features and Campaign Editions verify rendered pixels against
  `scripts/graphicsPack/render.ts:oraclePixel` and bind their producer source digests (`ENGINE_DIGEST_SOURCES`,
  `IMPLEMENTATION_SOURCES`, `installation-lock.json`).
- Chunk residency (`codec-worker-pack`, `marketplace-batch`) and source-closure tests pin the exact import graph of
  `src/lib/marketplace/resample.ts`.

## Decision

1. **Shared clamped linear-light Lanczos-3 in `src/lib/marketplace/resample.ts`.** `resampleComposite` and the default
   `resampleSourceOpaque` now use the same separable filter as normal export (`src/lib/export/resize.ts`): when
   shrinking (`scale < 1`), Lanczos-3 stretched over `1 / scale` with per-axis clamping to the tent footprint's
   `[min, max]` range; when enlarging or at unit scale (`scale >= 1`), radius-1 linear interpolation (byte-exact at
   unit scale with integer translation). Both Prepare Image Sizes and Marketplace export go through this one shared
   implementation, keeping exact output dimensions, padding, background colour, colour profile and file-size / work
   limits unchanged.
2. **Premultiplied alpha without edge halos.** Filtering runs on premultiplied linear-light `(r·a, g·a, b·a, a)`.
   Transparent pixels (`a = 0`) contribute zero colour so hidden RGB outside a cut-out cannot bleed across the edge.
   When negative Lanczos lobes outside a cut-out cause the raw alpha sum to leave its core `[min, max]` range, colour
   channels are rescaled by `clampedAlpha / rawAlpha` before clamping to the core range and `[0, a]`, preventing a
   bright rim halo on textured cut-outs while staying bit-identical on opaque images.
3. **Independent oracle and producer versioning.** `scripts/graphicsPack/render.ts:oraclePixel` is updated to an
   independent direct clamped linear-light Lanczos-3 oracle and `scripts/graphicsPack/report.ts:METHOD` reflects the
   new filter. Producer digests (`engineDigest`, `implementation`, `captureInstallation`) hash `resample.ts` and
   `graphicsPack/render.ts`, so older cached editions or plans never silently mix tent and Lanczos-3 outputs.
4. **Saved Looks stay byte-identical.** `resampleAxisWeights`, `resampleFramingRgba` and
   `resampleSourceOpaque(..., 'tent')` (passed explicitly by `src/lib/selection/subjectBackgroundFill.ts` so its drift
   reference matches its own `resampleAxisWeights` pass) keep their existing behaviour. Declared equivalent in
   `scripts/methodLocalDigest/entries/declare/mb-resample.json`.
5. **No cross-import into `src/lib/export/resize.ts`.** `src/lib/export/resize.ts` (and its extracted weight helper)
   is held by `cx/mb-shrink`, and `vite.config.ts` / `scripts/vite.config.chunk-policy.test.ts` are held by
   `cx/mb-denoise`. Keeping the clamped Lanczos-3 helper self-contained in `src/lib/marketplace/resample.ts` avoids
   expanding `codec-worker-pack` or `LOCAL_METHOD_IMPLEMENTATION_FILES` closure; a small follow-up after `cx/mb-shrink`
   lands can share the weight-table generator if desired.

## Consequences

- Every photo in a 10-photo evaluation set (small print, vents, metal, text, fabric, cut-out on white and transparent
  cut-out) moved closer to an independent linear-light Lanczos reference in both CIEDE2000 (mean dE00 down 58–93%) and
  edge sharpness, with zero hidden-RGB colour bleed (`0` max diff on magenta-poisoned transparent pixels) and lower
  overshoot than unclamped Lanczos.
- A linearized row cache, opaque-region fast path and sparse-alpha row spans keep 12 MP and 24 MP single-photo CPU time
  at 0.68×–1.22× of the previous tent implementation in the first benchmark. A second,
  independent measurement on a busy machine found it slower: 2.1–2.6× on whole photos and 1.5–3.1× on cut-outs,
  under 0.8 s at worst for a 22 MP source. The extra time is accepted for the sharper result.
- Near sharp cut-out silhouettes at `scale < 1`, Lanczos-3's outer lobe (3 canvas pixels) can reach outside the matte
  into background pixels while the core erosion is 2 pixels, producing up to 1/255 (~0.8 dE00) drift on a few dozen
  silhouette-adjacent pixels against `resampleSourceOpaque` (well under the 2.0 dE00 marketplace drift pass limit).
