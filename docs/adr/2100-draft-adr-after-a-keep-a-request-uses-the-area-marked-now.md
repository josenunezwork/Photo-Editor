# ADR 2100 — Draft ADR: after a Keep, a request uses the area marked now

Decided 2026-12-24 by lane pw-keptarea, under the owner's delegation of design choices.

## Context

After a Keep, a follow-up went on with the area of the request before it. When the person had removed or moved the mark,
the old area was sent; when they had marked a spot on a photo that had none, the spot was ignored.

## Decision

- What was marked on the photo is remembered at the moment each request captures it. Before any pass that goes on from a
  kept photo, whichever control began it, that mark is compared with the one there now. This includes a request made after
  a later draft was undone, because the kept photo is the working photo again.
- If it changed, the pass sends nothing. The person's words open a fresh request, which captures the mark as it is now
  and always stops at its Send card, also when a remembered setup would have started by itself.
- A mark that only pointed at an object to remove never was the request's area. When it still stands, the next new request
  is for that area, so it stops at its Send card too. Trying the same removal again goes on as before.
- That card says why it stopped and what the request is limited to, by the same rule the capture uses. When the mark only
  points at what to remove, it says so and that the whole photo is sent.
- "Try again" carries the last request the person typed to that card, not the button's words.
- The comparison is between marks, never with the request's area. An area the engine chose is not the person's mark.
- When the time of a used-up plan passes, the status says so once, in the words then on the card.

## Not changed

- With the same mark, or none before and after, a follow-up sends the same request as before, with no extra step.
- Undo and strength send nothing, so they are not asked about.
- A kept crop still refuses a follow-up in its own words. A collection's own requests still go on as they did.
- A correction to a result that is not yet kept still uses the area of its request.
