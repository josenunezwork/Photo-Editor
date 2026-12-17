# ADR 0242 — ADR — Draft: A paid turn is shown as one image and its tries; its first call is held to the amount shown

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
- **The ledger refuses a first call above the hold the person was shown**, unsent and unreserved, at the
  reservation point. `planTurn` records the amount (the regional amount for a turn started beside a marked area,
  the service's per-call hold otherwise); a later plan can only lower it; the call does not fall through to an
  extra slot.
- **A marked-area turn that needs the whole photo stops and asks.** Such a call holds the service's per-call hold,
  more than the marked-area line showed. The turn pauses before reserving, with the question "This edit needs the
  whole photo", the reason beneath it, and one option, "Send the whole photo", whose paid control shows the true
  line ("1 image · up to $1.50 held"). Only that yes, or another control of the task that shows the service's hold
  (Send, an answer, the whole-photo go-ahead, Continue), lifts the first call's limit. A new Start begins again at
  what Start shows. Nothing is disclosed up front that the turn may not need.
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
- A marked-area edit that sends the whole photo now takes one more click, under the true amount. Thirty-four
  existing tests started such turns; their fixtures now give the person's yes
  (`withSimulatedWholePhotoHoldYes`), and the guard is unchanged for them.
- The command-line live task has no marked-area line: its operator sets the per-call hold on the command line.
  With `--marked-area` it behaves as the editor does, records the stop and answers yes.
- The re-ask is a question with one option, so the Ask surface shows it through its ordinary question path.
- The shared-allowance refusal waits, as before, while a sibling's open hold could still free enough room.

## Round four (second review of the stop)

- **Two choices at the stop.** Beside "Send the whole photo" the stop offers a choice that sends nothing and agrees
  to no larger hold: "Keep the marked-area result" when the task still holds a draft (it is delivered with the line
  "This is what the marked area alone could do. The whole photo was not sent."), otherwise "Leave the photo as it
  is" (the turn ends with "Nothing was changed. The whole photo was not sent.").
- **A draft is never lost at the stop.** Automatic repairs do not send a paid call, so a turn that drafted on
  device and whose repair asks for the whole photo delivers its draft and does not stop; a test pins that. The stop
  itself offers any draft the task still holds.
- **Only an accepted Send or Resume counts as a yes** to the service's hold; a refused one changes nothing.
- **A turn shown the service's own hold records no smaller amount.** The hold is read again on each run, so a hold
  the service raised between two runs of such a turn stops nothing. A turn shown a marked-area amount keeps it.
- **Test fixtures give the yes per controller site**, by name (`createControllerWithWholePhotoYes`), only where
  the test's marked-area plan sends the whole photo.
- **Leaving the photo is not shown as a failure.** The result line reads "Nothing was changed. The whole photo was
  not sent." in place of the general "could not make this change" line.

## Round five

- **The stop takes only its own choices.** A typed answer, or the original request sent as one, is not accepted there;
  the panel shows no answer box at the stop, and the one hold line sits beside "Send the whole photo" alone.
- **A whole-photo call the engine's per-image limit can never cover is not offered.** The browser mirrors the Gemini
  service's whole-photo minimum (a test pins the mirror to the service's own constants). Below it the turn asks for no
  larger hold, reserves nothing and sends nothing. Before, the stop asked the person to agree to a hold the service
  then refused unsent.
- **When a limit alone kept the whole photo from being sent, the result line says so and how to allow it**: the
  engine's per-image limit, or this request's image limit, with both amounts.
