# ADR 0250 — ADR — Draft: The paid graphic print asks for the graphic at its own size, asks differently the second time, and is judged against what a real print does

Decided by the graphicfix lane (Claude Fable 5.2), 2026-12-09, under the delegated product decisions. Amends ADR
0237 (the request, the retry and the fidelity limits). No cap, hold, price row, consent text or paid line changes.

## Context

With the print on by default (ADR 0247) it was accepted in 1 of 8 filmed takes and 3 of 5 earlier live turns; a
logo with no text was never accepted. On 93 saved replies graded by eye, 29 of 75 right prints were rejected.
Three read-only audits and a replay of 114 saved replies found four causes:

1. **The request invited a larger graphic.** The outline sent was the ink grown by a tenth of its shorter side and
   the words said to fill it. The model filled it: prints came back 10 to 20% taller than the placement, mostly in
   the icon, and the judge read that as a stretch, a bend on its bound, or ink outside the outline. For a ring the
   margin was wider than the ring's stroke, so the outline was a solid disc with no shape in it.
2. **The reference's white paper was printed.** The graphic travels flattened on white. A ring came back with its
   inside painted cream, like a sticker; the service refuses that reply after the call (ink outside the outline),
   so it was charged and never judged.
3. **The retry repeated the first request** byte for byte, and mostly repeated its miss (2 of 9 retries accepted).
4. **Three judge faults.** The alignment used signed gradients, so it failed when the real print was darker than
   the surface while the on-device render was lighter (dark kraft). A small accent ink's pixels were averaged
   into the main ink, which then read as a colour change. Three limits (scale, stretch, end height) sat exactly
   where right prints land.

## Decision

- **Outline.** The margin is 4% of the ink's shorter side, never under 4 px or over 8 px. It is slack for a soft
  edge, not room to grow, and a ring keeps its hole. A calibration margin passed explicitly is used as given.
- **Words.** The request says the outline has a few pixels of slack, gives the graphic's size in pixels, and says
  not to enlarge the graphic or any part of it to fill the outline. It names the reference's white as blank paper
  and asks for the bare surface in every gap, including inside rings and letters. Colour is asked as "keep each
  ink's hue and saturation; do not tint toward the surface"; light and shadow may make the print darker or lighter.
- **The second try is a different request.** It is the first request plus one sentence for what the first reply
  got wrong: too large or gaps painted over; colours changed; shapes or letters changed. Same outline, same
  graphic, same hold. No class of rejection is skipped: under the corrected judge, saved replies whose sibling was
  rejected for missing or extra ink were accepted 3 times in 9, which is not "cannot succeed".
- **A reply the service charged and refused counts as a try.** The spend ledger marks that refusal and passes on
  the service's reason; the print counts it, and the activity line counts it among the prints charged. Before,
  such a first reply ended the turn without a retry, and such a second reply was left out of the count ("One paid
  print was charged" beside two charges). Still at most two calls a turn.
- **Only an outgrown outline earns the second try.** The service names that refusal (`boundary-spill-rejected`);
  the print then asks once more with the "too large" sentence. Any other charged refusal (the provider declined,
  a safety block, changed product details, an unreadable reply) is counted, is not retried, and is not described
  as a mismatch: the line reads "could not be used here ... One paid reply was charged and discarded."
- **Judge.** Alignment ignores which side of an edge is lighter, in the gate and in the surface fit. An asset ink
  under a tenth of the graphic is not judged and its pixels stay out of the inks that are. Limits: scale 0.90 to
  1.13 (was 1.10; the surface fit searches to 1.15), stretch 1.12 (was 1.05), end height 12% (was 8%).
- **Activity line.** A rejected print's line says what differed, in plain words: "(its size or outline
  differed)", "(its colours differed)", "(shapes or letters were missing or changed)".

## What may now happen, and what still may not

- May: a print up to 13% larger than the placement, up to 12% taller at one end, or stretched up to 12% on one
  axis now passes when everything else agrees. The first design called an 8% stretch a failure; the graded
  replies show that prints people call right measure up to 11%.
- May not: nothing more leaves the device, and no further call is made. The outline is smaller than before, the
  pixel lock is unchanged, and the paid line ("up to 2 tries") is computed as before. Limits that stay: ink
  outside the outline 2%, missing ink 5%, extra ink 3%, edge agreement 0.75, every colour limit. The scale limit
  must not go above 1.15: at 1.20 the gate accepts a graded-wrong print (an orange mark printed red-orange).

## Measured

- Graded 93 replies, accepted before → after: right 46 → 63 of 75, borderline 5 → 5 of 10, wrong 1 → 1 of 8 (the
  same one: a placement across a jar's shoulder, ADR 0247 limits). No reply accepted before is rejected now.
- Live, the same seven text-free and wordmark pairings at the defaults: 0 of 7 accepted before (8 calls), 5 of 7
  after (10 calls). The lane report has the full table and the grades by eye.

## Limits

- Marks under about 70 px across still come back about 20% too large on both tries (a disc on a lamp shade, a ring
  on a shoe box) and are refused. The request is sent at native size; sending small placements enlarged is the
  open follow-up.
- The model still fills the outline, so an accepted ring is about 7% larger than the placement and its outer edge
  is the outline's feathered edge.
- The judge thresholds were chosen on the same replies they are scored on. The highest right prints sit just
  under them (stretch 1.108 against 1.12, end height 0.116 against 0.12), so none may rise again without replies
  that were held out. The tight outline refuses a uniformly oversized print before these limits are read; it does
  not cover a one-axis stretch of 8 to 12% on a tall mark.
- An accent ink between 0.5% and 10% of the graphic is not colour-judged. None of the graded graphics has one, so
  the graded table says nothing about this rule; a dropped accent is caught only as missing ink (over 5%).
- The colour check still passes some wrong colours on warm surfaces through the surface-tint rule (an orange mark
  printed red on terracotta is held back by ink and edge checks alone). Unchanged here.
- A rejected print is still discarded; offering it to the person, and remembering a rejection across a nudge, are
  not done here.
