# ADR 0233 — Draft: catalogue release holds detached islands and reports what it did not read

Decided by the batchrun lane (Claude Opus 5.5), 2026-12-08, under the delegated product-decision rule.

## Context

A 289-file run of `catalogue:release` on a generated supplier-style folder (varied sizes, JPEG
qualities, tinted backdrops, plain drawn corner badges, EXIF rotations, broken files, other formats,
subfolders) showed two ways the default route misreported the set:

1. Prepare released 15 photos as PASS with the corner badge still in the frame, and with the product
   framed together with the badge (smaller and off-centre). 14 of them carried a non-blocking
   `components:warn` finding; none of the 25 clean Prepare releases did.
2. The release read only top-level PNG/JPEG files. WebP, TIFF, HEIC and GIF files and subfolders were
   left out without a word, and the run could still exit 0 ("every photo released").

## Decision

- The release's Prepare spec adds `components` to its blocking checks, so a photo with a detached
  island is held and goes to Method, which removes corner logos. A plain product with detached parts
  costs a Method attempt instead of a Prepare release; nothing is released by a weaker route.
- The plan and `report.json` list every entry the release did not process under `skipped`. Photos in
  formats it does not read and subfolders count in `skippedPhotos` and make the exit code 2. Other
  files are listed as `not-an-image`; dotfiles are ignored. `audit-set` lists the same entries, plus
  photos whose header cannot be read, under `Unreadable:`.

## What still may not happen

The release still never converts or descends into folders by itself, never calls a provider, and an
existing release output folder still refuses a changed binding (the new blocking list changes the
saved spec, so a run started before this change needs a fresh `--out`).
