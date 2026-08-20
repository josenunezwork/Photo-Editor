# IMP54 — God-component decomposition, and what the render-cost claim actually is

## Why

A codebase audit ranked this the worst structural problem in `src/ui`:

> AgentRunWorkspace.tsx is one 8,306-line component, CanvasView.tsx one 6,926-line component,
> MenuBar.tsx 4,085 lines subscribing to whole `document`/`history` objects so every mutation
> re-renders it. These are also the three most-touched files of 2026 — the merge-conflict tax on
> parallel work is real. Zero `React.memo` anywhere in `src/ui`.

Two of those three claims survive contact with measurement. One does not, and this milestone says so
rather than shipping churn to satisfy it.

## What was verified before anything was changed

**The size and churn claims hold.** `AgentRunWorkspace.tsx` 8,911 lines, `CanvasView.tsx` 8,687,
`MenuBar.tsx` 4,962. 2026 commit counts: CanvasView 137, MenuBar 117, AgentRunWorkspace 90 — the top
three UI files — and **77 commits touched two or more of them**. Zero `React.memo` in all of `src/ui`
is exactly true.

**The render-cost claim is overstated, and the real hot path is somewhere else.** MenuBar was
instrumented in a real browser with a render counter and a synchronous timer around the menu memo:

| scenario | renders | menu-tree rebuilds | ms per rebuild |
|---|---|---|---|
| 5 × duplicate layer | 22 | 14 | 0.31 |
| 8 × select all | 26 | 20 | 0.28 |
| 5-notch wheel zoom | 16 | **0** | — |

So a mutation does re-render MenuBar and does rebuild the ~1,550-line menu tree — but a rebuild costs
**a third of a millisecond**, not the frame-blowing cost the framing implies. An early measurement
that suggested 62 ms was wrong: it timed with `queueMicrotask`, which measures to the end of the
whole task rather than the memo body. It was rerun synchronously before any conclusion was drawn.

**Where the waste is actually paid** is not discrete commands but *slider drags*.
`withTransientRevision` (`src/state/editorStore.ts:1224`) returns `{ ...document, revision }` — a
brand-new Document object — on **every pointermove tick** of an effect or opacity drag. Every
whole-`document` subscriber therefore re-renders per frame: MenuBar, `PanelDock`, and through it all
eight panel bodies, none of which are memoized. That is the target worth having, and it is a
different target from the one the finding names.

## What this milestone does

### 1. A structural pin on the menu tree, so decomposition is provable

`MenuBar.commandCatalogPin.test.tsx` pins command *ids* and side-effect class — the automation
fingerprint. It deliberately says nothing about what an operator sees, so labels, separators,
nesting, shortcut hints, checked state, and every `disabled` flag could all change with it green.

`MenuBar.menuTreePin.test.tsx` closes that gap: it renders the real component across four surfaces
(essentials/pro × document/no-document, plus hub-open), captures the entire tree the `Dropdown`
primitive receives, and pins **1,230 rows** to `MenuBar.menuTreePin.json`. All four surfaces were
verified to genuinely differ, and the pin was proven to fail closed by deleting a single `-`
separator. Any menu refactor now has to prove itself.

### 2. MenuBar's menu memo no longer depends on two whole objects

The 1,551-line memo listed `document` and `history` among ~203 dependencies while using **exactly
three facts** from them: `document.guides.length`, `history.undoStack.length`,
`history.redoStack.length`. Those are now derived at component scope (`hasGuides`, `canUndo`,
`canRedo`) and the objects are out of the array.

**This is hygiene, not a measured win, and the milestone says so.** Rebuild counts before and after
are identical (20 for the same 8 operations), because eight `*Meta` values in the dep array come from
lib helpers that return fresh object literals keyed on `document`, so they carry the dependency
transitively. Removing the objects is still right — a 1,551-line computation should not claim to
depend on a whole document to read one array length — but it does not by itself fix the drag path.

