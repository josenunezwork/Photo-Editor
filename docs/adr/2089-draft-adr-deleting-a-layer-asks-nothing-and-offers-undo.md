# ADR 2089 — Draft ADR: deleting a layer asks nothing and offers Undo

Decided 2026-12-24 by the design advisor of the 2026-12-23 UI round, under the owner's delegation of design choices.

## Decision

- In the Layers panel, Delete (the bin button, the Delete and Backspace keys, the row menu, and layers dropped on the
  bin) removes the layers at once. One notice names what went and offers Undo for ten seconds. The dialog is gone.
- The test is "is one Undo sure to bring it back?". It is, for every delete made here:
  - the store copies each layer's pixels and mask before it disposes them, and a copy that fails stops the delete;
  - the delete is the newest History step, and trimming by memory or by step count never drops the newest step;
  - the notice's Undo runs only while that delete is still the newest step, so it never undoes a later edit.
- A held Delete key deletes once. Focus moves to the next layer, so repeats would otherwise empty the stack.
- While text is open for editing on the photo, Delete is refused with the same notice for every one of these ways in.

## Not changed

- Layer > Delete Layer in the menu bar still asks. Its command is pinned as needing confirmation, and that pin also
  tells automation what it may not do by itself; changing it is its own decision.
- Merge Down keeps its review. Agents gain nothing: deleting a layer stays manual only.
