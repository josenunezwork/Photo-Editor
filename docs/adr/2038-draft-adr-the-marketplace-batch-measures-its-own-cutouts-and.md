# ADR 2038 — Draft ADR: the marketplace batch measures its own cutouts, and cuts along edges on a plain backdrop

- Status: proposed (decided by the lane under the owner's delegated product decisions, 2026-12-22)

## Context

A direct `marketplace:batch` run without a model held two of three photos. Most of the held photos are scenes and must stay
held. Some were whole products on a plain backdrop with uneven light, a tint or a dark color, which the color cutter refuses.
Others were cut with a hard shadow edge or a hole. No opaque photo could pass: every cutout counted as uncertain, and
enlarging a small photo to the canvas was itself a reason to look.

## Decision

1. `cutConfidence.ts` measures a cutout on the photo: outline on edges, backdrop inside, edges and color left outside,
   contact with the frame, whiskers. `CUT_LIMITS.look` lets a cutout out for a person to check; `CUT_LIMITS.pass` is stricter.
2. `plainBackdropCut.ts` tries the edge-bounded cutters the editor already has when the color cutter gives none. A
   candidate outside the `look` limits is not used, and the photo stays held. No
   other cutter confirms these cutouts, so they never pass: of the seven that did, one was a product cut off inside its photo
   and one a lettered card.
3. An existing color cutout keeps its pixels. It passes only when its measures are clean and the edge-bounded cutter gives
   the same outline.
4. A whole photo on white, which used to be delivered as it was, gives way to a usable cutout. That changes its pixels: the
   product now fills the canvas as the others do. If the damage check refuses the cutout, the whole photo is delivered as before.
5. A color cutout held for damage gets one more try with the edge-bounded cutter. That one leaves the cast shadow out, so
   there is no shadow edge to soften. It is delivered only when the damage check finds nothing. The check is unchanged.
6. An enlargement the checker only warns about (2 to 4 times) no longer turns a pass into a look. The row's `note` says how
   much larger the picture was made. Above 4 times it still needs a look.
7. A cutout that touches the edge of the photo never passes, and that includes a transparent PNG: a hand cut off by the frame
   did. A tightly trimmed PNG gets a look too. Contact is measured on the photo's own pixels.
8. A transparent PNG with an even pale gray area of 1% or more gets a look: backdrop seen through a wheel hub passed. Polished
   steel and white products are caught as well.
9. `plainCut` in the tool revisions makes each finished photo again once. Nested runs keep their own rules.

## Limits

Set by eye on 305 real photos (sets m, s, v). Cutouts that a limit refuses:

| Measure | Refused |
| --- | --- |
| `grain` 8 | rooms, wood, cloth: m1 at 35, m55, m72, m97, m101, m104 |
| `edgesOutside` 0.13 | lost parts: m91 at 0.38 (white shorts), s26 at 0.31 (cream); m57, whole, is at 0.127 |
| `openStretch` 0.01 | v2 at 0.015, a white pendant on white |
| `edgeSupport` 0.985 | s19 at 0.973, a white cap on white |
| `atFrame` 0 | m65, a stray line along the frame |
| `ragged` 0.3 (pass) | s30 at 0.51, backdrop left between strands of hair; the next highest is at 0.17 |
| `paleInside` 0.01 (pass, PNG) | v30 at 0.02 |
| `difference` 0.003 (pass) | v23 at 0.006, holes in pale highlights |

## Consequences

The damage check still holds some good cutouts whose soft shadow or backdrop texture it counts as lost. A second cutter and
the measures cost extra time per photo. An alpha input is the caller's own cutout, so only decisions 7 and 8 judge it;
otherwise it can now pass when it is only enlarged. On the 305 photos 23 pass, each looked at by a reviewer.
