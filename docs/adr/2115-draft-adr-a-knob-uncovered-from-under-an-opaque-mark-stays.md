# ADR 2115 — Draft ADR: a knob uncovered from under an opaque mark stays refused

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
  - Asking for more than half the rim, matching colour and untouched ground around it still admitted wrong replies: a
    round plate with one side cut off, its cut under the mark, returned as a whole knob (4 of 1,920 wrong replies in the
    review's scenes). The visible rim cannot rule that shape out.
  - It also saved almost no correct reply. Of the correct replies the check refused, it saved 0 of 214, 12 of 1,634,
    37 of 1,060 and 10 of 468 on four drawn sets.
  - It admitted no wrong reply on the other three sets. Limits: the low-contrast part of one sweep stopped at 3,168 of
    4,410 rows, and 15 rows of that sweep with a hole drawn outside the edited area were left out.

That gain does not pay for the code or for the risk of an invented part on a product photo.

## Consequences

- Correct replies that uncover a knob are still refused after being paid for.
- The edge-island check refuses a wholly hidden knob before this one does, so relaxing this check alone would not save it.
- Better evidence has to come from outside the pixels, for example the person confirming the result, or another photo of
  the same product.
- All figures are from drawn scenes. How often real replies hit this is not measured.
