# ADR 2146 — Ask Mends Haze, Faded Color, Lamp Light, Cut-off Light, and Shade by Measuring Them

## Status

Accepted 2026-12-26 by the lane that finished the color and light orders, under the owner's standing word that product decisions
are delegated. It builds on the draft "Ask Corrects a Named Color Cast in Full".

## Context

Good photos damaged by arithmetic show what Ask's words are worth. "It looks washed out" added contrast and left the haze, "bring
back the color" added colorfulness to a print whose dyes had faded unevenly, "it looks yellow" left a third of the lamp's color,
"it's too bright" turned cut-off whites gray, and "one side is too dark" was answered with a question.

## Decision

1. The ends of Ask's tone curve stretch as well as pull in. Black below 0 is the share of linear light that becomes black, white
   above 0 the share under full white that becomes white. Before, both were allowed and did nothing.
2. Haze is measured in the darkest part of the photo and taken off once; the same words again ask for one ordinary step more.
3. A named yellow or orange cast is measured on the brightest things. Beyond what a lamp can give, the correction steps back.
4. "One side is too dark" gives that side the light its edge says is missing. The edge may lean, bow and grow softer along its
   way; its place, softness and depth are read on every row of a small picture of the photo, and even ground on both sides has
   the last word. The light ends a little early, and earlier where the mended ground would show a crest: a trace of shade is
   natural, a streak of light is not. Without a clear edge, the shadows come up instead.
5. "It's too bright" leaves white that is meant as white alone: a large cut-off ground that runs out of the frame (a backdrop, a
   page, snow, a white sky) stays white, and the light comes off everything else. A cut-off window or lamp becomes a soft white.
6. A photo that is bright all over is not brightened by "it's too dark"; Ask says that it is bright enough. A named part still is.
7. Ask waits up to 2.5 seconds for the photo's numbers instead of a quarter of a second. Without them it can only guess.
8. Auto Color and Auto White Balance use the same measure, but only to confirm a cast: warm light alone is never enough there.

## Consequences

Every answer is still a draft until Keep. Cut-off light does not come back. A hard shadow
can leave a thin darker line. A saved Look whose curve holds one of the stretched ends
looks stronger than it did. `scripts/score/light.ts` measures all of it.
