# ADR 2295 — A press costs what the thing pressed costs, and no limit drops a person's work

Draft, proposed on 29 December 2026 by the lane that built it; brought up to today's code on 31 December, at the owner's request.

**Why.** A program made a shop's year: 52 projects, 13,000 photos, 1,300 talks with Ask. In week 52 the start, a save and an import each read or rewrote things the press
had nothing to do with. Two capped lists that all projects shared had dropped 900 talks and the Delivered marks of 28 projects without a word.

**What a press reads.**
- Which pictures a project uses is a row for each project with an index (`projectPictureLists.ts`, Library version 12). "Does another project use this picture?" is one
  question by key, so a save or an import no longer reads every project.
- How much room the browser has left is asked between presses (`storageRoom.ts`). With more than 2 GB free the answer is kept for ten minutes; with less, each save asks.
- `public/theme.js` reads the projects while the app loads, key by key. The first read of the Library takes them once, and reads again every row that is missing or has
  changed. The Projects page is drawn once, with them, or after 120 ms without them.
- A start reads the projects once. Only that first read is shared; a later one reads for itself.
- The check of every project against the stored pictures runs when the projects are on the screen. Covers are read 24 at a time.

**No limit drops what a person made or marked.** One row for each photo or project:

| What | Before | Now |
| --- | --- | --- |
| What was said to Ask about a photo | newest 400 photos | a row for each photo, `gimpshop-ask-photo-conversations` |
| What was said to Ask about a project | newest 100 lines | the newest 100 as before, the earlier ones in `gimpshop-project-notes` |
| Delivered marks | newest 24 projects | a row for each project, `gimpshop-project-notes` |
| The last export of a project | newest 50 exports of all projects | a row for each project, `gimpshop-project-notes` |
| Which files went to a destination | newest 5,000 rows | all |
| Files a watched folder saved | newest 5,000 | 5,000, and only photos that left the project give way |
| Work hidden from Recents, starred fonts | 64 and 60 | all |

**What was there is taken over once.** An old list goes only after its rows are stored, and only if nothing wrote to it in between. A row or an entry that only a newer
version can read is neither shown as empty, moved nor written over. What the old limits had already dropped does not come back.

**The saved format.** The Library goes from version 11 to 12. The new store starts empty, and no project row is rewritten by the change. An older build cannot open a
version 12 Library and says so, as at every version before: going back to an earlier release is not a way out, a fix forward is. An older build would not find the moved
talks and marks either.

**What still may not happen.** Nothing of this is sent, synced or put in a safety copy or an archive. A restored talk carries no more to a service than before. Erase
everything takes both new databases, and the rows go with their photo or project.

**What still ends.** Lists that are a log or a help: the 50 newest lines in Activity, Recents, previews, settled crash copies. What Ask remembers of its own edits, to
undo or build on them later, still ends at 400 photos; the edits and the words stay.

**What was measured** by the lane that built it, on 29 December, before the code of today: with the made year, a save takes as long in week 52 as in week one, and all
1,300 talks and 13,000 marks are found again. The start took 1.24 to 1.34 times as long as in week one, against a bar of 1.3.

**Not proven.**
- Nothing of those numbers was measured again on the code of today, nor on a quiet computer.
- The Mac app itself and the tests under `desktop/` were not run.
- The line that says the marks could not be saved is shown only while a project's page is open.
