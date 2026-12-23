# ADR 2066 — Draft ADR ask-wholestop: a marked-area request asks before the whole photo leaves, whatever it costs

Status: draft (lane ask-wholestop, 2026-12-22). Amends ADR 0163 and ADR 0242.

## Context

The stop before a whole-photo call compared two holds. When the per-image limit was no higher than the marked-area hold
($0.15) it never asked. A second call that fitted an extra slot ($0.20 or less) was never asked about either, and after
any answer, Send, Resume or Continue the stop was off for the rest of the task. A `cropOnly` flag did not help: on a small
photo, or on an extended canvas, the crop a service cuts can show the whole photo.

## Decision

For work the person started from an area they marked, the engine measures what a call would show and asks first when that
is nearly the whole photo.

- **Measured, not flagged.** `src/lib/automation/generalImage/sentPhotoShare.ts` counts the photo's own visible pixels
  that the pictures of one request show together: the window the service cuts, and every reference that shows this photo (a
  copy, another size, a crop, an earlier result). Canvas and added border are not photo. The limit is the app's existing
  90% (`GENERAL_IMAGE_WHOLE_PHOTO_REGION_COVERAGE_THRESHOLD`).
- **One window plan.** The windows were planned inside the image services, after the browser had let the call go. That code
  is now in `paidFocusWindow.ts` and `paidImagePlan.ts`; the services and the browser call the same functions.
- **A smaller crop before a question.** A marked request carries `markedPhotoShare`, the share its source is of the photo
  (1, or less when the source is already a crop). That share is counted when the crop is captured: visible photo pixels in
  it over visible photo pixels in the document (`capturedPhotoShare.ts`). It is held with the picture itself, so a turn that
  goes on with another picture reads that picture's own share, and a picture with none on record is the whole photo. The
  worker adds the photo and its placement, and the service then takes a window under 90% when one works. A worker announces that it can with the header `X-Gimpshop-Marked-Photo`; to an older
  one nothing is sent, its wider window is measured, and the engine asks. Without the field a service plans as before.
- **Only the person's mark.** An area the engine found or made never adds a click; those turns keep the older rule, which
  asks when a call holds more than was shown. Where the area came from goes with Try again, a correction, Continue and
  Resume. Older state with no origin is read as the person's mark. A mark over the whole photo is still a mark.
- **A yes covers one run.** Only "Send the whole photo" and "Let the image model change the whole photo" agree. The yes
  lasts from that press until the run ends, with a result, a failure or Stop: the engine's own second calls, retries and
  repairs in it are covered while the photo, the mark and the service stay the same. Whatever the person starts next (a
  correction, Continue with or without new words, Try again, an answer to another question) asks again when it would show
  nearly the whole photo. When the run, photo, mark or service is not known, the engine asks.
- **Two places, one function.** The route asks before it checks the allowance, and `dispatchImageEdit` asks again before it
  reserves. A graphic print has no smaller form: it asks, and after the yes it is sent.
- The worker refuses a call, unsent, when a mask it changed itself would now need nearly the whole photo and the page had
  planned a crop.

The question now reads "This edit needs the whole photo, or nearly all of it"; it says more "may be" held, because at a low
limit the hold is the same. The choice ADR 0242 calls "Keep the marked-area result" reads "Keep the result so far". The Send
card says "The whole photo needs a separate click" for every marked area, and for an engine's area only when that is so.

## Consequences

Holds, limits, slots and charges are unchanged. Some marked edits on small photos and extended canvases now send a smaller
crop than before. A person with a low per-image limit, or who goes on after an answer, a correction, Keep or Continue, sees
a question where the photo used to leave.

Not recognised as this photo: a reference that is a rescaled crop of it, and a rescaled copy of the whole document when the
request's own source is a crop.
