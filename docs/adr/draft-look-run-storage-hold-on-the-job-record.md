# ADR draft — A Look run's storage pause is recorded on the job record

- Status: Draft
- Date: 2026-12-05

## Context

A Look run that finds no room for its prepared results pauses itself, so the refused photo and every
later one stay pending for Resume. The only trace of why was the text of a warning event. A screen
that wants to say "paused: no room for prepared results" had to match on that text, and the path
that runs without a Worker did not pause at all: it skipped the photo and then prepared, was
refused on, and skipped every photo after it.

## Decision

- The job record gains one optional key, `methodHold`:
  `{ kind: 'storage-full', ordinal, heldByOtherJobs, neededBytes, at }`. The two byte counts are
  null when the device itself refused the write and gave no figures.
- It is valid only on a Look job that is `paused` or `interrupted`. A malformed hold, or a hold on
  any other job kind or status, makes the record undecodable, as a malformed `methodMarkLearning`
  does.
- `recordProjectMethodHold` writes it after the pause. The lease is already released, so the fence
  it takes is not checked as a live lease: it names the attempt that paused. The note applies only
  while the job is still paused, has no control request, is still waiting at that photo, and has
  not been claimed again since that attempt. A pause the person makes after a Resume is therefore
  never relabelled as a storage pause. Resume and Cancel drop the key.
- The no-Worker path pauses under the same condition as the worker path: other runs hold results,
  and this run's results plus the refused one fit the limit. Otherwise the photo is skipped, as
  before. When the device itself refuses the write (no figures to compare), the path always pauses,
  as the worker path does: whether Resume can help is not known, so each cycle needs a person to
  make room and press Resume. The claimed photo is returned to pending first with `releaseItem`, which reverses only a
  claim that nothing has been recorded on.
- No IndexedDB version change and no migration. Records without the key read byte for byte as before.

## Consequences

- An older build of the app rejects job records with keys it does not know. If a person opens an
  older build (a stale cached copy, or a rollback) while a Look job is paused with a hold, that
  build reports the job as unreadable and cannot act on it: Resume and Cancel there return
  "corrupt", and submitting a run with the same dedupe key throws. Nothing in the older build
  rewrites or deletes the row. Only a current build can clear the key (Resume or Cancel), so a
  rollback past this change must resume or cancel held jobs in the current build first.
- The pause and the note are two writes. If the tab closes between them the job is paused with no
  hold: Resume works, and only the stated reason is missing.
