# IMP15 Lane C — Run Compare: A/B two runs

Read `.codex/imp15-common.md` first. Branch: **`imp15-c-run-compare`**.

## Problem

People retry goals. "Was attempt 2 actually better than attempt 1?" is currently
answered by opening two JSON receipts side by side. Verify absence
(`grep -rniE "compareRuns|runComparison" src/`).

## Deliverables

### 1. `src/lib/automation/agent/agentRunComparison.ts` (+ `.test.ts`)

Pure: two `AgentRunHistoryEntryV1` values → frozen `AgentRunComparisonV1`.

```ts
export const AGENT_RUN_COMPARISON_VERSION = 'agent-run-comparison-v1' as const;
```

**Scalar axes** — one row each, with `left`, `right`, `delta`, and a closed
`verdict: 'left-better' | 'right-better' | 'equal' | 'not-comparable'`:
terminal status (categorical → `equal` / `not-comparable` only), turns used,
proven mutations, mutation authority consumed, visual observations, elapsed ms,
provider request count, mean provider latency, max provider latency.

Direction is **not universal** — encode it per axis explicitly (fewer turns to a
completed terminal state is better; more mutations is *not* inherently better, so
it is `not-comparable` unless the terminal statuses match). Do not fake a
scoreboard. Every axis carries enum-driven copy explaining what it means.

**Journal alignment**: align the two receipts' journals on the key
`(turn, tool, sideEffect)` using a deterministic LCS-style alignment with an
explicit node/step cap (state the cap as a constant; exceed it → the alignment
row degrades to `not-comparable` rather than running long). Emit paired rows
marked `same | changed | only-left | only-right`, where `changed` additionally
reports the outcome/errorCode difference.

**Inspection metric deltas**: where both runs have a whole-image inspection with
the same metric keys, report the basis-point delta per metric. Skip — never
interpolate — metrics present on only one side.

Fail closed: mismatched schema versions, undecodable entries, or comparing an
entry with itself return a coded `{ status: 'not-comparable', reason }`.

**Privacy**: the comparison must never surface `goalText` unless the caller
passes it explicitly for display; the pure module works on receipt + telemetry
only. Document this.

### 2. `src/ui/automation/AgentRunCompareDialog.tsx` (+ `.test.tsx`)

- Two-column aligned table with a sticky axis column; verdict rendered as a
  token-coloured badge with a text label (never colour alone — colour is not an
  accessible signal on its own).
- The journal alignment as a paired list with clear `only-left` / `only-right`
  gaps.
- Keyboard: full tab order, arrow-key row navigation within the table, Escape to
  close.
- Handles `not-comparable` as a first-class explanatory state.

### 3. History-panel integration — `src/ui/automation/AgentRunHistoryPanel.tsx`

**Anchor: the panel's list header/toolbar region.**
Add a **Compare** mode: toggling it lets exactly two rows be selected (a third
selection replaces the oldest), then a Compare action opens the dialog. Selection
state is local to the panel and never persisted. Keep the edit contained to the
toolbar region plus the minimal per-row selection affordance; do not restructure
the rows.

Lazy-load the dialog.

## Out of scope

Comparing more than two runs, comparing across documents (flag it as a caveat in
the UI when you cannot prove same-document — receipts carry no document identity,
so **say plainly that the comparison is of run shape, not of the same image**),
and any persisted comparison.
