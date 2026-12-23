# ADR 2035 — `method run` retries a lost photo once and continues with the same command

- Status: accepted (decided by the lane under the owner's standing delegation, 2026-12-22)
- Extends: ADR 0327, which left `method run` out

## Context

A photo whose worker died was held as an internal error, and a worker that died while the shared marks were being learned
ended the run. A second run was refused without `--resume`, and `--resume` refused the whole folder when one output or
original had changed.

## Decision

1. A photo that loses its worker (crash, out of memory, no answer for 15 minutes) gets one fresh worker, then is held with
   the failure `worker-lost`. The next run tries it again. Five different photos in a row that end so stop the run. The
   rules are `WorkerLosses` from the batch commands; the processes a dead worker started are ended by its mark.
   This applies to every user of the forked Method workers, so also to `catalogue:release`.
   A photo lost while the shared marks are learned is left out of them. `run.json` then names it in `unscanned`, so the next
   run learns them again instead of keeping results made without it. `catalogue:release` cannot remake photos in the same
   folder, so there the Method pass ends before it writes anything, and a rerun starts it again.
2. The same command continues a run. `run.json` stays the record of the settings and `rows.ndjson` the journal; no second
   record was added. A row is kept only if its original, its paths, its
   supplied matte (`matteSha256`) and its output hashes still match. With `--witness-sources` the marks are always learned
   again, because those photos have no rows.
3. A changed Look, option or model setting stops the run and names the change. `--resume` now means "use the new
   settings", and since every photo depends on all of them, every photo is made again. `--fresh` does so without a change.
4. The learned marks and captions are part of the settings. When only they changed, because a photo was added, removed or
   changed, the run goes on and makes every photo again, and says so.
5. Nothing is deleted. A different earlier output, one that no longer belongs to the result, and reports about replaced
   files move to `.replaced-outputs` inside `--out`, where a later copy never overwrites an earlier one.
6. The lock lives in `--out` while a run is active and its folder is removed afterwards, so a finished run has the same
   files as before.
7. `verdict` is `held` for every `needs-check` row, also when a draft was made: a check the Look requires did not pass.
   `look` is a written photo the exception report lists as an advisory.

`runMethodFiles({ resume: true })`, used by `catalogue:release` and the evaluation tools, keeps its strict refusals.

## What does not change

Output pixels, exit codes, existing fields, what is sent anywhere, spending and consent. `methodWorker.ts` is untouched.

## Not covered

Role methods run in one process with their own `--resume`. A shared SAM 3.1 or object-model process that dies is handled
as before: the photo is held as model-unavailable and tried again on the next run.
