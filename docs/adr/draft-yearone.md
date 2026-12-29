# A press costs what the thing pressed costs, and no limit drops a person's work

- Status: proposed
- Date: 2026-12-29

## Context

A program made a shop's year: 52 projects, 13,000 photos, 1,300 conversations with Ask. In week 52 the start, a save and an
import each read or rewrote things the press had nothing to do with. Two capped lists shared by all projects had dropped 900
conversations and the Delivered marks of 28 projects without a word.

## Decision

**A press costs what the thing pressed costs.**

- Which pictures a project uses is a row for each project with an index (`projectPictureLists.ts`, Library version 12). "Does
  another project use this picture?" is one question by key. A save or an import no longer reads every project.
- How much room the browser has left is asked between presses (`storageRoom.ts`). Chrome counts every stored file for that
  answer. With more than 2 GB free the answer is kept for ten minutes; with less, each save asks again as before.
- `public/theme.js` reads the projects while the app loads, key by key: a year of them takes Chrome half as long that way as
  in one `getAll`. The first read of the Library takes them once and reads again every row that is missing or whose
  `storageRevision` has changed since. The page's own code is fetched in the same time. The Projects page is drawn once, with
  them. After 120 ms it is drawn without them, as before.
- A start reads the projects once. `startLibrary` hears other windows from before that read, and the editor stage takes its
  listener over instead of reading everything again.
- The check of every project against the stored pictures runs when the projects are on the screen. For those few seconds an
  import at week 52 is slower, and no slower after it.
- Covers are read 24 at a time, so the first cards do not wait for the last.

**No limit drops what a person made or marked.** One row for each photo or project, no shared list:

| What | Before | Now |
| --- | --- | --- |
| What was said to Ask about a photo | newest 400 photos | a row for each photo, `gimpshop-ask-photo-conversations` |
| What was said to Ask about a project | newest 100 lines | the newest 100 as before, the earlier ones in `gimpshop-project-notes` |
| Delivered marks | newest 24 projects | a row for each project, `gimpshop-project-notes` |
| The last export of a project | newest 50 exports of all projects | a row for each project, `gimpshop-project-notes` |
| Which files went to a destination | newest 5,000 rows | all |
| Files a watched folder saved | newest 5,000 | 5,000, and only photos that left the project give way |
| Work hidden from Recents, starred fonts | 64 and 60 | all |

**What was there is taken over once.** The old list goes only after its rows are stored, and only if no older window wrote to it
in between. A row or an old entry that only a newer version can read is neither shown as empty, moved nor written over. A write
that is refused is said, with what makes room. A page that closes in the middle of an export leaves its marks at once in the old
list, from where the next read takes them over. **Clear Steps** also takes away the earlier lines of a long talk. The rows go with their photo or project, and **Erase everything** takes both databases.

## What still ends

Lists that are a log or a help, not a mark: the 50 newest lines in Activity, Recents, preview pictures, crash copies that are
settled. Limits that are said or refused before anything is lost: saved versions, templates, pins, destinations, saved colors
(the panel says the newest 24 are kept), decisions in a project's brief (24, counted on the page).

What Ask remembers of its own edits, to undo or build on them later, still ends at 400 photos. The edits and the words stay.

## Consequences

A Library of version 12 cannot be opened by an older build; it says so, as at every version before. The same in the browser and
in the Mac app: both keep these rows in the browser storage of the app. Nothing here is sent, synced or put in an archive, and
safety copies name both as staying on this computer. Both databases are in the tests that break every store
(`everyStoreBreak.testing.ts`). The start holds only the short list of exports; the rows load with project pages and with Ask.
