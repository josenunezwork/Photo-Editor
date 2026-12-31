# ADR 2268 — A finished picture is measured at full size before it may be saved by itself

Decided by the lane `finecheck`, 30 December 2026, on the owner's page of that day.

**Before.** After a step a model looked at the whole result, made small, or at four quarters of it. A rim of old color 2 pixels wide or a
scrap in a notch is not to be seen there; and nothing measured said "this must not be saved".

**Now.** `flaws(before, after, { mask })` looks at full size, only round what was changed, and gives a short list: kind, box, how strong,
how sure, in words. From 0.8 on a flaw stops the picture; below it is a hint. `maySave(before, after, { mask })` is the one door on top:
may the result be saved by itself, what is wrong, and the picture to go on with. `flawSheet` lays the 1 to 6 most doubtful places beside
the photo at 100 percent, and gives nothing where nothing is doubtful. Nothing asks these doors yet; road and desk are other lanes.

**How the rim is read.** Each pixel across it is asked whether, in the photo, it is of what was changed or of what stays, each also in
shade, and whether it changed. Local colors alone were tried first and gave 49 false stops on 9 clean pictures: folds, contact shadows
and stones as light as the cup before them.

**A stop only where a measure carries it.** On a wholly new ground, for a patch without a border of its own, for grain in uncovered
ground and for a ghost on fur or a street, the check gives hints only: each of these had stopped clean pictures.

**Mending.** Only a place far from the work that nobody named is put right by the door: the photo comes back there, exactly. An edge can
be drawn once more from the photo (`mendFlaw`), and 19 of 22 came nearer to the truth on unseen pictures; but the door does not do it by
itself, for an edge that is wrong in one place is mostly wrong in the next, and the mended picture passed with most of its fault left.
Mends of scraps, spill and grain with the tools of a named place did not hold on real pictures and are not used.

**Measured.** Four sets, 338 made faults and 36 clean pictures: no false stop with the rules as they are now. The first set shaped the
rules; at first reading the second had false stops in 35 of 68 pictures and the third in 15 of 145, and both shaped them further. The
fourth, 92 pictures of 6 scenes, had none at first reading. There it stopped 25 of 84 faults, hinted at 41 and missed 18. One rule was
narrowed after that, for a cut-out of another lane that was stopped wrongly; it can only take stops away, and the counts stayed. Of the 9
cut-outs on white of that lane none is stopped now. On 45 real results 15 were stopped, all rightly by eye.

**Time.** At 24 megapixels on a busy Mac: 0.1 s for a small change, 0.2 s for a thing of 1600 pixels, 0.24 to 0.33 s when 38 percent of the
picture changed. Where something was taken away it is 0.33 to 0.53 s, over the 0.3 s that were asked for: the ground around is measured, too.

**Weak.** "May be saved" says that nothing measured speaks against it, not that it is good: weak faults, soft patches and the
smallest scraps pass. Hints are often wrong, about four on a clean picture; they are for an eye, never a reason to stop. Words that are
cut off or crooked are left out: no measure of them held. Old shadows of a thing that is gone are not told apart from the ground's own.
