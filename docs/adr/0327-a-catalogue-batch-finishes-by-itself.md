# ADR 0327 — a catalogue batch finishes by itself

- Status: accepted (decided by the lane under the owner's standing delegation, 2026-12-22)
- Scope: `catalogue:prepare` (listings and `--program`), and the shared `PersistentPhotoWorker`

## Context

A photo whose worker process died was reported failed and the run moved on, so a person had to notice and run the
command again. Running it again was refused unless `--resume` was added.

## Decision

1. A photo that loses its worker (crash, out of memory, timeout, dead browser) is sent to a fresh worker up to two
   more times. A photo error the worker reports itself is not retried: it would fail the same way.
2. A photo that loses every worker is set aside as failed. Five different photos in a row that do so, with no answer
   for any photo in between, stop the batch.
3. The same command continues the run in `--out`. `catalogue.json` (listings) and `batch-settings.json` (`--program`)
   record a hash of the settings; a different hash is refused without `--resume` or `--fresh`. Whether a photo is
   finished is still decided by its content hash, its render fingerprint and its output hashes, which are stricter than
   path, size and modified time.
   A `--program` set plan made while a photo was lost is used for that run only; the next run plans again.
4. `--fresh` prepares every photo again. It deletes nothing.
5. A failed photo makes the command exit 1, also under `--on-error report-and-continue`, which used to exit 0. Photos
   held for review still exit 0 there.

6. When a worker dies or is killed, its Chromium is ended too: Playwright starts it in its own process group, so it used
   to outlive the worker, and every retry would have left one more. Each worker's processes inherit a random mark in
   their environment, and only processes with that mark are signalled.

## What does not change

Output pixels, what is sent anywhere, spending and consent. Workers return bytes and only the coordinator writes files,
after a worker has answered, so a retry cannot leave a second or partial output.

## Not covered

`method run` and the Method stage of `catalogue:release` use their own workers (`methodWorker.ts`), which replace a dead
worker but do not retry the photo it was working on.
