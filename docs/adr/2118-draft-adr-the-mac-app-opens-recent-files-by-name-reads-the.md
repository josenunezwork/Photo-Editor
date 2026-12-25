# ADR 2118 — Draft ADR: the Mac app opens recent files by name, reads the clipboard on request and shares

Status: accepted, 2026-12-24. Decided by the Mac app lane, under the owner's standing word to decide and record.

## What may now happen
- Main remembers where a file opened from Finder was, in `opened-files.json` in the app's data folder (mode 0600), for as
  long as Recents lists that file. The page may ask main to open it again, or to show it in Finder, by name only
  (`files.reopen`, `files.keepOpened`, `files.reveal`).
- Main reads the clipboard when a person chooses New from Clipboard, and at no other time.
- `files.share` puts the person's own finished picture in a private temporary folder and shows the macOS Share menu. The
  person chooses there who gets it; main sends nothing.
- Closing or quitting with unsaved edits first stores recovery copies on this Mac, then asks once.

## What still may not
- The page never sees a path and cannot name one. A name Recents does not list, and no download has, is `not-found`.
- The page holds no clipboard-read permission.
- No agent or automation command reaches any of these rows: they are not in the editor's command registry.
