# ADR — Draft — A look said with a crop or turn never changes a white background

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

On a white backdrop a look said with a crop or turn uses the same mask as the look asked alone, whole or not. The measure
of whether the mask holds the product whole had no other use and is removed. Where no product is found at all, the crop or
turn is drafted and the reply names the look as not applied.

A light backdrop that is not white, a mood such as "cinematic", a vignette, and "including the background" are unchanged.

## Consequences

A white product that fades into the background, of which the mask holds only a part, now gets the look on that part when
the request also crops, as the look alone already does. Asked for "including the background", it covers the whole photo.
