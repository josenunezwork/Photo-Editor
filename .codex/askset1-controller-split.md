# ASKSET1 — split the Ask set controller so the set's scope rule has one owner

READ FIRST: `AGENTS.md`, [ADR 0068](../docs/adr/0068-deliberate-largeness.md) §4, the draft ADR for this split
(`docs/adr/0308-the-ask-set-controller-may-be-split-so-the-set-s-scope-rule.md` until the integrator numbers it), and `docs/agents/moving-files.md`.

The file is `src/ui/automation/agentRun/creative/partner/useAskSetController.ts` ("the controller"). Line numbers
drift with every step: find ranges by the section banners (`// ── N.`) and callback names below, never by number.

## Why

Which project an Ask set belongs to, and when a live set closes, is decided by the controller's binding refs, its
retire effect, its action-time target check, and a second watcher in `AskSetRuntime.tsx`. The split gives that rule
one hook that reads one pure module, and gives each other part of the controller a file a reviewer can read alone.
It is not done for size.

## Constraints on every step

1. **Moves only.** Callback bodies move unchanged. `git diff --color-moved=zebra` shows moved lines plus a short
   prologue per new file and nothing else. No reformatting.
2. **Hook order.** The controller calls each new hook where the first of its callbacks was declared, so every hook
   receives what was already above it and dependency arrays keep their names. Prove it with a hook-call-sequence
   diff (ADR 0068 §4.4).
3. **Re-exports.** The controller keeps exporting every type it exports today. No importer changes in a move.
4. **Readers.** Before the first move, take the union of `npm run docs:source-pins -- <the controller>` and an
   empirical probe (ADR 0068 §4.2). At the start of this programme the probe by source pins found one exact reader
   (the round 8 lifecycle guard) and three readers of the partner folder, the same three tests below.
5. **Reader lists.** The lifecycle guard in `useAskSetController.round8.test.tsx`, the whole-photo scan in
   `GeneralImageTaskHost.wholePhoto.test.tsx` and the write-route checks in `projectDocumentCommitRoutes.test.ts`
   each hold an `ASK_SET_SOURCE_FILES` list. Each fails when a `useAskSet*` source file in the partner folder is
   not listed. A file not named `useAskSet*` (the pure types and helpers) is listed by hand. Every step adds its new
   files to all three lists in the same commit. Never loosen a pattern or a count.
6. **Chunks.** Each new file gets an exact `agent-ask-set` rule in `vite.config.ts` and its row in
   `scripts/vite.config.chunk-policy.test.ts`. A file the host also imports (the pure scope module) imports types
   only.
7. **Section map.** While the controller is 1,500 lines or more, `npm run docs:check` holds its section map to its
   banners: a step that empties a section removes its map entry and banner together, and renumbers.
8. **Unchanged behaviour.** Nothing about what is sent, approvals, spend limits, Keep or Undo changes in a move.
9. **Integrator duties.** Pins (`npm run pins`), the bundle budget, `ui:contract:check` and the chunk-policy test
   run once on the merged tree.

## Steps

Each step lands alone, in this order.

| Step | Moves | Into | Held before the move by |
|---|---|---|---|
| S0 | Nothing. Readers read a source list; the section map names its readers; this spec and the draft ADR | the three tests, docs | break-and-restore on each reader |
| S1 | Section 1, Types and Pure Helpers | `askSetTypes.ts`, `askSetTilePure.ts` (listed by hand) | the face-matte and source-revision tests; typecheck |
| S2 | Every `useRef` and `useState` declaration of section 2 | `useAskSetSession.ts`, returning one object the controller unpacks under the same names | the controller test family |
| S3 | The binding refs, the action-time target check, the retire effect, and the binding lines of `runPreparation` | `useAskSetScope.ts`, reading the pure scope module | the scope-leave, typed-open-photo and repeat-open-photo tests, `AskSetRuntime.test.tsx`, the scope module's table |
| S4 | Section 6 up to scope, stop and close | `useAskSetFollowUps.ts` | the follow-up and words tests |
| S5 | Section 5 | `useAskSetInspection.ts` | the 100% view and point-fix tests |
| S6 | Section 4 | `useAskSetKeepUndo.ts` | the Keep commit, tab Keep note and linked-read tests; `projectDocumentCommitRoutes.test.ts` |
| S7 | `runPreparation` and its helpers in section 3 | `useAskSetPreparation.ts` | the preparation retry, open-draft, set-error and repeat tests; the round 8 and 11 guards |
| S8 | Engine dispatch, including `resumeEnginePhoto` | `useAskSetEngine.ts` | the engine, consent, spend-retry and multi-run tests; the whole-photo scan; the group run's real-set test |
| S9 | Tile state and tile actions | `useAskSetTiles.ts` | the include-after-run and skip-run tests; the review surface tests |

