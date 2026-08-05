# IMP15 Lane G — Goal Composer & Preflight

Read `.codex/imp15-common.md` first. Branch: **`imp15-g-goal-composer`**.

## Problem

The goal input is a bare `<textarea>` (`AgentRunWorkspace.tsx` ~line 4672).
People type a goal, spend consent + a turn + a provider request, and *then*
learn the agent cannot do it here (it is manual-only, or spatial, or an export).
That is the single most common wasted-turn failure in the surface, and it is
entirely preventable locally: `agentCapabilityCatalog.ts` already knows what is
available at what authority, and `agentCapabilityStarters.ts` already has a
searchable starter set.

## Deliverables

### 1. `src/lib/automation/agent/agentGoalPreflight.ts` (+ `.test.ts`)

Pure, local, zero-network: goal string + capability catalog → frozen
`AgentGoalPreflightV1`.

```ts
export const AGENT_GOAL_PREFLIGHT_VERSION = 'agent-goal-preflight-v1' as const;
```

- NFKC-normalize, strip control/bidi/zero-width characters, collapse whitespace,
  and cap the analyzed length (reuse the existing safe-goal helper
  `safeAgentRunGoalTextV1` in `agentRunProtocol.ts` if it fits; do not duplicate
  sanitization logic).
- Match against catalog capability labels/intents with **whole-word** matching
  over a normalized token set. Deterministic ranking with a stable tie-break.
- Emit a closed `admissibility` verdict:
  - `likely-supported` — every matched capability is `agent-run` available,
  - `needs-human-step` — a matched capability is `reviewed-local` or requires a
    human target/gesture (say which),
  - `outside-agent-run` — a matched capability is `manual-only`,
  - `too-vague` — nothing matched with sufficient confidence,
  - `unsafe-shape` — the goal reads as an instruction to the model rather than a
    goal (e.g. contains injection-shaped directives), or names an operation the
    surface explicitly refuses.
- For each matched capability report its id, label, intent, availability, and
  authority, straight from the catalog — never a restatement that can drift.
- Enum-driven guidance copy per verdict, plus, for `too-vague`, up to N
  suggested starters from `searchAgentCapabilityStartersV1`.
- **This is advisory only.** It cannot block a run, cannot alter consent, and
  cannot change what is sent. A `likely-supported` verdict is not a promise and
  the copy must not read as one. Add a test asserting the module exports no
  mutating/gating API.

### 2. `src/ui/automation/runWorkspace/GoalComposer.tsx` (+ `.test.tsx`)

A drop-in replacement for the goal input region:

- The same `<textarea>` semantics, label, and id the workspace already relies on
  (check what references it — `AppShell.tsx` has an
  `agentRunFocusSelector`; do not break focus handoff, and check
  `runWorkspace/focusHandoff.ts`).
- A live preflight badge, debounced, with the verdict label and guidance. It
  must never steal focus and never block typing.
- **Starter chips** from the catalog: clicking one inserts its goal text; they
  are real buttons, keyboard reachable, with visible focus.
- **Recent goals** recalled from the local run-history store (goal text is
  already retained there, local-only). Show at most a handful, most recent
  first, each with the run's terminal status tone so a failed attempt is
  recognizable. Include a plain, honest one-line note that goals are stored
  locally and can be deleted from history — and link/point to the existing
  history controls rather than adding a second delete path.
- A character counter against the existing goal cap; over-cap is a visible,
  non-destructive warning (never silent truncation).
- `Cmd/Ctrl+Enter` submits, matching the workspace's existing submit action.

### 3. Workspace integration — `src/ui/automation/AgentRunWorkspace.tsx`

**Anchor: the goal `<textarea>` region (~4672) only.** Lane E owns the run-source
selector in the same neighbourhood; touch only the input itself and pass
everything else through as props. Preserve every existing behaviour the textarea
has today (disabled states, consent invalidation on goal change, focus handoff
targets, form submit). Changing the goal must still tear down preview/consent
exactly as it does now — verify by reading the current handler, and add a test.

## Out of scope

Any model-assisted goal rewriting, autocomplete that calls a provider, server
suggestions, and persisting composer state.
