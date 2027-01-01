# ADR draft — What is ground, or alike by chance, is no fault of a filled place, and how surely a fault shows is no reason to choose

Decided by the lane that built it, 1 January 2027. It amends [when the fill model of the Python desk is asked and what it is shown](2327-a-place-on-any-ground-is-filled-at-the-python-desk-by-the.md)
and [what the desk calls a fine place](2323-the-python-desk-clears-a-thing-off-uneven-ground-as-the-app.md).

**Why.** The fill model is asked a second time, without what lies around the place, to find what a careless mask left standing. Where the ground has the color of such a piece, too, it was still named if it looked like the thing. At a walker on a beach the tip of the
sand bank under his feet passed for a part of him: it was hidden from the model, and a clean filling was called doubtful.

Another look at the same clean beach said that one piece of the ground lay there several times. It looked at thousands of pairs of pieces, and soft waves are alike by chance now and then.

And on a Mac without the fill model a good filling of a horizon, with a small break in its surf, was given up for one with half of the sea in a warm light, for the edge of that one showed a third of a fault less. The strength of a fault says how surely it shows, and not how much of the place is wrong.

**What may now happen.**
- A piece whose color the ground has, too, and most of which hangs together with that ground farther out, in the small steps in which ground goes on, is ground. It is shown to the model, and nothing is told of it (`desktop/python/cg/carried_on.py`).
  There is no new number: the step and the share are those that the file had.
- Two pieces of a filling count as one and the same only where their likeness is eight standard errors or more from chance, by the number of separate marks in them, and where no two pieces of the ground beside the place, as far from chance, are as alike (`desktop/python/cg/check/_seams.py`).
- Between two fillings that both show a fault less than half a fault says nothing, and the way that came first stands. That was the rule beside the fill model only, and is it now between any two ways (`desktop/python/cg/clearing.py`). Without the model a way that shows nothing still stands before one that shows.

**What still may not happen.** A piece whose color the ground has elsewhere, but apart from it, is named as before. So is a tile of the ground that was laid again and again, and foam that lies there twice.

**What was measured.** With the app's fill model on 205 places. Of forty careless masks 39 are named, as before; of 27 careful ones none, as before. Of four real requests one was named wrongly, now none. Of 120 places laid at random on bare ground or across a thing 36 were named, now 33.
Of 1,080 pieces of untouched ground 54 were told to have one piece several times, now 13; of the true ground of 196 places 16, now 2, both on the mesh of a shoe. The repeats that an eye sees in the kept fillings, a ridge, a row of trees and shells on sand, are told as before.
Without the fill model 13 of 158 places get another filling by the rule of half a fault. Looked at enlarged, four are better, three horizons among them, two are worse (a rug and a wall) and seven are alike; the mean distance from the true ground stays as it was (9.15 and 9.19 of 255). No margin from a tenth of a fault to two whole ones brought it nearer. Of the 158 places 71 were called fine, now 74, and none that was fine is doubtful now.

**What stays.** A ground that is regular itself, as the ribs of a vase or the mesh of a shoe, is still told at times to lie there several times. A line of trees that runs in on one side of the place and out on the other is still taken for a piece. The app's own guard (`src/lib/fill/leftOver.ts`) has not this rule.

The photo is searched once for a shadow and once for a left piece, however many fillings are tried. That changes no answer.
