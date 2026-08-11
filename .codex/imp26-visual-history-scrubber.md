# IMP26 — Visual history scrubber

## Read first

Binding, in order:

1. `AGENTS.md` — stack, architecture, directory layout, design tokens, guardrails.
2. `CLAUDE.md` — working agreement.
3. `PLAN.md` — improvement-phase status and the bundle-budget gate.
4. `docs/ARCHITECTURE.md` — model, state, rendering, UI, file IO map.
5. `docs/USER_GUIDE.md` — the "Workspace And Panels" and history sections you will be updating.

## The problem

`src/ui/panels/HistoryPanel.tsx` is 874 lines and renders **zero images**. It is a text-only
timeline with bookmarks, filters, phases, and a memory stat.

Every other panel that lists document state has thumbnails — `ProjectPanel.tsx`,
`LayersPanel.tsx`, `NavigatorPanel.tsx`. The Agent Run surface has a full before/after diff viewer
with a difference heatmap (`src/ui/automation/AgentDiffViewer.tsx`).

So when the agent edits the document the operator gets pictures, and when the operator edits it
themselves they get a list of words. Close that gap.

## What to build

Two features on the existing history timeline.

### 1. Thumbnails on history entries

Each history row gains a small composite thumbnail of the document state **at that entry**.

### 2. Hover/focus scrub preview

Hovering a history row (or focusing it via keyboard) previews that state on the main canvas
**without committing anything**. Leaving the row restores the live state. Clicking still performs
the existing jump-to-entry behaviour, unchanged.

This is the "scrub" — the operator sweeps down the timeline and watches the canvas walk backwards
through their own edits.

## Existing machinery to build on — do not reinvent

- `src/ui/canvas/boundedCompositeSnapshot.ts` — `createExactCompositeSnapshot` and
  `encodeBoundedCompositeSnapshot`. This is the composite-capture path. Use it.
- `src/lib/historySummary.ts` — `HistoryState`, `HistoryMemoryUsageMeta`, and
  `historyMemoryUsageMeta()` at line 106. History memory is **already accounted and displayed**
  (`HistoryMemoryStat` at `HistoryPanel.tsx:743`).
- `src/state/editorStore.ts` and `editorStore.byteAdmission.test.ts` — the project's existing
  byte-admission discipline. Thumbnail bytes are subject to it like everything else.
- `src/ui/automation/AgentDiffViewer.tsx` — existing precedent for presenting document states as
  images inside a panel. Match its visual language.

## Hard constraints

These are the parts most likely to be got wrong. Treat each as a requirement, not advice.

**Never generate a thumbnail on the edit hot path.** History pushes happen on every user edit.
Capturing or encoding a composite synchronously inside a push would make the whole editor feel
slow. Generation must be lazy and off the push path: on panel open, on row visibility, or on
demand. Prove this with a test that pushes history entries and asserts no capture occurred.

**Bound the cache and account for it.** Use a bounded LRU keyed by history entry id, evicting
least-recently-shown first. Thumbnail bytes must be included in `historyMemoryUsageMeta()` so the
existing memory stat stays truthful — a memory meter that silently under-reports is worse than no
meter. Pick a small longest-edge dimension (96–128 px) and state the chosen number and the cache
byte ceiling in a comment.

**Scrub preview must not mutate the document.** No history entry, no revision bump, no store
commit, no undo-stack effect. It is a render-only overlay of a past state. Add a test asserting
that entering and leaving scrub preview leaves the document revision and history length exactly
unchanged.

**Degrade gracefully when the renderer is unavailable.** The composite cannot always be read —
hidden pane, lost WebGL context, nothing composited yet. This project already models that failure
(`run-canvas-unavailable`). A thumbnail that cannot be produced renders as the existing text row
with a neutral placeholder. It must never throw, never block the panel, and never retry in a loop.

**Cancel in-flight work.** Closing the panel, switching documents, or clearing history must abort
pending thumbnail generation. Use the same `AbortSignal` discipline used elsewhere in the codebase.

**Keyboard parity, not hover-only.** Hover is not an accessible interaction. Focusing a history row
via keyboard must produce the same scrub preview as hovering. Respect
`prefers-reduced-motion` for any transition between previewed states.

**Do not regress the bundle gate.** `PLAN.md` documents hard entry/boot/total budgets. Measure
before and after and report both. If this pushes a budget red, lazy-load the thumbnail machinery
rather than raising the budget constant — do not touch the budget constants.

## Do NOT touch

- The bundle budget constants or the WASM path/hash allowlist gate.
- The existing click-to-jump behaviour, bookmarks, filters, or phase grouping in `HistoryPanel`.
- Anything under `src/lib/automation/` — this is a human-facing feature and shares no code with
  Agent Run.
- The undo/redo semantics in `editorStore.ts`.

## Docs

- `docs/USER_GUIDE.md` — document the scrubber in the history section, including the keyboard
  interaction and the fact that preview does not commit.
- `PLAN.md` — add an IMP26 entry with acceptance criteria and resulting status.
- If you add a user-visible setting (e.g. "show history thumbnails"), document it and default it
  **on**, with the opt-out reducing memory to zero.

## Verification

    npm run typecheck
    npm run build          # tsc -b && vite build — zero errors
    npx vitest run

Report actual output for each. Note that `scripts/agent-run-gemini-canary.test.ts` has **one
known pre-existing failure** unrelated to this work (an empty replay corpus exits 0 where the test
expects 2) — it is failing at baseline, leave it alone, and do not count it against this change.

Acceptance criteria:

1. Typecheck and build clean; suite green except the one known pre-existing canary failure.
2. A test proves history pushes trigger no thumbnail capture.
3. A test proves scrub preview leaves document revision and history length unchanged.
4. A test proves a renderer-unavailable capture degrades to a placeholder without throwing.
5. Thumbnail bytes appear in `historyMemoryUsageMeta()` output.
6. Keyboard focus produces the same preview as hover.
7. Bundle measured before and after, both reported, no budget constant changed.

## Final report

State every file changed and why; the chosen thumbnail dimension and cache ceiling and your
reasoning; before/after bundle numbers; and anything in this spec that turned out to be wrong about
the existing code.
