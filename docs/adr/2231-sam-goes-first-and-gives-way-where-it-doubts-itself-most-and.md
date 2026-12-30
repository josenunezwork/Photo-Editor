# ADR 2231 — SAM goes first and gives way where it doubts itself most, and the measuring runners have it too

Status: accepted, lane samroad, 30 December 2026. Goes with
[SAM says which thing is cut out](2209-sam-says-which-thing-is-cut-out-the-free-finder-says-where.md).

## What was decided
- **SAM's cut has no privilege from a doubt of 0.65 on.** Then the old way's cuts are weighed too and the one with the least doubt
  wins; the line holds before and after the last step of a cut (`cutTool/cutOut.ts`). Below it all stays as it was: SAM's cut stands unless
  the old way has a clean one with all of what SAM saw. On a pale even ground SAM can take the ground for the thing, and it can hollow
  out a jar; its own doubt says so.
- **The runners cut out through the app's door.** `runRoad.ts` and `runSets.ts` take `--shell <folder of a desktop.json>`: the shell's
  own models section answers, through `samCutFinder` and `nativeSegment`. Each cut names its finder. Without `--shell` they have the
  web's finder and no SAM, as before; numbers from before this record were measured that way.

## What it rests on
Two eyes saw the cuts without knowing which was which: a small model, asked four times, and the helper who wrote this. No person did. The
numbers are the helper's; the small model's differ by one at most, and it has one more wrong one on the hard photos.

| Photos | Usable, without SAM | SAM first, as before | SAM first, with this rule | Wrong without a word |
|---|---|---|---|---|
| 35 known (the rule was made on them) | 18 | 20 | 22 | 1, 2, 0 |
| 20 hard ones, new | 3 | 9 | 9 | 1, 0, 0 |
| 19 plain product photos, new | 14 | 14 | 15 | 1, 1, 1 |

- The 20 hard ones show what SAM is worth: six more usable and none lost. They do not test the rule, which changes one or two of them.
- On the plain ones the rule changed three cuts: one more is usable, and one that had taken the whole ground along is now only bitten at its rim.
  That is no proof by numbers, only no harm. The line after the last step was added when two of the new cuts had shown that it was missing.
- A cut takes about 1.4 s longer with SAM (4.5 instead of 3.4 s, seven cuts one after the other), the first about 6 s more. SAM takes up to 4.0 GB
  of memory, the free finder 0.6 GB.

## What stays open
SAM is there only for a person who has written a `desktop.json` by hand, and so is the free finder that the photo tools of Ask need.
