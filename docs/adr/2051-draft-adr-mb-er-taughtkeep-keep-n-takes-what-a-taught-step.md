# ADR 2051 — Draft ADR mb-er-taughtkeep: "Keep N" takes what a taught step changed once 20 of its results were looked at and none was turned down

Status: draft (lane mb-er-taughtkeep, 2026-12-22). Amends ADR 0294 and ADR 0298. Keep itself, ADR 0106's draft rule and
Undo are unchanged.

## What was wrong

A look can carry up to two taught steps (ADR 0172). "Keep N" was meant to take their results after 20 clean spot
checks. It never did:

- The project record stored no digest for a taught step, and a step without one is never taken, whatever the looks say.
- A step that only checks the photo, and a mask that removed nothing, counted as having changed the picture, so every
  photo of such a run had to be opened to be kept.
- A run planned 8 to 25 spot checks for all its results together, so most runs could not reach 20 for one step.

## Decision

1. **The record names the step.** Each result's row stores the content digest the run's saved look gives a step that
   changed its pixels. The device already checks those digests before it runs a step.
2. **Checks are not changes.** A verdict or a measurement, and a mask that removed nothing, are left out. A result only
   such steps touched is a plain computed result, and "Keep N" takes it like any other.
3. **Finished runs are read, not rewritten.** A row without digests is filled in, in memory, for the run being asked
   about, from that run's saved plan and each photo's receipt. No stored row, look or policy is changed, and there is no
   database version change. Older runs are not filled in, so their looks do not add up for a newer run. Where the plan or
   the receipt cannot say what a step did, the photo is still opened to be kept.
4. **Enough spot checks are planned.** The plan holds the first 20 results, in the run's fixed order, of each step that
   changed pixels, or all of them when there are fewer. Looks at an unchanged step still add up across runs. A run with no such
   step has the plan it had before.
5. **The run's sample stays honest.** The added checks are not `sampled`; their look carries `taught-step` in
   `shownReasons`. The sample's estimate for the whole run ignores them, and the page claims no bound while they are in
   the count.
6. **Twenty means twenty photos looked at, and none turned down.** Looks at a draft and at its full-size picture are
   one result. Only planned looks of at least two seconds count as clean. Turning a result down needs neither: any result
   the step changed that stands set aside, however quickly it was, closes the step's bulk Keep, in this run and in later
   runs of the same step. Put Back opens it again. The photo put back is then unseen: it takes a new look to count as
   clean. Set Aside in Full Review and its release now write the same record rows as the grid's; before, they wrote
   none. If any look or set-aside row cannot be read, or the rows of another run that holds a turned-down result, no
   step is released.
7. **The band says what would help.** Its number is how many of the run's planned spot checks are still to look through,
   in the plan's own order, until "Keep N" takes every waiting result. It is counted along the plan, because a planned
   check may show a photo no step changed and two steps may need different photos. The band gives no number, and says to
   open each, when the plan cannot release them all or when opening each is fewer photos. An earlier note in the copy
   file ruled out a count; counted this way it is true.

## Trade-offs

- "Keep N" can now take photos nobody opened that a taught step changed. Twenty clean looks do not prove the next photo
  is clean. Keep still measures each one at full size, refuses what fails, and can be undone.
- One result set aside closes the step's bulk Keep until it is put back or the step is changed, whatever the person's
  reason was. The other results are then opened one by one.
- Turn-downs reach only as far as the record does. One from a run made before step digests were recorded does not count
  in a later run, as its looks do not. Looks and turn-downs are read from the 16 runs they were last made in. A Set
  Aside made in Full Review before this change left no row: it keeps its own photo out of "Keep N" and does not close
  the step.
- A result remade at its own size by a taught step is still opened one by one.
- A large run with a taught step asks for 20 looks at photos the step changed. The run's own sample is walked first, so a
  step that changed a third of the photos takes about 40 looks in all, and so do two steps that changed different photos.

## Tests

`keepJoin.taughtStep.test.ts` runs the real on-device runner on drawn pictures, records its receipts and asks the real
record. `firstRowPolicy.test.ts` holds the plan. `spotCheckWait.test.ts` walks the plan look by look and holds the band's
number to the look that releases the results.
