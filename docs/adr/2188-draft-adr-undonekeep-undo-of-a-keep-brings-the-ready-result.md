# ADR 2188 — Draft ADR (undonekeep): Undo of a Keep brings the ready result back

Decided 2026-12-29 by the builder of lane `undonekeep` on the owner's order. Replaces the rule of 28 December that a run
whose every Keep was undone is one the person went back from.

## Context

After Keep 32 and Command-Z the page said "32 photos are as they were before". Before, they were 32 ready results with a
Keep button. Afterwards they counted nowhere, though their results were still stored. Two readings of an undone Keep
stood against each other: "as before", and "the person does not want this look".

## Decision

- **Undo means "as before".** A photo whose Keep was undone, and which has not changed since, has a ready result again,
  also over a Keep of an earlier look: that is where it stood before the Keep.
- **"Not this one" is Set Aside.** It stays the only way to say that a result is not wanted, and an undone Keep leaves
  a set-aside result set aside.
- **A later look goes first.** Once a later run has worked on the photo, the undone result no longer counts: the page's
  Keep belongs to the later run. A photo that run's result no longer fits is then to do.
- **Keep takes only what is shown as ready.** An undone result is kept again only by a button that counts it.

## Consequences

- The project page's counts add up after Undo.
- Going back from a whole look leaves its results ready. Set them aside, or apply another look, to be rid of them.
- Review in the Looks window still lists undone results under their own heading, with Keep Again.
