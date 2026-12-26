# ADR 2132 — Draft ADR: a paid picture that a check doubts is shown, not thrown away

Status: draft, 25 December 2026 (lane askkeep). Decided by the owner. The integrator numbers it. Amends
[ADR 2115](2115-draft-adr-a-knob-uncovered-from-under-an-opaque-mark-stays.md),
[ADR 2107](2107-draft-adr-a-removal-s-second-paid-try-says-what-was-wrong.md),
[ADR 2049](2049-draft-adr-eng-secondtry-a-removal-s-second-try-goes-to.md) and the delivery identity gate of
[ADR 0093](0093-general-image-task-loop.md).

## Why

A person paid for a removal, the image service sent a good picture, and one of our checks threw it away with "this did not
work". The checks cannot tell every correct picture from a wrong one (ADR 2115 measured one of them), so some good pictures
will always fail them. The person can tell at a glance, and has already paid.

## Decision

A paid picture that a check doubts is shown over the photo with the doubt in one plain sentence, for example "The edge where
the vase used to be may look smeared. Look closely." **Keep**, **Try Again** and **Refine** work as for any result, and
nothing is applied to the photo before Keep.

- **Every check on the way only doubts:** the worker's checks on the reply, the device's pixel lock, its comparison with the
  free draft, the cover checks, the review, and the last check of products and people. When several doubt, the gravest is told.
- **Never replaced without a word.** A free draft, a Stop, the time limit, a failed review or a second try that ends with
  nothing no longer takes the picture's place. The free draft stays beside it as an earlier version.
- **The last check of products and people** no longer refuses Keep on a paid picture. The person can keep it; no automatic
  rule can. Free results are still stopped by that check.
- **A photo set and the command line get such a picture too**, because they run the same task. There as well only a person's own
  press on that photo keeps it: Keep All leaves it out, as it does every picture from the engine.
- **The pixels outside the area stay the photo's own**, also in a picture with a doubt.
- The sentences are in `paidResultDoubt.ts`. They carry no code and no measurement. A check the list does not know still
  becomes a doubt, so a new check cannot throw a picture away unseen.

## What stays refused

- A reply that is empty: one flat tone, see-through, or the photo sent back unchanged.
- A reply that is broken or cannot be read, one with bars or a checkerboard, and one of another size than asked.
- Whatever the image service's safety rules stop.

These are not shown. When the free draft of that try is in front, the bar says "The image service sent no usable picture. This
is the on-device version." beside the amount.

## Money

The hold, the real cost and the receipt are booked as before. A doubted picture ends the paid work on that removal: no second
call follows by itself, also not in a turn shown as "Up to 2 tries". The second try now follows only an empty or refused
reply. **Try Again** and **Refine** are the person's word for another one.

## How it travels

The page asks for doubted pictures with `doubts=shown` on the `application/json` entry in Accept. An older engine ignores it
and refuses as before; an older page does not ask and is answered as before. The worker names its doubts in one
measurement, `paidResultDoubt`, one bit for each kind.

## Consequences

- People will see some pictures that are wrong, with a sentence that says where to look. That is the intended trade.
- A correct reply that uncovers a knob (ADR 2115) is now shown with "Something new may have been drawn".
- An unrelated picture that is not empty is also shown with its doubt.
- Not covered yet: a graphic print that does not match the graphic is still discarded and asked for once more, as its Send
  card says (the bar then says that no usable picture came), and the catalogue scripts, which pay for pictures in a way of
  their own, still refuse a doubted one.
