# ADR draft — A wish by a Python program may climb a ladder of models: the small one begins, and a larger one goes on where that is not enough

Decided by the owner, 31 December 2026, as an option to be measured. What counts as a reason to go up, what the next model is given and what is written down were decided by the lane that built it.
It adds to [wishes by one Python program](draft-pyonego.md). Nothing changes for a person who does not name it.

**Why.** Opus on a plan makes the fewest wrong results and takes the longest. Most wishes are small, and a small model does many of them for a fraction of a cent. Nobody knows yet how often it does, and how many
of its wrong results would go out as done. So the ladder comes with the numbers that would tell.

**What may now happen.**
- `npm run ask -- python … --ladder`: an easy wish begins with Haiku, a hard one with Opus. `--start haiku`, `--start sonnet` or `--start opus` names the first model by hand, and is a ladder from there on.
- **Each model has one way.** Haiku is asked with the person's API key, or at a relay on this computer; Sonnet and Opus over the person's Claude plan. `--with` is refused beside it.
- **Easy or hard** is told by `src/lib/automation/askDesk/hardOrEasy.ts`. Words settle a few plain small wishes and every wish of more than 19 words, in any language. About all others Haiku is asked one short
  question, while the tools of the desk are still being opened. No answer, or none that is clear, means hard. The app does not use it.
- **It goes up** when a program stops a second time after it was mended once, when code finds a fault, when a tool is not sure of its own work, when the look has a doubt, when the program asks the person something, and when
  no program comes. From Haiku to Sonnet to Opus, never down, and never twice to one. Haiku and Sonnet redo nothing: that is what the next model is for. Opus redoes its own work as it did before.
- **The next model is given** the wish and the photos as ever, the program of the one before, the picture it made, small, and each thing that was wrong with its place. It may keep, change or drop all of it, and is told that
  whoever looked can be mistaken. What the slow tools gave is kept for all steps together.
- **`--looker haiku` or `--looker sonnet`** names who looks at the results of every step; Sonnet, where nobody says. The look is a question of its own. It is given neither the note of the program nor any other word its
  writer said about the result.
- **`ladder.json`** lies beside the folders of the steps: for each step the model, seconds, answers, cents, what the plan's answers would have cost by key, crashes, how it ended, its files, and why it went up.
- `desktop/scripts/pydesk/ladderTrial.ts` runs a list of wishes in one way or several, and makes one table of them with the judges' verdicts.

**What still may not happen.**
- No model takes the place of another whose way is gone. The run ends there, hands over what was made as a result in doubt, and says which model could not be asked and why.
- All steps together cost no more than was said before the one yes: there is one purse.
- Nothing is sent before that yes, the question about easy or hard included.
- Nothing is called done that nobody could look at. That nobody could is no reason to go up: the next result would not be seen either.
- What a step made is not lost when a later one makes nothing. The person gets it, with what speaks against it.

**What was measured, and what it is worth.**
- **Easy or hard**, on saved wishes, each asked twice. The rule the app had (`hardKind`) calls 4 of 12 hard wishes hard. Words and question together call 12 of 12 hard, but all 12 by their length; the question alone 11 of 12.
  Of 84 mostly small wishes, "hard" was taken to be what Haiku had got wrong in the old way of the app, for no larger model was ever tried on them. By that, 22 are hard: 8 of them begin too low (18 with `hardKind`). Of the
  other 62, 27 and 31 begin too high (7 with `hardKind`). A question takes 0.4 seconds and costs 0.004 cents. Several of the 22 failed by a fault of a tool, which no rule about wishes can foresee.
- **Six easy wishes for real**, on sample photos, with Sonnet as the looker. They show that the ladder runs, and prove nothing about quality. No program stopped. Haiku's result stood four times; two went up to Sonnet, both rightly
  (a shadow that did not touch the thing, a shadow that was gone), and none to Opus. All six were usable at the end, by one pair of eyes that knew who had made them; two of the four by Haiku only nearly right (a light ground driven to its
  limit, bands one level high in added ground). Together 0.9 cents at the relay. 60 to 834 seconds each, on a computer that was overloaded: no measure of speed.

**Known and left open.**
- Whether the ladder is better than a start on Sonnet. That is for the measure it was built for.
- A look counts what strikes one first even where it calls it small. That was measured for Haiku as the looker, not for Sonnet. It was left as it is: in the one real case the small doubt was right, for the shadow lay beneath
  the mug without touching its foot. To count such doubts for Haiku alone would have let that picture out as done.
- A tool that is not sure of its own work sends a result up although nobody knows whether it shows. The table counts each reason, so that this can be seen.
- What the plan's answers would have cost by key is the count of the `claude` command itself. It is higher than the same question by key, for that command sends more along.
- With the ladder, `--show` does not find what a program left in memory: each step has a folder of its own.
