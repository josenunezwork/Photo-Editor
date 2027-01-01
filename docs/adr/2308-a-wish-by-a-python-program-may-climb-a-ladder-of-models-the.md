# ADR 2308 — A wish by a Python program may climb a ladder of models: the small one begins, and a larger one goes on where that is not enough

Decided by the owner, 31 December 2026, as an option to be measured. What counts as a reason to go up, what the next model is given and what is written down were decided by the lane that built it.
It adds to [wishes by one Python program](2310-from-the-command-line-a-model-may-do-a-wish-by-one-python.md). Nothing changes for a person who does not name it.

**Why.** Opus on a plan makes the fewest wrong results and takes the longest. Most wishes are small, and a small model does many of them for a fraction of a cent. Nobody knows yet how often it does, and how many
of its wrong results would go out as done. So the ladder comes with the numbers that would tell.

**What may now happen.**
- `npm run ask -- python … --ladder`: an easy wish begins with Haiku, a hard one with Opus. `--start haiku`, `--start sonnet` or `--start opus` names the first model by hand, and is a ladder from there on.
- **Each model has one way.** Haiku is asked with the person's API key, or at a relay on this computer; Sonnet and Opus over the person's Claude plan. `--with` is refused beside it.
  Where the sign-in of the `claude` command is not known to be a plan, the ladder does not begin: nobody is asked, Haiku included, and the person is told why.
- **Easy or hard** is told by `src/lib/automation/askDesk/hardOrEasy.ts`: Haiku is asked one short question about every wish, while the tools of the desk are still being opened. Only the one word “easy” counts as easy; any other
  answer, or none, means hard. Words decide only where nobody can be asked: a wish of more than 19 words is hard, and one that names nothing but light, tint, turn or format is easy. The app does not use it.
- **From Haiku goes up** to Sonnet, in the owner's words, what crashes, is doubted or fails a check: a program that still stops after two questions for a mend, no program, a fault found by code, a tool that is not sure of its own work, and any
  doubt of the look. **From Sonnet goes up** to Opus only what is more than a light doubt: a crash, no program, a fault found by code, or something for which the look would send the result back. A light doubt (the look had to search for it,
  it saw only that something changed that nobody asked for, or a tool is not sure) is told and ends there, so that a harmless doubt does not make the ladder a slower Opus. Never down, and never twice to one. Haiku and Sonnet redo nothing:
  that is what the next model is for. Opus redoes its own work as it did before.
- **A question goes to the person**, once, and to no other model. The run ends there.
- **The next model is given** the wish and the photos as ever, and the best result from below and the last try: of each the program, the picture it made, small, and each thing that was wrong with its place. So a step that made nothing takes
  nothing from the one after it. It may keep, change or drop all of it, and is told that whoever looked can be mistaken. What the slow tools gave is kept for all steps together.
- **Handed over is the best result of all steps, not the last.** Code decides only what it is sure of: a result with nothing in it, or the photo as it was, never stands while there is another. A result that nothing speaks against
  stands. Where all that are left are doubted, a look takes the better one: it is shown the wish, the photos, both results whole, and the places where they differ most, enlarged beside the photo. It is asked twice, each result
  first once, and the largest model that gave an answer in this run is asked. Where the two answers do not agree, the one with fewer faults in both stands; where that tells nothing, or nobody can answer, the later result stands, and the person is told so.
  There are at most two such comparisons, from the last step down, and none where the last step ended well. `ladder.json` says whose result it is and how it was chosen: as the only one, because it passed, by code, by a look, or as the later.
- **`--looker haiku` or `--looker sonnet`** names who looks at the results of every step; Sonnet, where nobody says. The look is a question of its own. It is given neither the note of the program nor any other word its
  writer said about the result.
- **`ladder.json`** lies beside the folders of the steps: for each step the model, seconds, answers, cents, what the plan's answers would have cost by key, crashes, how it ended, its files, what it asked, and why it went up.
- `desktop/scripts/pydesk/ladderTrial.ts` runs a list of wishes in one way or several, and makes one table of them with the judges' verdicts.

