# ADR 0200 — Prepared results that could be freed are reported, not freed

Status: draft (pn2-storage-reclaim lane). The report is decided by the lane under delegated product decisions.
**The delete step described at the end is not built and needs the owner's word**: it deletes stored data.

## Context

Prepared results (method candidates) live in the `methodCandidates` store of the Jobs database, under one 4 GiB
limit shared by every Look job. Rows leave that store only when a result is withdrawn. Job garbage collection skips
Look jobs, and deleting a project does not touch its Look jobs' prepared results. A Look job holds a bounded number
of photos, so a large catalogue is several jobs and a run usually pauses on "storage full" because of bytes held by
other jobs. Nothing tells the person which of those bytes still matter.

## Decision

`src/lib/automation/project/jobs/projectMethodStorageReclaim.ts` adds a read-only report.
`classifyProjectMethodStorage` is pure; `projectMethodStorageReclaimReport` gathers its input through the public
readers (`database.list()`, `database.listItems(jobId)`, the strict Library project loader). It opens no read-write
transaction and calls no mutating method. No screen, flag or command uses it yet.

Each prepared result is counted once, from its item's `methodResult.storageBytes`, under the first reason that
applies:

| Reason | When | What freeing it costs the person |
| --- | --- | --- |
| `project-deleted` | No live project has the job's project id and `projectCreatedAt` (a recreated project does not count) | Nothing: the results can no longer be kept |
| `job-ended` | The job is cancelled or failed | A new run prepares those photos again |
| `kept` | The item's Keep is committed (`kept`) | After Undo, the photo is prepared again before it can be kept |
| `superseded` | A newer, finished Look job in the same project holds a ready result for the same photo at the same source head | Nothing: only the older copy goes |

Never reported as reclaimable, whatever else is true:

- any result of a job that is queued, running, paused or interrupted, or that a worker holds a lease on — including
  when its project was deleted mid-run;
- any result whose Keep is `intent`, `undo-intent` or `uncertain`: settling those still reads the prepared result;
- the newest ready-but-not-kept result for a photo. Only a result that is itself staying can supersede another, so
  freeing every listed row always leaves one prepared result per photo and head. An ended or running job never
  supersedes; a result with no known source head is never superseded.

The report returns `totalBytes`, `keepBytes` (split into active job, Keep in flight, ready), the reclaimable rows
`{ reason, jobId, projectId, ordinals, bytes, consequence }`, bytes per reason, and counts of unreadable job and
item records. `sum(reclaimable) + keepBytes === totalBytes`.

## What the report cannot see

Through the public readers it sees item receipts, not the candidate store itself. It cannot see: candidate rows no
item points to; the per-job `markset:<jobId>` rows (not counted in the store total either); prepared results of
jobs or items whose records fail to decode; or whether the stored total row agrees with the sum of receipts. One
read-only hook on the storage module — list candidate keys with their job id, plus the stored total — would close
all four. It is not added here.

## Not built: the delete step (owner's word)

If approved, freeing would be one new method on the method-storage module, run per job in one `readwrite`
transaction over the jobs, job-items and `methodCandidates` stores (the same three the withdrawal paths use):

1. Re-read the job and its items inside the transaction and classify again there; refuse a job with a lease or a
   non-terminal status, and any item whose Keep is `intent`, `undo-intent` or `uncertain`. The report's separate
   reads are never the authority for a delete. `project-deleted` must be re-proved against the Library's project
   identity record at that moment, not from a project list that skips unreadable rows.
2. For each confirmed item: delete its `methodCandidates` row by `methodResult.candidateId`.
3. Subtract the freed bytes from the store total row (`method-candidate-storage-total-v1`) and from the job's
   `batchSummary.candidateStorageBytes`, in the same transaction, exactly as withdrawal does.
4. Update the item. For `project-deleted`, `job-ended` and `superseded`, the item loses `methodResult` the way a
   withdrawn result does. For `kept`, the Keep journal and its publication receipt must stay so Undo still works;
   the item needs a recorded "result freed" state so Undo returns the photo to "prepare again" rather than to a
   ready result whose pixels are gone. That is a persisted-format addition and needs its own decision.
5. Publish the `look-results-changed` notice after commit.

Open questions for the owner: whether `kept` results are freed at all or only on request; whether
`project-deleted` results are freed automatically when a project is deleted; and whether a storage-full pause
offers the action or only shows the numbers.

Answered by the owner on 2026-12-22, for `project-deleted` results only: a permanent project delete frees them with the project's runs (`2044-draft-adr-erase-works-from-a-list-of-every-local-store-and-a.md`).
