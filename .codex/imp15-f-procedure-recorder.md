# IMP15 Lane F — Run → Procedure recorder

Read `.codex/imp15-common.md` first. Branch: **`imp15-f-procedure-recorder`**.
High-consequence lane: you are emitting a document that another subsystem will
execute. Correctness beats coverage.

## Problem

A good run is thrown away. The Reviewed Procedure tab can *execute* a literal
`agent-procedure-v3` JSON document, but nothing in the app can *produce* one —
people would have to hand-author it. Making an accepted run exportable as a
reviewable, re-runnable procedure turns one-off agent work into a reusable,
auditable skill, and it does so without granting any new authority: the emitted
document goes through the exact same import, audit, role-binding, preview, and
per-mutation review path as a hand-written one.

Verify absence first (`grep -rniE "runToProcedure|procedureRecorder|Save as Procedure" src/`).

## Required reading

`src/lib/automation/procedure/agentProcedureV3.ts`,
`agentProcedureInterpreterV3.ts`, `agentProcedureRoleBindingV3.ts`,
`agentProcedureExecutionContractV3.ts`, and
`src/ui/automation/ReviewedProcedureWorkspaceV3.tsx`.
The emitted document must be *literally* what that parser accepts — discover the
grammar from the code and its tests, not from prose.

## Deliverables

### 1. `src/lib/automation/agent/agentRunProcedureRecorder.ts` (+ `.test.ts`)

Pure: an ordered ledger of a run's **accepted, proven** mutations →
`{ status: 'recorded', document }` or `{ status: 'refused', reason }`.

```ts
export const AGENT_RUN_PROCEDURE_RECORDER_VERSION = 'agent-run-procedure-recorder-v1' as const;
```

Rules:

- **All or nothing.** If any accepted mutation cannot be expressed exactly in the
  V3 language, the whole export refuses with a coded reason. Never emit a
  partial procedure — a procedure that silently drops step 2 is a trap.
- **Symbolic roles, never identities.** Each distinct mutation target becomes a
  symbolic V3 layer role (`role-1`, `role-2`, … or whatever the V3 grammar
  requires). No layer id, name, index, or handle may appear in the output.
  Re-binding is the importer's job, exactly as for a hand-written procedure.
- **Frozen scalar arguments.** Values are copied verbatim from the accepted
  proposal and revalidated against the same argument grammar before emission.
- **No goal text, ever.** The title comes from a closed local template (e.g.
  derived from the step count and the operation classes involved). The goal the
  user typed is private and never enters an exportable document.
- **Refusal vocabulary** (closed, with enum copy): `no-accepted-mutations`,
  `unproven-mutation`, `tool-not-expressible-in-v3`,
  `argument-not-expressible-in-v3`, `spatial-or-authority-bearing-step`,
  `target-not-symbolizable`, `exceeds-v3-limits`, `ledger-malformed`.
- **Round-trip proof is the acceptance criterion.** The test suite must take
  emitted documents, run them through the **real** V3 parser/compiler/audit, and
  assert they are admitted with the expected step count, role count, and
  worst-case mutation count. A recorder whose output the importer rejects is a
  failed lane. Include a table-driven test across every expressible tool.
- Deterministic: the same ledger produces byte-identical canonical JSON.

### 2. Accepted-mutation ledger

The workspace does not necessarily retain accepted proposals today. Check first.
If it does not, add a **bounded, in-tab, memory-only** ledger (a ref, not state,
if that matches the file's idiom) that records each accepted proposal's tool,
arguments, target descriptor, and proven revision pair, capped at the run's
mutation budget. It must be cleared when the run identity is cleared, must never
be persisted, and must never enter a receipt, a request, or history. Document it
in the same style `agentRunHistoryStore.ts` documents its retention.

### 3. UI

- `src/ui/automation/runWorkspace/SaveRunAsProcedure.tsx` (+ `.test.tsx`):
  a control that renders the refusal copy when refused, and when recorded offers
  **Download procedure JSON** (reuse the repo's existing download helper — find
  it; do not write a new blob/anchor dance) and **Copy procedure JSON**.
- **Anchor: `src/ui/automation/AgentRunWorkspace.tsx`, the terminal action row
  alongside the existing receipt actions near `<RunReceiptTail …/>` (~5293).**
  Lane A also inserts near this anchor; keep your insertion to a single element
  and do not restructure the region.
- The emitted document is **not** auto-imported and **not** auto-run. Downloading
  or copying is the end of this lane's authority. Say that in the UI copy.

## Out of scope

Editing the emitted procedure in-app, procedure versioning/migration, V1/V2
emission (V3 only), and any automatic hand-off into the procedure runner.
