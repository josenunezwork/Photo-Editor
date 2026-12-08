# ADR 0234 — Draft: Method sets corner marks aside before counting products; Prepare's logo check resumes from its answers

Decided by the batchlogo lane (Claude Opus 5.5), 2026-12-08, under the delegated product-decision rule and the
owner's standing decision that the catalogue removes corner logos.

## Context

On a 289-file generated supplier-style folder, Method held 55 badged photos as `more-than-one-product`: the
classical matte counted a plain corner badge as a second product before anything asked whether it was a mark.
Mark learning could not help, because the set learns a mark only when it recurs across enough distinct products.
One 24 MP photo was released with the badge framed as part of the product: the plain-background cutout joined
the badge to the product with a one-pixel trail, so the matte had one piece. Separately, every resume re-ran
Prepare's source logo check over all photos (about 70 s of a 151 s Prepare resume).

## Decision

- Only for a Look that removes or replaces logos (including the catalogue's keep-logo release retry of a remove
  Look): before the product count, a significant matte piece is set aside as a corner mark when it is compact, small
  (at most 3% of the frame and 15% of the product), inside the corner zone (22% of the short edge from both frame
  edges), does not touch the frame, and stays at least 2% of the short edge from the product's pixels. Tiny
  specks next to it go with it. The matte changes only when exactly one product piece remains; otherwise the
  photo is refused as before. A one-pixel opening is tried only to cut such a mark off a trail; a mark pressed
  against the product is left in the matte. The count is recorded as `cornerMarksSetAside`.
- The set-aside pixels are outside the matte, so the background fill paints them out, as it already did for
  detached specks below the significance limit.
- Prepare's source logo check stores the learned mark set (keyed by the sorted source hashes, the check revision
  and the saved-Look digest) and each "nothing to clean" answer (keyed also by the source hash) in the output
  folder. Held and cleaned photos are checked again on resume.

## What still may not happen

Two products of similar size are still held. A piece away from the corners, touching the frame, or close to the
product is still counted. A Look that keeps logos is unchanged: it counts every piece, so a badge there is still held as
a second product. Runs that set marks aside do not reuse a prepared classical matte, which counts every piece. The guard
never reuses an answer across a changed file, set, revision or saved-Look digest.
