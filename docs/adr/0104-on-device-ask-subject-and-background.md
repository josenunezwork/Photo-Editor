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
