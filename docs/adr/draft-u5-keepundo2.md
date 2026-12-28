# ADR draft — A Keep on a look's results is one step of the project's Undo

Status: draft (lane u5-keepundo2, 2026-12-28), decided by the round's coordinator under the owner's delegation.
Replaces the rule of 2026-12-21, written in `src/state/projectUndoStack.ts` and one test, that a Keep never joins that order.

## Context

⌘Z on the project page took back ratings, flags, names and edits of many photos, but never a Keep, because Review has
its own Undo for it. No danger to a person's work stood behind that. It had one of its own: after a rating and a Keep,
⌘Z took the rating back without a word about the Keep.

## Decision

- **One Keep is one step**, whether it was pressed on the page, in Review or in the look-through, and also when it was
  stopped part of the way. It holds only the photos that Keep kept, never those of an earlier one. Edit names it.
- **Undo of it is Review's own Undo Every Keep** for those photos, with its locks, its checks, its progress and Stop.
  A photo changed since stays as it is and is named. After Stop, or a refusal that may pass, the rest stays the next step.
- **A Keep undone in Review** or in the look-through is no step any more.
- **Redo does not keep again.** It would work through every photo at full size and could refuse some, and Redo is whole
  or nothing. It says where to keep again, and the next Redo goes on.
- **While photos are being kept or put back**, Undo and Redo of the page change nothing.

## Not changed

- The order lives in this tab until the person leaves the project. After a reload ⌘Z says where Review's Undo is.
- Ask's Keep on several photos is no step. With nothing else to undo, ⌘Z says where its Undo is; an older change is
  still taken back first.
- Nothing new is stored or sent, and no photo is written in a new way.