S3 is the only step that is more than a move; it is held by the scope module's table of today's outcomes. Steps S4
to S9 go from the parts nothing else reads (follow-ups) to the part everything reads (tiles). After S9 the controller
holds lifecycle, the session wiring and the view.

## Deviations

- S0 (2026-12-18): the write-route test and the whole-photo test also walk the whole source tree and each named the
  controller as the one Ask set file in its list of callers. Those lists now require exactly one file from
  `ASK_SET_SOURCE_FILES`, so a move does not need a list edit there, and a second Ask set file with the same call
  still fails.
- S0 (2026-12-18): the chunk rule for the controller lives in `vite.config.ts` as well as in the chunk-policy test;
  constraint 6 names both.
- S3 (2026-12-18): `useAskSetScope.ts` holds two hooks, not one. `useAskSetBinding` is called where the binding refs
  were declared (the Keep, Keep All, Stop and look-offer checks above the watcher read it); `useAskSetScopeWatcher` is
  called where the retire effect was, because it needs `retire`. The store reads moved to `scope/askScopeFacts.ts`;
  `host/askProjectContext.ts` re-exports its two seat readers.
- S3 (2026-12-18): the shipped readers did not all ask the same question, so the pure rule takes a reader: `live`
  (both watchers, once the review has shown), `unshown` (the controller's watcher alone, during a first read) and
  `action` (the Keep-time check, which never asked whether the project exists). Binding reads a project the library
  lists even when it is deleted, as `runPreparation` did; the watcher then closes that set.
- S3 (2026-12-18): with one watcher, three cells no longer match exactly. A scope change to Project or Selection that
  finds no project binds the tabs and stays (the controller kept it; the runtime retired it); the review disables
  that choice without a project. The controller's half is now also judged when the review's own busy work changes,
  so it closes no later than before. During a new set's first read, both halves judge the new binding; the runtime
  used to judge the set still on screen.
- S1 (2026-12-18): section 1 keeps its banner and map entry; it now holds the controller's re-exports of the moved
  types and the one moved value that was exported. Every other moved declaration gained `export` and nothing else.
- S2 to S9 (2026-12-18): a hook that takes refs and state setters as arguments, or returns them, makes
  `react-hooks/exhaustive-deps` report every callback whose array omits one, because a value destructured from an
  argument is not known to be stable. The owner allowed one amendment to constraint 1: a ref, a `useState` setter, or a
  callback whose own deps are all such, may be added to an array in the move commit, and nothing else. The hooks return
  each ref and setter individually, the very object React gave them. `useAskSetController.identity.test.tsx` renders the
  controller twice and asserts the callbacks keep their identity, so an unstable addition fails. Each commit message
  lists the arrays it touched (S2 touched 48; later moves touched none).
- S2 to S9 (2026-12-18): the refs and state of section 2 moved as one hook, because `draftNote` reads `followUpLogRef`,
  declared later in the same block; two hooks would read it before it exists. Ranges that are not contiguous became one
  hook per contiguous range, in one file (preparation, engine, tiles), so no hook moved relative to another.
- S8 (2026-12-18): the controller's two return entries that called `resumeEnginePhoto` became two consts next to it in
  the engine file, with the same bodies, so the whole-photo scan keeps its count of three and its call text in one file.
- The controller is under 1,500 lines after S9, so the section-map check no longer reads it.
