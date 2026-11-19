# ADR 0163 — An Image-Model Edit Is Locked to the Area the Person Approved

Status: Accepted. Decided by the planning session under the owner's delegation on 2026-11-19.

## Decision

When Ask sends part of a photo to an image model, three rules hold. They are enforced by the
device, not requested of the model.

1. **Keep changes no pixel outside the approved area.** The approved area is stored once, at the
   document's own size, and is never replaced by a resized copy. Every way of keeping a result
   (flat pixels, scaled results, crops, strips, staged layers) goes through one commit function,
   which accepts only a verified area or a recorded whole-photo click. Keep takes no area from its
   caller: it looks the stored one up by the result's key and refuses when the key is missing or
   does not match. A result that does not line up with the photo is refused, never warped. The
   sentence "0 pixels changed outside" is shown only after the check on the document's pixels.
2. **Editing the whole photo needs the person's own click, each turn.** An area that covers 90%
   or more of the photo is whole-photo scope, wherever it came from. The click is recorded by the
   worker for that task and turn and retired by Keep, Discard and Stop. Nothing the planner writes,
   no request field, restored state, retry or effect stands in for it.
3. **People stay out of areas the engine chose.** Detected people are subtracted from the final
   engine-derived area, after any combining, growing or inverting. Two exceptions: the area is
   itself a person (at least 80% of its pixels lie on detected people, decided by pixels and never
   by a label), or the person drew or pointed at the area themself. If people could not be
   checked, nothing is sent and nothing is held.

Every area records who made it, `person` or `engine`. `engine` is the default everywhere and for
any missing value; an area derived from, registered on, or carried over from an engine area stays
`engine`. An engine area of 90% or more is not carried into the next request.

## Why

A paid trial on the owner's warehouse photo asked for the contents behind locker glass to look
real. The area found was dropped on the way to the model, the model repainted keypads, nameplates
and a worker's sleeve, and 8.63% of the pixels outside the glass changed. A prompt cannot promise
what a model will leave alone; the device can refuse to write it.

## How it was proved

Six review rounds, each re-running its own constructions through the real canvas host, task
controller and worker with a stub provider. The last found no way to change an outside pixel on
eleven attempts, including staged results, follow-ups, variants, repairs and carried areas.

## Known limits

- Inside the approved area the model may change anything. A result with very slight scale drift
  (about 1.5%) can pass the alignment check; outside pixels still do not change.
- Code running as the app itself can record the whole-photo click. The boundary held is that the
  panel's click handler is the only caller.
- The "protected area" selection mode sends the rest of the photo as the person's own area; a
  rest of 90% or more is being brought under rule 2 in the spending round that follows.
- A layer move inside an area the person drew is refused; it works with the whole-photo click.

## Amendment — On-device local-program Keep scope

An unmasked on-device Python program with no image-model lineage (no composition, no paid image-model
call, not generative-derived, no `editScope`, no effective mask, and a program bound to the current
task and intent revision) is kept on the person's Keep click without pausing for the image-model
whole-photo prompt. Rather than fabricating a `'user-click'` grant—which would falsify the audit
trail and widen what could pass rule 2—Keep uses a separate scope kind, `grantedBy: 'keep-local-program'`,
produced only by `createGeneralImageLocalProgramKeepScope` and re-verified against those exact
conditions at the single Keep commit boundary. Every image-model, generative-derived, staged
composition, and area path continues to require a real `'user-click'` grant or a verified canonical
area.
