# Draft ADR: a paid removal may uncover the rest of a round part that shows beside the mark

Status: draft. The integrator numbers it.

## Context

A regional paid removal is refused, after it is charged, when it adds compact hardware over an opaque mark that no
repeating row predicts (`[check hardware-inventory: invented=1]`). A correct reply that uncovers a real knob looks the
same to that check, so it was thrown away too.

Measured on drawn scenes with perfect replies:

- A knob the mark hides whole cannot be told from an invented one: the photo with a hidden knob and the photo of a blank
  door under the same mark are the same pixels. A matching knob on the next door does not help, because the door under the
  mark may be the blank one.
- A knob the mark covers only in part leaves evidence: its own rim.

## Decision

- New compact detail over an opaque mark is still counted as invented, with one exception.
- **The exception is a round part the photo itself shows more than half of beside the mark.** The circle is fitted in the
  photo only. Up to half round, a bar pull's end or a half-moon plate shows the same rim, so those photos stay refused.
- The reply must carry that rim, at that place and radius (within a pixel) and with the same contrast direction, all the
  way round.
- The uncovered face must match, in every colour channel, what the visible face predicts. Another finish or a faint added
  button is refused.
- Outside the circle the reply may have drawn nothing: a lever, a plate or a second part is refused, and so is ground too
  textured to tell. Any other new part is judged as before.
- Without a known mark, the whole area the reply may write counts as hidden.
- Only the paid removal check asks for this (`acceptVisibleCompletions`). The engine's repair audits are unchanged.
- An accepted case is recorded as `hardwareCompleted` in the call's measurements.

## Consequences

- The exception fails toward refusal, so it saves few good replies. Ovals (a knob seen at an angle), keyholes near the
  mark, strong highlights, small knobs and half-hidden knobs stay refused.
- Handles and other parts that are not round stay refused when they are uncovered: a visible end does not fix a length.
- A part whose hidden side is cut off past its middle still looks round in the photo; a reply that completes it can pass.
- A wholly hidden knob stays refused, also by the separate check for unsupported detail.
- No request, price, hold or second-try rule changes.
