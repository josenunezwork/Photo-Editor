# ADR 0190 — Remove Recurring Catalogue Margin Captions by Default

Status — Accepted. Owner decision on 2026-12-03; decided by the planning session under the owner's delegation.

## Decision

On the [Prepare then Method release route](0187-catalogue-prepare-then-method.md), remove recurring
ordering and disclaimer captions in plain backdrop margins by default. This includes ordering
side panels separately and notes about displayed optional parts. Prepare releases remain unchanged;
Method works on the original photos Prepare holds.

The local route groups detached text-shaped marks using the existing native template matcher.
At least three distinct source photographs must witness a non-ambiguous template. Only an existing
`margin-text` hold may retry through the approved-template erase path. Plain-surround, padded product
and shadow clearance, residual-ink, native pixel matching and all downstream product checks remain
binding. A refused retry retains the original hold and output. Text on or touching the product,
product overlays and possible overlays do not gain automatic approval.

`method run --keep-captions` and the explicit Look setting `marginText: "check"` keep the prior hold
policy. An explicit approved-template Look remains unchanged. Automatic templates and source hashes
are bound to the run journal so a changed policy or input set cannot reuse an old result.

## Consequences

No OCR or provider is involved: the local policy identifies recurring detached caption shapes, not
words. It generalizes across catalogue families without filename or task-wording rules. Saved Looks
require fresh qualification because their catalogue hold behavior changes. No upload, spend, editor
History, Keep or Undo behavior changes.
