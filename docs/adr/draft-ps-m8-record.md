# ADR draft — Each export is written to the project's record: which files went out, by name

## Status

Proposed by the ps-m8-record lane, 2026-12-17. The integrator numbers it. Guarded change: it adds rows to the
project record (ADR 0294, draft-ps-m1-recorder) and changes which photos "Export N Changed" counts. Decided under the
owner's delegation of product and architecture choices; one question is left open for the owner (below).

## Context

An export leaves two things on the device: a receipt with counts (`projectExportActivity.ts`) and, per photo, a short
hash of the photo's head (`projectDeliveryLedger.ts`). Neither says which files were written, and "changed since the
last export" counts a photo as changed whenever it was kept again, even when the file would come out the same. The
record contract reserved two event names for this: `exported` and `export-finished`.

## Decision

1. **Two rows.** `exported`, one per file handed off: the photo (`refId`), the receipt id, the file's name as
   written (subfolder included, at most 255 code units, no control characters), the SHA-256 and length of the bytes
   handed off, and a content key taken when the export started (`contentKey`, or null; see 5). `export-finished`,
   one per attempt: destination kind, outcome, and the account `inProject`, `asked`, `written`, `failed`,
   `notReached`, `leftOut`, `unhashed`. Both are written by `person` or `run` (an unattended run that writes kept
   files, owner decision 2; no such caller is added here), with `jobId` null.
2. **The account adds up or is not stored.** The decoder refuses an `export-finished` row unless
   `asked = written + failed + notReached` and `inProject = asked + leftOut` (and `unhashed ≤ written`).
3. **The digest is of what was handed off.** A tee wraps the export's own `resolveFile`, `download` and the writer's
   `write`. A file counts once `download` returned or `write` resolved true. Its hash starts then and is never awaited
   on the export's path; a failed hash drops that file's row and counts in `unhashed`. The export's calls, order,
   names, return values and errors are unchanged.
4. **Which files get a row.** Handed-off files, less any photo the export's folder or archive does not list (a ZIP
   that did not finish wrote nothing), less any photo it reports as failed. An export with no outcome (`unconfirmed`)
   records the files it is known to have handed off. All `exported` rows come first, appended in slices so the page
   stays responsive, then `export-finished`. A refused row does not stop the others. The record is written after the
   export settles and every failure is swallowed: an export is never failed, delayed or reported differently because
   of it. With several presets in one ZIP the rows wait for the archive, like the receipts.
5. **"Export N Changed" by what would be written.** A photo's content key is a digest of its kept result's output
   digest together with the photo's head (`photoDeliveryHeadWitness`). The kept look alone does not say what an
   export writes: a retouch by hand after Keep, a re-keep, a replacement or an export of the original moves the head
   and leaves the kept digest alone. A photo leaves "changed" only when its newest `exported` row has a content key
   and its key now equals it. A photo gets a key only when exactly one of its `photoLatest` rows is kept with a
   digest; an unreadable row, an unfinished read, or a null on either side keeps the photo "changed", exactly as the
   delivery ledger alone says. Keeping the same look again therefore still counts as a change until Keep records the
   head it produced. The hub's "Exported" takes the same filter.
6. **Local only.** File names are kept only in these rows, which follow the record's rules (owner decision 1: never
   uploaded, never sent to a model, not in exported project files; erased with the project). Nothing in this change
   returns them to anything but the page. No folder path, handle, photo title or destination detail beyond its kind
   is stored.
7. **The ledger and receipts stay.** Both are written exactly as before; the record adds to them, it does not replace
   them. No database version change.

## What an older build does

An older build's decoder does not know the two names: it reads the rows as unreadable and ignores them. Its band
counts "changed" from the ledger alone, as it does today.

## Open for the owner

File names of exports are now kept in the on-device record. If the owner prefers digests only, change
`EXPORT_FILE_NAMES_KEPT` in `src/lib/library/exportRecord/exportRecordWriter.ts` from `'name'` to `'digest'`: rows
then store `sha256:` and a digest of the name, and the list of the last export shows photos without file names.

## Still not allowed

Replacing or deleting record rows; storing a path, handle or title; making "changed" narrower when a key is unknown;
any change to the command-line batch path.
