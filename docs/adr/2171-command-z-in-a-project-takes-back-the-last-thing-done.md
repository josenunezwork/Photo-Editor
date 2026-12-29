# ADR 2171 — Command-Z in a project and on the Projects screen takes back the last thing done, or says why not

Status: accepted. Decided by the coordinator for the owner, 28 December 2026. Extends ADR 2166.

## Before
Only some changes were steps of a project's Undo. After a color, notes, a decision, an added photo or an edit in the
editor, Command-Z took back an older rating without a word. On the Projects screen it knew only Archive and Delete.

## Now
- Every write to a stored project says how it goes back: the compiler asks for it (`ProjectWriteStep` in
  `src/lib/library/projectChangeUndo.ts`). It is a step, a step that cannot be taken back and says why, or not the person's.
- Name, notes, color, Archive, Delete and added photos go back. An added photo that was worked on since stays.
- After a step that cannot go back, the first Undo says so and changes nothing. The next one goes on to the step before,
  which the first one named.
- The Projects screen reads the same order, for changes to a project itself. Several projects archived together are one step.
- The order is in memory only. Going to another project, to the list or to another section empties it, as before.

## What still may not happen
- Undo never takes out a photo that holds work done since it was added.
- Photos taken out by Undo keep their pixels for at least a minute, so Redo can bring them back. After that they are
  removed like any other photo taken out of a project.
