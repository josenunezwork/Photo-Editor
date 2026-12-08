# ADR draft — catalogue release: a last on-device outline, and an opt-in paid outline

Drafted by the heldroute lane (Claude Fable 5.2), 2026-12-08. The paid part adds a way for photos to
leave the device and for money to be spent, so it needs the owner's review before it is treated as
decided. Nothing in it is on by default.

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

## What still may not happen

The default release never calls a provider. No existing consent wording, default about what leaves
the device, or price hold is changed by this draft. A provider's pixels never reach an output.

## Open for the owner

- Whether the release command may carry this flag at all, and whether its consent is the flag plus the
  printed count, or needs a typed confirmation.
- A ceiling on `--spend-cap` (today any positive amount is accepted).
- The price: the reservation and the usage arithmetic use a stand-in for the Nano Banana 3 price row
  that lives on the unlanded cx/banana3 branch (`NANO_BANANA_3_OUTLINE_PRICING`); it must be replaced
  by that row when it lands.
