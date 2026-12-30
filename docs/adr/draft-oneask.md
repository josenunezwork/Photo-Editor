# One Ask: a photo, a set and a project take the same road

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

## To be decided by the owner
Kept rule 3 (ADR 0263) says that the Mac's own models answer only what a person does in the editor. A set now asks SAM, too,
as its lane was told to. It is a person's own press on Send, and no saved Method and no job on a schedule can come this way;
but the rule should name the exception. Its test does not see this, nor two older files: it searches with `\b`, which the git
that Apple ships never matches. The test was left as it is.

## Turned down
- **The set's own cut as a second opinion.** Two ways to cut are two places to mend. It stays only where it is asked for by
  name (an even ground, a solid thing) and where the tool gives nothing.
- **Keeping covers on the disk.** A photo's cover would be one more copy to delete with it, to save a minute after a crash.

## What this costs
A cut takes 2 to 10 seconds for a photo of 4 megapixels instead of about one. The card names the longer time.

## Sent, paid, stored
To the person's own Claude: as before, and now what the cut doubts, in words. A set buys no picture. Nothing new is stored.
