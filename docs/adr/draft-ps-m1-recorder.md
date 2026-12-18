# ADR draft — A look run writes its first rows into the project record, and a deleted project takes its record with it

## Status

Proposed by the ps-m1-recorder lane, 2026-12-17. The integrator numbers it. Guarded change: stored data (first rows
written to the project record of ADR 0294; removal with the project). Amends ADR 0294 in two places, listed below.

## Context

ADR 0294 added seven empty stores for a project's own record and said the first lane that writes rows also removes
them when the project is deleted. Nothing wrote them yet. Run details and the full-size pass need, per result, what
each measurement said and against which limit, and the record needs to know which results were kept and undone.

## Decision

1. **Evidence from what is already stored.** For every item of a look run with a stored draft
   (`methodResult.executionJson`) or a stored hold (`methodFailureJson`), the recorder writes one `draft` evidence row.
   When Keep's full-size pass prepares a result, it writes the `full-size` row. Rows are written once
   (`writeResultEvidence` adds and never replaces), so catching up twice writes nothing new.
2. **Measurements.** Each check of the receipt maps through `verifierFromLocalCheck`. The limit is the one the runner
   used: the look check's `maximum`, else its `tolerance`, else 0, with a parameter binding resolved from the run's
   parameters (unset ones take their declared default). When the limit cannot be resolved the number is `noted`, not
   a pass. A failure whose number sits inside the declared limit (the runner used a tighter one) keeps its `fail`
   with no number. The measurement's `revision` and `digest` are the look check's own `revision` and `digest` (the
   identity the local catalogue gives each check), not the look's method digest: they change when that check's code
   changes and not when an unrelated part of the look does.
3. **Guards only when carried.** `logo-residual` (corner residual, noted), `enlargement` (required scale against the
   look's limit) and `specks-dropped` (noted) are written only when the receipt carries their number. A guard that is
   absent was not measured and is left out; nothing writes a pass that was not measured. No `detects` list is filled.
4. **Basis.** The record's decoder requires a basis on every computed row (ADR 0294). The basis is built from the
   run's own facts: the target's source witness, the look's id and content digest, the run proof's invocation digest
   and catalogue digest, and the build's implementation digest at catch-up time. Set inputs and remembered choices are
   empty in this wave. The full-size row reuses its draft row's basis, so it is written only after the draft row.
5. **Kept and undone.** From each item's keep journal, `kept` adds `result-kept` once per operation, and `undone` adds
   `result-undone` (cause `undo`) once, after first adding the missing `result-kept` of the same operation. "Once" is
   read from the photo's own events. The kept event names the kept picture's digest only from a full-size row.
6. **A record write never blocks.** Every recorder function catches its own errors and returns. Keep's host calls the
   page's listener synchronously inside try/catch and does not wait for it; the listener starts the record work on a
   later task. The catch-up runs in slices of 50 photos and yields between them, and at most once per 1.5 seconds.
7. **Not yet written.** `run-started` and `run-ended` (nothing records who started a run or whether it finished
   hidden), and `photoLatest` rows (nothing reads them in this wave).
8. **Removal at the permanent delete, not the soft delete.** Moving a project to Recently Deleted only marks it and
   can be undone; the record is the only copy of its rows, so it stays. The permanent delete
   (`deleteProjectWithTileIntegrity`) removes every row of the project, keyed by `[projectId, projectCreatedAt]`, from
   `projectRecord`, `rememberedFixes`, `photoFeatures`, `photoLatest` and `resultEvidence`, and its `runBindings` by
   the `byProject` index, in one transaction. `recordMeta` holds the install id, which belongs to no project, and
   stays. A failed removal is retried once; a second failure queues the project key in local storage
   (`gimpshop.recordRemovalPending.v1`), and the next record handle retries it. Local erase already deletes the whole
   runs database and every `gimpshop.` local storage key.

## Ordering and timing of record writes

- Every write in `recorder.ts` waits its turn in one queue per record handle. "Once" for an event is a read followed
  by an append in a separate transaction, so writers that overlap would each add it.
- The page session keeps one queue too. A full-size result catches up only its own photo, never the whole run. The
  whole run is read only when the queue has been quiet for the minimum gap and the run is not live; the run's end
  refreshes the jobs list, which asks again.
- Keep hands its full-size measurement over before it decides. The session writes that row only once the photo's
  keep journal says kept, so a result Keep refused gets no full-size row. The page's full-size pass, which never
  keeps, records through the same queue (`recordMeasured`) without that wait.
- A result made before its photo was replaced or edited gets no draft row: the row would carry the photo's current
  epoch. Its kept and undone events still go in; they carry no epoch.
- If the record code cannot load at a permanent delete, the project goes on the pending list. Any later removal that
  works drains that list, as does the first record handle a page makes.

## Amendments to ADR 0294

- Its decision 1 says only `projectRecordDb.ts` reads and writes these stores. `deleteProjectRecord.ts` is now the one
  other file that opens them, and only to remove a deleted project's rows. `projectRecordDb.ts` still offers no
  delete, clear, remove or prune.
- The plan put removal at both the soft and the permanent delete. It is at the permanent delete only (decision 8).

## Consequences

- Rows hold digests, ids, numbers and tokens only: no pictures, thumbnails, file names or paths. They stay on the
  device and are never uploaded or sent to a model.
- A run caught up after an app update records the newer build's implementation digest in its basis.
- Results prepared by the keep worker itself (not through the review raster cache) do not yet reach the listener, so
  their full-size rows are not written; a later lane can carry the receipt back from the worker.
