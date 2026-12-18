# ADR 0268 — Draft: a watched (hot) folder on desktop

Status: draft, 2026-12-10. Builds on ADR 0255 (one platform seam for a desktop shell).

## Decision

On desktop, a person can switch on a hot folder for a project from the project page (`Watch Folder…`).
They choose the folder in the system dialog (`host.folders.pick`), a saved Look, and the name of an
output folder inside it (default `GIMPshop output`).

- The hot folder is a mode a person switches on. While it is on, reading new photos from that folder,
  adding them to the project count as that person's action (kept rule 3, read the same way as the
  folder-source plan §6). Watched photos get the Look only after the person's tick for that folder
  (ADR 0294); without it they are added and wait. Nothing in automation, Ask or MCP can switch it on:
  only `HotFolderPanel.tsx` imports the hot folder module, and a test holds that.
- It writes only inside the output folder: kept results as `<original name>.png` (a numbered name when
  that name is taken by a file it did not write) and its ledger `.gimpshop-hotfolder.json`. It replaces
  only files it wrote itself. It never moves, replaces or deletes an original.
- The ledger (path, size, modified time, state) lives in the output folder, so no IndexedDB schema
  changes and a relaunch never runs a finished photo again. A file with a new size or modified time
  counts as new. A ledger that exists but is damaged or of another version is never read as empty or
  rewritten: the hot folder pauses and says so. A photo the import path finds already in the project,
  untouched (added just before a crash, before the ledger was saved), is queued for the Look like a
  new one rather than counted as done.
- After a relaunch the hot folder comes back paused; the person presses Resume. It never starts in a
  browser (there is no `host.folders`).
- The run uses the same entry and policy as applying a Look to photos it has not covered yet: on this
  device, drafts to review. Nothing leaves the device; Method output does not change.
- A photo is read only once two listings a debounce apart agree on its size and modified time; at most
  12 are read per pass. A folder that was moved, a listing at the 5,000-file cap, or a missing output
  folder pauses the hot folder with a plain sentence instead of retrying.

## Known limit

The desktop `folders.write` does not create folders, so the person makes the output folder once; the
panel says so. A `createParents` option on `folders.write` would remove that step.
