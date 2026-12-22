# ADR 0322 — Draft ADR (fin-pasteback): a followed shadow gets its light back, and stays off until nothing in it is lost

Status: draft. The integrator numbers it. Extends ADR 0288. The coordinator decided to keep it off after review.

## Context

A cast shadow longer than a paid removal's paste area is cut at the edge of that area, which leaves a dark stump with a
straight edge. Following the shadow (ADR 0288) is built but off: it pasted the reply over the whole shadow, so a word, a
crumb or a hair in it that the reply had erased went too, though nobody asked for that.

## Decision

- Following stays off (`FOLLOW_LIFTED_SHADOWS`). With it off the result and the receipt are what they were.
- Behind the switch, the followed pixels are the photo's own, brightened by the light the reply gave back, averaged over a
  box (`relight` in `followShadow.ts`). The reply's pixels are never pasted there. Pasting them along the shadow's edge only
  was tried first, and cut letters off faint print.
- A region is judged with the reply's own colour drift taken out (`replyDrift.ts`), once: the composition has already taken
  it out inside its checked area. Ground the model drew anew is accepted when its grain is like the ground beside it.
- Following never writes on a person or a protected pixel. A shadow that falls on a person stays there.
- A region with a spot that its light does not explain is not followed at all (stop code 12).

## What blocks turning it on

The bar is that no letter, stroke or mark in the shadow is lost. A part counts as lost when less than half of its contrast is
left. On saved replies with small things set into real shadows:

- Faint print: 22 of 2326 letters are lost, none of them under a quarter of its contrast. Pasting the reply lost all 2326.
- A soft, even stain mostly goes with the shadow. On the tip of a small shadow it is nearly as large as the shadow left to
  read, and it has no edge or grain that tells it from shade. A small pale mark in a shallow shadow is often dimmed too.
- Taking the light as one depth times one edge profile, so that it could not follow a small thing at all, lost whole letters
  where the shadow's outline was uneven and left bright spots along it.

Counts: 48 of 48 and 117 of 140 stains, and 6 of 14 and 57 of 73 small pale marks, were lost (spoon and cup shadows).
The 5112 cut-object cases and the picture comparison were not repeated on this version. Both are needed before turning it on.
The picture comparison is the 17 pairs of pictures, following off and on, of which 11 were judged better with it on.
At 3x the followed shadow's edge shows faint lines on two of the spoon pictures (t5 and t7).

What is missing is a way to tell a thing from the light that does not come from the reply alone, for example the objects and
print the app already found in the photo, passed as protected pixels.

## Consequences

- A cast shadow longer than the paste area is still cut at its edge.
- Nothing that is sent, held or charged changes.
