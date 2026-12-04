# Undo All fixture verification

## Pre-mortem

- Mocking the wrong coordinator entry point would leave Review unable to mount. Trace the import from Review through `useProjectMethodRunControls`, reproduce the failure on clean `origin/main`, then use its sibling Review fixture's coordinator store mock.
- Mocking the run-controls hook or changing expectations could produce a false pass. Supply only `requestJobControl` and run all seven existing cases, including the bulk loop, progress, refusal, Stop, and repeat-Keep assertions.
- Running the folder unfiltered could load photo fixtures. Screen the tracked test source for fixture loaders and exclude the three files that load shop photos.
- Photo bytes, live routing, provider spend, safety guards, latency, and product bundles cannot be affected by this Vitest-only mock. Check the Review folder, saved-Look catalogue digest and both TypeScript configurations. Record the revision and counts together.

The clean baseline hit the predicted mount failure in all seven cases. The corrected fixture passed all seven. No held-out paths were listed or opened.

## Cause and scope

`7e143c158` merged the Pause/Resume work onto main. Its commit `9f9c4e4a0` called `useProjectMethodRunControls` from `ReviewJob` on mount and added a coordinator mock to `ProjectMethodReview.test.tsx`. The hook was introduced in `3efe3bdd0` and reads the coordinator even for a completed job. The Undo All fixture first reaches the failure through `ReviewJob` → `useProjectMethodRunControls` → `useAutomationJobCoordinator`.

`518cdebd9` adds the same hoisted coordinator mock at `src/ui/projects/project-methods-lazy/ProjectMethodReview.undoAll.test.tsx:15`. The four inserted lines are fixture setup. The existing Undo All cases and production code are byte-identical to the baseline.

## Results

Node 24.20.0. All commands ran through the shared test slot.

| Check | Result |
| --- | --- |
| Isolated Undo All on `40a5d0f31` | 1 file failed, 7 tests failed. All seven threw `AutomationJobCoordinatorProvider is missing.` at mount. Vitest duration 2.31 s. |
| Isolated Undo All after the mock | 1 file passed, 7 tests passed. Vitest duration 2.82 s. |
| Review folder with photo-loading files excluded | 33 files passed, 502 tests passed. Vitest duration 11.18 s. |
| `methodLocalCatalog.test.ts` | 1 file passed, 15 tests passed. |
| `npm run typecheck` | Exit 0. |
| `npm run typecheck:scripts` | Exit 0. |

The focused command in both arms was `npx vitest run src/ui/projects/project-methods-lazy/ProjectMethodReview.undoAll.test.tsx --reporter=verbose`. The folder command was:

```sh
npx vitest run src/ui/projects/project-methods-lazy \
  --exclude src/ui/projects/project-methods-lazy/projectMethodShare.test.ts \
  --exclude src/ui/projects/project-methods-lazy/projectMethodBrandMarks.test.ts \
  --exclude src/ui/projects/project-methods-lazy/projectMethodSampleSubject.test.ts
```

Some passing folder tests emitted jsdom canvas warnings. Verification covered the test fixture and its existing assertions. Browser, production build, and live engine checks were outside that scope. Provider spend was $0.
