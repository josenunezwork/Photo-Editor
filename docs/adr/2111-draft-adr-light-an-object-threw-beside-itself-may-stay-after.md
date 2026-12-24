# ADR 2111 — Draft ADR: light an object threw beside itself may stay after a paid removal

Status: draft. The integrator numbers it. Adds to
[ADR 2109](2109-draft-adr-a-large-photo-s-paid-removal-is-masked-from-the.md); no behaviour changes.

## Context

With a measured shadow the worker sends a tight mask. It goes back to the wide one when something darker than the surface lies
in what the tight mask leaves out, but not for something brighter or tinted that lies apart: light through glass, a coloured
glow. That patch then stays in the photo. The idea was to widen the mask when the patch looks like light, meaning that the
surface's texture runs through it and its border is soft.

## Decision

The rule is not added. In the photo the two cases overlap:

- The tight mask is used only on an even surface, so there is no pattern to follow through the patch, only fine grain. An object
  photographed by the same camera has the same grain.
- A soft border also belongs to a neighbour out of focus, or a rounded pale one whose shading runs out to the surface tone. Light
  focused by glass can have a hard border.

Measured on 378 drawn scenes (90 of light, 288 of neighbours; three tones, borders 2 to 30 px, gaps 12 to 40 px), where the tight
mask left out 60 patches of light and 194 neighbours. "Edge" is the distance over which the step falls from 80% to 20%.

| Widen when | Light caught | Neighbours put under the mask |
|---|---|---|
| edge at least 4 px, grain as the surface | 42 of 60 | 56 of 194 |
| edge at least 8 px, grain as the surface | 24 of 60 | 38 of 194 |
| edge at least 12 px, grain as the surface | 12 of 60 | 26 of 194 |
| edge at least 8 px, grain not read | 24 of 60 | 89 of 194 |

The shares depend on the mix drawn. That no threshold is clean does not: light and an out-of-focus neighbour of the same
colour can differ by less than the grain.

## Consequences

- A patch of light lying apart can stay after such a removal. The person can mark it and remove it.
- `pasteZonePlanes.test.ts` records the limit, and that neighbours stay out of the mask.
- Telling them apart needs evidence from outside this check, such as the app measuring the light with the target, as it does
  the shadow.
