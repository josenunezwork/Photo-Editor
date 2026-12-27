# ADR 0295 — Ask's own Keep again is Ask's Redo: the Keep comes back kept, with its Undo

## Status

Proposed by the mb-ax2-redo lane, decided under the owner's delegation on 2026-12-17. Amends
[ADR 0292](0292-ask-is-one-panel-beside-the-photo-it-offers-it-keeps-one.md) (Keep, Undo and Redo on the photo and the step rows).

## Context

After Undo of any Keep but a photo's first, "Keep again" (and a step row's Redo) ran the editor's Redo of that Keep,
and Ask then treated the change as someone else's: "The photo changed. Your words are kept." with Continue From This
Photo, and no "Kept · Undo" until the next request. A step row's Undo while a draft was up dropped the draft with no
way back, and the draft's turn read "Undone. Keep again" though it was never kept.

## Decision

- **Keep again is Ask's own change.** After the editor's Redo of the Keep, Ask reads the redone photo again itself
  (as it already did after Undo); while that read of that very photo runs, the photo change is never called an
  outside one and both the stage and the box say Ask is checking the photo. When the read ends unadmitted, or any other
  edit replaces that photo first, the change reads as ever: "The photo changed" with Continue From This Photo. The
  turn reads "Kept." with the name it was kept under (or its usual name if another route kept it) and Undo beside it.
- **Undo after Keep again is the editor's Undo of that top command.** The editor's expected-command Undo proves a
  command by the photo it first published, which the photo a Redo publishes never is, so the kept Undo offer used to
  retire for good on Redo ("a Redo never brings it back"). Now only the caller's own Redo of that command, verified as
  the top of History right after it ran, offers it again; the Undo it offers is the editor's ordinary Undo of that top
  command, refused if anything (a pending stroke) lands on top first.
- **A draft survives a step row's Undo or Redo.** The draft on the photo is held, and once Ask has read the new photo
  its requests draft again there, as Bring back does: no History, no engine, nothing spent. If Ask cannot read the new
  photo, or cannot draft there, the turn reads as discarded and Ask says so; when the read failed, the draft's words go
  back in the box. Redo marks only the Keep's own turns kept.
- **"Undone." and "Kept." answer only a kept turn.** A draft, a discarded or a refused turn never reads "Undone. Keep
  again", and the kept line is never drawn under a turn that is still a draft.
- **A geometry Keep says itself.** A geometry step whose caller names it (only Ask's Keep does) shows no "Crop
  applied." toast; Ask's pill and kept line already say it with Undo.

## Consequences

- Keep, Undo and Redo keep their meaning: one Keep is one History command, Undo is the editor's Undo of it, Keep again
  the editor's Redo of it. Nothing new is stored, sent or spent.
- Still open: Edit ▸ Undo (Cmd+Z) of a Keep while a draft is up does not hold the draft the way a step row's Undo
  does; the external path clears it as before.

Amended 2026-12-26: Redo of an Ask Keep by Cmd+Shift+Z, the Edit menu or the History panel is read as Ask's own change too, and offers Undo again.
