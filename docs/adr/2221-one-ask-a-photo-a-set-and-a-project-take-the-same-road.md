# ADR 2221 — One Ask: a photo, a set and a project take the same road

Status: draft. Lane oneask, 29 December 2026. Off: only in the Mac app started with `--program-box`.

## What was wrong
Ask had been built in parts. One photo was cut out by one tool, which asks SAM where the Mac has it and says when it is not
sure. A set was cut by an older way of its own, without SAM and without a doubt: a bag with a busy print came out full of
holes, and nobody was told. The older road that did a photo job in steps was still there beside the new one. A price, a
result that is not wanted and a wish that failed were said in different words on a photo and on a set.

## What holds now
1. **One road.** A wish becomes one program, and the program calls the photo tools. The job in steps and its card are gone.
2. **One cut.** `cutTool/cutOut.ts` cuts for a photo, a set and a project (`askSet/productCut.ts` only tells it where to
   look). SAM is asked through one file, `cutTool/samCutFinder.ts`, and only where it is set up on this Mac.
3. **A doubt is passed on.** What the cut is not sure of goes with the picture to whoever looks at it. A set never throws a
   photo out for a doubt alone: the look decides, and what it does not like is not ticked for Keep.
4. **Away from the window.** The reckoning of a cut runs in `cutOut.worker.ts`, one worker for each cut. Stop ends it. A set
   makes two at once, but asks the finder for one photo at a time.
5. **Nothing is cut twice in one run.** Another program for the same set takes the cuts that are there, kept as runs with
   only those pixels that differ from the photo. They live in memory: after a crash the photos are cut again, for nothing.
6. **One price line.** "About 1 cent of your Claude plan, never more than 9 cents." Five cents before the limit no question
   is sent any more, because up to four may be on their way.
7. **The same words:** Back, Send, Stop, Keep, Undo, Discard, and the same sentence when no program came to a result.
8. **No unkept set goes without a word.** Other words on a project whose last set is not kept discard it: the card says so,
   with that set's words, before Send. The same words after a photo changed discard nothing, and what is known of the other
   photos is not asked again. What nobody kept for seven days goes when Ask opens, also with the switch off by then.

## What still differs, on purpose
- The bar lies under the open photo or the chosen files. A set has its card in Ask and its results on the project's grid,
  because sixty results have no place in a bar. "Still wrong? Say what" is there "Change These…".
- Loose files and a folder are new files at the end, so the bar says Save and not Keep.
- Photo tools take up to eight loose files. More of them get a program without the tools; put into a project they are a set.
- The free finder is the Mac's own for a photo and the page's for a set. Both are the same model.

## Amendment of ADR 0263, "Kept rule 3 reading"
Decided by the owner on 29 December 2026: **SAM in sets stays.** The rule read that `models.segment` answers only a person's
editor action. It now has this one exception, and no other:

- **Who:** the run of one set in a project (`setRun/setRunJob.ts`), after a person's own press on Send or Go On for the photos
  the card names. Stop ends it. The photo tools of Ask on one photo or a few files are a person's Ask turn in the same way.
- **What:** the model `sam31` alone, through `cutTool/samCutFinder.ts` alone: the outline of the product in a photo of that
  set, asked with a box or a name. It needs SAM to be set up already; it starts, fetches and installs nothing. Without it, or
  without its answer, the free finder cuts, and the cut says so.
- **Not for a set:** any other model of the Mac (`isnet` stays the editor's; a set uses the page's own), and any model of the
  Mac for finding people, removing or painting.
- **Still never:** a saved Method, a recorded automation, a job on a schedule, the watched folder, an agent or an MCP tool.
  They have no way to a set's Send, and none may be given one without a decision of its own.

**The rule's test cannot see this on a Mac.** `desktopNativeSegmentation.test.ts` looks for callers with `git grep -E` and `\b`,
and Apple's git (2.54.0, Apple Git-157) finds nothing with `\b`: `git grep -E '\bnativeSegment\b'` has 0 files where `-w` has 4.
So it passes there whatever is added. Where git does know `\b` it will stop at `samCutFinder.ts`, and rightly: that file is the
one new row for its list. The test was left as it is; whoever mends its search adds that row and names this amendment.

## Turned down
- **The set's own cut as a second opinion.** Two ways to cut are two places to mend. It stays only where it is asked for by
  name (an even ground, a solid thing), where the tool gives nothing, and where the tool is not sure of a cut that it found by
  colors alone: on an even ground the ground then tells more. Without that a black cloth on white paper lost its fringe, of
  which the finder sees only the print, and the second try filled the gaps between the threads with paper.
- **Keeping covers on the disk.** A photo's cover would be one more copy to delete with it, to save a minute after a crash.

## What this costs
Measured on nine photos of 4 megapixels with the finder's looks recorded, this Mac otherwise idle: 1.2 to 2.1 seconds for a
clean cut and up to 6 for a doubtful one. The 2 to 10 seconds first noted here came from a Mac under full load. Beside that
stand the finder's own two or three looks, and in Ask on one photo a question to the small model, which takes longest.
A doubt costs time because `cutOut` stops at the first clean cut and else weighs up to five more. The one that is found by its
colors alone starts with a doubt of 0.2, so it is now made only where nothing better is there: the same cuts to the pixel,
up to a third sooner.
A doubt is no fault by itself. Four of the fourteen are places with the ground's color. In Ask on one photo a small look
settles such places (of three tried one cut came out clean, in one the look found old ground beside the bottle, and one has
a doubtful rim besides); a set has no look of its own for each cut and hands the doubt to its closing look instead. Three
say only that other things lie against the outline. No limit was moved: each would let a wrong cut through without a word.

The set's closing look (Haiku, one look at three products) is the weakest part. One sheet with known faults was shown to it
again and again. Told what the cuts doubt, as today, it named a clear stand 14 times in 20 and a missing drum 3 times in 20;
told nothing of it, 16 and 8 times in 20. That is too few to say that the doubts distract it, and enough to say that one look
lets faults through either way.

## Sent, paid, stored
To the person's own Claude: as before, and now what the cut doubts, in words. A set buys no picture. Nothing new is stored.
