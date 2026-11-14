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

## Photo-guided edge refinement amendment — 2026-11-14

The shared portrait cutout reconstructs the shipped segmenter's thresholded grid
at its cell centers, then uses bilinear interpolation and local joint colour
weights in the uncertain edge band. A local foreground/background colour line
estimates partial alpha in linear light for mixed pixels; low contrast retains
the spatial estimate. The photo supplies colour affinity, not a new semantic prediction.
A small triangular feather scales with image size. Enlarged masks are cached
without a second feather. Native-size masks keep their previous marketplace
bytes and receive the existing Ask-only feather when used in Ask.
Both the original candidate and the refined result must pass the existing
marketplace validity checks. Their coverage, component and perimeter thresholds
are unchanged. A failed refinement may use the existing plain-background
fallback; it cannot silently publish a fragmented mask.

The native `subjectSafeMask` sampling path remains unchanged. It excludes
fractional coverage before Gaussian filtering, normalizes admitted background
samples, and uses the refined mask for the final blend. This reduces colour
contamination but cannot reconstruct an unknown background behind the subject.
**Depth is not modelled.** There is one Gaussian radius across the background;
this is not optical depth-of-field simulation. Similar subject/background
colours, fine strands absent from the model grid, and strong structures hidden
behind the subject remain limitations.

`src/lib/automation/agent/creativePartner/regions/subjectPortrait.testFixture.ts` generates shaded face, hair, neck and cloth,
textured multicolour surroundings, and bright hard-edged objects beside the
silhouette. It supplies exact coverage and the background with the subject
removed. This is a procedural stress scene, not a photograph or evidence of
natural-portrait segmentation quality. The shipped model recognizes the
head and shoulders. Visual inspection nevertheless finds a
semantic error: the left bright rectangle is included with the subject. It
stays sharp during background blur and coloured during colour pop. Those
real-model captures are retained as failed detection evidence. The mounted
pipeline-quality journeys substitute only a thresholded, downsampled reference
mask through the production refinement and validity checks. Setting
`ASK_PORTRAIT_REAL_MODEL=1` repeats those journeys with the shipped model. This
extends the brief's fallback from a model producing no subject to one producing an unusable
subject mask; it does not qualify production detection quality.

For isolated post-processing measurements, reference alpha is area-reduced to
the model grid, thresholded at 140/255 (the 8-bit approximation of the shipped
0.55 threshold), then passed through the same refinement. Only inference is bypassed in these measurements.
The before mask uses nearest expansion and the previous 2 px feather. Alpha
error is the mean absolute alpha difference in a 12 px square-neighbourhood band
around the reference boundary; boundary IoU compares 3 px bands around the
thresholded boundaries. Values are normalized to 0–1.

| Source | Alpha error before → after | Boundary IoU before → after |
| --- | --- | --- |
| 1600 × 1067 | 0.05808 → 0.02197 | 0.6991 → 0.9182 |
| 2000 × 1500 | 0.06943 → 0.02606 | 0.6475 → 0.9200 |
| 3000 × 2000 | 0.09825 → 0.03423 | 0.5274 → 0.9165 |

The native RGBA16F test `maskedGaussianBlur.portrait.browser.test.ts` compares an
8 px Gaussian with the subject-removed background at fully background pixels
in that 12 px band. Mean Euclidean linear-light RGB distance is normalized to
0–1; the final mask blend is included. These are colour errors, not a claim of zero halo.

| Source | Ordinary blur | Previous subject-safe mask | Refined subject-safe mask |
| --- | --- | --- | --- |
| 1600 × 1067 | 0.04260 | 0.01179 | 0.01277 |
| 2000 × 1500 | 0.04570 | 0.01193 | 0.01168 |
| 3000 × 2000 | 0.04579 | 0.01520 | 0.01168 |

The 1600 × 1067 colour error rises by 0.00098 even though its alpha error
improves. This is a remaining quality limitation, not a zero-halo result.
A one-pixel sampling exclusion experiment worsens the error and is not retained.
The new measurement test keeps both before/after values, requires both safe paths
to beat ordinary blur, and bounds the refined mean error below 0.015. It does not
claim universal improvement over the previous subject-safe sampling. No existing
marketplace validity or native parity tolerance changes.

The same native test also measures masks actually returned by the shipped
segmenter, without substituting the reference. These expose semantic errors
that the isolated enlargement test cannot measure:

| Source | Real-model alpha error before → after | Real-model boundary IoU before → after |
| --- | --- | --- |
| 1600 × 1067 | 0.11980 → 0.09296 | 0.5098 → 0.6460 |
| 2000 × 1500 | 0.15216 → 0.12439 | 0.3797 → 0.5357 |
| 3000 × 2000 | 0.17508 → 0.12521 | 0.3514 → 0.6010 |

Browser refinement in the native measurement takes 33 ms at 1600 × 1067,
55 ms at 2000 × 1500, and 99 ms at 3000 × 2000 on the shared Apple M5 Pro.
These measurements exclude model loading/inference and native blur. The exact native test run
also records its own refinement timing. The 3000 × 2000 fixture is **6 MP**:
it measures the standalone mask and engine algorithms, and does not expand
Ask's unchanged 3 MP region-admission limit.

Reply target names come from source-bound region identities retained by the
canvas session. More, Less, Strength and undo use those identities, including
undo back to the photo. Whole-photo and unrelated region changes do not inherit
a subject/background name. No persisted region schema changes.


The final scoped verification passes 2,675 tests in 175 files with 32 existing
skips. Typecheck, lint, documentation and comment checks pass. The complete Ask
file passes all 22 journeys; its two portrait journeys also pass separately with
the real-model switch. The unchanged marketplace browser file passes both
journeys. The mounted checks retain source/mask hashes, exact draft/Keep canvas
equality and native Undo, at 1440 × 900 and 1280 × 720. Browser observations use
in-page digests rather than repeatedly transferring millions of pixel values.

The ten controlled-mask frames show original, blur, More, darkening and colour
pop at fit and at a 100% hair crop. The separately retained real-model frames
still show the protected bright rectangle. The source itself remains an
illustration, with regular hair texture and a visibly synthetic fringe; these
frames do not satisfy natural-hair or photographic-portrait qualification.


## Draft-size amendment

[ADR 0106](0106-drafts-preview-keep-applies.md) supersedes this decision's on-device megapixel policy and
preview-versus-kept pixel-equality requirements. Local drafts promise the same native operations and values at full
size; kept-result alpha, regional preservation, one-command publication and exact Undo remain required. Historical
qualification measurements above describe their original implementations. Model-origin limits remain unchanged.
