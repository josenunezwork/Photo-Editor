# ADR 2266 — Draft: every picture and every place goes in at every door, and the guide teaches how to build

Status: draft. No number: the leader gives it one.

## Context
A line (`photo.find(…).color(…)`) is short and safe, but an idea that nobody planned needs several parts put together: a line, a picture of the program's own, a layer, a file saved a moment ago. Five faults stood in the way. A line could not go into a layered file. After a cut inside `own`, finds and masks lay beside the thing, and nothing said so. A picture that was opened and saved without a step was not saved. A fault that the program had caught still ended it. A step that does not exist was answered with "is not a function". The guide had 37 examples, four of them near a wish that was used to test it, so a trial partly showed that the answer had been read.

## Decision
1. **One rule for all doors.** What is a picture goes wherever a picture goes: a line, what `await` gives, a file by its name, also one saved earlier in the program, a layer, a drawn layered file, a cut thing, plain numbers `{width, height, data}` of the program's own. What is a place goes wherever a place goes: a box, an outline, a circle, a list, a number, a find, a line, a mask, a place that `seen` read, plain numbers of its own. `connections.test.ts` holds every giver against every taker. Where something is worked out at once and the giver is not there yet, the words of the refusal say `await`.
2. **What cannot be known is refused, not guessed.** `own` follows the kit's own cut, resize, turn and change, so places go along. With another size from code that nobody can follow, the next place is refused with the way on: begin a new line with that picture.
3. **What is asked to be saved is saved**, whether or not code takes the line up; a fault that was caught counts no more; a picture that a program only opens is what it made, unless it made something else.
4. **A step that does not exist** is answered with the nearest one, `own` and `change`, and the list of steps.
5. **The guide teaches how to build.** It begins with six sentences: take the idea apart; where and what; combine; measure; choose; write the step that is missing. 17 examples stay, one for each way of building. `chainPage.near.test.ts` keeps each of them away from every wish of a trial, by its steps and its words; a new trial adds its wishes there.

Additions only: a program that ran before runs as before. `FRONT.version` is 3.

## Consequences
- A new step or a new kind of giver is one more row of the table, and shows at once where it does not go in.
- A plain grid is the one form for pictures and masks, in and out, so a later bridge to other tools can stand on it.
- Who follows pixels through `own` does so only through the kit's commands. A picture bent by the program's own code loses its places, and is told so.

## What the trial showed
Twelve wishes that no example is near to, written down before the guide was changed and judged by eye, with a small model: 9 right with the new guide, 8 with the old one, 7 without lines. That is a tie. The guide is no shorter to answer with, either: its programs had 47,059 letters, those of the old one 36,644. With a larger model for the three that the small one missed, all twelve were right.

No program failed for want of a command. They failed by a cut that kept cloth inside a thing, by a place that was measured wrongly, and by drawing by hand what a command does. So the next gain is in the cutter and in looking at the result, not in more commands. Two wishes of a layered file and one of turned words were ready calls put together; that part is still template.
