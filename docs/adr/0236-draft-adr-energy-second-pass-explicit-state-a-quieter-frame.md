# ADR 0236 — Draft ADR — Energy, second pass: explicit state, a quieter frame, and where Keep goes

Status: draft (lane askenergy2), 2026-12-08. Decided under the owner's delegation after a look at the first
pass on screen.

Amends: ADR 0235 (energy), decisions 3, 5 and 8, and its "considered and left out" note on History.

## Context

The first pass was right in direction and wrong in four places. Around a marked area the dark track was heavier
than the light it carried. Around a busy whole photo the travelling light could be missed. The top-bar Ask button
was lit whenever a draft waited, including with Ask open beside it, which contradicted "grey at rest". And the
button and composer were lit by `:has()` selectors over whatever was in the DOM, which nobody had seen working
with the engine's panel on screen.

## Decisions

1. **The frame is a hairline; the light is the brightest thing on it.** A marked area's frame is a two-tone
   hairline (white inside, dark outside). The dark that guarantees contrast on a white photo is no longer a
   standing track: it is a casing that travels with the light and exists only where the light is.
2. **A marked shape is lit on its own outline.** When the request has a mask that is not the whole frame, a small
   outline image is drawn once from it and the light follows that outline. Without a usable mask the light takes the
   area's rectangle, and without an area the photo's edge.
3. **The travelling light has a core and a bloom.** The core has a near-white head; a wider, fainter band around it
   makes the lit part readable from a distance. Around a whole photo both lie outside the photo. Known progress has
   no bloom.
4. **The Ask button rule.** Grey at rest. Lit, and still, while Ask works. Lit when a draft waits and Ask's panel
   is not showing, because the button is then the way back to something waiting. With the panel showing and a draft
   waiting it is grey: Keep is the lit control.
5. **Explicit state, not DOM guesses.** Mounting a lit energy primitive raises a counter; the button and the
   composer read that counter, the existing canvas draft-presence signal and the workspace's own open state, and
   carry the result as a data attribute. No rule depends on which panel happens to be in the document.
6. **After Keep the light goes to History.** When a Keep is seen from Ask's conversation, one light travels from
   the photo to the History button and the button is lit once as it lands. Two fixed overlay elements, positioned
   once and removed when their single animation ends. Reduced motion shows the landing without the flight.
7. **One language in the remaining places.** A point being resolved shows a still two-tone ring with the light
   travelling round it (the pulse is gone); a brush stroke being resolved relies on the words beside it. The
   engine's progress row loses its always-on coloured edge; held is a neutral raised row with a still grey mark.

## What does not change

Document pixels, History, proofs and readbacks; the Ask coordinator and every automation module; existing tokens.
The outline image is drawn on a small 2D canvas for display only.

## Known limits

- The flight after Keep plays only while Ask's conversation is on screen and its panel rail shows the History
  button. Keep pressed with Ask closed, and the engine's own kept receipt, do not play it yet: both need a
  Keep-committed signal that is readable outside the conversation.
- A shape's outline is drawn on a grid of at most 640 cells, so its line is about two screen pixels at fit zoom
  and thinner when zoomed far out.
