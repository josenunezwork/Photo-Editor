# ADR draft — A filled place that shows an edge or an even field which its ground has nowhere is told

Decided by the lane that built it, 1 January 2027. It adds to [what the Python desk calls a fine place](2323-the-python-desk-clears-a-thing-off-uneven-ground-as-the-app.md)
and amends [when its fill model is asked](2327-a-place-on-any-ground-is-filled-at-the-python-desk-by-the.md). Off: as with the desk itself, no part of the app starts it.

**Why.** Without the fill model `cg.clear` put a gray wall with a straight top where trees had stood at a lake, and called it fine. Where a walker's reflection had been on wet sand a faint box with straight sides was left, and in a sky a pale bubble;
both were called fine, too. The looks at a filling asked whether the light steps at its rim and whether its pattern is strange. They did not ask the simplest thing: whether the ground has such an edge anywhere.

**What may now happen.**
- `cg.check.fill`, and with it `cg.clear`, tells three faults more, each with its place (`desktop/python/cg/check/_unlike.py`): an edge along the rim of the filled place, a straight edge right through it, and a place that is an even field. Each is held against
  the ground near by: the same line, or the same shape, is laid there at a thousand places at random and read in the same way. What the ground has itself is no fault.
- The edge along the rim is read in windows. One shows where it stands out from the lines beside and parallel to it, a few pixels farther in and farther out, and from every line like it on the same ground. The same ground is the one with the color that lies
  outside the rim there: an arc in the sky is held against the sky and not against the mountain. An edge that goes on beyond the place, however little ground is to be seen
  there, is a joint, a shore or a crease, and no fault.
- A rim that was laid softly spreads its step over as many as 16 pixels, and then no pixel shows one: a pale box in the sky was called fine. So the same look is taken once more on a copy a quarter as large, where such a step is an edge. What is not sharp is
  often the ground's own, so there it has to be more than twice as plain.
- A straight edge through the place counts from seven times the most that the ground has, and not where it goes on outside or where neither of its ends can be seen: a shelf or a far shore may well have lain there.
- An edge that is hardly seen counts a third of a fault, a plain one two. A filling that has only the light of the ground counts for more than two faults (2.5, before 1.5), and a smear for more than that (3, before 2). So of several fillings that show the one is
  given that an eye would take, and no longer a gray blur or a hard bubble because something else had two small faults.
- Where the first way and the fill model's filling both show, the other ways are tried, too; before, one of these two was given. The one that shows least is given, and one that is tried after the model's only where it is better by half a
  fault, also where nothing is told of it: the looks do not see all that an eye sees, and the model's is mostly the nearer one to what had lain there.
  A piece of the thing that the model's step found still standing beside the mask speaks against these ways as well.

**What still may not happen.** Nothing is fetched, sent or paid, and no model is asked for more. Nothing outside the place, its soft rim and its shadow changes.

**What was measured.** 264 places on the app's sample photos and on drawn grounds, each cleared without the fill model, and looked at one by one, enlarged. Of the places that were called fine before, 27 plainly showed: 22 of those are told now. 23 showed a
little: 9 are told. In 38 nothing was seen, and none of them is told. 1,080 random pieces of untouched ground, held against themselves, are told in 10 cases: where the rim runs along a joint of bricks or tiles, or along the edge of a thing. The looks take
about 70 ms together in the middle on a busy Mac, and with many rims at once under a second.

**What stays.** Not seen are joints that break off in the soft rim, thin marks across the grain of wood, and a skyline of trees drawn wrong: those are faults of content, not of an edge. Where the
rim of a place goes around the corner of two joints, a right filling may be told.
