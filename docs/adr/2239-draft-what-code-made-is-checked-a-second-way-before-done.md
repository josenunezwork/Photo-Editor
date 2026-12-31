# ADR 2239 — Draft: What code made is checked a second way before "Done"

Status: draft, lane codeperfect, 30 December 2026. Decided by the lane, for the item "what code can solve, the new Ask solves every time, or it says that it is not sure". Only in the new Ask, which is off by default.

**Why.** Pictures got a second look before "Done" (ADR 2204); names, lists, numbers and Photoshop files did not. A program that ran to its end was believed. What went wrong was called done: a list taken for one more photo, an exception left out, a font given as "undefined".

**What.**
1. **A second way** (`askLook/checked.ts`). A small model that did not write the program gets the wish, the whole lists (up to 16,000 letters), the words of all Photoshop files and what our own code measured in the result, and names faults. A larger model confirms each fault, because the small one alone was wrong about one time in five. It runs where it can help: a list was given, or the wish has a condition ("except", "only", "if") or is long. A short plain wish costs nothing more.
2. **One mend by the same model, then one try by the next model,** and only where a doubt about names, numbers or files stays, or two programs failed. In the app Claude Sonnet writes, and Claude Opus is the next. A doubt about how the answer is worded never goes that far. Two models that come to the same result settle the doubt.
3. **What stays open is told,** with the files it is about. When no check came, that is said, too.
4. Lists alone are checked like photos and lists together. Before, wishes without any picture got no second look in the app.
5. **Our own code says more:** a list that was named, moved or counted as a photo is a sign, and a program can take `files.photos`, the photos alone; a table given as the bare answer, which nobody would get as a file, goes back; of many results alike, each tells its own words, where the first used to speak for all.
6. **A slip never reaches the person:** `undefined`, `NaN` or `[object Object]` in an answer, a name, a file or a text layer goes back to the program, unless the given files say it themselves.
7. Before Send stands that the lists go out up to 16,000 letters, with the words of the Photoshop files, and that Claude Opus may write the last program.

**Proof.** Claude Haiku wrote, Claude Sonnet was the next model. The answers of the 60 fresh requests were fixed before; 20 of them have over 12 files, 20 have exceptions or lists. The old code ran them twice, the new one four times.

| | Right, before | Right, now | Wrong and called done, before | now | Median cost, before | now |
|---|---|---|---|---|---|---|
| 60 fresh requests | 59, 60 | 59, 59, 60, 59 | 1, 0 | 1, 1, 0, 1 | 0.059 cents | 0.063 cents |
| 100 hard ones, used to tune | 97 | 96, 93, 96 | 3 | 3, 5, 3 | | 0.10 cents |
| 31 for practice, used to tune | 26 of 30 | 31, 31, 29, 30, 31 | | | | 0.11 cents |
| 19 on real photos, 4 runs before, 5 now | 48 of 76 | 69 of 95 | 14 of 76 | 23 of 95 | 0.21 to 0.23 cents | 0.20 to 0.29 cents |

**The fresh requests meet the bar and show no gain:** the old code had them right, too. Nor do the hard ones. The gain is in the classes above, which the practice requests held, and it was tuned there. Points 6 and `files.photos` came from misses in the fresh and the hard requests, so the last fresh run is no untouched proof of them. With Claude Sonnet as the writer, as in the app, 58 of the 60 were right by the key; one of the two others gave the right amount with a German comma, which the key misread.

The next model was asked for 1 of 240 fresh requests, 6 of 300 hard ones and 12 of 95 on photos. That is 0.006, 0.024 and 0.11 cents a request in the mean.

**Not taken.** The check for every wish: it cost as much again for short wishes and found nothing there. The small model alone as the judge: too many false doubts.

**What stays weak.** What only eyes can tell is still wrong and called done in about one of five photo requests: a name on a scarf, a count of key rings. The next model in the app, Claude Opus through the person's own sign-in, was not measured: the runs used Claude Haiku as the writer and Claude Sonnet as the next.
