# ADR 0165 — Ask Uses the Alpha of Cutout Photos

Status — Accepted. This was decided by the planning session under the owner's delegation on 2026-11-20.

An imported cutout can already carry a better subject boundary than a fresh segmentation. Ask
admits a single unlocked, unmasked raster layer at full opacity with normal blending, valid
straight alpha and at least one alpha sample of 16/255 or greater. Ask also admits a single
unlocked raster layer at full opacity with normal blending whose own enabled mask hides part of it,
if at least one sample stays at 16/255 or more; the look is added above it, and the layer's pixels
and mask are kept as they are. Adjustment layers may already sit above that photo. Looks, cropping
and turning are drafted on it; noise reduction, mark removal and subject or background work are
refused with the mask given as the reason. Empty and near-empty rasters and other translucent
multilayer sources remain outside this admission. For subject and background work
on an admitted cutout, Ask reuses the source alpha on the preview and full-size grids. This
extends the on-device rules in [ADR 0104](0104-on-device-ask-subject-and-background.md) and
[ADR 0129](0129-working-cutout-cache-and-edge-upsampling.md).

Ask can draft a grounded product shadow locally and can extend a cutout, plain backdrop or smooth
studio sweep to a square. Busy scenes get the Canvas Size option when Ask cannot extend the
backdrop. An explicit “pure white” asks for a solid backdrop. On a near-white background, an
ordinary white-background request can instead offer gentle cleanup. When meaningful source alpha
or a confident product matte shows that the requested crop would clip the product, Ask warns and
can offer full-product framing alongside the original crop. Keep applies the chosen draft at full
size as one History command under [ADR 0106](0106-drafts-preview-keep-applies.md).

Source and regression coverage on main include
[native source admission](../../src/ui/canvas/agent/creativePartnerCandidateAdapter.ts),
[subject preparation](../../src/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation.ts)
and [geometry and backdrop handling](../../src/ui/canvas/agent/creativePartnerGeometryAndDenoise.ts).
