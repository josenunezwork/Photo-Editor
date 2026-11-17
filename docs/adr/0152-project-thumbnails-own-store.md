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
