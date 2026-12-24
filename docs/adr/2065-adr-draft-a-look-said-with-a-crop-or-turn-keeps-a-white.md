# ADR 2065 — ADR — Draft — A look said with a crop or turn keeps a white background unless that would leave a seam in the product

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

`leftOut` counts patches outside the mask whose 3x3 blurred colour (averaged over outside pixels alone) differs from the
backdrop by more than 3 levels, or the backdrop's own spread, and that edges clear of the mask part from the white along
more of their rim than fades into it. A smooth change of light, such as a soft shadow or a mild vignette, has no such
edge and is backdrop even when it fills the opening of a cuff, lamp or stool. Colour alone does not count: a warm or cool
shadow, or colour a product throws on the white, has colour too, and counting it tinted white backgrounds.

Those edges must also be sharp. Grain makes the slope of a soft shadow pass for an edge here and there, so the rim is
measured again as a whole: its sharpest one-pixel step must make 45% of the change across twelve pixels, by two standard
errors. A shadow blurred by one pixel makes 38%. The step is found on the rows beside a pixel and measured on its own, so
this assumes that neighbouring rows have separate grain.

`leftOut` is measured the first time it is read. A look asked alone never reads it and pays nothing.

Where the mask holds nothing at all, the crop or turn is drafted and the reply names the look as not applied.

A light backdrop that is not white, a mood such as "cinematic", a vignette, and "including the background" are unchanged.
So is a look asked alone: it keeps the mask however much that leaves out, as 0289 decided from real photos.

## Consequences

Scored for "darken it and crop to square" against `main`, all on drawn pictures:

- Sets A to D (587 drawings, the app's own cutout): 18 of 38 hard seams removed, none added, no white background newly
  tinted, all 84 that `main` kept white still white. In 6 more the mask is empty, so the look goes and the crop stays.
- The same sets with other noise seeds, and with grain on the white (3538 drawings): 104 of 322 seams removed, none added,
  none of 614 white backgrounds newly tinted.
- Soft shadows of seven shapes and widths under five products, blur 1 to 6 pixels, grain 0 to 6 (13720 checks): none of
  8600 white backgrounds newly tinted. Without the sharpness test it was 1966 of 8483.
- Open products on plain white, vignettes and soft shadows (4968 checks): none of 4488 newly tinted.
- Known limit: a hard-edged shadow closed in by an open product looks like a pale panel. In a harder set of 3240 checks,
  2 of 2740 white backgrounds were newly tinted, both a desk lamp with a hard-edged shadow against its post and no stored
  cutout.
- Known limit: where neighbouring rows share their grain, as in heavy JPEG or clumped noise, a faint and nearly hard
  shadow can still be tinted: in a reviewer's drawings 22 of 1973 at JPEG quality 75, none of 4210 at 85 and 95.
- A pale panel whose edge is blurred by a pixel or more, as in a photo slightly out of focus, reads as a shadow, so its
  seam stays as on `main`.

Because `whole === false` is never overridden, the change can only make the rule stricter, never looser. When a left-out
piece cannot be told apart from a smooth, colourless change of light, `main`'s choice is kept. All counts are on drawn
pictures; no real photo was measured.
