# ADR 2318 — Draft ADR: a click with Quick Selection looks a second time

Built 29 December 2026, rebuilt and measured again on 31 December.

**What was wrong.** Where color and edge told nothing under a click, Quick Selection kept the small painted patch, also in the middle of a white
shoe on white.

**What changed.**
- Where the first look tells nothing, or a region that runs on to three sides of the photo, `src/lib/selection/thingByOutline.ts` asks three of
  the outlines that Select Subject knows.
- A second click at the same place takes the larger thing that holds the first, as a History step of its own. It is cut out only when asked for.

**What must hold: a click on bare ground gives what it gave before.** Nobody looks at these outlines before they count, so:
- Four fifths of an outline must step three times as much as nine tenths of the ground outside it does over the same way. Outlines that had taken
  a piece of the ground along reached 0.4 to 1.4 times, sound ones 3.9 and more. The limit is of 31 December 2026, from three unlike cases: a
  backpack before a plain wall, a seaside, and an old print of a street.
- An outline that runs on to three sides of the photo does not count.
- The outline across a table and a wall is not asked for the thing, since it takes the shadow along. It is asked for openings: the ground seen
  through a handle is ground.
- Only the piece that was clicked is taken, and only if it still holds the click once its shade is cut away.
- `thingUnderClick` is untouched. A subject that Select Subject is sure of wins over the second look. With the object finder on the device the second look is used only where the finder gives no outline.

**Left out.** Casting rays from the click for a closed outline took a cup on wood, a mug and two lamps, and as readily a patch of sand, wet road
or sky. No measure of edge, color or closeness told the two apart on 376 clicks. It can come back once something else says that a thing is there.

**Measured.** 29 clicks in the browser without the object finder, by overlap with the true shape: 1 better, 28 the same, none worse.
