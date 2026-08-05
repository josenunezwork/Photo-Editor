# IMP15 Lane A — Run Rollback: "Undo this entire run"

Read `.codex/imp15-common.md` first. Branch: **`imp15-a-run-rollback`**.
Model note: this is one of the round's two highest-consequence lanes. Be exact.

## Problem

An Interactive S run can commit up to four native mutations. Today the only way
back is pressing native Undo the right number of times and hoping you counted
right, or the model proposing `gimpshop.revert_last_agent_change` (one step, and
it costs a turn). There is **no** single, proven, human-gestured "put my document
back the way it was before this run". Verify that claim before building: grep for
`revert_last_agent_change`, `rollback`, `revertRun` across `src/`. If a whole-run
rollback already exists, stop and report where.

The absence of a cheap, trustworthy exit is what makes people run timid goals.
This lane makes the exit provable, so bolder goals become reasonable.

## Deliverables

### 1. `src/lib/automation/agent/agentRunRollback.ts` (+ `.test.ts`)

A pure, DOM-free, I/O-free planner. No React, no store import.

```ts
export const AGENT_RUN_ROLLBACK_VERSION = 'agent-run-rollback-v1' as const;
```

**Input** (define exact readonly interfaces; accept only plain data):
- the run's committed-mutation ledger: for each proven mutation, its
  `actionId`, `revisionBefore`, `revisionAfter`, `tool`, and `sideEffect`,
  derived from the same journal the receipt is built from;
- the run's document identity fence: document id, object epoch, generation
  (mirror exactly what `agentProcedureDocumentEpochV2.ts` /
  `agentMutationCheckpoint.ts` already fence on — read them and reuse their
  notion of identity rather than inventing a parallel one);
- the **current** document identity + revision;
- a bounded description of the current native History stack: total depth, the
  undoable-command count, and how many commands sit above the run's first
  mutation (the caller supplies this; the planner never reads a store).

**Output**: a frozen `AgentRunRollbackPlanV1`, a discriminated union:

- `{ status: 'available', undoSteps, fromRevision, toRevision, mutationCount, actionIds }`
- `{ status: 'unavailable', reason: AgentRunRollbackRefusalCodeV1 }`

The refusal vocabulary is **closed** and each member has exhaustive enum copy in
the same module (a `Readonly<Record<Code, string>>`, no fallback branch). At
minimum it must cover:

`no-proven-mutations`, `document-identity-changed`, `document-epoch-changed`,
`document-generation-changed`, `revision-mismatch`, `history-shallower-than-run`,
`foreign-commands-after-run`, `journal-not-contiguous`, `run-not-terminal`,
`ledger-malformed`.

**The hard rules** — each gets its own test:
- Refuse unless the current revision **exactly equals** the last proven
  mutation's `revisionAfter`. Anything else means the world moved.
- Refuse if any command was committed after the run's last mutation
  (`foreign-commands-after-run`) — rolling back would silently eat a human edit.
  This is the single most important refusal in the lane.
- Refuse if the mutation revisions are not a contiguous ascending chain
  (each `revisionAfter === next.revisionBefore`, each step exactly +1).
- Refuse if the document identity fence differs in any component.
- Refuse if the run is not in a terminal stage.
- `undoSteps` must equal the proven mutation count, and `toRevision` must equal
  the first mutation's `revisionBefore`.
- Purity: identical inputs → identical frozen output; the function never throws
  on malformed input, it returns `ledger-malformed`.

### 2. `src/ui/automation/runWorkspace/RunRollbackControl.tsx` (+ `.test.tsx`)

A thin renderer over the plan.

- When the plan is `unavailable`, render the enum copy as a quiet explanatory
  line — **never** a disabled mystery button.
- When `available`, render a two-step confirm: the first press reveals a
  confirmation that names *exactly* what happens — the number of changes, the
  revision it returns to, and that this uses native Undo and stays undoable via
  native Redo. No auto-confirm, no timers.
- Executing calls an **injected port**, e.g.
  `onRollback: (plan) => Promise<AgentRunRollbackOutcomeV1>`; the component owns
  no store access. Disable while in flight; announce the result via `role="status"`.
- **Verify after executing.** The outcome must be proven, not assumed: the
  caller re-reads the document revision and identity, and the component renders
  a distinct `rollback-unverified` state if the observed revision is not
  `toRevision`. An unverified rollback must read as *needs attention*, never as
  success. Never retry automatically.
- Full keyboard operation; focus moves to the result status after settling.

### 3. Workspace integration — `src/ui/automation/AgentRunWorkspace.tsx`

**Anchor: immediately above the `<RunReceiptTail …/>` element (~line 5293).**

- Build the plan from the workspace's existing journal/telemetry state and the
  existing document/history bridge it already uses. Do not add a new store
  dependency if the workspace already has one that answers the question.
- The rollback port executes **native History undo** `undoSteps` times through
  the existing editor-command path the workspace already uses for undo. Do not
  invent a new mutation or history primitive, and do not touch the engine.
- The rollback is a **human gesture only**: no proposal, recipe, procedure,
  provider response, or allowlist grant may reach it. Add a test that asserts
  the control is not reachable from any proposal-driven code path.
- The receipt may record, at most, the bounded factual note that a rollback was
  performed and how many changes it covered — **only if** that fits the existing
  closed receipt grammar without widening it. If it does not fit, do not widen
  it; leave the receipt alone and say so in your report.

## Out of scope

Partial rollback (undo only steps 2–3), cross-document rollback, rollback of a
run loaded from history in a different session, and any persistence of rollback
state. Say so in the module doc comment.
