# ADR 2167 — A cut-out is drawn on the photo's own edge at full size

Decided 2026-12-28 by the builder of this change, and kept by the session that joined it, under the owner's delegation
for the fifth interface round.

## Decision

An outline is found on a small copy of the photo and enlarged, which leaves steps, crumbs and bites along it. On every
ground that is not white, a saved look and `npm run catalogue:release` now draw that outline again on the photo's own
edge at full size ([outlineAtFullSize.ts](../../src/lib/marketplace/outlineAtFullSize.ts)).

It is decided stretch by stretch. Where the edge is hard, it is drawn as a clean line. Hair, fur, blur and glass keep the
soft edge they came with. Where the photo shows no edge of its own, or its colors speak against the new line, the
outline stays as it was.

## What stays as it is

- A photo on white, clear glass, and a cut-out with its own transparency are not touched.
- Which parts belong to the product does not change.
- Whether an outline is torn, ragged or doubtful is asked before the line is drawn, so a drawn line never clears a hold.
- Nothing more is sent, paid, stored or deleted.

## What follows

The edge of finished pictures changes, so a look saved before this must be tried on samples again, once. A first cut-out
([ADR 2165](2165-a-held-photo-comes-with-a-first-cut-out.md)) is drawn the same way.

`npx vite-node scripts/score/edges.ts` measures made scenes whose true edge is known. Run it before changing the step: no
hard or soft part may come out worse than it went in.
