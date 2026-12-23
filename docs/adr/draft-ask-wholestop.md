# Draft ADR ask-wholestop: a marked-area request asks before the whole photo leaves, whatever it costs

Status: draft (lane ask-wholestop, 2026-12-22). Amends ADR 0163 and ADR 0242.

## Context

The stop before a whole-photo call compared two holds. When the per-image limit was no higher than the marked-area hold
($0.15) it never asked. A second call that fitted an extra slot ($0.20 or less) was never asked about either, and after
any answer, Send, Resume or Continue the stop was off for the rest of the task.

## Decision

`src/automationRuntime/generalImage/wholePhotoStop.ts` decides from two facts: what the call would send, and whether the
person agreed to send the whole photo.

- In work the person started for a marked area, only a `cropOnly` call may leave without a click. Every other image call
  stops first, on both services: a first call, a repair, a second try, and a call in a corrected or continued turn.
- Only two choices agree: "Send the whole photo" and "Let the image model change the whole photo". An answer, Send, Resume
  or Continue agrees to a hold and to nothing else.
- One yes covers that photo and that area until a new Start or a kept result. When the whole-photo scope question is due
  as well, only that one is asked, and its yes counts for both.
- The route asks before it checks the allowance. `dispatchImageEdit` asks the same function again before it reserves.
- A mark over the whole photo is still a mark, also in a follow-up that dropped it.
- A crop that grew to cover the whole photo is not a crop. Nano Banana 3's tagged mask grows a crop to 512 px a side; when
  that reaches every edge, the engine sends the smaller envelope crop. A graphic print has no such form and is not sent.
- The Send card says "The whole photo needs a separate click" whenever the service can send one.

## Consequences

Holds, limits, slots and charges are unchanged. A person with a per-image limit of $0.20 or less, or who goes on after an
answer, a correction or Continue, now sees a question where the photo used to leave. A mark over nearly the whole photo is
asked about too. The question's text says more "may be" held, because at a low limit the hold is the same.