**What still may not happen.**
- No model takes the place of another whose way is gone. The run ends there, hands over what was made as a result in doubt, and says which model could not be asked and why.
- All steps together, and the looks that compare, cost no more than was said before the one yes: there is one purse. A comparison needs two results, so Sonnet or Opus answers it, over the plan.
- Nothing is sent before that yes, the question about easy or hard included.
- Nothing is called done that nobody could look at. That nobody could is no reason to go up: the next result would not be seen either.
- What a step made is not lost when a later one makes nothing, makes something worse, breaks off, or is still at work when the 20 minutes of the run are over. The person gets it, with what speaks against it, and the step that was cut off stands
  in the record with its seconds. So it is at the person's own Stop, and no larger model is asked after it.

**What was measured, and what it is worth.**
- **Easy or hard**, on saved wishes, each asked twice. The rule the app had (`hardKind`) calls 4 of 12 hard wishes hard, the question 11. The twelfth it takes for easy each time; its length would have told.
  Of 84 mostly small wishes, "hard" was taken to be what Haiku had got wrong in the old way of the app, for no larger model was ever tried on them. By that, 22 are hard: 8 of them begin too low (18 with `hardKind`). Of the
  other 62, 26 and 30 begin too high (7 with `hardKind`). A question takes 0.4 seconds and costs 0.004 cents. Several of the 22 failed by a fault of a tool, which no rule about wishes can foresee.
- **Six easy wishes for real**, on sample photos, with Sonnet as the looker. They ran before a second reader's findings were mended, show that the ladder runs, and prove nothing about quality. No program stopped. Haiku's result stood four times; two went up to Sonnet, both rightly
  (a shadow that did not touch the thing, a shadow that was gone), and none to Opus. All six were usable at the end, by one pair of eyes that knew who had made them; two of the four by Haiku only nearly right (a light ground driven to its
  limit, bands one level high in added ground). Together 0.9 cents at the relay. 60 to 834 seconds each, on a computer that was overloaded: no measure of speed.
- **Two more for real after the mends**, one of each way: one of the six wishes went from Haiku by Sonnet to Opus in 140 seconds and came out right; one began on Sonnet and ended there in 38 seconds, right.
- **The look at both, for real**, on five pairs whose better one was known to the one who made them, in three of them the earlier result and in two the later: Opus took it five times, Sonnet four. That shows that it works, and no rate. One comparison took
  5 to 11 seconds and no money; by key its two answers would have cost about 9 cents with Sonnet and 17 with Opus. A climb on which nothing ends well has at most two of them.

**Known and left open.**
- Whether the ladder is better than a start on Sonnet. That is for the measure it was built for.
- A look counts what strikes one first even where it calls it small. That was measured for Haiku as the looker, not for Sonnet. It was left as it is: in the one real case the small doubt was right, for the shadow lay beneath
  the mug without touching its foot. To count such doubts for Haiku alone would have let that picture out as done.
- A tool that is not sure of its own work sends a result of Haiku up although nobody knows whether it shows. The table counts each reason, so that this can be seen.
- The look at both is the one of [two tries of one wish](2316-ask-may-do-one-wish-twice-and-keep-the-better-result.md) (`betterResult.ts`): on 43 pairs held apart Opus took the better one 8.1 times in 10, Sonnet 7.4, and code alone 5.5, hardly more than a coin. Those were pairs of one model,
  not a small one's result beside a large one's. The look that the ladder had before had no such record and is gone.
- **What was tried and is gone:** an order by what code had counted and by the number of doubts. It let a cup with most of it gone win over one with a fifth gone, because the check of the thing says nothing any more from about half on.
- A step that had a result and was cut off while it was still being checked or redone hands that result to nobody; it lies in the step's folder. The runner of one wish (`oneGo.ts`) does so,
  without the ladder too, and it is not mended here.
- What the plan's answers would have cost by key is the count of the `claude` command itself. It is higher than the same question by key, for that command sends more along.
- With the ladder, `--show` does not find what a program left in memory: each step has a folder of its own.
