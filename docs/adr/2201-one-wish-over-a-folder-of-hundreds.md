# ADR 2201 — One wish over a folder of hundreds

Status: draft, a developer's tool; nothing in the app calls a model for this. Decided by lane askfolder on 29 December 2026.
It changes what draft-askharness.md says of folders with more than twelve pictures.

## What was measured
Five wishes on 120 to 168 files each, with real photos, Photoshop files made by program and lists with holes: 784 files, the
truth written first. Haiku 5.5, low effort. Before: 602 right, 164 wrong without a word (part of that was the wish and its
judge, mended since), 6 cents. After: 784 and 782 right in two runs, 4 cents each.
Three wishes nobody had mended on, 110 to 300 files, 578 files: 570 before, 576, 577, 577 and 578 after.
Wishes that a program settles alone (lists, prices, words on cards) were right at 300 files as at 20: there size is no subject.
What broke was seeing.

## What a writer is given now
- **Every picture**, 192 pixels, forty on a sheet, up to 400 when this was measured and 200 since the join (draft-joinask.md); what is beyond that is named. Before it was the first forty.
  So more photos of a folder leave the device than before: whatever asks a person before sending must say “all photos, small”.
- **A number drawn on each**: the one in its file name when that is unique, else its place in `files`. A second set of numbers
  beside the person's own came back in answers.
- Layer lists whole while there is room; else one for each group of files with the same layers, and the names of the group.
- Of a list too long to be shown: which cells are empty, written unlike the others, or there twice, found by our code.
- Of many results: the first three whole, the others in groups, forty of them on a sheet from the darkest to the lightest.
  After sorting: a sheet for each folder.
- Pictures that a program saved only to look at are shown up to 1,000 pixels, before 300.
- The person is told by program which files of many nothing was done with, when the answer does not name them.

## The kit
- `resize` averages when it shrinks to less than half. Before, the same photo in two sizes differed by up to 7.9 of 255 on
  average when both were made very small, now by about 0.1; no two photos could be compared by their small copies.
- `doubles(files)`: the same photo in other sizes or saved again. On 160 files a copy differed by 5 of 255 at most, the nearest
  other photo by 56; the limit is 10. A copy that was cropped, turned or made lighter is not found.

## One look or many
The same question over 168 photos, Haiku, one run each: one call with five sheets 165 right, five calls side by side 164,
fourteen calls with larger pictures 166. No difference shown, so there is one look, inside the writer's own call.
Many small looks marked their doubts better (none wrong and sure, against two), and would be the next thing to try where a
detail decides: photos with only a hand in them were missed by Haiku in three of four runs; Sonnet, asked once, found all.
