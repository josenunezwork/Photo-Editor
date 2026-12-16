# Paid removal requests always name the object

- Status: accepted
- Date: 2026-12-16
- Lane: mb-nameobject

## Context

A review of 219 saved paid removal calls, from the pictures, found 210 requests that named the object and 9 that did
not. Four of the nine failed outright (three replies came back unchanged, one took a neighbour instead); no named
request came back unchanged. Two causes: a name that made the brief longer than 100 characters was replaced by "the
marked object", and a target with no text find was described with the reviewer's complaint. When the mask picture was
left out, the request also called the object "the single defect".

## Decision

- The request is plain instructions: remove the object by name, what to fill the space with, what to keep. It follows
  Google's image guide (name the object and its place, say what replaces it, say nothing else changes).
- A long name is shortened at a natural break and never replaced. With no text find, the person's own words name the
  object, then the part's label. A reviewer's note is never sent.
- Without a known surface the request says "the surface already visible around it".
- Catalogue clean plates keep their own task-class wording, byte for byte.
- A reply that hands the object back counts as a failed removal, not as a draft for the reviewer. It opens no paid call
  of its own: the host's answer and the one-retry limit decide, as for any lost draft.

## Consequences

- What is sent, to whom, consent and holds do not change; only the words do.
- An unchanged reply could reach the reviewer before. Now it can use the second draft that was already allowed.
- `nameObjectReplay.ts` rebuilds saved requests without a call; `nameObjectCompare.ts` runs the live comparison, stops
  at $3 and sends nothing without `--pay`.
- Both regional routes look for the name in the same order: the grounded text find, the person's words, the layer's own
  stated intent, the part's label. Only when all four are silent does the request say "what is marked", by its place.
- Crop planning, image sizes and holds are untouched. The price check counts the request's bytes, so wording could in
  principle tip a crop: on the default model it cannot (a test covers every crop shape). On Nano Banana 2.1 the margin in
  2K crops three tiles long is 420 bytes, so there a request near
  that length could take the 1K crop instead. None of the 219 saved calls changes crop or size on either model.

## Result

Live comparison, 2026-12-16: 60 replies, the same saved crops and settings in both arms, 3 repeats, $2.28. Two judges from
different model families read the raw replies without knowing the wording, and agreed on removal in 59 of 60.

| Right object gone | Old wording | New wording |
| --- | --- | --- |
| Five photos whose saved request had no name | 5 of 15 | 15 of 15 |
| Five photos already named, judge 1 | 15 of 15 | 15 of 15 |
| Five photos already named, judge 2 | 14 of 15, 1 partly | 15 of 15 |

On the first five photos the old wording took the wrong thing 4 times and nothing 6 times. Clear damage nearby: 6 and 4
replies (judge 1, judge 2) with the old wording, none with the new. On the named photos judge 1 saw one new reply lose a
printed sheet behind the object; judge 2 did not, and neither saw clear damage with the old wording there. The bar was 14
of 15 with no more damage and no worse a control, so the wording stands; that one reply is worth watching.
