# ADR 0198 — Draft ADR: folder export conflict policy

Status: draft (lane pn2-export-conflict, 2026-12-05)

## Context

A folder export always wrote `name (2).jpg` when `name.jpg` already existed. Re-exporting into the folder
that holds the last export therefore piled up suffixed copies.

## Decision

`BatchExportSettings.conflictPolicy` selects one of three policies, applied by
`writeFolderFile` in `src/lib/export/folderConflictWriter.ts`:

- `keep-both` (default; also what absence and any unknown value mean): the existing behaviour. The first
  free name among `name`, `name (2)`, ... that no other planned file holds; nothing existing is touched.
- `skip`: if the planned name exists (any case or Unicode normalization variant, or a directory), write
  nothing and report `skipped-existing`.
- `replace`: write only the exact planned name. The writer never deletes an entry, never touches any other
  entry, and refuses a directory at that name instead of choosing another name. Bytes are staged in the
  writable and committed only at `close()` while the export fence holds; a cancelled export leaves the old
  file as it was.

Every policy refuses a name that is not a single path segment (empty, `.`, `..`, `/`, `\`, control
characters, more than 255 UTF-8 bytes) before any directory call. The caller keeps the cross-tab lock
`FOLDER_EXPORT_LOCK`.

**Replace is never remembered.** The remembered-settings writer stores `skip` but drops `replace`, and the
reader drops a stored `replace`, so every export starts at `keep-both` or `skip` and overwriting is chosen
for that export only. The writer's return value still carries `replace` for the export in progress.

## Consequences

Existing remembered records are read unchanged and mean `keep-both`; `keep-both` is not stored, so stored
JSON for existing choices stays byte-identical. Nothing leaves the device.
