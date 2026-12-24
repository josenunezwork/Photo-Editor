# ADR 0241 — catalogue release: a last on-device outline, and an opt-in paid outline

Drafted by the heldroute lane (Claude Fable 5.2), 2026-12-08. The paid part adds a way for photos to
leave the device and for money to be spent, so it needs the owner's review before it is treated as
decided. Nothing in it is on by default. The [draft on model outlines](2071-adr-draft-mb-er-paid-outline-look-a-picture-with-a-paid.md) changes what
happens to a picture made this way: it is a draft of a held photo, never a release. The [draft on unconfirmed charges](2052-an-unconfirmed-charge-stops-a-spending-limit-and-the-person.md) adds that a photo
whose reply was lost is recorded and not sent again by a rerun.

## Context

`catalogue:release` on a generated 289-file supplier-style folder released 114 photos and held 155.
Read by cause, the holds are: the source is too small for the frame (54), the product stands on a
smooth but uneven backdrop that no on-device outline separates (about 53: a candle on a blue vignette,
a lamp on beige), lifestyle scenes (24), a false person-or-animal reading (12), detached ink (7), and
unreadable or tiny files (10). A wrong release (cut off, shrunk, logo still showing) costs more than
a hold.

## Decision

1. **One more on-device outline.** When every outline route has refused a photo for an outline
   reason, Method tries `smooth-backdrop`: edges that rise above the backdrop's own slope, flooded
   from the frame border. It refuses whenever the outline is not closed, changes with the edge level,
   leaves a region it cannot call product or gap, or meets a crisp cast shadow. It runs only where a
   refusal was about to be recorded, so a photo that already had a matte keeps it byte for byte. A
   photo on a quiet backdrop that is still held is now recorded as route `smooth-backdrop`, reason
   `not-separated`, in place of the busy-scene reader's route.

2. **`--paid-outline --spend-cap USD` on the release command.** Off by default. With the flag off the
   command sends nothing and its plan and report are unchanged (`localOnly: true`).
   - Sent: one 1K JPEG copy of the whole photo, re-encoded from decoded pixels (no metadata), and a
     fixed prompt, to Google's `gemini-nano-banana-3`. Only for photos Method held with an outline
     refusal (`paidOutlineEligible`); never a lifestyle scene, a person or animal, several products,
     a frame crop, a too-small source or a photo with its own transparency.
   - Kept: only the alpha of the reply, after `admitPaidOutline` proves the reply is the photo that
     was sent. Method then runs again with that matte in `outline/method/`; the output's pixels come
     from the original. The first pass's outputs and journal are not touched.
   - Money: the cap has no default and is required. Before the first call the command prints how many
     photos would be sent and the most they can cost. The price of a call is reserved in
     `outline/spend-ledger.jsonl` before it starts; the real cost is computed from the reply's usage
     block; a reply that is lost or cannot be priced is charged the whole reservation and stops
     further calls; no call starts that could pass the cap; earlier runs of the same output folder
     count against the cap. An answer, admitted or refused, is saved per photo, request revision and
     model, so a rerun sends nothing twice.
   - The report says so: `localOnly: false`, `providerRequests`, `providerSpend` (USD) and a
     `paidOutline` block; each released row made this way carries `paidOutline: true`.

3. **The fallback release Look enlarges up to 1.5x (was 1.25x).** 54 of the 155 holds were products too small in
   their photo: 3 needed up to 1.25x by the classical outline, 17 needed 1.25-1.5x, 13 needed 1.5-1.75x, 11 needed
   1.75-2x, 6 needed 2-3x and 4 more than 3x. The 24 MP originals, reduced and enlarged again with the Method's own
   linear resample, keep clean edges at 1.5x (fine-texture energy 0.32-0.37 of the original, against 0.43-0.52 at
   1.25x); at 2x edges are visibly soft and texture falls to 0.14-0.22. 1.5x is also the most a Look may ask for.
   The product is not left smaller in the frame instead: keep-size places it at native scale, which for these photos
   means 50-66% of the frame's space, and a shrunk product is a wrong release. A photo that needs more is held as
   `source-enlargement-required(needs=N.NNx,limit=1.50x: supply a larger photo, or pass a --look with a smaller size)`.
   No generative upscale.

4. **The reply-match check undoes a removed colour cast.** 11 of 18 pilot replies were refused as `photo-mismatch`.
   Four were sent again and kept: shape, position and scale matched exactly (no shift, no warped tile), and the model
   had taken the photo's blue cast out of the product (offsets of about +42, +17 and -57 with gains near 1). With one
   gain and offset per channel undone the error is 2-4 levels (limit 14). The check now makes that correction when the
   plain comparison fails, with gains limited to 0.6-1.6; a re-textured product still fails. A mask-only request
   returned the same outline (IoU 0.997 with the cutout's alpha) for slightly more money and without the photo's
   pixels to prove it is the same photo, so the cutout request stays.

5. **`--paid-outline-max N`** limits how many photos one run sends. The dollar cap alone is not a count: a call costs
   about $0.04 against a $0.135 reservation.

## What still may not happen

The default release never calls a provider. No existing consent wording, default about what leaves
the device, or price hold is changed by this draft. A provider's pixels never reach an output.

## Open for the owner

- Whether the release command may carry this flag at all, and whether its consent is the flag plus the
  printed count, or needs a typed confirmation.
- A ceiling on `--spend-cap` (today any positive amount is accepted).
- The price now comes from the reviewed `gemini-nano-banana-3` row in `imagePrices.ts` (reservation: its 1K regional
  bound, about $0.135; actual: its usage arithmetic).

## Round 3: the product body is not repainted

The baseline released pale products with white blocks in them. The cause was the backdrop step's clear-glass
rule: an opaque pixel within the sweep tolerance of the measured backdrop was repainted as backdrop, in
sweep-cell blocks, whether or not the product was glass. The look runner now asks for that rule only where
glass was recognised (`glassBodyOnlyWhenRecognised`); other callers are unchanged and stay pinned.

That rule also did one useful thing by accident: it cleared backdrop seen through a gap the outline had
closed over, such as a mug's handle. That is now done on purpose. A patch is cleared only when it matches the
backdrop closely and at least three quarters of its surround is product that plainly does not, so a pale
product on a pale backdrop is left alone.

A release-time guard backs this whatever the cause: if more than 0.5% of the pixels well inside the outline
leave the step changed by 16 levels or more (tone curves aside, cleared gaps aside), the photo is held as
`product-body-altered`.

Not covered: the Prepare stage renders through its own call and keeps the old rule. Turning the option on
there was tried and made its outputs worse without further work, so it is left and reported.
