# ADR 2074 — Draft ADR: a long cast shadow does not decide where the product stands

Date: 2026-12-23

Status: Draft, decided by the lane under the owner's delegation

## Context

The outline of a product on a plain backdrop also holds the shadow it casts, because the shadow is kept. Prepare and
every saved Look framed the box around that whole outline. A bottle with a shadow a third as long as the bottle is high
was released as ready and stood 12% of the frame off centre. The position check measured the same box and passed. No
record says this was wanted: a framing request in Ask, and `catalogue:one-shape` (ADR 2039), already center the product alone.

## Decision

- A shadow that reaches at least 12% of the outline's longer side beyond the product, on one side only, no longer counts
  toward the box that is centered and sized. The outline itself does not change, so the shadow is still drawn.
- It counts as shadow only when everything there is evenly darker backdrop, smooth, low beside the product, longer than
  it is high, and covers at most a fifth of the product's area. Shadows in the photos we measured cover 2 to 10%; a pale gray
  body or a second product covers a quarter or more. A base on both sides, a caption, a cord or an arm fails one of
  these. When one fails, the whole outline is framed, as before.
- The other side is never trimmed, so a thin spout there still counts toward the middle.
- The shadow stays inside the canvas, at least 2% from its edge. If the centered product at the Look's margin leaves no
  room for it, the picture gets smaller, but never smaller than it was with the shadow counted. If that is still not enough,
  the product moves off the middle as little as the shadow needs. We chose this over cutting the shadow, which looks
  like a fault on a white page, and over shrinking until the product is centered, which made the product a fifth smaller
  than before.
- It never enlarges a photo, so it cannot cause an enlargement hold.
- The position and fill checks compare the finished picture with this placement.
- A flush edge, an approved ground line (`--baseline`), an approved crop, a photo's own transparency and recognized clear glass keep
  the old box. So does a photo where the new place would crowd a retained or added logo.
- Prepare and the Look use the same two functions, so the command line, the release and Projects agree.

## Consequences

- Saved Looks are qualified again. Finished photos of an earlier `catalogue:prepare` run are made again once.
- **Known risk:** a small, smooth, gray part of the product that lies flat on the floor on one side, such as a floor head,
  a strap or a low tray, looks the same as a hard shadow to these measurements. It is then taken for one: the picture is
  complete, but the rest of the product is centered without that part, and nothing holds the photo. None of 350 real
  photos showed this.
- A product with a very long shadow still stands off the middle, but less than before.
- A shadow that falls toward the viewer or straight up, and one shorter than 12%, still counts in the box.
