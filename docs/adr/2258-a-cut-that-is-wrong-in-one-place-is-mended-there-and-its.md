# ADR 2258 — A cut that is wrong in one place is mended there, and its writer hears of all faults at once

Decided by the lane `teacher`, 30 December 2026. The small model had missed 29 requests twice. The large one solved 28 of them, 17 with
the very same tools. What it did otherwise is the reason for what follows.

**Before.** A cut with one wrong place was refused whole. The small model then traced the thing by hand with a dozen points, and the
picture had chewed edges. A program that needed two cuts was told of the first refusal alone, learned of the second one program later,
and had no turn left. A filling on a glaze or a wall was put together from pieces of the ground and showed blocks.

**Now.**
- Whoever looks at a cut names the wrong places. Near them the photo decides again: what looks like the ground just outside goes, and
  what is missing is searched for once more on the close piece. The same look then says whether it is right; if not, the cut stays refused.
- The writer can do the same: `cutOut(photo, words, box, {without, add})` takes spots, a line, a box or an outline.
- An outline drawn by hand is pulled to the edge near it, at most 5 % of the thing's size.
- `clear` carries only the light across where the ground is smooth. A rim that a rough box leaves of the thing goes with it.
- A box round what stays (`keep`) keeps the thing in it and no ground.
- With the first refusal of a program its writer hears of all the others in it, and of what is cut already.

**What still may not.** No mend is taken that the look does not find right. No picture is bought for one, and nothing more leaves the
device: the look sees the same pictures as before and answers with places too. Lines of a floor or a wall are never smoothed over.

**Open.** PROOF
