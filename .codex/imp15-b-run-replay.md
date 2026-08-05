# IMP15 Lane B — Run Replay: step-through scrubber

Read `.codex/imp15-common.md` first. Branch: **`imp15-b-run-replay`**.

## Problem

A finished run is currently a row in `AgentRunHistoryPanel` plus a downloadable
receipt. There is no way to *walk* a run — to see, step by step, what it
observed, what it proposed, what executed, and how the document revision moved.
Verify absence first (`grep -rniE "replay|scrubber|stepThrough" src/`).

## Deliverables

### 1. `src/lib/automation/agent/agentRunReplay.ts` (+ `.test.ts`)

Pure builder: `AgentRunReceiptV1` (+ optional `AgentRunTelemetrySummaryV1`) →
frozen `AgentRunReplayFilmV1`.

```ts
export const AGENT_RUN_REPLAY_VERSION = 'agent-run-replay-v1' as const;
```

- One **frame** per receipt journal entry, in order, each carrying: index, turn,
  `kind`, `tool`, `outcome`, `sideEffect`, `revisionBefore`/`revisionAfter`,
  the derived revision delta, `summaryCode`, `errorCode`, and **enum-driven local
  copy** for a headline and a one-line detail. The copy tables are exhaustive
  `Readonly<Record<…, string>>` over the receipt's closed vocabularies — assert
  exhaustiveness at the type level so a new journal code cannot compile without
  copy.
- Attach the matching `inspections` entry to a frame when its
  `documentRevision` and scope line up; never guess an association.
- Derive per-frame **phase markers**: which frames are turn boundaries, which
  are mutations, which are the terminal frame. The UI reads these; it does not
  recompute them.
- A `summary` block: total frames, turns covered, proven mutations, terminal
  stage/status, and the count of frames the film could not caption (which must
  be zero for a well-formed receipt).
- Fail closed: a receipt that does not validate returns
  `{ status: 'unreadable', reason }` from a closed refusal set — never a partial
  film.
- **State the honest limitation in the module doc comment**: receipts carry no
  pixels, so this is a metric-and-event replay, not an image replay. Do not try
  to smuggle images into receipts.

### 2. `src/ui/automation/AgentRunReplayDialog.tsx` (+ `.test.tsx`)

A Radix `Dialog` (match the repo's existing dialog usage and tokens exactly).

- A frame card showing the current frame's copy, tool, outcome badge, revision
  delta, and inspection metrics when present.
- A position control: a Radix `Slider` plus **←/→** (frame), **Home/End**
  (ends), and **PageUp/PageDown** (turn boundaries, using the phase markers).
  Key handling must not fire while focus is in a text input.
- Optional auto-advance play/pause at a fixed, modest cadence. It must be **off
  by default**, must stop at the last frame, and must be **unavailable when
  `prefers-reduced-motion: reduce`** — not merely slower.
- A compact filmstrip of all frames (small marks, mutation frames visually
  distinct) that is decorative-with-labels, not the only way to navigate.
- One polite `aria-live` region announcing the current frame's headline; it must
  not thrash on rapid scrubbing (announce the settled frame).
- Renders `{ status: 'unreadable' }` as a plain explanatory state.

### 3. History-panel integration — `src/ui/automation/AgentRunHistoryPanel.tsx`

**Anchor: the per-row action group that already holds the receipt actions.**
Add one **Replay** action per row that opens the dialog for that entry. Keep the
edit to that action group; do not restructure the row, the list, or the panel's
state beyond the single piece of state that tracks which entry is open.

Lazy-load the dialog component (`React.lazy` / dynamic `import()`) so the panel
does not pull it in until used, matching how the codebase already defers heavy
surfaces.

## Out of scope

Re-executing a run, editing a run, exporting the film, and any image capture.
