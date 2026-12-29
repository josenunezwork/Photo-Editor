# ADR 2192 — Draft ADR: Restoring a version keeps the photo's current name and Keep-forever pin

- Status: Draft (lane `xnversion`, decided by lane `xnversion` per `xnversion.md` from `rversion`)
- Date: 2026-12-28

## Decision

1. **Restoring a version keeps the photo's current name (`ref.title`).**
   `planRestoreProjectDocumentVersionV1` previously overwrote `ref.title` with `target.title ?? ref.title`. Renaming a photo (for example to its shop SKU) and later restoring an earlier version silently reverted the name to the old camera filename, which exports then used. Back to Original (`photosBackToOriginal.ts`) already kept the current name; version restore now follows the same rule, and `libraryDb.test.ts` is updated accordingly.
2. **Restoring a pinned ("keep forever") version retains its pin on the active head.**
   `LibraryDocumentRef` gains an optional, device-local `headPinned?: true` field. Restoring a pinned version sets `headPinned: true`; archiving that head on the next save or restore writes `pinned: true` on the archived version and clears `headPinned` from any newly saved edit. `headPinned` is ignored if malformed on load, refused if malformed on write, and excluded from Cloud backup (`toSyncableProject`) and portable archives (`projectArchiveRecord.ts`, rule `'never'`).
3. **Only versions whose stored picture can still be read on this device may be restored.**
   `restoreProjectDocumentVersion` reads the version's fitted composite before the write transaction (rendering its thumbnail once for every caller). When the stored picture is missing or unreadable, it refuses with `{ status: 'conflict', reason: 'version-picture-missing' }` without modifying the project row.

## What still may not happen

- Version history and `headPinned` remain strictly device-local and never leave the device in Cloud backup or portable archives.
- Restoring a version never deletes or evicts any stored tiles and never overwrites a photo with a head whose stored picture cannot be read.
