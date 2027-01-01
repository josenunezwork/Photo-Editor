# ADR draft (logohold) — A sign of a logo is let go only for a shadow, and only on a photo that is clean otherwise

Status — draft, decided 2026-12-31 by the builder of this change under the owner's order “Fix the false ‘looks like a logo’ hold on saved looks. Real logos must still be caught.”
Amends [ADR 2162](2162-a-photo-is-asked-for-a-logo-when-its-folder-shares-none.md).

## Decision

The finder holds a photo for every sign it held one for before, with one exception
([methodLocalLogoSigns.ts](../../src/lib/automation/generalImage/methodLocalLogoSigns.ts)): a sign that is shade. Beyond the
edge the ground goes on changing in the same direction, all along the sign. That is a soft shadow in bands, or the contact
shadow between two feet. Beside a mark the ground is the same on both sides.

Shade alone lets no photo go. Many marked photos were held only because there was a shadow as well, so without that
hold their marks would go out. The whole photo, also the product itself, is therefore searched first, and a doubt keeps the hold:

- for a mark that the outline took in: writing in its narrow parts, a little flat ink, a color at the product's rim that the
  rest of the rim has not, or strong letters of one color off the product's body;
- for anything that looks laid on ([methodLocalLaidOn.ts](../../src/lib/automation/generalImage/methodLocalLaidOn.ts)): a box that
  lies level, a true circle, a patch of one color with a hard edge nearly all around, a spot of one even color that nothing else
  in the photo has, or a row of letters.

This search runs only on photos that the shade would let go.

It also sees marks it used to miss. A name on its own soft shadow is looked for on every photo; where no other shadow was let
go, the ground must lie under two of its letters, dimmed by no more than half. Under the holes of a pierced seat or the dots of a
dial lies the product, so they pass for no name. The other two are a label that stands out over one edge of the product, and a row of letters that comes
to the product and stands on the ground with at least one letter
([methodLocalLettering.ts](../../src/lib/automation/generalImage/methodLocalLettering.ts)).

A first try asked instead whether a sign is surely a mark (one even ink). It let names in several colors through. A sign is
therefore never let go for what it is not.

## What stays

- Where the finder cannot tell, the photo is held as `logo-uncertain`, in a folder run, a release and the window.
- Print that lies wholly on the product counts as the product's own, where no shadow asks for the search above.
- A folder that shares a logo is judged as before.

## Known limits

- A product that is a level box itself, or has round or flat parts with hard edges, stays held for its shadow.
- A thin mark in a color that the photo has elsewhere, and a mark that hardly differs from what lies under it, can go out with a
  shadow.
- Still held without a logo: fur, planks, tiles, cracked walls, table edges, and products whose own flat thin parts lie at their
  outline, such as a black chair.
- A mark that the outline took in whole, in the color of the product and the ground, can go unseen, as before.

## Cost

The worker that tries a saved Look on sample photos is loaded on demand. Its size ceiling is raised from 354 to 360 kB, under the
owner's word of 2026-12-22 that such ceilings may be raised when they stall a change.
