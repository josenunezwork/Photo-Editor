# ADR 0224 — Draft ADR: a folder export removes the empty file it created when its write does not finish

Status: draft (lane f-batchexport, 2026-12-07). Decided by the lane under the delegated product rule;
amends one sentence of ADR 0198.

## Context

`writeFolderFile` creates the target entry before it opens the writable, because the File System Access
API has no create-if-absent write. The bytes are staged and reach the entry only at `close()`. When Stop
landed during the write, or the write failed (a full drive, a revoked permission), the staged bytes were
discarded and the 0-byte entry stayed in the person's folder under the photo's name. The next export into
that folder then treated the name as taken: `keep-both` wrote `name (2).jpg` beside the empty file and
`skip` reported the photo as already there.

## Decision

When a write does not commit, the writer removes the entry that same call created, and only while the
entry is still empty. This holds for all three policies.

- `keep-both` and `skip` reach the create call only after a lookup found the name free, under
  `FOLDER_EXPORT_LOCK`.
- `replace` looks the exact name up first. An entry that was there before the call, empty or not, is never
  removed and keeps its old bytes, as ADR 0198 says. ADR 0198's "the writer never deletes an entry" now
  reads "never deletes an entry it did not create".
- An entry that holds bytes is never removed: another writer put them there.
- If the removal itself fails, the empty file stays and the write's own outcome is reported unchanged.

`skip` and `keep-both` also report a Stop that lands between the create call and the commit as stopped;
`skip` used to report it as an existing file.

## Consequences

A stopped or failed folder export leaves only complete photos in the folder, so re-running it reuses the
planned names. Nothing leaves the device and no stored photo is removed.
