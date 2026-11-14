# 0104 — On-Device Ask Subject and Background

## Status

Accepted 2026-11-14 by the planning session under the owner's delegation.
The implementation assignment reserves ADR 0104 for this decision. Qualification
and mounted availability are separate from this decision.

## Decision

A person-typed, on-device Ask request may propose a subject or its complementary
background using the already-shipped local portrait segmenter. It shares the
marketplace cutout's validity checks and plain-background fallback. No additional
model, upload, provider request or engine-worker authority is introduced.

The proposed region is visible on the photo before Keep. Creating it neither
changes the ordinary selection nor writes History. The source-bound mask is
computed away from steering, reused only for the same source revision, and
discarded when that source changes. Model-origin requests cannot create these
regions or inherit newly qualified operations through them.

The qualification envelope is at most 3,000,000 pixels, matching the existing
region proofs. S4 composite-backdrop sources remain refused for regions until
their own regional publication proof exists; whole-photo S4 support in ADR 0100
does not qualify a masked S4 edit. Other unsupported or translucent sources keep
their existing refusals.

Subject and background may qualify exposure, brightness/contrast, temperature,
vibrance/saturation (including monochrome), and Gaussian blur independently.
Gaussian blur must exclude subject samples from background filtering and feather
the subject edge. Merely masking the output of an ordinary full-image blur is
insufficient: it bleeds subject colour into the background. Release admission
must remain closed until the real native path proves each kind at 3 MP.

The existing checked Keep publishes an ordinary editable masked adjustment in
one History command. Preview writes none; Undo restores the exact prior document.
No destructive raster replacement may stand in for the editable operation.

## Honest limits

An invalid cutout says that Ask could not find a clear subject. The existing
selection-tool offer remains available; the image engine is offered only when
connected and is never sent the image automatically. Specific objects such as
sky, grass, clothing or a secondary car are not inferred from a subject mask.

## Verification

Shared-cutout tests retain marketplace behavior. Regional qualification requires
both accepted and refused admission/wording tests, model-route exclusion,
synthetic subject-colour bleed tests, native preview/Keep/Undo parity at 3 MP,
and mounted mouse checks at 1440 × 900 and 1280 × 720. First-use model loading and
reused-mask timing are reported separately. The segmenter remains on demand.

## Typed draft and native sampling amendment — 2026-11-14

Decided by the planning session under the owner's delegation: the first typed
request privately adopts the detected region against the admitted source, then
shows the region and its treatment in the same draft. This is a proposal, not a
publication or an ordinary selection change. The separate explicit region-review
workflow still requires its displayed frame and its own acceptance action.

The native host retains an opaque, source-bound capability for these local
regions. The compiler and operation admission require that capability and a local
attempt; a model-origin request, copied capability shape or ordinary reviewed
region gains no additional operations. More/Less and Strength retain the same
region and change only owned treatment values.

Background Gaussian blur uses the explicit native node parameter
`subjectSafeMask: true`; its absence preserves historical masked-blur rendering.
The sampling path excludes partial mask coverage from its input, blurs admitted
colour and alpha with the existing Gaussian, and normalizes by blurred admitted
coverage. The final blend still uses the feathered region. This prevents subject
samples in the feather band from entering the background filter; normalization
may shift a background gradient near a large excluded region. Native proof keeps
the sampling mask while bypassing only the final blend for its inside reference.
Qualification must report gradient error and visual edge quality separately from
preview/Keep equality and exact Undo.


## Native qualification evidence — 2026-11-14

`subjectBackground.parity.browser.test.ts` exercises exposure, brightness/contrast,
temperature, vibrance and subject-safe Gaussian blur on a 2000 × 1500 source in
RGBA8 and RGBA16F. The ten cases compare full native draft and kept digests,
require one History command, and compare Undo with the source digest. The blur
cases also add the other target after Keep and refuse model-origin use of the
retained capability. These are native pipeline checks; detection quality and
mouse interaction are separate measurements.

The independent small gradient fixture in `maskedGaussianBlur.parity.browser.test.ts`
measures at most 3/255 error from the pure-background blur at the sampled edge
and feather positions. A full-coverage mask matches the existing blur within
1/255, including varying source alpha. Opaque alpha is reconstructed from the
blurred inverse alpha so two separately quantized mask buffers cannot make an
opaque source translucent. No regional proof tolerance is changed.

## Desktop and build evidence — 2026-11-14

The public Ask file passes all 22 journeys, including the synthetic portrait
blur, More, editable Keep and exact Undo at 1440 × 900 and 1280 × 720. The
marketplace file passes both existing journeys. The scoped unit/native run
passes 3,641 tests in 285 files, with 32 pre-existing skips; the later source-limit
and presentation checks also pass. The first RGBA16F blur proof exposed an
opaque-alpha rounding defect; the inverse-alpha path fixes it without widening
the proof tolerance. The browser test excludes only the draft bar's shadow from
its image crop and records LiteRT's known informational stderr separately from
application errors.

On the private Vite server, the first cold 640 × 480 synthetic-portrait request
including model initialization takes 991 ms. A completed repeat with warmed
assets measures 485 ms / 472 ms for the first request in fresh contexts at the
two viewport sizes, 104 ms / 94 ms for More, and 86 ms / 83 ms for a repeated
request using the same source-bound mask. Darkening after Undo takes 523 ms /
645 ms. These are browser action-to-draft measurements on the shared machine,
not isolated inference times. A busy noise image returns the clear-subject
limitation and the selection-tool alternatives, with no engine connected.

The inspected synthetic silhouette has no visible subject-colour halo and stays
sharp while its background texture softens. No portrait fixture is available in
the inspected repository, so natural hair-edge quality remains unqualified.
Total transient GPU peak usage is not measured; the 512 MiB proof bound describes
CPU evidence and must not be presented as a GPU-memory measurement.

The standalone build passes unchanged gzip fences: entry 278.18 kB, boot
649.37 kB, install-precache 1455.07 kB, on-demand Agent 347.41 kB, and non-Agent
on-demand 536.97 kB. The shape and approved-WASM guards pass; the segmentation
runtime and model remain on demand and outside install precache.
