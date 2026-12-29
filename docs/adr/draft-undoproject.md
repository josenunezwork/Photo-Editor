# ADR draft — Command-Z in a project and on the Projects screen takes back the last thing done, or says why not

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
- A step can be undone only once it is finished. While an import runs, Command-Z says "Still adding photos" and offers to
  stop it: keep what arrived, or take it out. The import registers itself in one place (`photosArriving.ts`), and so does a
  folder still being read for the Projects screen, where Command-Z only says so. One import is one step, where it began. Its notice and its result count the photos the project holds.
- What arrives by itself (a watched folder, an agent's `add-photos-to-project`) is nobody's step.
- Redo brings back any number of photos, in the order they were undone, and also the part of a step that Undo could take out.
- The order is in memory only. Going to another project, to the list or to another section empties it, as before.

## What still may not happen
- Undo never takes out a photo that holds work done since it was added. While one of the step's photos is open in the
  editor, in this window or another, it takes out none of them and says so: work there may not be saved yet.
- Photos taken out by Undo keep their pixels as long as Redo can bring them back. They go when a new step is made, the
  person goes elsewhere or the window closes (then at the next start), and after a day at the latest. They go earlier
  when room is short, when a project is deleted for good, and on Erase. A Redo that comes later says "Too late" and brings
  back none, also when another window freed them: `putBackTakenOutDocuments` reads that they are stored and takes them
  back in one transaction.
