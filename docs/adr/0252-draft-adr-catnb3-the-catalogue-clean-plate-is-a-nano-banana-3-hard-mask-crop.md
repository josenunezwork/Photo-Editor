# ADR 0252 — Draft ADR catnb3: the catalogue clean plate is a Nano Banana 3 hard-mask crop

Status: draft (lane catnb3, 2026-12-09). Amends ADR 0156 (the catalogue clean plate no longer names 2.1 only) and
ADR 0196 (what the class cascade's paid stage sends).

## Decision

The paid clean plate of `catalogue:fix --class-cascade` sends `gemini-nano-banana-3` with the tagged hard mask, in the
synchronous call and in `--paid-batch`. The request body is the engine's own (`geminiHardMaskRequestBody`); the
catalogue does not build a second one.

What leaves the device for one photo on this route:

- one crop of the photo at the photo's own resolution, centred on the artwork's box with its margin, at least 512 px a
  side and at most one megapixel, as a PNG;
- one black and white mask PNG of the same size (white is the area the artwork's permission covers, grown by a blend
  band);
- a fixed instruction. No file name, no catalogue text, no other photo.

The crop is never more than half of the photo's area: a larger one (a 512 px window on a small photo) falls back. No same-photo donor crop is sent on
this route. The reply is a PNG of the crop's own size, pasted without resampling, and only pixels inside the artwork's
permission are written, as before.

A photo takes the earlier request unchanged (`gemini-nano-banana-2.1`, the artwork's box resampled to at most 1024 px,
a mask, and for repeating hardware one clean crop of at most 256 px) when any of these holds, and the report names
which: the photo is under 512 px a side, has transparent pixels in the crop or is longer than 8:1; the crop would exceed
one megapixel or half of the photo; another object touches the mark; the mark has a detached shadow; the mask is
empty. `--clean-plate-envelope` forces the earlier request for every photo, so a saved setup still runs.

`geminiHardMaskNeighbours` missed an object that touches the target, because the 2 px seed already covers the shared
edge. A second pass (`touchingObjects`) finds pieces on the seed's rim other than the largest: a piece inside the crop
always, a piece that runs off the crop (a strap, a product edge) when its colour beside the mark differs from the
surround's, so one surface past a seam is not counted. Pieces the target encloses (a letter's counter) are not counted. The catalogue turns it on and falls back when it fires. The
engine's default is unchanged until it is measured there.

Spend. `max_output_tokens` is not sent for Nano Banana 3. A plate holds its quote from the documented prices
(`imagePrices.ts`): about $0.115 for the crop, $0.132 to $0.134 for the earlier request. It settles at the cost of
the usage Google reports. For Nano Banana 3 the quote is not a ceiling, because the model accepts no output limit: a
reply that costs more than its quote is charged at its real cost and stops further paid work. A synchronous run can
therefore pass the cap by one reply's excess; a batch job is sent whole, so it can end above the cap by the sum of its
replies' excess (none seen in 44 calls; the quote is about three times the measured cost). The cap (default and maximum
$3) and the one-proven-empty-retry rule are unchanged. The earlier review pilot (`--generated-clean-plate`) keeps the 2.1
request. A batch
with both models is submitted as one job per model; once a job has not succeeded, later jobs in that dispatch are not
submitted and hold nothing. A batch collected later is composed on the route its saved request shows; when that file
is gone, on the route whose quote equals the reservation in the ledger. Batch replies
reported the standard service tier, so no batch discount is assumed: the batch settles at the full rate.

## Why

The owner approved the move and the change in what leaves the device (2026-12-09). The hard mask returns the crop at its
own size with pixels outside the mask kept, so the paste needs no registration and no resampling.

## Evidence

Sixteen generated demo scenes with a planted mark, three runs each, both arms through `tryCleanPlate`, and one batch of
four through `PaidBatch`; receipts are kept outside the repository. The numbers are in the lane report.

## Trade-off

The crop is larger than the earlier envelope (512 px a side against the box with its margin), so more of the photo
around the mark is sent. Photos with an object touching the mark stay on the older model.
