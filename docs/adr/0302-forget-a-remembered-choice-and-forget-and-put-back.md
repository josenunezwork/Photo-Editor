# ADR 0302 — Forget a remembered choice, and Forget and Put Back

Status: draft (lane ps-m4-forget), 2026-12-17. Decided by the lane under delegated product authority.

## Context

A remembered choice ("small photos keep their own size", "small photos get a smaller result") is used on later runs
of a project without asking again. The person can forget it. When it has already changed photos, forgetting only
stops it from being used; the photos it made are still there. The person may want those photos back as well.

## Decision

1. A choice that changed nothing is forgotten at once. A choice that changed photos opens a confirmation with three
   answers: Forget and Put Back (the destructive primary), Forget Only, and Cancel. Focus starts on Cancel; Escape
   is Cancel; an outside click does nothing.
2. Forget Only turns the choice off from now on and leaves every photo as it is.
3. Forget and Put Back, in a fixed order:
   1. Kept photos first, run by run, through Review's own Undo (`undoProjectMethodResults` with the bulk keep ports,
      exactly as Undo All Kept). A photo whose Undo is refused (edited since, open in an editor, not saved on this
      device) stays exactly as it is, is not held, and is named in the result sentence with its reason.
   2. Each kept photo that went back gets a `result-undone` event with cause `forget-put-back`, unless the record
      already holds one with the same Keep operation id (the record's own catch-up writes the same Undo with cause
      `undo`; whichever writes first wins).
   3. Every photo that went back, and every draft, gets a Hold in Review's Holds list, so it sits under "need you"
      and Keep All Ready skips it. No draft is deleted or rewritten; a draft cannot be made into its earlier state by
      any existing operation, and this adds none.
   4. Last, the choice moves to `forgotten` with the number of photos that really went back. `forgotten` is final and
      its event carries the count, so writing it last keeps the count true, and a failure half-way leaves a choice
      the person can still see and forget again.
4. While photos go back the dialog shows "Putting back 3 of 5…" and cannot be dismissed: each photo finishes through
   its own Undo, so there is no Stop.
5. An exported kept photo is named (up to three names, then "and N more"); its exported file is never touched. A photo
   counts as exported only when the export list's head for it equals the head it has now. The list keeps one time
   per project, not per photo, so no date is shown.
6. Nothing in the plan takes an actor: the only caller is the person's Forget button. A choice is never moved to
   `lapsed` or turned on from here.

## Known limits

- The Holds list keeps the 20 most recently changed runs of a project. A Hold put here is dropped when 20 other runs
  get Holds later; the draft is then ready again in that older run. This decision does not change that list.
- Holds live on this device. On another device the drafts are still ready.

## Alternatives rejected

- Forget first, then put back: the final event would carry a planned count, not the true one, and a failure after it
  would leave nothing the person could forget again.
- Deleting drafts the choice made: it removes work the person can still open in Review, and no existing operation
  does it.
