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
- **The exception is a round part whose rim the photo itself shows for at least 120 degrees beside the mark.** The circle
  is fitted in the photo only. The reply must carry that rim, at that place and radius (within a pixel) and with the same
  contrast direction, all the way round, and add no detail on its face.
- Without a known mark, the whole area the reply may write counts as hidden.
- Only the paid removal check asks for this (`acceptVisibleCompletions`). The engine's repair audits are unchanged.
- An accepted case is recorded as `hardwareCompleted` in the call's measurements.

## Consequences

- Handles and other parts that are not round stay refused when they are uncovered: a visible end does not fix a length.
- A wholly hidden knob stays refused, also by the separate check for unsupported detail.
- No request, price, hold or second-try rule changes.
