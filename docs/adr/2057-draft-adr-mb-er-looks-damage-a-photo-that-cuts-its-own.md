# ADR 2057 — Draft ADR mb-er-looks-damage: a photo that cuts its own product off asks for a look

Status: draft (lane mb-er-looks-damage, 2026-12-23), decided by the lane under the owner's delegation.
Adds a review mark to the release beside the kept logo of ADR 0191; ADR 0349's damage check is not changed.

## Context

A release called every picture Ready whose outline did not touch the frame. The studio-sweep cutout never touches it: its
closing clears a band of half a percent along the frame. So a product that runs out of its photo measured 0 contact, passed
`cropped-at-source-frame`, and came out with a flat cut edge floating inside the margin. That was two of the four silent
failures among 206 Ready pictures of the round's 278 test photos.

## Decision

1. `src/lib/marketplace/frameCut.ts` measures the photo's outermost row and column of pixels instead of the outline. A
   pixel counts when no backdrop lies between it and the outline and it looks more like the product than like the backdrop.
   The limit is the outline's own, 0.025 of one side.
2. The finding is a note, never a hold. The photo is released with the same picture and the same exit code. Its row says
   `the photo cuts the product off at the …` in `advisory`, the field a kept logo already uses, so the review sheet asks
   for a look and the package leaves the photo out until a person accepts it.
3. The note is about the original, so it stays on the photo when Method finishes it instead of Prepare.
4. A soft shadow that the frame cuts is not a cut product. Shade darkens toward the product or fades along the frame; a
   grey product goes on as it is.
5. Photos with their own transparency are not checked: a ready-made cutout is trimmed to its product on purpose.

## Evidence

Free, on this device. The bank's photos are private; only the counts are here.

| What | Before (the outline) | Now |
| --- | --- | --- |
| Ready pictures of the bank that are cut off | 0 of 2 found | 2 of 2 |
| other Ready pictures noted | 0 | 0 of 203 whose outline this lane could rebuild |
| bank photos cropped through the product, four sides | 0 of 731 found | 703 of 731 |
| the same photos cropped 3 to 10 px outside the product | 0 | 0 of 812 for the product; 16 for a shop logo the crop cut, which a release erases first |
| drawn photos, product 1 to 14 px from the frame, no shadow / soft / strong shadow | | 0 / 0 / 3 of 100 each, all 3 with 1 px of room |

`catalogue:release` over all 278 photos of the bank: 2 released photos carry the note, the two that are cut off. 274 pictures
have the same hash as the baseline of the scoreboard, and those photos the same answer. The other four timed out in that
baseline and finish now, by ADR 2050 and not by this change.

The 28 missed crops are mostly pale steel fronts with a rim along the cut, line drawings, and key rings under the limit.

## Not covered

- A saved Look still calls such a photo Ready. Its subject check is part of every saved Look's fingerprint; lane
  `looks.reason` changes it once, together with the round's other changes there.
- WebP and HEIC photos, which Prepare cannot read.
- `findPhotoDamage` stays in `scripts/catalogue/` with its signature.
