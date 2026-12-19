# ADR draft — A look run without workers makes its photos with the worker's own procedure and rules

Status: draft (lane mb-g1-driver, 2026-12-18). The owner approved the three changes to what such a run stores
(review drafts, no claimed photo, the retry and its label); the lane decided the rest under the owner's delegation
of architecture choices. The integrator numbers it.

## Context

A project look run makes its photos in a pool of workers when the browser has `Worker` and `OffscreenCanvas`, and
the host offers them. Every supported browser does, so every real run takes the worker path. Without them the
executor ran its own photo loop, with its own copy of every stored write. The copies had drifted: the loop claimed
each photo before making it, ignored the plan's review drafts, labelled a photo whose own code threw as unreadable,
never reported progress, and staged a photo replaced while it was being made.

## Decision

`runProjectMethodJob` has no photo loop. It picks a driver and calls the one runner
(`applyProjectMethodItems`), which stores every outcome through `projectMethodRunCommit.ts`:

- the worker pool, as before, when the host passes `browserWorker` and the browser can run it;
- otherwise the in-thread driver (`createInThreadProjectMethodDriver`, `projectMethodRunDriver.ts`), which runs
  the worker's per-photo procedure (`prepareProjectMethodPhoto`) one photo at a time on the calling thread.

A run without workers now stores what a worker run stores for the same photo:

- the plan's review drafts, not the full-size result;
- no claimed photo: a stop, a tab closing or a lost lease leaves every unsettled photo pending, so the run resumes
  instead of ending "uncertain";
- a photo whose code throws is tried once more and then held as needing a check with `internal-method-error`, with
  the saved retry note; three such photos in a row fail the run with the cause;
- a changed linked file is held as changed before it is decoded, an oversized snapshot as unreadable;
- a photo replaced while it was made is held as changed, not staged;
- progress is reported after each photo, and the photo being made is published for the tiles;
- a pause or cancel is noticed when the next write is refused, so the photo being made when it was asked for stays
  pending and is made again on Resume.

What still differs, by necessity or for now: the in-thread driver makes one photo at a time and starts the next only
after the last is stored; it has no time limit per photo (a thread cannot end its own work, so a hung photo hangs
the run); it keeps no pool progress; and it reads pixels, the subject and the cached matte through the host's own
ports (`readSource`, `subjectEvidence` or `browserSubjectEvidence`, `projectPhotoPrepReader`), as the old loop did.
The worker's file digest and pixel bound are applied to what `readSource` returns.

The worker path does not change: same messages, same procedure, same commit rules.

## Consequences

- The saved-Look digest does not move (`entries/declare/mb-g1-driver.json`, equivalent). Its identity tracks the
  worker path's output, which is unchanged; a host without workers now stores exactly that output. The parity test
  compares every item row and every stored candidate row, as IndexedDB holds it, between the two drivers. The digest
  tool's README now states this rule. Moving every saved Look to stale (no runs, no Resume, no Keep of unkept results,
  all photo prep redone) for a path no supported browser takes was judged not worth it.
- `projectMethodRunPath.parity.test.ts` runs every scenario through both drivers; its list of allowed differences
  is down to the pixel-reading port, which driver ran, and one timing-dependent retry note.
- A photo loop or a claimed-photo write cannot come back in a run file without failing
  `projectMethodRunPath.guard.test.ts`.
