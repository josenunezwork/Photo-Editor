# Native point-text source growth

## READ FIRST and status

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, and
[PSD text source history](psd-text-source-history.md). That historical P0
handoff describes its original same-size scope. This follow-on does not amend
that history. The implementation remains an isolated candidate. Local runtime
evidence is scoped below; the full landing gate remains open. PSD-font admission
and checked-agent growth remain separate boundaries.

The audience is the implementing and verifying team. The intended result is an
ordinary edit to supported existing native point text whose new ink no longer
fits the original source, while keeping an editable layer, its document-space
anchor and exact resource history. PSD admission and agent execution remain
separate boundaries.

## Source plan and geometry

The candidate `pointTextSourcePlan.ts` uses four explicit outcomes.

- `legacy-source` retains the established source-sized path for structurally
  excluded text. It does not assert that new ink fits or attempt growth.
- `fit` retains the current source dimensions and same-size history path when
  eligible measured ink and the editable anchor fit.
- `grow` unions the full old source, measured ink including the renderer's
  antialiasing fringe, and the logical editable text anchor with at least one
  pixel of range. It rounds outward and never shrinks the old extent.
- `refused` stops eligible work before mutation when ink or dimensions cannot be
  measured or validated. Resource, size or memory admission can also refuse the
  transaction.

For `grow`, let `left` and `top` be the nonpositive rounded union origin. The
new layer offset is the old offset plus that origin. The new local text x and y
are the proposed coordinates minus that origin. Source and layer dimensions
become the union width and height. Thus each document-space anchor coordinate
`offset + text coordinate` stays fixed, including negative overhang. The union
uses `floor` of the anchor for its left/top bounds and `ceil(anchor) + 1` for
its right/bottom bounds. The rebased local anchor therefore stays inside
`[0, new sourceSize - 1]` on each axis, so ordinary coordinate normalization
does not move it. Left, center and right alignment need independent tests
against the actual renderer.

**Evidence-driven refinement.** This anchor boundary follows the prospective
plan and baseline rather than changing that prior record retroactively. A
reproduced right-aligned trailing-space case centered the text, then an
unchanged x edit moved its document-space anchor from 135 to 65 before the fix.
The candidate now includes the logical anchor even when painted ink alone fits.
The source regression test exercises that sequence; GPU and visual qualification
remain pending.

The candidate eligibility is deliberately narrow. It requires an unmasked,
unclipped raster text layer with no clipped dependents, quad, rotation, scale,
enabled effects or styles, smart object or vector content. It admits uniform,
untracked, single-line point text without box dimensions, text runs, paragraphs,
caps transformation, nondefault stretch, underline, strike or baseline shift.
Other structures take `legacy-source`, not a guarantee against clipping.
Unavailable or invalid ink for an otherwise eligible layer refuses. Multi-line,
transformed, masked and other excluded growth need separate design and proof.

## Transaction and ownership

The seven ordinary existing-text entry points share the text history coordinator.
They are `setTextContent`, `commitTextSplices`, `commitTextRunStyle`,
`applyTextStylePresetDefinition`, `centerTextLayer`, `fitTextLayerToWidth` and
`fitTextLayerToBounds`. The metric-entry successor must use the same exact plan.
This slice changes neither PSD font admission nor the separately checked agent
text executor.

Before allocation, admit retained and working memory for both old and new areas
and enforce texture and raw snapshot bounds. Native float source snapshots use
Float32 readback and can each require 16 bytes per pixel, in addition to working
allocations. Growth requires the checked resource capabilities. Capture and
verify the old native source, render at the planned size, install into a fresh
stage, capture and verify the new native source, then publish through the native
history transaction. The resource and document owner, revision, target geometry,
bridge and method identities remain current at each entry and publication fence.
A stage is disposed on all paths. No unchecked install or retry follows an
uncertain resource entry.

Undo and Redo restore their retained native source and geometry without another
font render. Failed replay must not advance the history cursor or publish its
target document. On failure after resource entry, compensate only while the exact
owner remains proven. Report uncertain publication or cleanup honestly, retain
any pending draft as appropriate, and do not retry automatically. Retire owned
snapshots and buffers once when history permanently retires the command. Preserve
protected siblings and unrelated resources throughout. The same-size path keeps
its established behavior and cost path.

## Prospective verification

Focused tests must cover all seven callers, all four plan outcomes, left/center/
right anchor and overhang, trailing-space anchor normalization, no shrink,
fit-path behavior, invalid metrics, absent
bridge, texture and memory refusal, capture/stage/install/restore failures,
reentrant owner changes, publication uncertainty, cleanup and failed replay.
Controls cover the excluded masks, clipping, enabled effects/styles, transforms,
quad, scale, rotation, structured text and multiline text. A legacy-source
result is tested as unchanged-size behavior, not as successful growth.

The coordinator must authorize the heavier GPU and browser work separately. On a
frozen candidate, verify actual float and low-alpha before/after sources, native
geometry and anchors, protected sibling resources, and unclipped long text
against an independent oversized full-size raster rendering. Inspect full output
and relevant native-size details. Exercise growth, Undo and Redo, a second
revision and its Undo/Redo, save, close and native reopen. Include a non-growth
control and an excluded masked control. Record the candidate, fixtures, exact
resource and image evidence, visual judgments, cleanup and failures. Automated
checks support the inspection; they do not establish visual quality alone.

Report focused and GPU/browser evidence separately. A passing point-text result
is not proof of general PSD font fidelity, checked-agent growth, multiline or
transformed-text growth, or other excluded geometry.

## Local browser evidence

The combined source at `a264dfc1570ecd773383e07b1d48d6277400647f` plus patch
`1c79e4b61f6f47cb1f5e249506f8b106bcd43048012e521ffe61fb2e34420799`
passed `verify:quick` with 8,799 tests. Its private 6,346-file source freeze is
`33322070e47ffecdaee722243ea717b4bc0eb0ffdaf9e7dbb06620a19ee5209e`.

An ordinary-UI Chromium trial on Apple M5 Pro Metal grew one point-text source
from 960 × 640 to 2222 × 640, then checked native Undo and Redo and oversized
same-browser glyph oracles. It also saved, actually closed, reopened through
the file-input fallback, made a second text edit and undid that edit. Independent
retained-data checks verified seven layer records, 17 native resource files,
and exact saved/reopened/post-Undo PNG hashes. Independent visual review found
no new blocker across its 44-image inventory. The private
`visual-combined-canonical-reopen-01/INDEPENDENT-VISUAL-REVIEW-01.json`
record has SHA-256 `83a0882da29b6d203ab82536d899f88496e01bb36524e295ab89aa42ab8a19d0`.
One fitted Price specimen overlaps other composite content, even though its own
glyph oracle is complete; oversized text outside the document is cropped in
document exports. Those comparisons do not approve a finished layout.

These are prescribed actions using same-browser font references. They do not
qualify an actual Photoshop file's typography, the native operating-system file
picker, model-directed text choice, or excluded masked and transformed growth.

## Combined integration evidence

The current combined candidate received independent review of 44 stages,
including 38 exact captures and six fresh screens. Twenty same-browser glyph
oracles found no lost pixels; seven native layers survived reopen and a second
edit with Undo. The evidence is bounded to these prescribed actions and does not
establish downloaded-PSD font fidelity or a finished layout.
