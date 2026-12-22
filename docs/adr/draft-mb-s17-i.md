# ADR draft — An unfinished path takes Undo, and folding a group is not a History step

Status: accepted (lane mb-s17-i, 2026-12-22). Both changes to what Undo does were approved by the owner.

## Context

With a Pen path or a clicked lasso unfinished, Undo changed the document underneath and left the path as it was, while
an unfinished text already kept those keys for itself. Folding a layer group added a History step, so Undo could spend a
press on opening a folder, and folding after an Undo threw the redoable steps away.

## Decision

1. **An unfinished Pen path, Polygon Lasso or Magnetic Lasso owns Undo and Redo.** Undo removes its last point, Redo puts
   it back, and placing or reshaping a point retires what was removed. Backspace is the same step. Edit ▸ Undo and Redo
   name and run it. The document and its History are not read or written. When the last point goes the draft is over and
   the next press is the document's; a held key does not run on into it.
2. **Folding is view state.** It changes `collapsed` on the document without a History command, a revision or an unsaved
   mark, and leaves Redo alone. The field is still written with the document.
3. **Undo and Redo keep the folds the person made.** Commands publish whole documents, and an older one holds the folds
   of its time. `groupFoldHistory.ts` remembers when each fold was made and puts back those a replayed command never saw.
   A group that a command itself opened, such as by adding a layer into it, still follows that command.

## Consequences

Folding a group in a document with no other unsaved change does not mark it unsaved, so that fold is kept only if the
document is saved again for another reason. History is not stored in project files, so no saved file holds an old fold step.
