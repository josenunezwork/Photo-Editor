# ADR draft — A wish by a Python program may climb a ladder of models: the small one begins, and a larger one goes on where that is not enough

Decided by the owner, 31 December 2026, as an option to be measured. What counts as a reason to go up, what the next model is given and what is written down were decided by the lane that built it.
It adds to [wishes by one Python program](draft-pyonego.md). Nothing changes for a person who does not name it.

**Why.** Opus on a plan makes the fewest wrong results and takes the longest. Most wishes are small, and a small model does many of them for a fraction of a cent. Nobody knows yet how often it does, and how many
of its wrong results would go out as done. So the ladder comes with the numbers that would tell.

**What may now happen.**
- `npm run ask -- python … --ladder`: an easy wish begins with Haiku, a hard one with Opus. `--start haiku`, `--start sonnet` or `--start opus` names the first model by hand, and is a ladder from there on.
- **Each model has one way.** Haiku is asked with the person's API key, or at a relay on this computer; Sonnet and Opus over the person's Claude plan. `--with` is refused beside it.
- **Easy or hard** is told by `src/lib/automation/askDesk/hardOrEasy.ts`: Haiku is asked one short question about every wish, while the tools of the desk are still being opened. Only the one word “easy” counts as easy; any other
  answer, or none, means hard. Words decide only where nobody can be asked: a wish of more than 19 words is hard, and one that names nothing but light, tint, turn or format is easy. The app does not use it.
- **From Haiku goes up** to Sonnet, in the owner's words, what crashes, is doubted or fails a check: a program that stops again after it was mended once, no program, a fault found by code, a tool that is not sure of its own work, and any
  doubt of the look. **From Sonnet goes up** to Opus only what is more than a light doubt: a crash, no program, a fault found by code, or something for which the look would send the result back. A light doubt (the look had to search for it,
  it saw only that something changed that nobody asked for, or a tool is not sure) is told and ends there, so that a harmless doubt does not make the ladder a slower Opus. Never down, and never twice to one. Haiku and Sonnet redo nothing:
  that is what the next model is for. Opus redoes its own work as it did before.
- **A question goes to the person**, once, and to no other model. The run ends there.
- **The next model is given** the wish and the photos as ever, and the best result from below and the last try: of each the program, the picture it made, small, and each thing that was wrong with its place. So a step that made nothing takes
  nothing from the one after it. It may keep, change or drop all of it, and is told that whoever looked can be mistaken. What the slow tools gave is kept for all steps together.
- **Handed over is the best result of all steps, not the last.** The order stands in `desktop/scripts/pydesk/worseResult.ts`, with its reason, and is the one in which a person would send results back. Worst is one where nothing is there:
  an empty picture, or the photo as it was. Then comes what code is certain of, weighed by how much of the thing is gone or wrong, where the check counts that and it is a tenth or more. Then the number of faults that one sees at a normal look: each doubt for which
  the look would send it back, and each other fault of code, such as a small hole or another size; a result that nobody saw counts as one. Light doubts do not count. Of two that are equal the later one stands. `ladder.json` says whose result it is, and the person is told what
  came of the steps after it.
- **`--looker haiku` or `--looker sonnet`** names who looks at the results of every step; Sonnet, where nobody says. The look is a question of its own. It is given neither the note of the program nor any other word its
  writer said about the result.
- **`ladder.json`** lies beside the folders of the steps: for each step the model, seconds, answers, cents, what the plan's answers would have cost by key, crashes, how it ended, its files, what it asked, and why it went up.
- `desktop/scripts/pydesk/ladderTrial.ts` runs a list of wishes in one way or several, and makes one table of them with the judges' verdicts.

**What still may not happen.**
- No model takes the place of another whose way is gone. The run ends there, hands over what was made as a result in doubt, and says which model could not be asked and why.
- All steps together cost no more than was said before the one yes: there is one purse.
- Nothing is sent before that yes, the question about easy or hard included.
- Nothing is called done that nobody could look at. That nobody could is no reason to go up: the next result would not be seen either.
- What a step made is not lost when a later one makes nothing, makes something worse, breaks off, or is still at work when the 20 minutes of the run are over. The person gets it, with what speaks against it, and the step that was cut off stands
  in the record with its seconds. Only the person's own Stop ends all.

**What was measured, and what it is worth.**
- **Easy or hard**, on saved wishes, each asked twice. The rule the app had (`hardKind`) calls 4 of 12 hard wishes hard, the question 11. The twelfth it takes for easy each time; its length would have told.
  Of 84 mostly small wishes, "hard" was taken to be what Haiku had got wrong in the old way of the app, for no larger model was ever tried on them. By that, 22 are hard: 8 of them begin too low (18 with `hardKind`). Of the
  other 62, 26 and 30 begin too high (7 with `hardKind`). A question takes 0.4 seconds and costs 0.004 cents. Several of the 22 failed by a fault of a tool, which no rule about wishes can foresee.
- **Six easy wishes for real**, on sample photos, with Sonnet as the looker. They ran before a second reader's findings were mended, show that the ladder runs, and prove nothing about quality. No program stopped. Haiku's result stood four times; two went up to Sonnet, both rightly
  (a shadow that did not touch the thing, a shadow that was gone), and none to Opus. All six were usable at the end, by one pair of eyes that knew who had made them; two of the four by Haiku only nearly right (a light ground driven to its
  limit, bands one level high in added ground). Together 0.9 cents at the relay. 60 to 834 seconds each, on a computer that was overloaded: no measure of speed.
- **Two more for real after the mends**, one of each way: one of the six wishes went from Haiku by Sonnet to Opus in 140 seconds and came out right; one began on Sonnet and ended there in 38 seconds, right.

**Known and left open.**
- Whether the ladder is better than a start on Sonnet. That is for the measure it was built for.
- A look counts what strikes one first even where it calls it small. That was measured for Haiku as the looker, not for Sonnet. It was left as it is: in the one real case the small doubt was right, for the shadow lay beneath
  the mug without touching its foot. To count such doubts for Haiku alone would have let that picture out as done.
- A tool that is not sure of its own work sends a result of Haiku up although nobody knows whether it shows. The table counts each reason, so that this can be seen.
- Between two results that are equally bad by our checks nobody looks; the later one is taken. `goTwice` (`twoTries.ts`, on a branch of its own) has a look that lays two results side by side. It does not serve here as it is: it makes both tries
  itself, keeps its chooser to itself, and asks Opus twice more. It was measured on pairs of one model, not on a small one's beside a large one's.
- A step that had a result and was cut off while it was still being checked or redone hands that result to nobody; it lies in the step's folder. The runner of one wish (`oneGo.ts`) does so,
  without the ladder too, and it is not mended here.
- The order of results was written down by reason and tested on pairs that were made up. No judge has held it against real ones.
- What the plan's answers would have cost by key is the count of the `claude` command itself. It is higher than the same question by key, for that command sends more along.
- With the ladder, `--show` does not find what a program left in memory: each step has a folder of its own.
