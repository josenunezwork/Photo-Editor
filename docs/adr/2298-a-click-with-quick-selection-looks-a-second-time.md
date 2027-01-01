# ADR 2298 — A click with Quick Selection looks a second time

Built 29 December 2026, brought up to date and measured again on 31 December.

**What was wrong.** Where color and edge told nothing under a click, Quick Selection fell back on the photo's subject or kept the small painted
patch. A white shoe on white, a cup on a table of its own color or a lamp on a desk gave a patch or a part of the wall.

**What changed.**
- `src/lib/selection/clickThingCandidate.ts` looks a second time where the first look told nothing, or a region that runs on to three sides of
  the photo. It asks the outlines that Select Subject already knows, then casts 36 rays from the click for a closed outline.
- It also follows a thin handle or strap that hangs on a thing, and leaves no hole where the color in it is not that of the ground.
- A second click at the same place takes the larger thing that holds the first, as a History step of its own. It is cut out only when asked for.

**What must hold.**
- `thingUnderClick` gives the same answers as before: Select Subject, recoloring and the command line use it too.
- A subject that Select Subject is sure of wins over the second look. With the object finder on the device the second look is not used.
- The second click counts only while the document is the very one that the first click left.
- The second look gives nothing where less than 0.85 of its outline lies on edges of the photo.

**Measured.** 29 clicks in the browser without the object finder, by overlap with the true shape: 5 better, 24 the same, none worse, mean 0.71 to
0.82. With the finder nothing changes.

**What it cannot do.** It still misses parts: the foot and arm of a lamp, a strap, half of a frosted bottle. A click on bare ground can now and
then take a patch of it. Few things have a larger one to offer on the second click.
