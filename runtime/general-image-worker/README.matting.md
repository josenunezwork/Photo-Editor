# Experimental container-local matting

This image is experimental. Build with a separate tag; do not replace
`gimpshop/general-image-worker:1` or advertise readiness before qualification.
No model/planner discovery is enabled by these files.

`matte_foreground(image_rgb, trimap)` is available to existing Python programs.
RGB and trimap are float32/float64 arrays. RGB is finite normalized H×W×3;
trimap is H×W and exactly 0(background),0.5(unknown),1(foreground). Crops are
3–256 pixels per edge with 1–8192 unknown pixels and both kinds of known anchor.
The function snapshots inputs, fixes CF/ML parameters, and returns revision,
alpha, foreground and unknownPixels. Nonconvergence raises rather than returning
an unqualified partial result. Alpha is an internal mixture weight, not document
transparency, an editable mask or permission. Foreground preserves known source
foreground exactly. Callers choose and record the color domain; final composition
must be linear-light and retain existing permission/core/document-alpha checks.

No automatic trimap erosion, rescaling, file access, asset registration or
composition is provided. Source/reference correspondence and semantic anchors
must be checked before solving. No algorithm can recover missing geometry from
an ambiguous trimap. Dependencies are binary/hash-locked at build time; no
runtime pip/network is used. Numba compilation caches are prepared in the image;
fresh read-only UID65534 containers must pass the existing 30s/512MiB limits.

## Qualification evidence

Experimental image `sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81`
was built on Linux ARM64 from the hash-locked wheels. The qualified default tag
remains `sha256:2508fa97ac0bb924072547d3de6fec8d7f16df4879935d4cd0b6dead19187edd`.
Docker-reported image sizes are 164090114 versus 67359772 bytes: an additional
96730342 bytes. These are image-size measurements, not host disk allocation or
browser bundle bytes. The build includes no compiler installation.

Four container-only tests pass in fresh containers: validation/refusal, input
and exact anchor preservation, a synthetic foreground-color improvement, and
256×256/8192-unknown upper bounds. Cold wall times were 0.52–0.57 seconds;
peak process RSS was 184880–185472 KiB. The bootstrap observation probe completed
in 0.55 seconds. Containers used the existing network-none/read-only/rootless,
1CPU/512MiB/32PID/64MiB-noexec-scratch confinement and 30-second outer deadline.
No image-quality acceptance follows from the synthetic test.

Numba requires a writable cache locator even for existing compiled entries.
The helper copies a build-time seed into `/tmp/gimpshop-numba-cache`; it refuses
seeds over 16MiB. Measured seed and post-solve cache both total2470382 bytes.
No cache growth was observed, so those tested signatures loaded precompiled
entries. Unqualified architectures or signatures are not advertised ready.

Raw build/cold/bootstrap evidence is retained in
`/private/tmp/photo-editor-matting-evidence-20261102`. No real Office source
composition has run; it requires the separately checked trimap/donor packet.

## Source-aware composition workflow

A trimap records source observations. Keep uncertain fine strands, translucent
material and original-background gaps unknown; neither edit permission nor a
binary segmentation is sufficient evidence for an opaque foreground anchor.
Inspect the source and trimap together. A crop must contain useful foreground
and background anchors without changing the 256-edge or 8192-unknown limits.
When useful anchors do not fit, use a separately reviewed smaller composition
or report the limitation; do not resize labels or declare uncertain pixels known
just to satisfy the solver bounds.

A replacement background is a complete RGB field beneath the foreground, with
an explicit source/reference mapping. Verify it independently: a wrong field is
copied directly wherever alpha is zero and cannot be repaired by foreground
unmixing. Keep float alpha and foreground in the same isolated calculation as
`alpha * foreground + (1 - alpha) * background`; quantized diagnostic atlases
are display evidence, not reusable numerical inputs. Convert source and
background to linear RGB before this composition, encode the result once, then
restore exact protected source bytes and original document alpha.

Numerical convergence is not an alpha-confidence score or visual acceptance.
Record the actual helper invocation, anchor/unknown counts and elapsed time;
inspect the resulting composition for lost fine structure, residual old-background
color and crop-boundary artifacts. If the solver refuses or exceeds its existing
deadline, retain the failure and revise the source evidence or crop before any
admitted retry. Do not silently substitute a hard mask, return a partial solver
iterate, widen permission or increase the sandbox limits. A successful small
crop establishes only that crop's observed result, not whole-image quality.

## Choosing a local composition correction

Inspect corresponding source and result detail before attributing a boundary
artifact to the matte. Distinguish missing or misclassified foreground, incorrect
source/reference registration, contaminated edge color, and a color or illumination
discontinuity between otherwise usable fields. Foreground anchor evidence must
include relevant structures and their joins with protected pixels. A smooth color
correction cannot reconstruct omitted foreground or establish correspondence.

The exposed helpers have separate jobs. `matte_foreground` estimates mixture and
foreground from explicit source-grounded anchors; `compose_foreground_background`
combines supplied color fields without estimating either field or its lighting.
`recolor_preserving_luminance` transfers sampled chromatic appearance while retaining
source luminance, so it does not match a brightness discontinuity. Planar perspective
warping changes geometry, not illumination. Use only helpers actually disclosed by
the exact qualified runtime and retain their individual bounds.

When paired inspection establishes usable geometry and texture with a photometric
mismatch, consider a local correction before requesting fresh synthesis. The
provided NumPy can express bounded sample statistics or a smooth source/reference
residual fit in linear RGB within an existing Python experiment; this is caller
code, not an exposed `fit_appearance`, `reference_plane` or illumination-fit helper.
Choose the simplest model supported by actual samples. Explicit inspected clean
samples must represent the same corresponding surface, excluding lettering,
occluders, foreground structure and true lighting transitions. Permission does
not establish that samples are clean. Retain requested appearance changes while
correcting unwanted discontinuities; matching the original color or material is
not itself the goal. A low fitting error alone cannot distinguish a valid
illumination correction from removal of real scene detail. Check sample coverage,
spatial extrapolation, correction magnitude, clipping and retained texture; refuse
an unsupported fit rather than expanding support or erasing evidence. Widening a
feather spreads a mismatched color field without establishing that it is correct.

Reuse retained pixels only through existing admitted inputs. A preview, path or
expired intermediate capability does not grant access to that raster. Keep the
current task's source identity, alpha, protected pixels, semantic anchors and
sandbox limits. Inspect the combined result at native detail and scene scale,
including joins with unchanged pixels; numerical preservation and small sample
residuals do not establish a seamless or complete edit. This guidance supplies no
additional packages, stable helper, budget, acceptance or publication authority.