### 3. The safest real extractions

Chosen from a per-file seam analysis, ordered by risk, and deliberately *not* the biggest blocks:

- **MenuBar** — `paletteDisabledReason`, a ~265-line pure title→reason dispatcher that lived inside
  the memo for no reason, moves to `src/ui/layout/menuBar/paletteDisabledReason.ts`.
- **CanvasView** — three module-scope, zero-closure groups (overlay painters, export-region pixel
  math, snapshot/PNG encode, ~1,000 lines total). These sit *outside* the component; a mistake here
  cannot silently change behaviour, it fails to compile.
- **Panels** — `React.memo` on `ColorPanel` and `ChannelsPanel`, the two dock bodies rendered with
  zero props whose wasted re-renders are provably total, plus narrowing `PanelDock`'s own
  whole-object subscriptions to the scalars its badges need.

### 4. Two negatives, recorded so nobody spends a day on them

- **`LayerRow` is not memo-ready.** Its call site passes **sixteen inline arrow functions**
  (`onDragStart`, `onDrop`, `onKeyDown`, `onRenameStart`, …). `memo(LayerRow)` would compare a fresh
  function identity on every prop and never bail out. It needs every callback stabilised first;
  memoizing it as-is is pure cost. `EffectRow` in `PropertiesPanel` has the same shape with eleven.
- **`visiblePanelIds` is not the culprit it looks like.** It is assigned from a plain call in the
  dep array, which reads like a fresh array per render — but `visiblePanelDockPanelIds` returns one
  of two module-level constants, so it is already stable. It was checked before being "fixed".

## What is explicitly NOT done, and why

**CanvasView's component body is not split.** The repo has been here: commit `8e03623` took the file
from 10,991 to ~6,100 lines by extracting `useCanvasInteraction`, `useDocumentIO`, and
`useAgentCanvasGateway` — and that extraction **shipped a production regression** (PLAN.md:5479-5484)
where a Proxy registered once for the component's lifetime froze `DocumentTabStrip` mid-transition,
because React context propagates by identity. IMP17 subsequently declined further CanvasView
splitting outright (PLAN.md:6140). The file has since grown back to 8,687 through feature work.

What remains inside the component is what is coupled to the WebGL2 lifecycle, the two rAF loops, and
the shared `dirtyRef`/`compositorRef`/`latestRef` triad. Splitting that is a program with a known
failure mode, not a milestone. The module-scope extraction here is a deliberately different category.

**AgentRunWorkspace is not split either**, and the reason is the opposite of the assumption: its
view-model extraction has *already happened*, aggressively. It imports 291 symbols from 111 modules,
133 of them from `src/lib/automation`, and ~10,040 non-test lines already live under
`./runWorkspace/`. What is left is an authority/orchestration spine — 93 refs across 949 read/write
sites, refs deliberately read during render, promise-resolver refs bridging render and async, and
observable effect ordering. `run()` alone is 2,258 lines of one serial async state machine. It is big
because the surface is big, not because logic is misplaced.

**The slider-drag path is diagnosed but not fixed here.** The mechanism is recorded above. Fixing it
means either making the eight `*Meta` memos stable across transient revisions or giving whole-document
subscribers an equality function that ignores transient revision ticks — and the second one risks
freezing exactly the previews the transient revision exists to drive. That wants its own milestone
with its own before/after frame timings, not a hurried change at the end of this one.

## Acceptance

- `npm run typecheck`, `npm run build`, `npm test`, `npm run docs:check` green.
- The menu-tree pin and the editor-command catalog pin are both **unchanged** — every extraction is
  behaviour-preserving by construction, not by assertion.
- `MenuBar.memoDeps.test.ts` stays green without being weakened (its `deps.size > 100` assertion and
  its canary both still mean what they meant).
- Bundle gate green with no constant raised: nothing here crosses a chunk boundary.
