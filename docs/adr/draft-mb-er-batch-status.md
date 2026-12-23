# Draft ADR — A batch run says whether it lives, and one Ctrl+C stops it cleanly

Date: 2026-12-23

Status: Draft

Decided by: lane batch.status, under the owner's delegation of product decisions. Amends ADR 2045.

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
  one does not, so that a killed run can still be said to have died after 15 of 40.
- **One stop for the five commands** (`scripts/run/live.ts`). The first Ctrl+C or SIGTERM starts no new photo, ends the record as
  `stopped` and gives back the lock. A second one ends the process at once. `npm` passes a terminal's Ctrl+C on, so two signals
  less than half a second apart are one press.
- **A photo that Ctrl+C may have damaged is never kept.** The photo workers of the journal commands have process groups of their
  own, so their photos in hand are finished and kept. The workers of `method run`, and the model that `--sam` starts, get the
  terminal's Ctrl+C too. They may end, or answer without what a model would have found, and such an answer looks like any other
  one. Those photos are left for the next run, and so is any photo that fails after the stop.
- **The closing count keeps held photos apart** from those to look at, says how many photos are left after a stop, and offers a
  repeat only for failures that a repeat can help. `thisRun` in the JSON of `method run` gains `held` and `alreadyDoneHeld`;
  `needReview` and `alreadyDoneNeedReview` no longer count held photos.

## Consequences

- A command that is stopped ends with its own code for an error, or 1 with `--exit-codes run-v1`, no longer by the signal.
- A SIGTERM waits for the photos in hand, normally seconds. SIGKILL still ends everything at once.
- `catalogue:release`, `catalogue:prepare` and `role-program` do not use the stop yet, and still count held photos as ones to review.
