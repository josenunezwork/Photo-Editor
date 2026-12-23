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

`leftOut` counts pixels outside the mask whose 3x3 blurred colour differs from the backdrop by more than 3 levels on any
channel (using the largest channel difference rather than average brightness, so pastel surfaces are not missed) and that
lie within the product's extent or are parted from smooth backdrop by edges. A soft shadow is neither.

Where the mask holds nothing at all, the crop or turn is drafted and the reply names the look as not applied.

A light backdrop that is not white, a mood such as "cinematic", a vignette, and "including the background" are unchanged.
So is a look asked alone: it keeps the mask however much that leaves out, as 0289 decided from real photos.

## Consequences

Scored with the app's own cutout on the lane's drawn sets for "darken it and crop to square" against `main`:

- Sets A–C (443 drawings): hard seams drop from 27 to 6 (0 new seams); whole-photo tints go from 347 to 362 (+21 removed
  seams, minus 6 drawings with no product found where the look is dropped and the crop stays).
- Set D (144 drawings): hard seams drop from 11 to 10 (0 new seams); whole-photo tints go from 118 to 119 (+1 removed
  seam).
- Zero tinted product photos are gained, and zero seam-free white-background drawings become tinted.

Because `whole === false` is never overridden, the change can only make the rule stricter, never looser. The seams that
remain are those where `whole` holds and `leftOut` is at most 0.15. All counts are on drawn pictures; no real photo was
measured.
