# ADR 0285 — Paid removal requests always name the object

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
- A long name is shortened at a natural break and never replaced.
- A removal call on an existing layer takes its name from the text find of that layer's own target, else from the part's
  label unless it only says how the device found the part ("clicked area"). Otherwise the request says "what is marked".
- The typed request and the layer's stated intent are never read for a name. Either can name another object (the first of
  two removals, an intent kept after the target moved) or carry a person's name or phone number off the device.
- A reviewer's note, a follow-up and the planner's own repair prompt only ask for the call; their words are not sent.
- Without a known surface the request says "the surface already visible around it".
- Catalogue clean plates keep their own task-class wording, byte for byte.
- A reply that hands the object back counts as a failed removal, not as a draft for the reviewer. It opens no paid call
  of its own: the host's answer and the one-retry limit decide, as for any lost draft.

## Consequences

- The provider receives the same pictures as before, with the same recipient, consent and holds. In words it can receive
  the target's name from the sources above, up to three neighbours' labels, and the fixed instructions. The text find is
  written by the planner, which reads the request; a find that repeats typed words is sent, as before.
- A reply that hands the object back counts as a lost draft, so it may use the one second draft the limits already allowed,
  which is a second paid call. Before, that reply could go to the reviewer instead. No new allowance is added.
- `nameObjectReplay.ts` rebuilds saved requests without a call; `nameObjectCompare.ts` runs the live comparison, stops
  at $3 and sends nothing without `--pay`.
- Of the 219 saved calls, 218 name the object. One has neither a find nor a label; it travels without a mask picture, so
  the worker turns "what is marked" into "the single defect" and its place in the crop.
- Crop planning, image sizes and holds are untouched. The price check counts the request's bytes, so wording could in
  principle tip a crop: on the default model it cannot (a test covers every crop shape). On Nano Banana 2.1 the margin in
  2K crops three tiles long is 420 bytes, so there a
  request near that length could take the 1K crop instead. None of the 219 saved calls changes crop or size on either
  model.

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

The typed-words fallback was removed after this comparison. Nine of the ten requests are still word for word the ones
tested. The tenth, one of the first five, now uses the text find's fuller name ("... can on the shelf" for "... can").
That wording was tried live on 2026-12-21 against the old one: 6 replies on the same crop, $0.23. The can was gone in 3 of
3 with the new wording and still there in 3 of 3 with the old. One reader who knew which wording made each picture
judged them; the part of the bag the can had hidden is invented, and differs from reply to reply.
