# ADR 2097 — Draft ADR: When agy is full, used up, or too small for an edit

- Status: proposed
- Date: 2026-12-24
- Amends: ADR 2084 (image edits through the person's own agy sign-in)

## Decision

- **Google is full (503).** The same pictures and words go to the same agy again, up to four times in the same 180
  seconds; a try starts only with 45 seconds left. This now also covers a try whose one image call was let through, if
  the conversation's folder holds no picture. If any try may have sent a picture, the whole edit is recorded as sent.
  After the last 503 agy rests for 90 seconds. The person reads "Google has no room for images right now."
- **A 503 that agy writes only in its reply** means "try again" and nothing else, and only when the gate let exactly one
  image call through, the folder holds no picture and agy ended well. If every try ends so, the app knows only that
  several tries gave no picture. It says that; agy does not rest and no other service is offered, because the only
  evidence for "full" is words that can also come from the photo.
- **The plan is used up (429).** The rest stays 15 minutes. The turn ends with "Your Antigravity plan has no images left
  for now." A refusal that came before anything was sent travels as a failure reason, since the wire allows a provider
  refusal only on a sent call.
- **An edit that would come back soft is not sent.** agy answers in about a megapixel. The scale is the canvas over the
  window, both from the plan shared with the Gemini route, read before the disclosure is recorded and before agy starts
  the edit. Below 1.0 the edit is refused with its own sentence and no rest. A lighting edit goes at any size when the
  app takes only the light from the reply and keeps the photo's own detail. A relight inside a mask pastes what agy
  drew, so it counts as new content.
- **Words with a slash.** `red /blue`, `"OPEN"/CLOSED`, `(left)/right` and `50%/half` pass. Refused as before: the top
  folders of a Mac's disk (`/etc`, `/Users`), any path from the root with a second part or an ending, `~/`, `$HOME/`,
  `../`, `//`, `file:/`, backslashes, and a path that ends in a picture's name. A lone unknown name such as `/blue` now
  passes; the gate still holds the image tool to the given pictures.

Moving to a billed service is still a new request with its own price and its own yes.

- **In an order with agy, a task keeps the service it was approved for.** When agy's rest ends, new tasks start on agy again, and a task the
  person approved for Gemini meanwhile finishes on Gemini. The worker names the task's approved service when it asks for
  the current one; the answer is that service only if it is available and its identity, revision and price are the same.
  A task is never moved: if its own service is gone, the request is refused as before. An order without agy works as
  before: when the first service is back, a request approved for the other one is refused.

## Consequences

- An edit can take the full 180 seconds when Google stays full. One disclosure record covers all tries of an edit: the
  ledger keeps one per reservation, and every try goes to the same recipient with the same pictures.
- A photo larger than about one megapixel cannot get a new backdrop through agy alone.
