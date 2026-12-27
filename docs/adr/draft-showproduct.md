# Draft: a person shows the product of a held photo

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
  to the command line (`admitSuppliedOutline`), except that it may have two pieces. All last checks of the look still run,
  so a photo they refuse stays held and says why.
- The outline is stored on the device for project, photo and exact pixels (`gimpshop-shown-outlines`). Every later run
  reads it before it looks for an outline itself. A changed original drops it; a deleted photo or project takes it along.
- Such a result says "Outline shown by you", and the proof sheet counts these photos apart.

## Measured

34 photos of products in rooms, from shops nobody had tuned for. With at most one act, 16 finish and pass every check.
Looked at in full size, 9 of the 16 are clean and 7 carry a fault that also shows in the window (a scrap of the ground, a
gap in a knife). No outline lost more than 0.06 % of its area, away from the edge itself, between the window and the result.

## Consequences

- The last checks still refuse some right outlines on patterned ground; three of the refused drafts looked finished. That
  is left as it is: a person's word on the outline is not a word on the result.
- A dark scrap on dark ground is marked by the white line alone and is easy to miss.
