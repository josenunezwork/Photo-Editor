# ADR 2064 — Draft ADR — A batch run says whether it lives, and one Ctrl+C stops it cleanly

Date: 2026-12-23

Status: Draft

Decided by: lane batch.status, under the owner's delegation of product decisions. Amends ADR 2045 and, for how `method run` ends
after a stop, ADR 2058.

## Context

`run:read` said "did not finish (still running, or killed)" for a live run and, word for word, for one that was killed. Three of
the five commands that write `run-v1` give their answers only when every photo is judged, so the record showed 0 of 40 until the
end. Ctrl+C killed the command: the record stayed at `running` and the lock file stayed behind. The closing count called held
photos ones to review, and told the person to run the same command again after a failure that repeating cannot help.

## Decision

- **Alive is a question about a process, not a word in a file.** `run:read` asks who holds the output folder (`whoHolds` in
  `scripts/catalogue/batchJournal.ts`, the same test the lock uses, which also notices a process number that another program got).
  It answers running, finished, stopped by you, died, or did not finish with the reason. `--json` and `--wait` give a program the
  same answer.
- **How far a run is lives beside the record, not in it.** `run-v1/now.json` is written at most once a second, from the place each
  command learns that a photo is done. It is no part of the `run-v1` contract. It is removed when a run finishes, and stays when
  one does not, so that a killed run can still be said to have died after 15 of 40. A run opens it as soon as it has the folder, or
  the file of the run before would answer for it: `method run` searches every photo for shared marks before it opens the record. A
  run that is refused puts the earlier file back.
- **A count says only what the run knows.** Photos finished by an earlier run that this one has not come to are neither done nor
  left: they are counted as done by an earlier run and not checked. A command that takes the folder and writes no `now.json`, such as
  `catalogue:release`, is running, with no count.
- **One stop for the five commands** (`scripts/run/live.ts`). The first Ctrl+C or SIGTERM starts no new photo, finishes those in
  hand, ends the record as `stopped` and gives back the lock. A second one ends the process at once. It takes the place of the stop
  that ADR 2058 gave `method run` alone, and keeps its promise that the photos in hand are finished. `npm` passes a terminal's
  Ctrl+C on, so two signals less than half a second apart are one press.
- **A command that was asked to stop ends by the same signal**, as it did before it had a clean stop, and also when its last photos
  were in hand and the run finished. A shell loop over folders goes on after any exit code, so with a code one Ctrl+C would have
  stopped one folder and left the others running.
- **A photo that Ctrl+C may have damaged is never kept.** Photo workers have process groups of their own, so a terminal's Ctrl+C
  does not reach them and what they finish is as good as before. The model that `marketplace:batch --sam` starts does get it. It may
  end, or answer without what it would have found, and such an answer looks like any other one. Those photos are left for the next
  run, and so is a photo of a journal command that fails after the stop.
- **After a stop with `--fresh` the run says which command makes the rest, because only it knows.** `method run` empties its journal
  when its search for shared marks is done. Before that, the folder still holds the earlier run, and without the option it would be
  called finished with no photo made again; from then on, the option would throw away what this run has made. The journal commands
  replace one row at a time, so while a folder holds earlier photos only the same command makes them all again. `run:read` repeats the
  sentence, also for a run that died.
- **The closing count keeps held photos apart** from those to look at, says how many photos are left after a stop, and offers a
  repeat only for failures that a repeat can help. `thisRun` in the JSON of `method run` gains `held` and `alreadyDoneHeld`;
  `needReview` and `alreadyDoneNeedReview` no longer count held photos. The other commands that save a count do not tell the two
  apart yet, and their `thisRun` has no `held`.

## Consequences

- A caller sees a signal, not a code, after a stop, with `--exit-codes run-v1` too. The contract already says that a signal means the
  same as 1.
- A SIGTERM waits for the photos in hand, normally seconds. SIGKILL still ends everything at once.
- `catalogue:release`, `catalogue:prepare` and `role-program` do not use the stop yet, and still count held photos as ones to review.
