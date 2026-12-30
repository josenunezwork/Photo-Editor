# Ask's guide is sorted into groups, and a wish is told only of those it calls for

Decided by the lane `toolbox`, 30 December 2026, on the owner's page of that day: the toolbox is to be thought out as a whole.

**Before.** Every wish about a photo sent the whole guide along, also a wish that only wanted a price on a picture. Over 6,144
saved programs three things were written by hand again and again, and often badly: a test which pixels are "the orange", sums over
pixels to learn a color or the light, and curves that make a photo lighter.

**Now.** `PAGE.md` and `PHOTO.md` stay the whole truth, sorted by headings into kinds of work. What stands before the first
heading goes along always: the few rules of every program, and each further command with its arguments, one line for a group.
`writerPage.ts` chooses the groups by the kind of the files and the person's words. What is left out is only not explained: it
stands in that line and runs all the same, and a program that stopped gets the other groups beside its mistake.

Four commands take the handwork away:
- `measure(photo, place)` tells the colors of a place with their shares, and its light.
- `partOf(photo, place, color)` gives what has that color as a thing with soft edges, for `recolor` and wherever a cut thing goes. The
  place says where to look; a part that goes on past it is followed as far as the place is long.
- `fixLight(photo, {by, white})` makes a photo lighter or darker without burning it out, and takes a cast out by a place that is
  white in truth.
- `gridOf(photo, corners, {columns, rows})` finds like things in rows and columns, also seen from the side, from their four outer
  corners and their count: each cell, the same spot in each of them, and a cut of any of them with straight edges. A wrong count is
  refused with the right one named, for everything after it would stand one row off.

**Why code chooses and not the model.** Asking for a page would be one more turn, and a turn costs more than the guide.

**What still may not.** Nothing more is sent, bought or stored. The groups choose what is explained, never what a program may do.

**Open.** The words that choose a group are English; in any other language the four groups of photo work all go along. The road for many photos sends the
file guide whole.
