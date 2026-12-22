# ADR DRAFT — Check Consistency measures a project on this device and fixes through set drafts

Status: accepted (lane mb-pm-consistency, 2026-12-22).

## Context

A shop's photos should look like one set. People could apply a look to everything, but nothing told them which photos
do not match, or let them correct only those. Whole-set tone match compares products with each other inside one
request, so it cannot bring a few photos to the level of the hundreds that were not in it.

## Decision

- Each photo is measured once per version, in the project worker, from a raster of 640 px at most. The set's normal for
  each trait is a median that at least 60% of the photos must agree on. A trait without agreement is shown as mixed and
  flags nothing.
- A photo is flagged for one cause where one explains it: darker light, a color cast and a different backdrop are told
  apart by what the product's own highlights and grays do.
- The score is the share of photos with no open finding, rounded down. Photos the person left alone count as matching.
- A fix is an ordinary on-device Ask set draft on exactly those photos. The set intent may carry `photoOperations`,
  exposure and temperature values measured for each photo, clamped by the same highlight and shadow limits as other set
  adjustments. Each names the photo version it was measured from; a photo that changed since is left as it is. The
  request refuses any intent that names engine work, and such a set has no words an engine run could start on. The
  project's Instructions for Ask refuse a fix as they refuse typed changes. Keep and Undo are unchanged.
- Where no safe on-device change exists (a cropped product, a soft photo, a small file, a busy room) the check says what
  to do instead.

## Stored data

IndexedDB `gimpshop-project-consistency`, version 1, on this device only:

- `photos`: `v`, `projectId`, `projectCreatedAt`, `refId`, `sourceKey`, `rule`, `measuredAt` and `measurement` (numbers
  and a backdrop color). At most 40,000 rows; the oldest go first.
- `settings`: `v`, `projectId`, `projectCreatedAt`, `target`, `leftAlone` (finding kind and photo ids) and `updatedAt`.

A row or a choice written by a later version is never written over. Rows are read one by one, and a row that does not decode is ignored. They are deleted when the project is deleted for
good, and the whole database goes with a local workspace erase. Older builds never open it.

## Consequences

- Changing what a measurement means needs a new `CONSISTENCY_RULE`; every photo is then measured again.
- One fix covers 300 photos, the limit of one Ask set. Larger groups take more than one press.
