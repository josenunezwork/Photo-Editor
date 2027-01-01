# ADR draft (logohold) — A logo is one even ink laid over the photo

Status — draft, decided 2026-12-31 by the builder of this change under the owner's order “Fix the false ‘looks like a logo’ hold on saved looks. Real logos must still be caught.”
Amends [ADR 2162](2162-a-photo-is-asked-for-a-logo-when-its-folder-shares-none.md).

## Decision

A sign on the ground holds a photo only when its edge is that of one ink: the steps across it agree with each other, are at
least nine levels high, and stand on even ground ([methodLocalLogoSigns.ts](../../src/lib/automation/generalImage/methodLocalLogoSigns.ts)).
Before, any edge as sharp as a drawn one was enough, from four levels up. On a clean studio photo the bands of a soft shadow reach that.

The outline often takes a mark in. So the photo is read again without the loose and narrow parts of the outline, and two
things are looked for inside it: a label that stands out over one edge, and a row of letters of which one at least stands on
the ground ([methodLocalLettering.ts](../../src/lib/automation/generalImage/methodLocalLettering.ts)).

A flat ink or plate at the outline without a label's shape and place is as often a chair's leg, a seat or a guard. It gives
`logoSeen: unsure`, which no longer holds the photo. The run names such photos. In a release they carry the note to look, and
the package waits for a person's yes. So a mark that is only suspected still does not go out unmentioned.

## What stays

- Print that lies wholly on the product counts as the product's own. One photo alone cannot tell the two apart.
- A folder that shares a logo is judged as before.
- Nothing is painted over, and a photo with a sign that holds is never reported as having none.

## Known limits

- Not seen: pale letters on fur, and half see-through lettering of which only single large letters leave the product.
- Still held without a logo: a product whose own writing or thin parts cross its outline, such as a lantern or a strap, and
  rooms whose cracks, tiles or table edges are drawn as evenly as ink.

## Cost

The worker that tries a saved Look on sample photos is loaded on demand and measures 355.8 kB now. Its ceiling goes from 354 to 358 kB,
under the owner's word of 2026-12-22 that size ceilings may be raised when they stall a change.
