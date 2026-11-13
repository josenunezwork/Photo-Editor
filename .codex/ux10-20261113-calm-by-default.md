# UX10 — calm by default

READ FIRST: `AGENTS.md`, `PLAN.md` (Open work), `.codex/ask6-uncluttered-ask.md`, and the Architecture section for your
surface. Lanes under `src/ui/automation` also read `docs/agents/automation-contracts.md`.

Owner direction, 2026-11-13: "its alot going on and almost cluttered feeling"; run improvement rounds across the whole
app's UI. This is the first. One idea: **a surface shows what the current content needs, and the rest is one step
away.** A control that organises twenty things does not appear for one.

## Why (measured in the running app, 1440×900, flattened sample, one layer, two history entries)

- **Ask after one request** shows a three-way view switcher, an involvement select with its sentence, two status
  sentences, **Reviewed Areas…**, **Follow This Edit…**, a disabled **Compare Two Treatments** with a two-line
  explanation, **Latest Request**, **Stop** and a disabled **Mark Area** with its explanation — above the box. ASK6
  cleared the first screen; one send brings the clutter back.
- **A request the on-device route cannot make**, typed while an engine is offered, is answered on-device ("needs your
  answer") and the words do not reach the engine's request box.
- **A failed engine request** shows "Current Task Status", "Current task blocker", "The current action could not be
  completed." and a paragraph beginning "Inspect any retained result and the unmet requirements. This status does not
  establish whether a retry will succeed." The actual cause ("The planner request failed: …") is only inside
  **Details → Activity**. The only action is **New Task**, which asks for confirmation and then forgets the words and
  the photo.
- **The engine's setup** puts five "Region-aware starters" between the request and the attach row. **Details** carries
  paragraphs such as "Inspection counts are admitted requests, not distinct image views delivered to the model…".
- **Layers, one layer:** blend and opacity, a name row, **Search layers**, a counter-and-filter row, **Select
  Matches** / **Add Matches**, **Review Selected Layers · 1 layer**, **Layer Tools**, the layer, a full-width **Move
  Layer** button, then the toolbar.
- **History, two entries:** four buttons, **Save These Steps as a Recipe…**, a search box, "Focus a result" with nine
  filter chips, Undo and Redo counters, a memory meter, and a Snapshots section with two explanatory paragraphs.
- **Color:** field, hue, FG/BG, hex with four icons, RGB and HSV fields, a contrast row with four icons, **Compare
  Captured Colors…**, pinned readouts with a paragraph and an empty-state box, swatches, saved colors.
- **Shell:** with the editor panels shown, Ask's "needs your answer / Open Ask" card sits on top of the contextual
  **Next** strip at the bottom left. The engine's printed link opens the Start screen, not Ask.

## Lanes

Six lanes, one worktree each, split by file so the branches merge by line.

| Lane | Surface | Owns |
| --- | --- | --- |
| **A** | Ask after a request | `src/ui/automation/agentRun/creative/**` |
| **B** | Engine panel | `src/ui/automation/agentRun/generalImage/**`, `docs/manual/general-image-editing.md` |
| **C** | Layers panel | `src/ui/panels/LayersPanel.tsx`, `LayerWorkflowFilters.tsx`, `LayerSelectionWorkspace.tsx`, `LayerMoveDialog.tsx`, their copy and tests |
| **D** | History panel | `src/ui/panels/HistoryPanel.tsx`, `src/ui/panels/history-*-lazy/**`, History* helpers in `src/ui/panels/`, their tests |
| **E** | Color panel | `src/ui/panels/ColorPanel.tsx`, `src/ui/panels/color/**`, `src/ui/panels/color-comparison-lazy/**`, their tests |
| **F** | Shell seats and entry | `src/ui/layout/**`, `src/ui/canvas/**`, `src/lib/shell/**` — only the lines the two items below need |

### A — Ask after a request

1. After a first request the view switcher and the involvement control stay in **More Options** (as before one);
   they do not return to the header.
2. Above the box a person sees the conversation and at most one pending decision. An action that is unavailable is
   not rendered, and its explanation goes with it. **Reviewed Areas…**, **Follow This Edit…**, **Latest Request**,
   **Compare Two Treatments** and **Mark Area** move into **More Options**, unless one of them is the answer to the
   pending question — then it is the one decision. **Stop** shows only while something is running.
3. One status sentence, not two.
4. When the on-device route answers that it cannot make the change and an engine is offered or connected, the reply
   is one sentence and one button that opens the engine panel with the person's words carried into it (the
   request-from-Ask path lane B's panel already accepts through `initialGoal`). ADR 0097 stands: a first engine
   request still needs the person's own Start.

### B — Engine panel

1. **A failure says what failed.** The visible status is the cause the activity log already holds, in one sentence,
   then the next step. The headings "Current Task Status" and "Current task blocker" and the generic paragraph go;
   whatever fact they carry that is not otherwise shown moves into **Details**.
2. **Try Again** is the primary action after a failure: it starts the same request with the same photo and the same
   choices, by the person's click, with the sharing sentence still visible. Starting over asks for confirmation only
   when there is something to lose (a result not yet kept, or a queued direction). **New Request** keeps the words in
   the box.
3. The "Region-aware starters" sit in one closed disclosure, or show only while the request box is empty — choose
   the one that fits the existing rules and say which.
4. Inside **Details**, each explanatory paragraph becomes at most one short sentence beside the numbers it explains,
   or a closed "About these numbers" row. No fact is dropped.
5. The remaining "task" and "assignment" words a person can read become "request" (buttons and the sentences that
   name those buttons change together). Identifiers, protocol fields and test ids do not change.
6. `docs/manual/general-image-editing.md` describes the setup, running and result views as they now are.

### C — Layers panel

1. With fewer than eight layers and no active search or filter, the search box, the counter-and-filter row and
   **Select Matches** / **Add Matches** are not shown; one small **Find Layers** control reveals them and they stay
   until dismissed. At eight or more layers, or while a search or filter is active, they show as today.
2. **Review Selected Layers** shows only when more than one layer is selected.
3. **Move Layer** becomes a control in the panel's bottom toolbar with the same accessible name and behaviour, if it
   is a launcher; if it is something else, leave it and report what it is.

### D — History panel

1. With fewer than twelve entries and no active search or filter, the search box and the "Focus a result" chips are
   not shown; one **Find in History** control reveals them. Chips whose count is zero are not rendered.
2. The Undo and Redo counters and the memory meter become one quiet footer line.
3. **Save These Steps as a Recipe…** moves into a small overflow next to **Clear** and **Copy**.
4. Snapshots: the explanation is one sentence; the empty state is one line with **New**.

### E — Color panel

1. In the Essentials workspace the panel shows the field and hue, FG/BG with swap and reset, hex, and swatches.
   RGB and HSV fields, contrast, **Compare Captured Colors…**, pinned readouts and saved colors sit in one **More**
   disclosure whose open state is remembered. In the Pro workspace the panel is as today. Read the workspace through
   the existing experience-mode module (`src/lib/shell/experienceMode.ts`); do not add a second source of truth.
2. A section that is empty shows one line, not a paragraph and a box.

### F — Shell seats and entry

1. Ask's peek card ("…needs your answer / **Open Ask**") and the contextual **Next** strip never overlap at any
   width the census tours. Seat them so both are fully visible, or let the card take the strip's place while it is
   present.
2. Opening the engine's printed link (`#engine=…`) lands in Ask with a document or the Start choices as they are
   today, not on the Start screen with Ask closed. If the code that consumes the link is outside your files, do not
   edit it: report the function and the one-line change.

## Constraints for every lane

1. Presentation and routing. No change to pixels, history semantics, persisted records, the worker protocol, consent
   or spending defaults, command ids, test ids, or what any command does.
2. Everything hidden stays reachable in one step by pointer and keyboard, and stays reachable to assistive
   technology once revealed. Nothing that reports a failure, a refusal or a pending question is hidden.
3. Thresholds (eight layers, twelve entries) are single named constants.
4. Work only in your worktree; `pwd` before the first edit. No dev server. You may run ONE Playwright file at a time
   for your own surface with a private port band (`E2E_PORT_BASE=<your band> npx playwright test tests/e2e/<file>
   --project=<real project>`), read-only: do not edit `tests/e2e/**`. No complete unit corpus, no `npm run gate`.
5. Do not edit `PLAN.md`, the changelog, `.codex/**`, `tests/e2e/**`, or
   `scripts/featureProjects/workingSet/editor-source.json`. Do not run `git stash` in any form (stashes are shared
   across worktrees).
6. Do not delete an `eslint-disable` comment, weaken a test, or delete a test whose behaviour still exists; a test
   pinning removed presentation is rewritten to pin the new presentation. New visibility rules get tests in both
   directions (hidden below the threshold, shown at it, shown while a filter is active).
7. Spec-then-falsify: where the code disagrees with this spec, build what is true and report the deviation with
   file:line.
8. Commit on your lane branch with explicit paths after `npm run verify:quick` is green and the unit tests beside
   your files pass.

## Report (each lane)

Commits; what changed per numbered item; every deviation with file:line; before and after counts of visible
controls for your surface in the measured state; every `tests/e2e/**` file that pins something you changed, found
by grepping for the copy CONSTANT names and test ids as well as the sentences; anything left undone and why.

## Integration (orchestrator)

Merge A–F; fix cross-lane seams; e2e repair on the merged tree; browser check of every surface above, including a
live engine request; re-pin the working set; `npm run gate` under Node 24.20.0; PLAN entry.
