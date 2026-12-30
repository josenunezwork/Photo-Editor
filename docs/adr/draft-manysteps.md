# A wish with several steps is made step by step on one record, and each step starts from a saved state

Status: proposed, lane manysteps, 30 December 2026. It works only in the new Ask, which is off unless a person turns it on.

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
