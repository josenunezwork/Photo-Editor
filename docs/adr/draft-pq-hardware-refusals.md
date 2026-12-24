# Draft ADR: a knob uncovered from under an opaque mark stays refused

Status: draft. The integrator numbers it. No behaviour changes.

## Context

A regional paid removal is refused, after it is charged, when it adds compact hardware over an opaque mark that no
repeating row predicts (`[check hardware-inventory: invented=1]`). A correct reply that uncovers a real knob looks the
same to that check, so correct replies are thrown away too. On drawn scenes the check alone refused, of 120 correct
replies each: 58 with a quarter of the part hidden, 76 with half, 80 with three quarters and 88 with all of it.

## Decision

Keep the rule. Two kinds of evidence were examined:

- **Nothing of the knob shows.** The photo of a hidden knob and of a bare door under the same mark are the same pixels. A
  matching knob on the next door is in both photos, so it does not tell them apart either.
- **Part of the rim shows.** A rule that admitted the reply when it closed the visible circle was built and measured.
  - Asking for a third of the rim admitted wrong replies: an added lever, plate or second knob, another finish, a faint
    button, a bar pull or half-moon plate returned as a knob.
  - Asking for more than half the rim, matching colour and untouched ground around it admitted no wrong reply on the drawn
    scenes, but saved almost no correct one: 0 of 214, 12 of 1,634 and 37 of 1,060 refused on three drawn sets.

That gain does not pay for the code or for the risk of an invented part on a product photo.

## Consequences

- Correct replies that uncover a knob are still refused after being paid for.
- The edge-island check refuses a wholly hidden knob before this one does, so relaxing this check alone would not save it.
- Better evidence has to come from outside the pixels, for example the person confirming the result, or another photo of
  the same product.
- All figures are from drawn scenes. How often real replies hit this is not measured.
