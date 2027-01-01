# ADR draft — Ask may do one wish twice and keep the better result

Decided by the lane that built it, 31 December 2026, on the owner's word: find what can tell a right result from a nearly right one, and build "try twice" only if it picks the better one at least 8 times in 10.
It adds to [a wish in one go](draft-pyonego.md).

**Why.** Opus writes a right program for 7 of 12 hard wishes, and not for the same 7 each time. Over four rounds the better of any two tries was right for 9.2 of 12 on average. That is worth something only if something can say which one it is.

**What may now happen.**
- `goTwice` (`desktop/scripts/pydesk/twoTries.ts`) takes what `goInOneGo` takes. Two programs are written, run and checked side by side, each in its own folder. On a Mac with less than 32 GB they go one after the other.
- Then the model that writes looks at both results next to each other, against the wish, in both orders. It is shown both whole, what code counts of each (files, layers, sizes, free room, what is cut off), and up to six places where the two differ most, enlarged beside the same place of the given photo.
  `desktop/python/two_results.py` makes these views in a desk of its own, in which no program of a model runs.
- Where both looks agree, that one is kept. Where they do not, the one with fewer faults in both looks; where that tells nothing, the one that nothing was found against.
- The other result stays beside it for a person to see. The person is told which was kept and why, and how much longer two took than one.
- A try that breaks off, or asks a question, leaves the other one, and then nothing is compared. The cut-outs that both want are made once.

**What still may not happen.** It is never on by itself. No model below the one that leads picks: see the numbers.

**What was measured.** All pairs of judged results for one wish with different verdicts, from 12 hard wishes on the app's sample photos. Four wishes were drawn by lot before anything was looked at and held apart. The way was tuned on the other eight, written down with a print of its files, and run on the four once.

| Who picks | Held apart, all 43 | Two tries of Opus, 12 | Two of Sonnet, 31 | One look |
|---|---|---|---|---|
| Opus, two looks | 35 (8.1 of 10) | 12 | 23 | 8 s |
| Sonnet, two looks | 32 (7.4) | 12 | 20 | 19 s, on a busy Mac |
| Haiku, one look | 28 (6.5) | 9 | 19 | 20 s, on a busy Mac |
| Code alone | 23.5 (5.5) | 6.5 | 17 | – |

By kind, Opus took the right one over the wrong one in 13 of 13, over the nearly right one in 13 of 17, and the nearly right one over the wrong one in 9 of 13. On the eight wishes it was tuned on it was right for all 25 pairs of Opus.

**What it costs.** Nothing on a Claude plan. Two wishes were done live, one try after the other on a busy Mac. A printed page at 300 dpi with a layered file: the tries took 180 and 171 s, and the choice 18 s. A repaired photo in a frame: 165 and 261 s, and 8 s. Side by side that is 23 and 56 s more than one try: the choice, and the wait for the slower one.
One try held up to 10 GB with the app's own tools, so two at once may need about 17 GB. That was reckoned, not run.

**What the numbers do not say.** 35 of 43 is far from luck, but that it is above 8 in 10 for pairs of every kind is no more than even. For two tries of Opus, which is what is built, it was right in all 37 pairs, 12 of them held apart, but those 12 come from only four wishes. The judges were models, too. One more pair was left out, because its verdict was seen before the way was fixed.

**What it does not see.** Where each result has one small fault of another kind, it weighs them otherwise than the judges did: one common ground against a cast left on it, words beside a thing against a margin that is too narrow, a jagged rim against a damaged buckle. The judges called most of these unsure themselves.

**What was decided on the way.**
- Our own checks do not tell the better one: alone or together they tell no difference in most pairs. They stay facts for the look.
- The enlarged places matter: with the whole pictures alone Opus missed 2 of 25 pairs of the tuning wishes, and Sonnet 5.
