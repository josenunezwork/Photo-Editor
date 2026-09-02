# IMP13 Lane B — Move the editor surface behind the hub's lazy boundary

READ FIRST: `AGENTS.md`, then `PLAN.md` (IMP8 "PM-first shell" and the IMP12 bundle-budget
paragraph), then `.codex/imp13-a-automation-unpin.md` — **Lane A merges to `main` before this
lane starts.** Rebase onto post-Lane-A `main` first; do not begin against the pre-Lane-A tree.

## Why this lane exists

Lane A takes `src/lib/automation` (1189 kB raw) out of the entry chunk, which should clear the
**entry** budget. It does nothing for the **total** overage (942.99 vs 720.00 kB gzip, ~223 kB
over). The next-largest entry occupants are the editor surface itself:

```
586.5 kB raw  src/ui/canvas       — CanvasView.tsx 278.4, useCanvasInteraction 102.3, useDocumentIO 87.4
377.8 kB raw  src/ui/panels       — PropertiesPanel 144.7, LayersPanel 81.2, ColorPanel 63.3
347.8 kB raw  src/ui/layout
```

Since IMP8 the hub is the front door. `editorStore.hubOpen` initialises to **true** with the
documented invariant `document === null ⇒ hubOpen === true` (`src/state/editorStore.ts:1354-1360`),
and `AppShell` gates the entire editor out of the render while it holds:

```tsx
{zenMode || hubOpen ? null : <ToolOptionsBar />}
{zenMode || hubOpen ? null : <Toolbar />}
{zenMode || hubOpen ? null : <DocumentTabStrip />}
{hubOpen ? null : zenMode ? ( ... <CanvasView /> ... )}
{zenMode || hubOpen ? null : <StatusBar />}
```

So on every cold boot the app downloads, parses, and executes the whole editor in order to render
a screen that contains none of it. That is the shape a lazy boundary exists for.

**Offline cost is zero.** `vite.config.ts` emits `precache-manifest.json` listing *every* emitted
asset except sourcemaps, and the service worker warms them all at install (`vite.config.ts:100-124`).
Splitting a chunk therefore does not add a network dependency for an offline user — it only moves
parse/execute off the boot path. Say so in the report; it is the crux of why this is safe.

## Goal

Render the hub without loading the editor. Target: **total ≤ 720 kB gzip**, or as close as the
graph honestly allows. Report the number you actually reach; do not tune the budget constants
(Lane D owns `scripts/check-bundle-budget.ts`).

## Constraints — read all of them before designing

1. **The editor must feel instant on open.** A `lazy()` boundary that only starts fetching when
   the user opens a document adds a visible stall. Prefetch the editor chunk once the hub is idle
   (`requestIdleCallback`, falling back to a timeout) so the chunk is warm before it is needed. The
   boundary is about *boot cost*, not about *lazy in the user-visible sense*.

2. **`CanvasView` owns the WebGL2 compositor and the layer resource bridge.** Mount/unmount timing
   changes are dangerous: the compositor allocates GPU textures and the resource bridge is
   registered into `editorStore`. Verify that entering the hub from an open document (and back)
   does not dispose-and-recreate the GL context or orphan textures. If your boundary would unmount
   `CanvasView` when the hub opens over an existing document, that is a **behaviour change** —
   the current code keeps it mounted-but-not-rendered in some paths. Preserve today's semantics.

3. **Zen mode is a second entry path.** `zenMode` hides chrome but still renders `CanvasView`.
   Whatever boundary you draw must be correct for the `zenMode && !hubOpen` branch, not just the
   common one.

4. **Suspense fallback must not flash.** Use `fallback={null}` consistent with the existing
   `AutomationWorkspaceHost` boundary (`AppShell.tsx:372`), or a skeleton that matches the editor
   chrome's grid rows so the layout does not jump.

