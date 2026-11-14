# 0091 — General Image Assets and Native Candidates

## Status

Accepted for implementation under the owner’s 2026-10-25 instruction. GIA-B is assigned 0091 by the [General Image Agent program schedule](../../.codex/north-star-general-image-agent.md). Implementation and qualification status are recorded in PLAN.md; this record does not certify runtime availability.

## Decision and invariants

A general task receives one explicit current-photo capture and optional reference or mask assets. It does not enumerate the filesystem or Library. Source capture binds document identity, generation and revision; a later unrelated edit or document switch invalidates publication. The source image, reference roles and sharing selection are visible before submission.

Raw straight-alpha RGBA bytes are the interchange representation. Dimensions, aggregate pixel counts, exact byte lengths and asset identifiers are checked before allocation or work. PNG previews use the existing straight-alpha writer. A mask constrains publication: pixels outside its admitted support must match the source exactly. Numerical preservation evidence is computed in the browser, never trusted from a model or generated script.

Experiments produce detached candidates. Only an explicit Keep gesture invokes the native canvas port, with a live source binding, cancellation signal and exact candidate pixels. The host rechecks currentness before resource installation and history commit. It publishes one new raster layer through the existing checked resource/history machinery and hides the original root layers in that same Undoable transaction. The original layers remain preserved in the document; hiding them prevents the old full composite from reappearing through removed or transparent candidate pixels. Undo removes the candidate and restores the original root-layer visibilities; Redo hides them again and restores the exact full composite. This first native output is a raster candidate, not a claim that generated code produces editable adjustment graphs.

A forged worker result, model finish action or persisted JSON cannot call the canvas host. Refused and uncertain publication outcomes are distinct; uncertainty quarantines the candidate against automatic retry. Tests must prove stale capture, Stop, malformed pixels and resource failure cannot mutate the document, and public browser evidence must prove one Keep/Undo/Redo transaction.

## Investigation amendment — 2026-10-25

The owner authorized the review-follow-up implementation. Native hard checks and critic opinion are separate. Without shared visual evidence a candidate is unreviewed. An explicit human-review Keep action may select a hard-valid unreviewed or model-disfavored candidate. It never overrides mask, source-currentness, resource, cancellation, deadline or uncertainty checks. The actual review basis remains visible; human selection is not model verification.

Implementation and qualification follow [the feedback milestone](../../.codex/gia-feedback-investigation.md).


## Assignment steps amendment — 2026-10-25

The owner authorized successive explicitly kept steps. When every changed pixel is fully
opaque, the browser derives a sparse overlay: unchanged pixels become transparent zeros,
and changed pixels retain their exact candidate bytes. It appends a normal, fully opaque,
unmasked, unclipped, effect-free root layer without changing any existing visibility. A
candidate with a changed non-opaque pixel retains the replacement path above. Zero-change
candidates do not publish. Both forms preserve originals and use one exact native history
transaction, explicit Keep, full-resolution mask checks and current source admission.

The browser computes a candidate digest before publication. A proven publication returns
its unique layer/history identity, form and a browser-only continuity key. The key binds
exact document/history identity, replacement lifetime, renderer and resource evidence, not
revision arithmetic alone. Re-capture invalidates current requirement satisfaction when
that evidence changes; historical kept-step receipts remain factual. A retained mask on
changed/unverifiable source continuity requires a fresh task. Proven commits remain recorded
even if cancellation follows; uncertain publication prevents any continuation/retry.
See the [assignment contract](../../.codex/gia-multitask-assignments.md) for acceptance.


## Held candidate review amendment — 2026-10-25

As amended by [ADR 0107](0107-engine-result-is-keepable-on-arrival.md), a browser-valid candidate is keepable on arrival through one explicit Keep gesture. Model review is advice; queued directions must first be resolved, and every
existing native publication guard remains authoritative. See the
[steerable assignment contract](../../.codex/gia-steerable-assignment.md).


## Retained accepted candidate amendment — 2026-10-25

Keeping a retained accepted candidate uses the existing accepted-at-current-intent rule
and all native publication gates. The working reference never replaces the original source
binding or preservation basis. Retention and same-task continuation grant no publication
authority; see the [continuation contract](../../.codex/gia-requirement-continuation.md).
