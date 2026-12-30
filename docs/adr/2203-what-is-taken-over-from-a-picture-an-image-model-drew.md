# ADR 2203 — What is taken over from a picture an image model drew

Status: draft, not reachable from the app by itself. Decided by lane askimagine on 29 December 2026.

## Why
An image model that is handed a whole photo draws a good picture, but it draws every pixel anew: 47 to 93 % of what had to
stay is another pixel afterwards, lettering among it. Handing it only a cut-out part, as the steps before did, keeps more, but
the new part does not know the light and the shadows around it.

## What happens now
`takeOver` in `src/lib/automation/imagine/` gets the photo, the drawing that came back, and the person's words. It gives back a
layer that is clear wherever the photo stays. The photo itself is never written to.
- The drawing is laid over the photo first: moved, scaled and bent by code, and its tone evened out.
- What changed is found by code. What was only drawn anew is not taken.
- If several places changed, one small question goes to a small model: which of them were asked for. When it
  says no to one, it is asked once more with the places the other way round, and only what it refuses twice stays the photo's. If nobody answers, all that changed is taken; a person sees too much sooner than something missing.
- Inside a place that is taken, things that stayed get the photo's own pixels under the light that was drawn, also when they
  stand elsewhere now, as long as they are not more than a quarter larger. So lettering stays the real one.
- Lettering that is the model's own is named, so that whoever called can compare it.
- Where the photo is clear (a picture made wider), the drawing is always taken and nobody is asked.
- When hardly anything lies where it lay, it says so and gives nothing. Whether the whole drawing is the result is not decided
  here.

## What may be sent
Nothing by this code: it has no network and no key. The question, at most twice, is handed to whoever called, as words and one picture of
close pairs, up to 992 by 1,480 pixels, cut out of the photo and the drawing. Whoever sends it must have told the person so.
The app does not call this yet. Nothing is stored.

## What it does not do
It does not judge whether the drawing is good, and it does not mend it: a ground the model drew uneven stays uneven. A thing
seen through glass whose background is gone is the model's drawing, because the photo has no such pixels.
It takes 5 to 14 seconds of computing for one photo and must run beside the window, not in it.
