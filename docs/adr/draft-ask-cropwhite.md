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

On a white backdrop a look said with a crop or turn uses the mask of the look asked alone while that mask leaves out at
most 15% as much of the product as it holds (`leftOut`, `PRODUCT_LEFT_OUT_LIMIT`). Above that the look lies on the whole
photo, as under 0289: a grey background is better than a mug darkened in bands. What is left out is every pixel unlike
the backdrop that lies within the product's extent or that edges part from the white. A soft shadow is neither, so a
coloured product with a shadow keeps its white background.

Where the mask holds nothing at all, the crop or turn is drafted and the reply names the look as not applied.

A light backdrop that is not white, a mood such as "cinematic", a vignette, and "including the background" are unchanged.
So is a look asked alone: it keeps the mask however much that leaves out, as 0289 decided from real photos.

## Consequences

The limit comes from drawn products: white cabinets, a mug, a shirt, a plate, a chair, glass, thin handles, a pale product
beside a dark one, with and without shadows and grain, and stored cutouts that miss from nothing to half of them. The
closest cases measured 0.14 (a mug held at 88%, kept to the product) and 0.17 (a pale product held at 70% beside a dark
one, sent to the whole photo). Two kinds are read wrong: a grainy white shirt with no outline whose cutout misses a third
is not caught, and a white product whose lower edge melts into its own shadow may go to the whole photo although the
mask holds nearly all of it.
