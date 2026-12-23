# ADR — Draft — A look said with a crop or turn keeps a white background unless that would leave a seam in the product

## Status

Proposed by lane ask-cropwhite, decided under the owner's delegation on 2026-12-22. Amends
[0289](0289-adr-draft-a-look-asked-for-on-an-open-crop-or-turn-joins-it.md), "The flood's mask, plus the white faces it
missed when they are certain".

## Context

Under 0289 a look asked alone always kept to the product's mask, while the same look said with a crop or turn did so only
when `whole` held, and otherwise lay on the whole photo. Two faults remained:

- Some products passed `whole` while leaving a large pale or white section outside the mask, drawing a hard seam inside
  the product.
- When the mask held no product at all, a look said with a crop or turn still tinted the whole white photo instead of
  dropping the look and keeping the crop or turn.

Earlier rounds tried overriding `whole === false` to keep more white backgrounds white, but each looser rule let new hard
seams through where a mask stopped at an internal edge, a fading panel, or a pastel section.

## Decision

On a white backdrop a look said with a crop or turn uses the mask of the look asked alone only when
`lightBackgroundMaskHoldsProductV1` says that mask holds the product:

- 0289's `whole` measure holds (when `whole` is false, the look lies on the whole photo, as under 0289 — nothing
  overrides it), and
- the mask leaves out at most 15% as much of the product as it holds (`leftOut <= 0.15`).

`leftOut` counts pixels outside the mask whose 3x3 blurred colour (averaged over outside pixels alone) differs from the
backdrop by more than 3 levels (or the backdrop's own border spread) and that belong to a patch parted from smooth
backdrop by edges clear of the mask, or carry their own colour beyond a colourless change of light (clear of the mask's
fringe). A smooth, colourless change of light — such as a soft shadow or a mild vignette — is backdrop even when it
fills the opening of a concave product (cuff, lamp, headphones, stool, chair, glasses, basket).

Where the mask holds nothing at all, the crop or turn is drafted and the reply names the look as not applied.

A light backdrop that is not white, a mood such as "cinematic", a vignette, and "including the background" are unchanged.
So is a look asked alone: it keeps the mask however much that leaves out, as 0289 decided from real photos.

## Consequences

Scored with the app's own cutout on the lane's drawn sets for "darken it and crop to square" against `main`:

- Sets A–D (587 drawings): 21 hard seams removed (38 to 17), 0 seams added, 0 white backgrounds newly tinted, and all 84
  white backgrounds `main` kept white remain white (plus 6 empty-mask drawings where the look is dropped and the crop
  stays).
- Open products (cuff, lamp, headphones, stool, chair, glasses, basket; light and dark; pure white, mild vignette, and
  soft shadow; 42 drawings each with app cutout and null cutout, plus 132 adversarial variants including warm vignette,
  vignette with shadow, anti-aliased edges, narrow-gap cuff, and arch lamp): 0 seams added, 0 white backgrounds newly
  tinted, and every white background `main` kept white remains white (30/30 with app cutout, 36/36 with null cutout,
  116/116 adversarial).

Because `whole === false` is never overridden, the change can only make the rule stricter, never looser. When a left-out
piece cannot be told apart from a smooth, colourless change of light, `main`'s choice is kept. All counts are on drawn
pictures; no real photo was measured.
