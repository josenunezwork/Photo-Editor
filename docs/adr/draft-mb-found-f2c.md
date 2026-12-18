# ADR draft — The Ask set controller may be split, so the set's scope rule has one owner

Status: draft (lane mb-found-f2c, 2026-12-18). Amends [ADR 0068](0068-deliberate-largeness.md) for one file,
`src/ui/automation/agentRun/creative/partner/useAskSetController.ts`. Decided by the lane under the owner's
delegation of architecture choices; the integrator numbers it.

## Context

The Ask set controller is one React hook of about 5,250 lines. Its section map cites ADR 0068 and says the file is
deliberately large and must not be split for size. That still holds: nothing here argues from line count.

The reason to split is ownership. Which project a set belongs to, and when a live set must close, is decided in
several places that do not agree: the controller binds a new set into three refs, an effect in the controller
retires a set on one rule, an action-time check repeats that rule for Keep, Keep All, Stop and the look offer, and
`AskSetRuntime.tsx` retires the same set on a second rule of its own. A pure scope module can own that rule, but the
controller's scope lines can only read it cleanly once they sit in their own hook. The same cut gives Keep and Undo,
engine dispatch, preparation and follow-ups each a file a reviewer can read alone.

ADR 0068 §4 sets the terms for any extraction from a deliberately large file. This record applies them here.

## Decision

1. **The split is allowed, for ownership only.** It moves code out of the controller in this order, one landing per
   step: the module-scope types and pure helpers; a session hook that declares every ref and state; the scope lines;
   then follow-ups, the 100% view and point fix, Keep and Undo, preparation, engine dispatch, and tiles last.
2. **Lifecycle stays.** `beginSetLifecycleEvent`, `tearDownReplacedSet`, `retire`, `stop`, `close`, the busy rule and
   the view assembly stay in the controller. They are what every other part reports to.
3. **A move is a move.** Each step cuts and pastes callback bodies unchanged. A moved hook starts by unpacking what
   it is given into the same local names, so no moved line changes. The controller calls the new hooks in the order
   the callbacks are declared today and re-exports every moved type, so no importer changes.
4. **Readers first.** Three tests read the controller as text and guard spending and stored writes: the lifecycle
   guard in `useAskSetController.round8.test.tsx`, the whole-photo approval scan in
   `GeneralImageTaskHost.wholePhoto.test.tsx`, and the project write routes in `projectDocumentCommitRoutes.test.ts`.
   Before any move, each reads a declared list of the set's source files instead of the one file, and fails when a
   `useAskSet*` source file in the folder is missing from its list. Counts are taken across the whole list, so moving
   a guarded line between listed files keeps a reader green and adding one anywhere turns it red. Where a reader
   named the controller as the one Ask set file in a tree-wide list, it now requires exactly one listed file there.
   A step that creates a file adds it to all three lists in the same change.
5. **Each new file is registered** in the `agent-ask-set` chunk, both in `vite.config.ts` and in the chunk-policy
   test, in the same change that creates it.

## What still may not happen

- No move changes what is sent to the image engine, the approval rule, spend limits, Keep or Undo.
- No reader is loosened to let a move through. A red reader means the move is wrong or the list is incomplete.
- No proposal against this file is ranked or justified by its size.

## Consequences

- The section map's reader line names the three readers. When the controller falls under the section-map size
  threshold it is no longer checked; its remaining banners stay as navigation.
- Each step costs one pins refresh on the merged tree, done by the integrator.
- If the split is refused, the scope module and its tests still stand on their own; only the scope hook step and the
  moves after it wait.
