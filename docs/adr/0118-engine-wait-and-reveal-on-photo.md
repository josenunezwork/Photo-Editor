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
