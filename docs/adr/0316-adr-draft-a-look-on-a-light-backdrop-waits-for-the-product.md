# ADR 0316 — ADR — Draft — A look on a light backdrop waits for the product cutout, adds none of the white beside the product, and ends an added face at the product's edges

## Status

Proposed by lane mb-faces, decided under the owner's delegation on 2026-12-16. Extends
[0289](0289-adr-draft-a-look-asked-for-on-an-open-crop-or-turn-joins-it.md) and
[0165](0165-ask-uses-the-alpha-of-cutout-photos.md) for Ask drafts.

## Context

On a light backdrop a look is kept to the product through a mask: the flood by tone, the stored subject cutout where
it is ready, and the white faces the flood missed where they are certain. Three things were wrong:

- The same look on the same photo could change the product or not. The mask and the product's statistics took in
  the cutout only when it happened to be ready, and nothing started it on purpose. It was started as a side effect of
  drawing the starter tiles' background previews: only after the person had interacted with the photo, only while
  the tiles were showing (an empty request box), and only after the look tiles had been drawn. Typing the request
  hides the tiles and cancels that job, so whether the cutout ever started was a race; in 7 of 21 opens it had not
  started six seconds later.
- The cutout reaches a pixel or two past the product, and sometimes over a strip of white beside it, such as the gap
  between a locker's base and the maker's logo. A look there stains the white around the product.
- Without the cutout, a face could stop in the middle of a surface: on wood grain or a fluted frame, part of the
  surface is too faint to be a face, the face was added and the rest was left, and a jagged join showed.

## Decision

- **A request waits for the cutout.** When the photo is prepared and lies on a light backdrop, its cutout starts. A
  request waits for it before it reads the photo's statistics or the product mask, for at most five seconds; after
  one second the working line says "Finding the product". When it ends without a cutout (no model on this device,
  offline, no subject, a failure, or past the limit), that state of the photo goes on without it, for that request and
  every later one, so early and late still match.
- **The cutout adds no white beside the product.** The cutout adds what the flood missed, except pixels within six
  levels of the backdrop that reach the backdrop outside the cutout through such pixels alone. A white face walled in
  by the product is still added.
- **A face ends at the product's edges.** When a part of the product the face does not take meets it, is a surface of
  its own (deeper than an outline gap and at least eight gaps across inside), and near where they meet has the face's
  own tone to within its own spread, the face would stop in the middle of a surface, and that product keeps the
  flood's mask. A part of another tone, such as a side panel in shade, leaves the face as it was. So does a part
  the stored cutout already holds for the most part: the look covers it, so nothing beside the face is left unchanged.
  Without that, a look said with a crop fell on the whole photo, backdrop and all.

## Cost

The cutout takes about half a second at a megapixel (median 447 ms, longest 1.3 s over 181 product photos). Started when
the photo is prepared, it is usually ready before a request; a request sent at once waits for what is left of it. From
send to draft, two runs each: 1.3 and 1.4 s at 4 megapixels against 0.9 and 1.2 s before, 1.4 and 1.9 s at 12 against
1.8 and 1.8 s, 1.6 and 2.6 s at 24 against 2.5 and 2.6 s. So a small photo can take up to half a second longer.

## Evidence

`lightBackgroundProduct.test.ts` has a door that is smooth down to a ragged line with grain below (the face is sent
back), the same door under a cutout that covers it (held whole), a door with a plain panel of another tone below (the
face stays), and a cutout that runs past a box and over a strip of white (neither is added).
`creativePartnerCanvasHost.lightCutout.test.ts` checks that preparing a photo on a light backdrop starts its cutout
before any request. `creativePartnerCanvasHost.test.ts` checks that a request waits for a cutout still being worked out,
says so after a second, goes on at the limit and stays without the cutout from then on, and that Stop ends the wait.
