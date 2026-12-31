# ADR 2249 — A wish is made in one first; when nothing came of it, step by step on one record, each step from a saved state

Status: dropped the same day, and its code is gone. What one program does not get right goes to the desk instead, where the model leads (draft-freedesk.md); there is no list of goals and no forced step.

**Before.** One program was to make the whole result. What was remembered were cut-outs and drawings, never a half-finished result. When
one step went wrong, all of it was written anew, from the photo; and a step that was forgotten could be called done.

## What was decided
- **First what must be true at the end** (`askRoad/goals.ts`). Before any program the small model writes the wish down as a short list, each
  goal with what a script can check of it: size, shape, name, ground, level. A number, a name or a color that the person did not write is
  dropped. A wish of one step has no list, and nobody is asked for one.
- **One record** (`askRoad/record.ts`): the goals; every saved state with what holds in it; what was found; the form the picture is in;
  what was spent and what is left. It is written after each step. Pictures lie beside it by the print of their pixels. It serves one
  photo, and each photo of a set.
- **One loop** (`askRoad/loop.ts`). First the goods themselves, then the picture around them. Each step goes down the road that a wish of one step
  takes, with its looks and its mends, and starts from the pictures saved before it.
- **After each step all goals so far are checked again, by script where one can** (`askRoad/goalChecks.ts`): also whether a saved thing was
  squeezed, covered or altered when it was laid out. What was taken away or cut out in one step cannot be worked on a second time in a later one.
- **When a goal of an early step does not hold in the end, the work goes back to before it, once.** The better of both ends is given. A
  remark on an edge does not send it back: on a first try that cost three times the price for a fault that was none.
- **The writer of a later step may choose to go back itself**: when a saved picture is plainly bad it says so instead of laying things around
  it, once. It is the first step that the model chooses and not our code.
- **An outline drawn by hand comes last.** All later steps stand on the first cut-out. After a refused cut the writer is asked for one more, with
  words that leave out the part that failed (a cord, a reflection), before a crude outline of its own is taken.
- **An end that is not whole is given as that**: how many steps are done, which one is not and why, with the best state kept. The same wish
  again goes on from there. A record of another wish, or of a photo that was replaced under its name, is not used.
- **A step that speaks of pictures it did not save is sent back**, and of several saved pictures only what each of them lacks is missing.
- **What a look doubted in a saved picture is looked for again at the end**: it may have been a mistake, or be cured on the way.

## In one first
A loop from the start was tried on 43 new wishes of several steps against one program of round 3, both written by the small model and judged
before the maker was known (a few gave themselves away by names or words).

| | right | nearly | wrong, and the sentence says done | wrong or nothing, and says so | cents |
|---|---|---|---|---|---|
| one program | 22 | 5 | 10 (beside 6 of them the app shows a doubt) | 6 | 0.7 |
| the loop from the start | 22 | 6 | 2 (a doubt beside both) | 13 | 1.3 to 2.0 |

The loop is more honest, but not more often right, and it costs two to three times as much. A bad first cut-out is no better for being saved: where one
program gave out a bad cut, the loop made none of six right. Where one program came to **nothing** (six wishes), the loop made three right. So:
- **`takeOneFirst` tries every wish in one, and goes step by step only after nothing came of that**: a refusal, or programs that died of their own
  mistakes. A question back to the person is an answer and stays. Whatever was cut out or drawn on the first try is used again.
- While one program makes it, no list is asked for and no step is made: the result is the same one, at the same price. So nothing that was right is lost.
- When the steps come to nothing, too, the person reads the first answer: it was about the whole wish.

**Not proven.** On a third set (17 new wishes; seven more were cut short by the lane's limit and left out unseen) nothing came of two in one, and the
steps made neither right: one was given out as not done, one was wrong and said done. So 3 of 8 in all, and one honest “nothing” became a wrong picture.

**What the steps are missing.** The same small model, left to work freely with the same finder of outlines, made more of these wishes right than either
way here (numbers in the lane's notes; judged by eye, not blind). The steps here follow the list of goals. The steps that helped were smaller and chosen by
the model: take a bad outline and mend it, look at one place enlarged, mend again. Here a refused cut hands nothing back, a picture saved to be looked at is
gone when the next program starts, and there are three programs until something stands and two after that. That is the next thing to change, not the list.

## Two rules for all wishes
- **A fill that a look had refused never comes out**, unless something that was paid for *and came* is in the same work. Before, an outline that was
  paid for and never came was enough to keep a chewed fill.
- **A second drawing that finds nothing to do gives the picture back as it got it and says so.** Before, it ended the program and the good first
  drawing was lost with it. On a photo itself this stays a mistake.

## Not decided here
The app still calls the plain road. The change for it is written and tested, but not in: it lets the writer be asked more often, and the card that a
person agrees to would have to say so.
