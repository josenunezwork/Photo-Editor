# ADR 0140 — Background Starting Points Preview as Tiles on Any Size of Photo

## Status

Accepted 2026-11-15, decided by the planning session under the owner's delegation. It **amends** the subject/background
starter presentation in [0121](0121-ask-split-starting-points.md) and [0126](0126-photo-specific-starting-points.md), and
retires the residual 3 MP UI starter ceiling left over from [0104](0104-on-device-ask-subject-and-background.md).

## Context

Under [0121](0121-ask-split-starting-points.md) and [0126](0126-photo-specific-starting-points.md), Ask's Quick fixes,
Moods, and Finishing touches rendered real before/after split thumbnails on the open photo, while `Blur background`,
`Darken background`, and `Colour pop` remained plain text buttons in a separate `Subject and background` group:

- A person could not see whether a background change suited the photo before clicking, and photos with no findable
  subject still showed the buttons only to refuse after a click.
- Clicking a background starter began cold cutout inference from scratch instead of reusing preparation done while
  reading the starting points.
- `askSubjectStartersEligible` still gated background starters with `regionGridIsAdmittedV1(width, height)`'s default
  `3,000,000`-pixel (`CREATIVE_MAX_SOURCE_PIXELS_V1`) ceiling, hiding them on ordinary 12–50 MP camera photographs.

That 3 MP ceiling originally protected [0104](0104-on-device-ask-subject-and-background.md)'s initial implementation,
which read back full-resolution RGBA8 buffers to the main thread for portrait inference and ran full-frame CPU
pixel-equality and complement proofs on every draft. [0106](0106-drafts-preview-keep-applies.md),
[0124](0124-gpu-native-identity-for-large-local-drafts.md), and
[0129](0129-working-cutout-cache-and-edge-upsampling.md) removed each of those costs: local subject inference runs on a
bounded working copy (`≤ 1500 px` long edge) cached per rendered document version, native identity and complement
checks reduce on the GPU, draft previews render at viewport scale, and Keep refines the edge band on the GPU at full
document size. Typed background requests already ran on 12–50 MP photos; only the starting-points eligibility check
still enforced the 3 MP cap.

## Decision

1. **Two-phase starting-point tiles with idle cutout preparation.** Opening Ask on an eligible photo (`S0`, `S1`,
   unlocked `S2`, or adjustment-only `S3`) renders and ranks the whole-photo starter tiles first so time to first tile
   does not wait for segmentation. After the first tiles paint (`requestAnimationFrame` followed by idle time), Ask
   computes or reuses the per-version working subject cutout once on the device. When a valid subject cutout is found,
   `Blur background` (omitted when the background is already featureless), `Darken background`, and `Colour pop` are
   compiled through the local masked adjustment path and sampled on the GPU thumbnail sampler with a resampled
   background coverage mask to produce real before/after split tiles.
2. **Ranked with whole-photo starters, capped at one in the primary row.** Background starter differences are measured
   on the shared 12 × 12 grid using signed display-channel deltas plus variance-gated spatial smoothing, with strength
   normalized over the edited background coverage so defocus and gentle background darkening score honestly without
   inflating grain or uniform shifts. When background candidates pass the two-level visibility floor, `background` takes
   the third primary family slot alongside `fixes` and `moods` subject to the existing distinctness and monochrome rules;
   any remaining distinct background tiles and the `finishing` leader appear under **More Starting Points**.
3. **Silent absence without a subject, instant reuse on click, and no 3 MP cap.** Photos with no clear subject or with
   translucent pixels cache that outcome for the rendered document version and omit background tiles without showing an
   error or refusal banner (explicit typed subject/background requests retain their explanatory refusal). Clicking a
   background tile binds the same rendered version key used by idle preparation so drafting reuses the cached cutout
   without recomputing segmentation. `askSubjectStartersEligible` admits any safe integer document dimensions supported
   by the editor.

## Consequences

Ordinary 12–50 MP portraits, pet photos, and product shots show one real before/after background tile in the starting
row when a clear subject and distinct background change exist, and click-to-draft reuses the idle cutout in well under
300 ms at 24 MP without slowing first-tile paint. Landscapes, interiors, and graphics without a clear subject show no
background tile and no error. Everything stays on-device; Keep, Undo, History, model-origin limits, command ids, and
persisted formats are unchanged.
