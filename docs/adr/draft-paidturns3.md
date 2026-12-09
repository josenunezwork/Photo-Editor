# ADR — Draft: A paid turn is shown as one image and its tries; a regional first call is held to the amount shown

Written by the paidturns lane (Claude Fable 5.2), 2026-12-08, on the second independent review of the paid call
slots. Owner decision behind the series: 2026-12-08, "one image gen per turn isn't needed".
Amends ADR 0239 and the round-two draft. Needs an independent review before landing: it changes what the paid
control says and what the spend ledger refuses.

## Context

The second review found four gaps that must close before any extra call slot is on by default.

1. The ledger never checked a turn's first call against the hold a person was shown. Beside a marked area the
   control showed the 1K regional amount ($0.15), but an automatic-size recipient steps a long crop up to 2K and
   reserves $0.20.
2. An allowance shared by several tasks can be spent by a sibling between this task's planning and its extra call.
3. "up to 2 images" reads as two results. The person gets one image; the turn may pay for more than one try.
4. A slot's kind was described as its purpose, but a $0.20 slot accepts any call of $0.20 or less.

## Decision

- **The regional amount shown is the most a regional call may reserve.** `regionalImageDisclosedHoldMicros`
  (imageRouteAvailability.ts) is the one function the panel and the controller both read: the 2K amount for a
  fixed-2K or automatic-size recipient, the 1K amount otherwise, never above the service's per-call hold.
- **The ledger refuses a regional first call above that amount**, unsent and unreserved, at the reservation
  point. `planTurn` records the amount; a later plan can only lower it; the call does not fall through to an extra
  slot. A whole-photo first call reserves the service's per-call hold, which is its only bound.
- **The shared remainder is checked where the money is reserved.** The worker's reservation ledger already refuses
  an image reservation that the shared total does not cover, inside the same locked update that adds the hold. No
  code changed there; a test now pins it with two task ledgers reserving through one worker ledger.
- **Wording: one image, tries, total hold.** A turn whose routes declare an extra call reads
  "1 image · up to 2 tries · up to $1.70 held in total". When the allowance covers only the first call the same
  control reads "1 image · 1 try · up to $1.50 held", so it never changes form without saying why. A turn with no
  declared extra call reads as before, byte for byte.
- **A slot promises a count and an amount, nothing else.** Its kind fixes the hold. Any paid call of the turn that
  fits the hold may take it. Slots are not tagged with a route.

## Consequences

- Corrected sentence: beside a marked area, on an automatic-size recipient, the one-call line reads
  "1 image · up to $0.20 held" where it read "1 image · up to $0.15 held". The allowance needed to send rises with it.
- Open, not changed here: a turn with a marked area can still send a whole-photo call (for example when the person
  asks for the image model by name). Start beside a marked area shows the regional amount, and that call reserves
  the service's per-call hold. Holding every first call of such a turn to the regional amount stops those edits at
  Start, and existing policy tests pin them; the choice between showing the larger amount and refusing the call
  needs its own decision.
- The shared-allowance refusal waits, as before, while a sibling's open hold could still free enough room.
