# ADR draft — Showing or hiding a layer is not a History step

Status: accepted (lane mb-s19-y, 2026-12-22). The change to what Undo does was approved by the owner.

## Context

Every eye press added a History step, and pressing one after an Undo threw the redoable steps away. People press eyes to
look, so Undo spent its presses on looking. Photoshop does not record layer visibility unless asked to.

## Decision

1. **Showing or hiding a layer or a group adds no History command and leaves Redo alone**, from the eye, a drag across
   eyes, Show Only This Layer, Show All Layers, the Layer menu, the row menu and Search Commands. An adjustment layer's
   own eye is a layer's eye.
2. **It is still a document change.** It bumps the revision, marks the photo unsaved, is saved and recovered, and decides
   what merges, exports and goes to Ask. This is where it differs from folding a group.
3. **Undo and Redo restore only what their command changed.** Commands publish whole documents, and an older one holds
   the visibility of its time. `layerVisibilityHistory.ts` notes which layers each command itself showed or hid; a replay
   puts those back and leaves every other layer as the person left it.
4. **The saved mark also needs the saved layers.** Undo to the saved position clears the unsaved mark only if the same
   layers are shown as when it was saved.
5. **These stay History steps:** showing or hiding an effect, a layer style or a layer mask, which Photoshop records, and
   an agent's reviewed layer change, which needs one Undo of its own.

## Consequences

A hidden layer cannot be brought back with Undo; its eye does that. Hiding a layer can no longer be saved as an automation
step from History; one an agent recorded still can.

A change that only shows or hides layers is no later edit, so it does not retire Undo of the edit before it: not Ask's own
Undo, and not Undo of a project or set Keep. That Undo brings back the photo from before the Keep, with the layers that
are still there shown or hidden as the person last left them. The restored photo then differs from the saved version by
those eyes, so it is marked unsaved.

Redo keeps its steps past an eye press, so the next revision may already belong to one of them. A visibility change always
takes a revision the document has not used, because saved versions, previews and Ask compare revision numbers.
