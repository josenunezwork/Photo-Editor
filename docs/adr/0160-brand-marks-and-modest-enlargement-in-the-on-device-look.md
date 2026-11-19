# ADR 0160 — The On-Device Look Knows About Shared Logos, Overlay Text and Modest Enlargement

Status: Accepted. Decided by the planning session under the owner's delegation on 2026-11-18
("you make best decision"), after the owner's own shop catalogues showed the fixed look failing.

## Why

On the owner's real catalogues the on-device look read the brand logo in a corner as a second
product on 65 of 122 photos, dragged it into the cut-out or refused the photo, and refused every
sample at the default size because it allowed no enlargement at all. A look that cannot handle a
shop's own logo is not a look for shops.

## Decision

- **Shared marks are learned from the set.** When a run has at least three different photos, ink
  that repeats in the same corner is learned as that set's mark. Each photo is then verified
  against the learned template before anything is treated as a mark: the ink is derived from the
  template's own pixels, each pixel must match the template's colour, and anything connected to
  the product, even faintly, is never cleared.
- **Three policies carried in the look:** `keep` (the mark is left where it is and excluded from
  the product's cut-out; the default, and what a look without the field means), `remove`, and
  `replace` with a small logo placed in a corner. With `remove`, a photo where no mark was found
  needs a check; the look never claims a removal that did not happen. On Keep the logo is its own
  editable layer inside the one History command.
- **Modest enlargement.** A look carries `maxEnlargement` (1.0 to 1.5). Every way of making a look
  (new, retried from an older one, imported, command line) writes 1.25; only a look that says 1.0
  runs at 1.0. `whenTooSmall` is `needs-check` or `keep-size` (the product at its own size on the
  larger canvas). The card shows the enlargement.
- **Text and fragments send a photo to Need a check, never to an erased result:** crimson overlay
  text across a product; the same overlay repeated at the same place across three products of
  different shapes; captions clipped by the frame edge; detached fragments left in a rendered
  result; text-like strokes in what would be kept as studio shadow.
- **Learning is trusted or it is not.** The outcome is recorded before any photo is processed and
  read on every resume. If learning fails, or evidence for any photo is stale, every result
  already staged by that run is withdrawn and every photo needs a check.
- **Supplied template files are not accepted.** A hand-made template can name product pixels as
  logo. Marks come from the run's own photos; `--brand-marks off` remains.
- **The shadow filter is for the look only.** Other callers of the shared background code,
  including Ask's background replace, produce the same pixels as before (pinned by digests).

## What this costs

The files that decide a look's pixels or verdicts changed, so their fingerprint changed, once.
Every look saved before this, including method files used from the command line, is reported as
made with an earlier version and offers "Try Again on Samples", which saves a successor. Nothing
runs silently with new behaviour.

## Measured on 152 real photographs

On the default path (new look, 1.25× cap, marks kept) 94 are ready. The previous code marked 101
ready, including photos with the logo inside the cut-out, overlay text across the product, clipped
captions and several products in one frame. Every photo that was ready before and is held now is a
correct hold; five are newly ready. Genuine contact shadows are unchanged.

## Limits, stated plainly

On the device the look does not detect one-off promo text in arbitrary colours or angles, or grey
captions that touch the product or its shadow, and two touching items read as one product. With
fewer than three different photos nothing can be learned, and the result says marks were not
checked. The review step is the check for these. An engine-written capability (ADR 0161) is the
planned route for a catalogue's own edge cases.

## Not done here

The Projects screen has no control yet for the logo policy, a replacement logo, its placement, or
the too-small behaviour; those are set by the look's defaults or from the command line. A
replacement logo is placed by one inset value, which cannot express different right and bottom
distances.

## Amendment (2026-11-18) — Rules added

Decided by the planning session under the owner's delegation on 2026-11-18:

- **One learner for proof and run.** Sample proof and the batch run share one brand-mark learner.
  Every learned template crop—including secondary scale-band templates—is shown with its photo
  count on Samples and Request, and when a `remove` or `replace` run learns zero shared logos,
  every photo is held in Need a check (`logo-check`) rather than using the corner-emptiness
  shortcut.
- **Logo recognition excuses only its own box and compares colour.** Recognising a corner logo
  only excuses overlay text inside that logo's box, and compares colour as well as shape so
  recoloured or altered logos hold as "Logo differs".
- **Keep-size minimum fill `0.5` carried in the look.** Looks with `whenTooSmall: 'keep-size'`
  carry `keepSizeMinFill: 0.5` (the default floor) so small originals are held rather than placed
  tiny in a large frame.
- **Fingerprint list now 56 files.** `LOCAL_METHOD_IMPLEMENTATION_FILES` covers 56 source files
  (including `src/lib/image/plainPng.ts` and the brand-mark and job-storage modules) so any change
  to pixels, logo handling, or verdicts invalidates older saved looks once.

## Known limits (2026-11-18)

- **(a)** A PNG whose compressed data does not match its header passes the structure check and is
  refused at decode before drawing.
- **(b)** Product detail within a few levels of pure white (RGB 245 and above) that runs into a
  verified logo is cleared with it.
- **(c)** When a set learned a logo and a photo matched none, a different badge fused to the
  product edge can stay.
- **(d)** A look re-run on its own output at logo width 22% reports "Logo differs" (a check, never
  a wrong Ready).
- **(e)** The run may learn from a larger set than the proof did.
