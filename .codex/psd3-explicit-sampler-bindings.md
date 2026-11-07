# PSD3 explicit compositor sampler bindings

Read AGENTS.md, CLAUDE.md, GIMP_ALGORITHMS.md and the current plan before editing.
Root owns this specification, integration and qualification records. The isolated
worktree begins at reviewed mask candidate 3cbec3843. One builder owns the narrow
Compositor/LayerStyleRenderer binding changes and focused regression tests.

## Reproduced failure

The independently acquired Branding Identity Vol4 PSD contains 87 layers,
24 groups and 63 raster owners. Normal UI import on both published e94 and mask
candidate 3cbec produces a black canvas, a WebGL-before-texture-copy alert and an
unavailable export preview. The ordinary e94 baseline captures the exact browser
message “GL_INVALID_OPERATION: glDrawArrays: Feedback loop formed between
Framebuffer and active Texture.” No browser API or rendering override was used.
Private evidence is under psd-track-20261107/trials/branding-render-attribution-01.

Source review identifies optional clipping samplers that retain previous bindings
when the next draw has no clipping base. A released clipping framebuffer can then
become another target through pool reuse. ANGLE checks active sampler bindings
against framebuffer attachments even when a shader branch flag disables clipping.
This is the leading concrete mechanism. Confirm the exact affected draw paths
and protect them with a regression. The error check before a copy observes an
earlier GL error and must not be removed or treated as the failing producer.

## Owned implementation

Inspect Compositor.drawTextureLayer and the two LayerStyleRenderer compositors.
Bind every active optional sampler deterministically on each draw, including the
absent-input case. Reuse an existing safe binding pattern where appropriate.
Preserve texture-unit and sampler-uniform semantics, clipping/mask flags, blend
math, resource lifetimes, source pixels, pool accounting and error checks.

Owned production files are src/engine/Compositor.ts and
src/engine/LayerStyleRenderer.ts. Focused unit and real-WebGL regression files
beside them are permitted. Do not modify PSD import, masks, shaders, FboPool,
Texture, native archive formats, dependencies, user projects or other worktrees.
If the observed mechanism requires wider changes, stop this slice and report
the concrete evidence before changing ownership.

The builder is not alone in the codebase. Preserve other agents' changes and
coordinate any overlap. Do not start a browser, GPU test or Vite server until
root explicitly grants the serialized runtime slot.

## Prospective acceptance

A focused regression must seed a previous optional clipping binding and reuse
its framebuffer as a later target with clipping disabled. Exercise the main
layer compositor and affected style paths in real WebGL, including RGBA16F and
RGBA8 fallback. Require no feedback error and exact expected pixels. Record
which test fails against the unmodified source and passes after the repair.

Run focused source suites, both type gates, changed-file lint and independent
review. Existing adjustment-mask, native series, full-size regional mask/history
and exact readback behavior remain required regressions.

After source review, repeat ordinary Branding PSD import and actual full-size
export. Require a rendered result, the independently bound target mask, exact
source resources, ordinary mask Undo/Redo and two actual native save-close-open
cycles. Compare the result visually with the creator-saved composite, retaining
unsupported-feature differences honestly. Recheck existing pouch and simple
controls and use an additional licensed PSD as an independent rendering case.

The whole-document appearance and smart-object/text editability remain separate
PSD qualification axes. A successful GL draw alone cannot qualify them. Root
owns build/source-closure checks and integration after the evidence supports the
change. No model, provider, purchase, deployment or global setting change belongs
to this repair.

## Source freeze

The repair contains seven absent-input sampler assignments across the main and
adjustment compositors and all three style compositors. Each aliases the base
texture on unit 0. Present bindings and flags retain their established behavior.
Root passed 66 source tests, both type gates and changed-file lint. The final GPU
fixture correction also passed typecheck and lint. Independent review approves
the production logic and the complete present/absent/present regression matrix.

The prepared tests comprise five unit cases, fourteen targeted GPU cases across
two formats, and two normal nested-group compositor cases. GPU tests require
exact absent and restored-zero-coverage pixels, sampler units, Has flags and
NO_ERROR. A separate unmodified-source checkout will receive only the two new
test files to demonstrate the failures. Actual counts and failure causes must
be recorded. Source review alone does not close runtime qualification.

## Runtime qualification

All sixteen targeted GPU cases fail against the unmodified production source.
Fourteen expose GL feedback errors under framebuffer reuse, and two normal nested
compositions fail before texture copy. Candidate 425c861dd passes all sixteen,
plus thirty-four existing adjustment-mask, native-series and regional-history GPU
cases. The combined integration independently passes the same fifty GPU cases.

Normal UI import now renders the full 2800 × 2500 Branding composition with all
87 imported layers and 63 raster resources. Its independently pinned mask, ordinary
mask Undo/Redo and two actual native save-close-open cycles pass. The pouch control
retains its prior complete PNG exactly. An additional Water Bottle PSD renders at
4500 × 3375 and completes two native cycles. All three designs retain exact full
PNGs, supported resources and normalized structure through their six cycles.

Independent visual inspection remains partial against creator-saved appearances.
Branding has different background color, disc texture and shading. Both device
artworks are present and legible. Water Bottle has label tone and reflection
differences, with its source group mask still unsupported. The pouch retains known
print and reflection differences. These results support the repaired rendering
mechanism and native round trips while documenting the remaining import losses.

Private records are under psd-track-20261107/qualification/sampler-regression-01,
trials/sampler-render-01 and analysis/branding-visual-review-01. Source files,
dependencies and protected prior artifacts pass their preservation checks.
