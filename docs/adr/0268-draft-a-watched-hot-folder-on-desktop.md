# ADR 0268 — Draft: a watched (hot) folder on desktop

Status: draft, 2026-12-10. Builds on ADR 0255 (one platform seam for a desktop shell).

Amended 2026-12-22 (lane mb-s11-q5): what a relaunch shows, how long "Watching" can be out of date, and what a withdrawn
run and the photo counts say. See "Amendment, 2026-12-22" below; it replaces the relaunch bullet's first sentence.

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

## Amendment, 2026-12-22: what the page says about a folder

Decided by the lane under the owner's delegation. The record now matches the app.

- **After a relaunch nothing is watched.** The project page shows `Folder Not Watched`, and the folder, look and output
  folder are filled in. The person presses `Start Watching`; nothing starts by itself. `Resume` is only for a folder
  paused since the app opened.
- **"Watching" can be out of date for about 30 seconds.** The system's watcher can end without a word, for example when a
  drive is unplugged or the folder is deleted. While a folder is watched the page asks for the watcher again every
  30 seconds (`HOT_FOLDER_CHECK_MS`): that restarts one that ended, or pauses the folder with its reason. Until that check
  the page can still say `Watching` for a folder that is gone.
- **Withdrawing before a run is submitted cancels it.** Reading the photos can take minutes. A pause, or taking the tick
  away, in that time submits nothing, leaves the photos as they were and shows no failure. A scheduled run follows the
  same rule for its own tick, and its entry leaves the schedule as with `Cancel Run`; stopping the run by hand while its
  photos are read does the same. No run was made, so Activity shows nothing for it. A run already submitted carries on.
  A tick that cannot be read also starts nothing.
- **The counts say what happened.** `Could not add` counts only photos that are not in the project. A photo that was added
  but whose look failed to start is `Added, look did not start`. A photo the person removed from the project counts as
  neither; one that comes back is counted again, and its Keep is saved. The ledger's format does not change.
- **A project in Recently deleted gets no unattended work.** Deleting it (lane mb-s12-r6) pauses its watched folder with
  that reason: no photo is read or added, no run is submitted, and nothing is written to the output folder, the ledger
  included. Restoring the project starts nothing; the person presses `Resume`. A run already submitted carries on.
