# ADR 2234 — Ask takes a thing off its ground with the app's own fill, protects what stands beside it, and gives out no filling that shows

Status: proposed, lane fillsure, 30 December 2026. It works only in the new Ask, which is off unless a person turns it on.

## What was decided
- **`clear` also works where the ground is not even.** A program marks the thing with a box, an outline or a cut-out and may name what
  stays (`keep`). It runs on this device, for nothing, before any picture is drawn, and is remembered (`askRoad/clearAway.ts`, `passes.ts`).
- **An even ground goes the plain way, for an outline too** (`programBox/kit/clear.ts`): the ground's own light and grain go on. It gives
  up where another thing or a line of the ground hangs together with what was drawn, and the fill takes over.
- **What stays, stays.** Things that are named, and things the free finder sees beside the outline, are held out of the hole. Drawn by eye
  they end where their own colors end, up to 1.8 % of the photo past the line; a cut-out ends where it was cut (`clearMark.ts`).
- **Up to four fillings, and each has to pass** (`fillFaults.ts`): no long edge broken, no hard edges that go on from nothing, no patch far
  stranger than bare places of the same photo, no thing touched that stays. The calmest one that passes is taken. If none does, `clear`
  refuses, names the place and says that `imagine` is the way.
- **The close look has the last word** (`road.ts`). If it finds a fault in a place that `clear` filled, that filling is not handed out again:
  the writer goes another way, and where there is none the person keeps the photo and reads what is wrong and that a picture is needed.
  Results that something was paid for, and several results at once, stay as they were: shown, with the doubt named.
- **Large photos are measured away from the window.** The fill's own work has a worker (`clearAway.worker.ts`), and so has all the
  measuring around the last look (`overLook.worker.ts`), which was the real cause of the freeze.

## What it rests on
Two sets of 24 wishes, half on easy and half on hard grounds, each run once on main and once on this branch with the person's own Claude and no
image model. An Opus that did not know which was which judged each result once. The first set found the faults that were then mended; the
second was new, and its wishes were fixed after those mends.

| | First set, main | First set, branch then | Second set, main | Second set, branch |
|---|---|---|---|---|
| Right | 8 | 7 | 6 | 8 |
| Wrong and called done | 10 | 11 | 8 | 2 |
| Says that it cannot, or needs a picture | 6 | 6 | 10 | 14 |
| Seconds, middle | | | 34 | 47 |

- In the second set no wish that was right on main is wrong or refused on the branch. In the first set four were lost; that is why it was not ready then.
- In the first set the look had found a fault in 9 of the 10 wrong ones on main and 6 of the 11 on the branch, and in none of the 15 right ones.
- Of the second set the eight right and two wrong ones ran once more after the last mends of the fill. The six that main had right were
  right again, both wrong ones now refuse; one more was wrong and one refused, because the model wrote another program.
- In the Mac app on a temporary home, with a photo of 24 million pixels: before, the page was busy for 4.8 seconds at a stretch, now for 0.13 in an Ask that
  succeeded and 0.29 in one that was refused (the window stood still for 0.45 at most, before the fill began; while filling never over 0.15).
  Keep and Undo work, and a refusal leaves the photo as it was.

## What it is not
- It is careful more than clever: most of the gain is that it says no. Without an image model 14 of 24 wishes end without a result.
- One refused result, a candle on fur, was nearly good on main.
- A result that the model's own pixel code made, without `clear`, is still called done, with the doubt beside it.
- The second look over many files still measures in the page.
- A neighbor of the same color as the thing can still be nibbled: a red petal on a red towel.
