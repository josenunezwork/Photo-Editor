# IMP58 — The five findings the module report card ranked worth doing

## Why

A full module grading pass (2026-08-21, `main` @ `c40bfe5`) scored 32 modules on proof, structure,
hygiene, and contract. The repository graded **B+ overall** with an inverted profile: the automation
subsystem is the best-engineered code here, and the photo editor's own React surface is the weakest.
Five findings were ranked worth acting on. This milestone does all five.

Measured entry state: `npm run test:coverage` — 838 files / 10,806 tests / 343 s, every threshold
green, 71.53% statements / 84.44% branches / 82.17% functions. `npm run lint` — 134 warnings, 0
errors, every warning `react-hooks/exhaustive-deps`. `npm run typecheck` — clean.

## The five

### 1. The 0%-coverage editor UI

Eleven plain-React files have never been loaded by a unit test. Six are the named scope:

| file | lines | statements |
|---|---:|---:|
| `ui/panels/LayersPanel.tsx` | 2,460 | 0% |
| `ui/layout/ToolOptionsBar.tsx` | 2,039 | 0% |
| `ui/dialogs/ExportDialog.tsx` | 1,215 | 0% |
| `ui/panels/ProjectPanel.tsx` | 665 | 0% |
| `ui/panels/NavigatorPanel.tsx` | 481 | 0% |
| `ui/panels/ScopesPanel.tsx` | 157 | 0% |

Five smaller ones are included because they are the same defect and cost little:
`ui/layout/Toolbar.tsx` (360), `ui/dialogs/TextLayerDialog.tsx` (240), `ui/layout/StatusBar.tsx`
(241), `ui/layout/DocumentTabStrip.tsx` (143), `ui/layout/AutosaveProtectionIndicator.tsx` (50).

**These are not untestable.** None owns a WebGL context, a rAF loop, or a pointer-capture lifecycle —
the three reasons `CanvasView` genuinely resists a Node test. They render from the store, a context,
and props.

**The bar is behaviour, not coverage.** A test that renders a component and asserts it did not throw
buys a coverage number and nothing else. Every test added here must fail if the behaviour it names
regresses, and each lane proves that by mutation: break the source, watch the test go red, restore.

### 2. The three ungated coverage globs

`vitest.config.ts` instruments `src/engine/**`, `src/tools/**` and `src/app/**` and gates none of
them, carrying `TODO(owner): set measured floors after the next coverage run`. That run happened.
Floors, measured and rounded down as the existing gates were:

```
'src/engine/**': { statements: 64, branches: 82, functions: 55, lines: 64 }
'src/tools/**' : { statements: 92, branches: 85, functions: 94, lines: 92 }
'src/app/**'   : { statements: 76, branches: 79, functions: 58, lines: 76 }
```

The `src/ui/!(automation)/**` floor is re-measured and ratcheted at the end of this milestone, since
finding 1 raises it. Nothing here lowers an existing threshold.

### 3. `AgentRunWorkspace.tsx`, 9,203 lines

**IMP54 examined this and declined it, and that refusal is half right.** Its finding holds: the file
is a 446-line preamble plus **one 8,577-line component body**, so there is no module-scope code left
to lift out, and `run()` is a 2,361-line serial async state machine bound to 93 refs across 949
read/write sites. Splitting *that* is a program with a known failure mode — commit `8e03623` shipped
exactly that regression on `CanvasView`, where a lifetime-scoped Proxy froze `DocumentTabStrip`
because React context propagates by identity.

What IMP54 did not separate is that the body is not all one risk class. The trailing ~1,600 lines are
the JSX return, and a JSX region that reads only values already computed above it can become a
presentational component taking those values as explicit props. That is a compile-checked move: get
the props wrong and it fails to build, not at runtime.

**Binding constraints for this lane:**
- Behaviour-neutral. The 72 existing unit files (625 tests) and `test:e2e:agent-run` (87 browser
  tests) are the proof, and both must be as green after as before.
- No hook may move, be added, or be removed inside `AgentRunWorkspace`. Hook order is load-bearing.
- Extracted components take explicit props and declare no state, no effects, and no `React.memo`.
- `run()`, `executeProposal()`, and the ref spine are out of scope. Stop rather than force one.

### 4. The layering inversion

`src/lib/automation/recipe/editorCommands.ts:6` imports `photoActionCommandParameters` from
`@/ui/canvas/pixelOps/wholeLayerFilterParams`. AGENTS.md:121 says `src/lib/automation` is UI-neutral;
this is the only production file in the repository that breaks it.

**The destination is `src/lib/`, not `src/lib/automation/recipe/`.** The obvious move would put the
table inside the recipe catalog — but `MenuBar.tsx` imports `WHOLE_LAYER_FILTER_PARAMS` eagerly, and
`scripts/check-bundle-budget.ts` forbids the entry chunk from reaching every module of the recipe
catalog. That move trades a layering violation for a bundle-gate failure. The table is pure data with
a type-only dependency on `editorCommands.ts`, so `src/lib/wholeLayerFilterParams.ts` satisfies both:
`lib/automation` may import it, and the entry chunk may too, exactly as it does today.

### 5. `ui/hosted` has no unit test

Five files, 1,488 lines, 1.13% statements, 0% branches, 0% functions — the only module in the
repository with no unit test of any kind. `HostedAccessGateImpl.tsx` alone is 1,155 lines. Two
Playwright journeys (`hosted-access.spec.ts`, `hosted-projects-sync.spec.ts`) are the whole safety
net, and they run only in the `chromium-hosted` project, which is not part of the default e2e run.

## Method

Seven file-ownership lanes in one shared worktree, each lane's work adversarially verified by a
second agent before it is accepted. No lane commits; no lane runs `git add -A` or
`git checkout -- <file>`; no lane edits a file another lane owns.

## Acceptance

- `npm run lint` — 0 errors, and no new warning outside the known `exhaustive-deps` backlog.
- `npm run typecheck` — clean. `npm run build` — clean.
- `npm run test:coverage` — every threshold green, including the three floors added by finding 2.
- `npm run test:e2e:agent-run` — as green as its 87/87 baseline.
- No bundle budget raised.
- Every new test proven to fail closed by mutation, recorded per lane.
