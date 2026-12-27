# ADR 2145 — Draft: a person shows the product of a held photo

Status: draft (2026-12-27). The lander numbers it.

## Context

A look holds a photo when it cannot tell the product from the room round it. A person sees the product at once, but
could only click one point or cut the photo out by hand in the editor.

## Decision

- Review's menu for a photo held for its outline has **Show the Product…**. The window shows the outline that was found
  and dims the rest. One press takes it, a box finds it again, a click adds a part or takes it away. The next held photo
  opens while the look runs over the one before.
- Outlines are found in a worker, on a copy of at most 1536 px: by the object finder on the box where it is on this
  device, else by the colors inside and outside the box. Nothing new is downloaded and nothing leaves the device.
- The shown outline is one more evidence route, `person-outline`. It is admitted by the same code as an outline handed
  to the command line (`admitSuppliedOutline`), except that it may have up to 16 pieces, the things of a set. All last checks of the look still run,
  so a photo they refuse stays held and says why.
- The outline is stored on the device for project, photo and exact pixels (`gimpshop-shown-outlines`). Every later run
  reads it before it looks for an outline itself. A changed original drops it; a deleted photo or project takes it along.
- Such a result says "Outline shown by you", and the proof sheet counts these photos apart.

## Where to look, and what a person's word answers

- The last check of the look is made in the window, on the photo at full size and in a second worker, a moment after the
  outline appears. At most three places where it doubts the edge are drawn coral; N shows them up close, one after the other.
- Whether the outline is the whole product, and its edge at the places the person was asked about, count as answered. Old
  background anywhere else, the ground and the sharpness are judged as before. Photos found alone are judged as before.
- The last check may move a shown edge by 0.6 % of the product's longer side. What needs more is marked, not cut.
- Where the look would hold the photo all the same, the window says why before the person goes on, and a refused photo can
  be brought back with its outline.
- The outline is stored at the press. The next photo is opened, outlined and checked ahead.

## Sets and posters

- A box keeps every separate thing the finder sees in it, at its place. What stands out in the box once these are painted
  over with the ground beside them is a thing left out: it is drawn in coral, and one click adds it. It is never added
  unasked, since a box round one product may hold its neighbor.
- A picture with six or more rows of words on its own ground, together at least 1.25 times as wide as the frame, is held
  as "Words and pictures, not a product photo". Words on a label do not count: they stand on the product.
- The edge of a shown outline is as soft as the photo's own, also where the photo is no larger than the finder's copy.
- A flat thing with four straight sides, a book, a card, a print, gets these sides as its outline, up to 26 degrees askew. A
  round corner stays round, and rings or handles beyond the sides stay on. A thing without four clear sides is left as it is.
- A hole that has the product's colors is shut; one that shows the ground stays open.
- Marked in coral as left out: what the finder names, what has another color than the ground round the box, what the finder saw
  only faintly, and a hole it doubts. A mark may lie on a shadow; the person decides.
- A click on a scrap that touches the product parts it at the narrowest place. A click never takes more than about a third of
  an outline where no neck parts it.
- The last mend of the edge never cuts a thin part in two, and the shadow drawn under small feet fades instead of ending in
  straight lines. Both only for a shown outline.

## Measured

34 photos of products in rooms, from shops nobody had tuned for, with at most one act each: 28 finish (16 before) and 14 of
them are clean at full size (9 before). The three right outlines that were refused before now finish. Of the 14 with a flaw,
9 are marked at or beside it; 5 are not (a missing foot of a stand, a finger, a dark shadow along an edge, a crumb, and a
part in another color that was left out). The window foretold 16 of 17 refusals and no false one.

Of 80 other photos, 32 come out right with at most one act (23 before these rules, the boxes written down before any result),
21 have a flaw, 8 stay held, and 19 cannot be answered by one act: worn by a person, cut by the frame, a poster. Where a part of
the product is gone it lies in or beside a coral mark, but for one bead at the edge of a card. These 80 were looked at twice
while the rules were made, so the number is not one for photos nobody has seen.

The poster limits were set on 235 shop photos and not yet tried on others: they hold nine of eleven posters, among them the
flat cover of a pattern book, and no photo of a thing. The nearest was a white pack on white, with 5 rows and 1.1 widths.

Forty-five held photos in one sitting in the app, on a busy Mac: the next one stood there with its outline after 0.12 s in
the middle and 0.92 s at worst, and memory did not grow from the fifth photo to the forty-fifth.

## Consequences

- A part left out in another color than its neighbor, or a dark shadow taken in along a dark edge, is not marked: neither
  the colors nor the finder show it. The person sees it only by the white line and the dimmed part.
- The window holds two photos at full size while it is open.
- "3 things" counts separate pieces: things that touch count as one.
- A poster with few words keeps the reason it had. The two the limits missed were still held for their outline.
