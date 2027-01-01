# ADR 2347 — A new color adds a gleam as light, and the photo settles the edge

Status: proposed (1 January 2027)

## Context

`recolor` read the light of a pale thing as a share of its own light. A gleam on a white ball is hardly lighter than the ball, so in navy it became a white spot with a hard rim. The edge followed the mask alone: half-covered cloth stayed cream, and covered ground got a rim.

## Decision

- What lies above the soft light of a pale gray or white thing is added as light (`burntGleam.ts`). Where more than `SIDE` of the thing is burnt, or its lit side is nearly white, the old way stays, because a gleam cannot be told from a lit side there.
- `cg.recolor` is not `.ok` when between 8 % and 90 % of the thing (`LOST`) had run out to white and is dark now. Cases: a burnt white ball (18 %), a too light lamp (21 %), a too light vase (18 % and 34 %). Silent: every gleam (at most 7 %) and a flat white logo (97 %).
- At the edge the share of the thing is asked of the colors of whole thing and bare ground within 9 pixels (`settledEdge.ts`). It counts only where the two colors are apart (`TELLS`, `TINT_TELLS`) and the ground is not lively itself (`LIVELY`). Cases: a cream shade on pink, a dark blue bag on gray, a white sole on mint; brown fur on brown sand is why `LIVELY` is there. What the mask holds only a little counts as neither thing nor ground, for a mask that is a little too narrow ends on the thing. Cases: a red box, a blue ball and a cream vase, each with a mask two pixels too narrow and soft by 0.7 or 3 pixels.
- The app gets the thing with 48 pixels of ground, and more where its light on the ground is to follow. The bytes are the same as from the whole photo.

## Consequences

A pale thing that has a color of its own, like pale yellow, keeps the old way, and so does a broad faint shine.
