# ADR — Draft — A look said with a crop or turn keeps a white background unless that would leave a seam in the product

## Status

Proposed by lane ask-cropwhite, decided under the owner's delegation on 2026-12-22. Amends
[0289](0289-adr-draft-a-look-asked-for-on-an-open-crop-or-turn-joins-it.md), "The flood's mask, plus the white faces it
missed when they are certain": its rule that a look said with a crop or turn needs a mask holding the product whole.

## Context

Under 0289 a look asked alone always kept to the product's mask, while the same look said with a crop or turn did so only
when the mask held the product whole, and otherwise lay on the whole photo. A stored cutout that misses the outline of a
white cabinet by a few pixels was enough to fail that test, although the mask held 97% to 100% of the cabinet. "Darken it
and crop to square" then turned the white background grey (229), where "darken it" left it at 255.

## Decision

On a white backdrop a look said with a crop or turn uses the mask of the look asked alone when
`lightBackgroundMaskHoldsProductV1` says that mask holds the product. Otherwise the look lies on the whole photo, as
under 0289: a grey background is better than a hard seam inside the product. The mask holds the product when either

- 0289's measure (`whole`) says so and the mask leaves out at most 15% as much of the product as it holds (`leftOut`), or
- it leaves out at most 2%, and at most 5% of its rim lies where the photo has no edge (`openRim`).

`leftOut` counts pixels unlike the backdrop that lie within the product's extent or that edges part from the white. It
cannot see a face that fades into the white, because the missing part looks like a shadow; `openRim` can, because the
mask then ends in a ramp. A soft shadow the mask ends in looks the same, so those photos often keep 0289's answer.

Where the mask holds nothing at all, the crop or turn is drafted and the reply names the look as not applied.

A light backdrop that is not white, a mood such as "cinematic", a vignette, and "including the background" are unchanged.
So is a look asked alone: it keeps the mask however much that leaves out, as 0289 decided from real photos.

## Consequences

The limits were set on 443 drawn products and then scored once on 144 new ones, with the app's own cutout, for "darken it
and crop to square". On the 144, hard seams went from 11 to 10, none of them new, and tinted backgrounds from 118 to 82.
On the 443, seams went from 27 to 6, none new, and tints from 347 to 299. All are drawings; no real photo was measured.

Between a sixth and a quarter of the photos whose mask does hold the product still get a tinted background, mostly
those with a soft shadow under or beside the product. The seams that are left are those `whole` already allowed, such as
a coloured product that fades to white.
