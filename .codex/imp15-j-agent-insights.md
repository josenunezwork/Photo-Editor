# IMP15 Lane J — Agent Insights: the history ledger as a picture

Read `.codex/imp15-common.md` first. Branch: **`imp15-j-agent-insights`**.

## Problem

`agentRunHistoryStore.ts` retains up to 50 finished runs with their redacted
receipts and telemetry. Today that is a list of rows. It already contains the
answers to the questions people actually have — *which kinds of steps keep
failing? how many turns do my runs really take? what stops them?* — and nothing
surfaces them.

## Deliverables

### 1. `src/lib/automation/agent/agentRunInsights.ts` (+ `.test.ts`)

Pure aggregation: `readonly AgentRunHistoryEntryV1[]` → frozen
`AgentRunInsightsV1`.

```ts
export const AGENT_RUN_INSIGHTS_VERSION = 'agent-run-insights-v1' as const;
```

- **Terminal-status distribution**: count per status, bucketed by the panel's
  existing tone grouping (completed / stopped / attention) — import or mirror the
  panel's sets rather than inventing a second classification; if they live in the
  component, lift them into this module and have the panel import them, keeping
  the panel edit to that one import.
- **Per-tool table**: for each tool seen in receipts' journals, counts of
  `ok` / `rejected` / `failed` / `skipped`, and mutations proven. This is the
  headline insight — it shows which capabilities are actually working.
- **Stop reasons**: distribution of journal `errorCode` values, most frequent
  first, with the closed enum copy.
- **Effort**: mean and median turns to terminal, mean proven mutations per run,
  mean visual observations, and the distribution of turns used (a small
  histogram over the 1..8 range).
- **Provider latency**: mean of the per-run mean latencies, and the worst
  observed max — computed only over runs that actually had provider requests, so
  local/provider-free runs cannot skew it (Lane E introduces those; be robust to
  `requestCount === 0` regardless of merge order).
- **Trend**: for the histogram/latency series, an ordered oldest→newest sequence
  suitable for a sparkline, capped at the store's entry cap.
- A closed set of **derived observations** — short, factual, enum-driven
  statements gated on explicit thresholds and a minimum sample size (e.g. do not
  say anything about a tool seen twice). These describe; they never prescribe,
  never predict, and never recommend changing a safety setting.
- Integer/basis-point math throughout; no floats in the output. Empty input and
  single-entry input are first-class cases, not edge cases. Undecodable or
  schema-mismatched entries are **counted and excluded**, never silently
  dropped — expose the excluded count.
- Deterministic: same entries in the same order → identical output. Sorting must
  have explicit, stable tie-breaks.

### 2. `src/ui/automation/AgentRunInsightsPanel.tsx` (+ `.test.tsx`)

- Compact, hand-written inline **SVG** bars and sparklines — no charting
  dependency. Follow the repo's design tokens; never raw hex.
- Every chart has a text equivalent: an accessible name, and either a visible
  table or `aria-describedby` copy carrying the same numbers. A chart that only
  works visually is not done.
- Nothing animates under `prefers-reduced-motion: reduce`.
- Honest empty state ("no finished runs yet"), and a visible note when entries
  were excluded as undecodable.
- Keyboard reachable; no hover-only information.

### 3. History-panel integration — `src/ui/automation/AgentRunHistoryPanel.tsx`

**Anchor: directly above the run list, as a collapsible "Insights" section,
collapsed by default.** Reuse whatever list data the panel already loaded — do
**not** add a second read of the history store. Keep the edit to the inserted
section plus (if you lifted the tone sets) the one import change.

Lazy-load the panel component so the chart code is not pulled in until expanded.

## Out of scope

Persisting insights, exporting them, cross-device or uploaded analytics of any
kind (this data never leaves the browser — say so in the module doc comment and
in the UI), and any recommendation engine.
