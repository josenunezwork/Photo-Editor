# Bounded Collection Result Review Sheets

## Accepted scope

Provide a paged visual review surface for collections of up to 500 members using
small, retained before/after previews. This is local display, not model selection,
acceptance, delivery, publication or method qualification. Existing full-size
Inspect continues to require checked source/result readers. Written results whose
full-size bytes were released display an explicit unavailable state; no automatic
destination reread or rehydration is added.

## Preview identity and storage

Generate one canonical before/after tile inside trusted result commit from the
already checked original source and accepted candidate. Maximum 192 by 96 pixels
and 80 KiB PNG, using fixed 96 by 96 aspect-fit cells. The tile occupies existing
previewPng storage with optional versioned reviewPreview metadata: schema, fixed
before/after rectangles, dimensions,
source and candidate pixel digests and preview PNG digest. Reject caller-asserted
provenance. Resampling is presentation-only; exact source/result bytes and proofs
are unchanged. Existing legacy result-only previews remain readable as result-only;
the display reader verifies then bounds/resamples them to the same page byte cap.

Keep the tile after verified delivery and after written-canary Continue releases
full-size review bytes. Count actual retained bytes in the existing shared 128 MiB
spool allowance. Include the maximum new tile in each attempt reservation before
paid dispatch; pause before charging when space is unavailable. No allowance or
metadata quota rises. Five hundred maximum tiles occupy 39.0625 MiB; this is a
size bound, not measured storage. Only a strictly validated thumbnail-only spool
row is exempt from the 12-item/12-MP active staging window. Quota classification
checks the closed shape, byte ceiling and exact metadata/source/result bindings; it
does not decode every retained tile on each transaction. Canonical bytes, dimensions
and digest are checked before display issuance. Source/result/overlay
or reference spools retain their existing accounting. No new database version,
backfill or old-row rewrite is required. Delete/Forget/Erase delete these bytes.
Rollback must preserve readers and cleanup for the optional new metadata.

A bounded readReviewPage returns at most 25 private display-only preview tokens,
with no full-size PNGs. Verify canonical bytes, dimensions, digest and exact member,
source, result, revision and collection fence. Maximum page PNG bytes 1.953125 MiB.
An asynchronous currentness check revokes stale tokens on lifecycle/item changes.
Tokens never satisfy CheckedResult, canary review or delivery capability gates.

## UI and ownership

Mount at most 25 tiles with a shared Before/After presentation mode and honest
result/delivery states and failure reasons. Preserve page navigation, one explicit
full-size Inspect, and existing per-item actions. Revoke object URLs and ignore
late page/currentness results on changes/unmount. A missing/corrupt tile shows an
unavailable state without blocking readable metadata. Do not mount 500 images,
load full-size bytes per tile or add polling, automatic acceptance or bulk export.

Data owner controls generation, tagged records/readers, retention and accounting.
It may partition two non-overlapping leaf specialists. Grid owner controls new
satellites, copy and CollectionStoredPage; CollectionTask owner wires individual
edit and progress callbacks without editing the grid's files. Root owns ADR/docs.

All tests, typecheck, lint, browser/native/API execution and migrations stay deferred
until approximately 2026-11-02 00:57 UTC. Author cases for substituted previews,
legacy rows, quotas, written-canary retention, Delete/Forget/Erase, stale pages,
page bounds and no acceptance/delivery authority. UI/quality/performance unverified.
