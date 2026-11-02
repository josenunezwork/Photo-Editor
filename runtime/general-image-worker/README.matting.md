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
