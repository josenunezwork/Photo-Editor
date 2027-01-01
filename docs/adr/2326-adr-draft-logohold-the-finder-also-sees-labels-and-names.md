# ADR 2326 — ADR draft (logohold) — The finder also sees labels and names that the outline took in

Status — draft, decided 2027-01-01 by the lead under the owner's order “Fix the false ‘looks like a logo’ hold on saved looks. Real logos must still be caught.”
Amends [ADR 2162](2162-a-photo-is-asked-for-a-logo-when-its-folder-shares-none.md).

## Decision

Every sign that held a photo before still holds it. Two searches are added
([methodLocalLogoSigns.ts](../../src/lib/automation/generalImage/methodLocalLogoSigns.ts)):

- **A label** that stands out over one edge of the product: a flat plate, whatever is written on it, hard-edged all around.
- **A row of letters** that comes to the product and stands on the ground with at least one letter
  ([methodLocalLettering.ts](../../src/lib/automation/generalImage/methodLocalLettering.ts)). A name on its own soft shadow counts
  too, where the ground lies under two of its letters, dimmed by no more than half. Under the holes of a pierced seat or the
  dots of a dial lies the product, so they pass for no name.

## What was tried and is not here

A soft shadow holds clean photos too. Letting a photo go when its sign is only shade freed 22 of 363 clean photos. But many
marked photos are held for their shadow alone, and the marks on them went out as well. A search for labels, circles, patches,
odd colors and letters before the release still lost an arrow, a line of small print and short stacked letters: a list of what
a mark can look like is never complete. So no hold is released. A later try needs another road.

## What stays

- Where the finder cannot tell, the photo is held as `logo-uncertain`, in a folder run, a release and the window.
- Print that lies wholly on the product counts as the product's own.
- A folder that shares a logo is judged as before.

## Known limits

- Held without a logo, as before: soft shadows in bands, fur, planks, tiles, cracked walls, table edges, and products whose own
  flat thin parts lie at their outline, such as a black chair.
- A mark that the outline took in whole, in the color of the product and the ground, can go unseen, as before.

## Cost

- On 65 clean photos the finder took 237 ms of processor time for the middle photo before, and 424 ms now.
- Of 363 clean photos it held 82 before and holds 83 now. The new one is a clock with the numerals on its dial.
- The worker that tries a Look on sample photos grows by about 1.5 kB, so its ceiling goes from 354 to 357 kB.
