# 0118 — The Engine’s Wait Happens on the Photo, and the Result Arrives Like a Reveal

## Status

Accepted 2026-11-14, decided by the planning session under the owner's delegation.

## Context

An image-engine request takes roughly 60 to 100 seconds. Showing only one line of status words in the side panel while
the photo sits inert makes the wait feel disconnected from the picture, and popping the finished image onto the canvas
at the end misses the moment of arrival.

## Decision

1. **Progress on the photo.** While an engine request is running and before a keepable candidate arrives on the photo,
   the canvas shows a quiet, GPU-cheap sheen in the Ask signature colour (`--ask` tokens) across the photo — or clipped
   to the request's editable area when a mask or selection bounds it — together with a small non-blocking pill naming
   the current step in plain words (`Reading your photo`, `Planning`, `Painting`, `Checking`), elapsed time, and
   expected duration from the tab's bounded rolling session-storage estimate record
   ([0115](0115-engine-discovery-and-send-estimates.md)) of prior engine runs (`usually about a minute` before session
   history exists; never a synthetic percentage). Under `prefers-reduced-motion`, the sheen is omitted and the pill is
   static. The editor remains interactive throughout.
2. **Emerging partial previews are display-only.** Within `general-image-v13`, `POST /v1/image-edit` negotiates
   optional `application/x-ndjson` partial preview frames (`general-image-partial-stream-v1`) and human-selected
   `POST /v1/image-variants` streams forward optional `{ partial }` NDJSON frames before candidate outcomes, while
   upstream OpenAI native `n=3` batch edits omit `stream=true` because OpenAI SSE streaming applies to single-image
   calls. Existing `v13` workers continue working unchanged (`application/json` responses) while updated workers mask
   partial images to the task's editable permission. Partials render softened over the photo and sharpen as frames
   arrive; they never enter `candidates`, are never keepable, write no History, and are never persisted.
3. **The reveal.** When the keepable result arrives ([0107](0107-engine-result-is-keepable-on-arrival.md)), it wipes
   across the photo once from left to right (~450 ms, `cubic-bezier(0.2, 0, 0, 1)`; instant under
   `prefers-reduced-motion`) and settles into the existing result view (`Hold to See Before`, `Compare`, `Keep`).
4. **Away and back.** If the tab is hidden or the engine view is scrolled away when the result arrives, the document
   title carries a short ready marker until viewed and — only when browser `Notification` permission was already
   granted, never prompting — a notification announces that the result is ready. Returning to a hidden tab plays the
   reveal on view.
5. **Failure that helps.** A refused, failed, unsupported, or timed-out engine request ends with one plain sentence
   stating what happened and one sensible next action (`Try Again`, `Try on Device`, or `Change the Request`), without
   exposing raw provider text.
6. **Safety unchanged.** Nothing modifies the document before **Keep**, previews write no History, spending stays
   within configured ceilings, credentials stay in the worker, and no additional data leaves the device.

## Amendment 2026-12-09: the photo shows the work from Send until the run settles

Decided by the canvas-live-work lane under the owner's delegation (the AI experience must feel live on desktop).

1. **The light starts on the mark.** From the first second, the working light runs on the outline of the person's own
   mark (the capture's selection, else the request's editable mask; placed in the area's frame for an area edit), read
   synchronously from the mask, not on the photo's frame. Without a mark it takes the area's frame, then the photo's edge.
2. **The wait survives the first draft.** Once a keepable draft is on the photo (ADR 0107), only the attempt and partial
   layers step aside. While the engine still reports a step, the light stays on the mark at its lowest lit level and the
   pill reads `Draft N · still improving` with the clock, until the run settles.
3. **The pill never covers the mark.** It sits on the photo edge (top or bottom) with more room between it and the
   marked object, and moves to the other edge if it would sit under the result toolbar.
4. **Crossfades, not cuts.** Attempts and partials each have a two-layer slot: the outgoing picture stays at full
   strength on top until the incoming one has loaded (or the result has painted), then fades over `--motion-slow`, so
   the original photo never shows between two pictures. When a partial or an attempt was just on the photo, the result
   arrives without the iris of item 3 and continues from it. Partials are softened by arrival: 8 px, 4 px, then sharp.
5. **Proving and the ready cue.** While a shown draft's keep check is pending, the light proves on the draft's frame
   and the draft is drawn at reduced emphasis. While the engine is still improving a draft, Keep reads
   `Keep draft N now` without the accent; when the run settles and the draft becomes the one to keep, Keep gets one
   600 ms cue.
6. **One stage vocabulary.** The steps read `Reading`, `Planning`, `Drafting`, `Checking`, and `Refining` (drafting again
   after a first draft). Without a timing history the pill shows the clock alone; it no longer says there is no history.
7. Every motion here is transform or opacity (the region outlines draw on with a stroke offset), uses the shared motion
   tokens, and is removed under `prefers-reduced-motion`. Item 1 of the original decision ("a sheen ... across the photo")
   is superseded by item 1 here.
