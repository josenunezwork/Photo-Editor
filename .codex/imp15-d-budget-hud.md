# IMP15 Lane D — Live Budget HUD (burndown)

Read `.codex/imp15-common.md` first. Branch: **`imp15-d-budget-hud`**.

## Problem

`AgentRunTelemetryLiveViewV1` already tracks turns / mutation authority / visual
observations / elapsed / provider latency (`agentRunTelemetry.ts`), but the
workspace renders it as a thin text line next to `ElapsedMeter`
(`AgentRunWorkspace.tsx` ~line 4716). Nobody can see a run approaching its
ceiling until it hits one, and "agent-budget-exhausted" arrives as a surprise.

Read `agentRunTelemetry.ts` and the existing meter region **before** designing,
and reuse `ElapsedMeter` rather than reimplementing elapsed.

## Deliverables

### 1. `src/lib/automation/agent/agentRunBurndown.ts` (+ `.test.ts`)

Pure projection: `AgentRunTelemetryLiveViewV1` + `AgentRunBudgetV1` → frozen
`AgentRunBurndownV1`.

```ts
export const AGENT_RUN_BURNDOWN_VERSION = 'agent-run-burndown-v1' as const;
```

- One `axis` per budgeted resource — turns, mutation authority, visual
  observations — each with `used`, `cap`, `remaining`, and `fractionBp`
  (basis points, integer, clamped 0..10000; never a float ratio).
- A closed `pressure` enum per axis and one overall:
  `'ample' | 'tightening' | 'critical' | 'exhausted'`, derived from explicit
  named thresholds exported as constants (so the tests assert the thresholds,
  not magic numbers). `exhausted` means `remaining === 0`, exactly.
- Provider request accounting: settled request count, mean latency (integer ms,
  from `totalLatencyMs / requestCount`, guarded against zero), last latency, max
  latency, and whether a request is in flight.
- Enum-driven copy tables for every axis label and every pressure level.
  Exhaustive, no fallback.
- Clamp defensively: a caller passing a `used` above `cap`, negative values, or
  non-finite numbers must produce clamped, sane output — never `NaN`, never
  `Infinity`, never a negative `remaining`.

**Explicitly not in this module:** any token or cost estimate. The client does
not observe provider token usage, and inventing one would be a fabricated
number on a screen people trust. If you find real usage data already flowing to
the client, you may add it — otherwise state in the doc comment that cost is
deliberately absent because it is not locally observable.

### 2. `src/ui/automation/runWorkspace/AgentRunBudgetHud.tsx` (+ `.test.tsx`)

- Compact meters, **hand-written inline SVG** (arc/ring or bar — your call; no
  charting dependency). Sized to sit in the existing meter row without pushing
  the review card down.
- Colour comes from the Tailwind design tokens only, and pressure is **always**
  conveyed by text/label as well as colour.
- Each meter has an accessible name and `role="meter"`-equivalent semantics
  (`role="progressbar"` with `aria-valuenow/min/max/valuetext` is the pragmatic
  choice — use `aria-valuetext` to speak "3 of 8 turns used").
- No animation by default beyond a short transition; nothing animates under
  `prefers-reduced-motion: reduce`.
- Keeps rendering `ElapsedMeter` for elapsed — do not duplicate its interval.
- Renders nothing (or a neutral idle state) when there is no live run, matching
  the existing meter's mount condition.

### 3. Workspace integration — `src/ui/automation/AgentRunWorkspace.tsx`

**Anchor: the existing budget-meter row containing `<ElapsedMeter …/>` (~4716).**
Replace that row's content with `<AgentRunBudgetHud … />`, passing the already-
computed `telemetryLive`, the budget, and `readTelemetryElapsedMs`. Preserve any
existing accessible text that the current row provides — the HUD must be a strict
improvement in what a screen reader hears, never a regression. Do not touch the
telemetry recorder, the journal observation, or the live-view memo.

## Out of scope

Changing any budget number, persisting burndown, and per-turn history charts.
