# ADR draft — The project record says which photos went to the image engine, and what it cost

## Status

Proposed by the ps-m6-record lane, 2026-12-17. The integrator numbers it. Guarded change: it adds two row types to the
project record (ADR 0294, draft-ps-m1-recorder). No database version change, no new store or index, and
`decodeRecordEvent` is unchanged: the two types join its rule table by spread.

## Context

The record contract reserved two event names, `sent` and `spent`, for the milestone that sends a group of a project's
photos to the image engine. The Ask set that sent them is gone after a reload, so without a row nothing on this device
can say which photos went, to whom, and what was spent.

## Decision

1. **`sent`, one row per photo that left the device.** `actor: 'person'`, `refId` the photo, `jobId` the run.
   Payload: `approvalDigest` (the digest of the approval it was sent under), `sentTo` (the recipients string the
   person was shown, 1 to 200 characters), `whole` (true: the photo itself, made smaller; false: a small preview
   only) and `first` (the one sent before the rest).
2. **`spent`, one row per group run.** `actor: 'person'`, `refId: null`, `jobId` the run. Payload: `approvalDigest`,
   `settledMicros` (what the spend ledger reported as settled when the run ended; 0 is valid), `limitMicros` (at
   least 1), `photos` (1 to 5,000) and `ended` (`done` or `stopped`).
3. **Person only.** Both rows accept the `person` actor and no other: the record has no way to say that a run, a
   remembered choice or an import sent photos or spent money. A send happens only after the person approves it.
4. **Never blocks a send.** The writer is fire-and-forget: a refused or failed write is dropped and the send goes on.
   A write for another project is dropped.
5. **Local only.** The rows stay in this device's project record. They are never sent anywhere and never put into
   text for a model. They hold no request words, file names, paths, consent key or provider response; the recipients
   string is the only free text, and it is the one already shown to the person.
6. **One reader.** The board's line about an earlier group send reads the newest approval of the run: how many photos
   its `sent` rows name, when the last was written, and its `spent` row if there is one. No count that claims how good
   the engine's results are reads these rows.

## What an older build does

An older build does not know the two types: its decoder returns null for them, so its readers count each as
unreadable and skip it. It cannot write them. Nothing stored changes meaning.

## What still may not happen

A run, a schedule, Watch Folder or a remembered choice cannot write either row, and nothing here sends, spends or
reads a photo.
