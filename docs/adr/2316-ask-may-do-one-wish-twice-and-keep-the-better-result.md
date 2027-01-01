# ADR 2316 — Ask may do one wish twice and keep the better result

Decided by the lane that built it, 31 December 2026, on the owner's word: find what can tell a right result from a nearly right one, and build "try twice", as an option with its extra time shown, only if it picks the better one at least 8 times in 10.
It adds to [a wish in one go](2310-from-the-command-line-a-model-may-do-a-wish-by-one-python.md).

**Why.** Opus writes a right program for 7 of 12 hard wishes, and not for the same 7 each time. Over four rounds one of any two tries was right for 9.2 of 12 on average. That is worth something only if something can say which one it is.

**What may now happen.**
- `goTwice` (`desktop/scripts/pydesk/twoTries.ts`) takes what `goInOneGo` takes. Two programs are written, run and checked, each in its own folder.
- They run at once only while this Mac has the memory free for both and a reserve beside them, and macOS tells of no pressure (`tryMemory.ts`). What is built in decides nothing. Else they run one after the other.
- Memory is read every 2 seconds while both run. Where pressure rises, the second is halted: its Pythons are ended at once, whatever their cell is at, as by a Stop, and it is done after the first, with the program it was given already. A second that has its result keeps it: only its program goes (`endPythons.ts`), and nothing more of it is mended. Where pressure is critical, one without a result is left out.
- Each try has the 20 minutes that one alone has, so both and the look take at most 45. The person reads that before the yes, and again when the second is put behind the first. What is done is handed over, whatever happens to the other, and at a Stop, too.
- Then the model that writes looks at both results next to each other, against the wish, in both orders (`betterResult.ts`). It is shown both whole, what code counts of each (files, layers, sizes, free room, what is cut off), and up to six places where the two differ most, enlarged beside the same place of the given photo.
  `desktop/python/two_results.py` makes these views in a desk of its own, in which no program of a model runs. Names of layers and files reach the look as somebody's words, not as facts.
- Where both looks agree, that one is kept. Where they do not, the one with fewer faults in both looks; where that tells nothing, the one that nothing was found against.
- The ladder of models asks the same look where two of its results are doubted, so there is one look at two results and one record of it.
- The other result stays beside it for a person to see. Before the yes the person reads that the plan is used about twice, and about how much longer it takes on this Mac as it is then; afterwards, which was kept and why, and what it took.

**What still may not happen.** It is never on by itself. No model below the one that leads picks, so there is none of it with a key: see the numbers.

**What was measured.** Pairs of judged results for one wish with different verdicts, from 12 hard wishes on the app's sample photos. Four wishes were drawn by lot before anything was looked at and held apart. The way was tuned on the other eight, written down with a print of its files, and run on the four once.

| Who picks | Held apart, all 43 | Of Opus, 12 | Of Sonnet, 31 | One look |
|---|---|---|---|---|
| Opus, two looks | 35 (8.1 of 10) | 12 | 23 | 8 s |
| Sonnet, two looks | 32 (7.4) | 12 | 20 | 19 s, on a busy Mac |
| Haiku, one look | 28 (6.5) | 9 | 19 | 20 s, on a busy Mac |
| Code alone | 23.5 (5.5) | 6.5 | 17 | – |

By kind, Opus took the right one over the wrong one in 13 of 13, over the nearly right one in 13 of 17, and the nearly right one over the wrong one in 9 of 13.

**What these numbers carry.** The bar is reached barely, and only as the bar was set.
- 35 of 43 is far from luck. That it is above 8 in 10 is no more than even.
- The verdict of one pair was seen before the way was fixed. That pair was left out, but one of its two results is the same picture as one among the 43. Without the pair that holds it there are 34 of 42, which is 8.1 too. With the left-out pair counted as missed there are 35 of 44, which is 7.95.
- The pairs set two ways of working against each other. Only 1 of the 12 of Opus is the same way run twice, and none is the command as it is now. So for two tries of this command it is promising, and has to be measured again: the last measure has an arm of its own for it.
- The judges were models, too, and the pairs come from four wishes.

**What it costs.** Nothing on a Claude plan, but about twice its use. Two wishes were done live on a busy Mac, one try after the other, in seconds:

| | First try | Second try | Choice | At once, more than one try (reckoned) |
|---|---|---|---|---|
| A printed page at 300 dpi with a layered file | 180 | 171 | 18 | 23 |
| The same page again | 219 | 166 | 28 | 55 |
| A repaired photo in a frame | 165 | 261 | 8 | 56 |

One try held up to 9 or 10 GB with the app's own tools, 7.4 GB of it in its Pythons: it is counted as 8, 6,000 MB for its program and the rest for the desk that measures its result. Two at once were reckoned, not run.

**What it does not see.** Where each result has one small fault of another kind, it weighs them otherwise than the judges did: one common ground against a cast left on it, words beside a thing against a margin that is too narrow, a jagged rim against a damaged buckle. The judges called most of these unsure themselves.

**What was decided on the way.**
- Our own checks do not tell the better one: alone or together they tell no difference in most pairs. They stay facts for the look.
- The enlarged places matter: with the whole pictures alone Opus missed 2 of 25 pairs of the tuning wishes, and Sonnet 5.
- The rule for memory has the names and the shape of the one that the app's desks are to have, so that there is one rule in the end.
