# ADR draft — A soft cloud in a calm sky is told, and a clear sky over trees is no smear

Decided by the lane that built it, 1 January 2027. It adds to [what the desk calls a fine place](2323-the-python-desk-clears-a-thing-off-uneven-ground-as-the-app.md)
and to the looks of `draft-clearwall.md` and `draft-clearmore.md`.

**Why.** Behind a thing that stood before a sky and trees the app's own way can leave a gray cloud in the shape of the thing. It has no edge, no step at its rim and no strange pattern, so no look saw it. The fill model's clean sky was given up for small faults in the trees below it, and the cloud was called fine.

The other way round, a clean sky was called a smear. The look for a smear asks how much of the ground's pattern a place has, and trees and rocks far below a place in the sky counted as that pattern.

Both are one question: does a calm ground go over from the one side of the place into the other?

**What may now happen.**
- `cg.check.fill`, and with it `cg.clear`, tells of a soft cloud, with its place (`desktop/python/cg/check/_unlike.py`). Each row and each column that is calm, and has calm ground beyond both of its ends, is held against what goes over evenly from the one end into the other. A cloud is where
  a tenth of that is more than 8 of 255 away from it, and one and a half times as far as the same shape is at any place near by. Rows or columns count, whichever are nearer.
- It counts as one fault at 15 of 255, and as one and a half at most, for an edge of as much is seen sooner. Where the older look has told a smear or a dark hollow in the same place, that is one thing seen twice, and only the stronger of the two counts (`desktop/python/cg/selfcheck.py`).
- A smooth place is no smear where nine tenths of its rows, or of its columns, can be read so and no spot of it is more than 8 of 255 away (`desktop/python/cg/check/_cleared.py`).

**What still may not happen.** Nobody is asked, nothing is fetched or paid, and nothing outside the place, its soft rim and its shadow changes. A cloud, a glow or a mountain that the ground has itself near by is no fault.

**What was measured.**
- **No cloud where there is none.** None of 1,080 pieces of untouched ground and of 238 true grounds is told. Of those pieces 376 have a calm part that can be read. With a soft cloud laid into the place by hand 3 of 100 are told at 5 of 255, 63 at 8, 84 at 12, 89 at 16 and 91 at 24.
- **Kept places.** Only where the look finds a cloud, or finds a smooth place clear, can anything change, and that is in 50 of the kept places. With the fill model 3 of 34 get another filling, each plainly better, looked at enlarged: a gray lamp in the sky, called fine before, gives way to the model's clean sky. The trees
  below it are still told. Without the model 4 of 18 get another one: two better, two where neither is good.
- **Clear skies.** Of 197 fillings that were told as a smooth smear two are clear skies and no longer told.
- **Time.** About 0.01 seconds for each filling, 0.05 at most.

**What stays.** Where less than about a seventh of the place lies before calm ground nothing is said, and so it is beside a strong glow or among clouds of the sky's own. A wall of haze where a horizon should go through is not seen, for the rows at the horizon are not calm.
A bright thin halo above a mountain is too small a part. The app's own look for a smear (the twin of `cg.check.rest` in the page) still takes a clear sky over trees for one.
