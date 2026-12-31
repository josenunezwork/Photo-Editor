# ADR 2293 — Three of Ask’s workers may be larger, and one new worker has a limit of its own

Decided by the lead, 31 December 2026, on the owner's word of 22 December that a size limit may be raised when it stalls a wave of work.

**What changed** (`scripts/worker-closure-guard.ts`, packed sizes).

| Worker | Before | Now | Measured |
|---|---|---|---|
| `findThings.worker` | 18 kB | 20 kB | 18.80 kB |
| `cutOut.worker` | 53 kB | 56 kB | 54.54 kB |
| `knowCut.worker` | 98 kB | 101 kB | 98.80 kB |
| `compareGiven.worker` | none | 13 kB | 11.58 kB |

**Why.** The first three hold the mended cut-out of [ADR 2288](2288-a-cut-out-knows-hair-closed-gaps-and-clear-parts-and-code.md) and the mended steps of a line.
The fourth is new: it finds where a photo lies in a finished picture, and was a part of the worker that looks at results, which got smaller by it.

**What may now happen.** These workers may be as large as the table says. All load when Ask needs them, and none at start-up or install.

**What still may not happen.** No other limit moved: start-up, install and the worker of the batch tools keep theirs. A limit is raised by the measured need, with a dated
line beside it, and not to make room ahead of time.

**Where it is tight.** `selectionFill.worker` stands at 39.90 of 40 kB, so the next line there needs room first. `clearAway.worker` went from 49.97 to 36.41 of 50 kB, since it
now asks the fill's worker for what it had held twice.
