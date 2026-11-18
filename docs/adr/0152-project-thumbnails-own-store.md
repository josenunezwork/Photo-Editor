# ADR 0152 — Project thumbnails live in their own store; projects hold up to 5,000 photos

Status: Accepted — decided by the planning session under the owner's delegation, 2026-11-17.

## Decision

The Library database moves from version 8 to 9. Photo thumbnails leave the project row for a `documentThumbnails`
store keyed by project and photo; each stored ref carries a storage-only `thumbnailRev` naming its record, and the row
and record are written in one transaction. Readers still see `ref.thumbnail`. Legacy rows migrate on their next write,
and an inline thumbnail is removed only after the stored copy rebuilds the identical data URL. New thumbnails are
256 px WebP (JPEG or PNG fallback). The project-row cap becomes 16 MiB measured on the written row without thumbnails
(was 4 MiB with them), plus a 5,000-photo cap that applies to growth only. Imports write in batches of 25, stop on the
first quota or snapshot-capacity error, keep every photo already read, reclaim snapshots whose refs cannot commit, and
count only confirmed adds; a removed or trashed destination stops the import.

## Reason

Inline PNG thumbnails (~40 KB) inside a 4 MiB row capped a project at about 104 photos; a 150-photo import silently
skipped 46. The owner works across hundreds of catalogue photos.

## Consequences

An older build cannot open a version-9 library (VersionError) until a version-9 build is restored; the data stays
intact. Follow-ups: thumbnails are still decoded and held in memory for a whole project, bulk rating is one write per
photo, Cloud backup stops at 64 photos, archives at 512 entries, folder import at 200 files. Reviewed twice by Codex
gpt-6.2-sol; seven defects found and fixed before merge.

## Amendment — reads hand out references, not data URLs (2026-11-17)

Decided by the planning session under the owner's delegation. This resolves the first follow-up above: project reads
no longer decode thumbnails, and nothing holds a whole project's thumbnails in memory.

- **Reference format.** A stored thumbnail reaches callers in `ref.thumbnail` as
  `gimpshop-library-thumbnail:<projectId>/<refId>/<rev>`, each part URI-encoded. It never passes
  `isBoundedLocalLibraryThumbnail`, so it cannot be used as an image source or sent anywhere as bytes. Inline legacy
  thumbnails still read as data URLs; `hasLibraryThumbnail` covers both.
- **Any-revision read rule.** Resolving a reference outside a write transaction accepts whatever record the named
  photo holds now, at any revision: a newer thumbnail another tab committed is the one to show or send.
- **Write rules.** A ref written back with its own photo's reference keeps the stored record (a stale reference keeps
  the current record, never an older one). A reference naming another project or photo copies that record to the
  written photo under a fresh revision in the same transaction (duplicate, subset, collection append); if the source
  is gone the copy has no thumbnail. Write results are returned with references naming what was written.
- **Readers that need bytes** resolve on demand: Cloud backup, project archives (a batch of 200 at a time), automation
  output, the automation workspaces, and the method and Ask undo records, which must keep the prior bytes because the
  save replaces the record.
- **Screens** load a reference as an object URL only while its tile is on or near the screen, batched per tick, in a
  least-recently-used set of 400 URLs; a URL is revoked when evicted and never while a mounted tile holds it.
- **Never broadcast projects to older tabs.** A project read by this build carries references that an older build
  would store inline as text. Any future cross-tab or cross-version channel must send project ids, not project
  values, and each tab must reread from its own storage.