5. **e2e specs open documents immediately.** Both Playwright projects (87 default + 69 agent) drive
   the editor right after load. Expect to find specs that assume a synchronously-present canvas or
   toolbar. Fix by waiting on a real readiness signal, **not** by inserting sleeps — see the
   `AGENTS.md` guidance and the event-driven agent-kit precedent from IMP12 Plan D.

## Suggested design (deviate with justification, recorded in the report)

One `src/ui/layout/EditorSurface.tsx` holding the chrome + canvas subtree that `hubOpen` currently
gates, `lazy()`-imported by AppShell behind a single `<Suspense>`, plus an idle prefetch kicked off
from the hub. Keep `AppShell` as the grid/keyboard/isolation owner — it should get *smaller*, not
become a router.

> **DEVIATION (implementation, 2026-08-04): the suggested boundary was infeasible as written.**
> This spec assumed the hub and the editor surface were siblings that `AppShell` gates. They are
> not: `ProjectHub` renders **inside `CanvasView`** (`CanvasView.tsx` ~6189) as a full-bleed
> sibling of the always-mounted canvas, receiving ~14 props wired into `useDocumentIO` and the tab
> machinery, including a file-picker flow whose hidden `<input>` lives in `CanvasView`'s subtree
> and depends on user activation. An `EditorSurface` boundary around "chrome + canvas" would have
> put the hub's own host behind the chunk it was supposed to render without — and extracting the
> hub from `CanvasView` is exactly the mount-semantics change constraint #2 forbids.
>
> Boundary drawn instead: `src/ui/layout/EditorChrome.tsx`, a barrel re-exporting the five chrome
> components `AppShell` already conditionally renders on `!hubOpen` (`Toolbar`, `ToolOptionsBar`,
> `StatusBar`, `DocumentTabStrip`, `PanelDock` — the last pulling the entire panel graph), each
> `lazy()`-imported from the same module so Rollup emits one chunk; plus `ExportDialog` mounting
> on first open, and MenuBar's `recipes.ts` imports moved into the three callbacks that read them.
> `CanvasView`, `useCanvasInteraction`, `useDocumentIO`, and the engine remain in entry by design.
> Result: entry 361.96 → 269.05 kB gzip; total 949.26 → 953.51 kB (splitting overhead). The
> total ≤ 720 goal is **not reachable by splitting at all** — moving bytes between chunks cannot
> shrink their sum. That reconciliation is Lane D's, as the Goal section already implied.

Panels are a plausible second boundary (`PropertiesPanel` alone is 144.7 kB raw) but they live
inside `PanelDock` and restore from persisted layout, so treat them as a **follow-up only if the
first boundary misses the target** — and say so rather than half-landing it.

## File ownership (lane isolation)

Lane B owns `src/ui/layout/AppShell.tsx`'s **render body**, `src/ui/canvas/**`, `src/ui/panels/**`,
and any new `src/ui/layout/EditorSurface.tsx`. Lane A already owns AppShell's import/provider
region and `vite.config.ts`; since Lane A merges first, you inherit its version — do not revert it.
Lane C is engine-side and cannot conflict.

## Acceptance

- `npx tsx scripts/check-bundle-budget.ts` total gzip **reported**, with the delta from
  post-Lane-A `main`. Under 720 kB is the goal; short of it, state how short and why.
- Hub cold boot does **not** fetch the editor chunk (prove it — a network assertion, not prose).
- `npm run typecheck` and `npm run build` clean.
- Full `npx vitest run` green.
- Both Playwright projects green: default (87) and agent (69). Any spec you touch must be waiting
  on a genuine signal; **no `waitForTimeout`**.
- `npm run automation:check`, `npm run automation:artifacts:check`, `npm run docs:check` green.
- Manual GL check: open a document → open the hub → return to the document. No context loss, no
  console error, no texture leak.

## Report

Before/after total gzip and chunk count, where you drew the boundary and why, what the idle
prefetch costs, and the evidence that the GL lifecycle is unchanged.
