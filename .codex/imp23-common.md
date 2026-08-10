# IMP23 — common brief (read this before your lane spec)

**Read `AGENTS.md`, the IMP22 section of `PLAN.md`, and ADRs 0021, 0022, 0023 first.** The three
new ADRs are the authority for this round; your lane implements a slice of them and may not
exceed them. You are one of six concurrent lanes in parallel git worktrees off the same `main`
commit. The rules below carry forward from IMP20–22; every rule traces to a shipped defect.

## 0. What this round is

IMP23 makes **one rich goal** executable: a composite goal routes plan-first, the plan card names
every step's tool + operation, one approval (optionally with standing preview consent) runs the
whole sequence without further clicks, drift tears it down, undo reverses it. Perception already
exists (bounded preview provider-ward); this round is authority tempo, not new perception.

## 1. The three binding rules (unchanged from IMP22)

**RULE 1 — surface changes run the guard tests, scoped.** If you touch anything a proposal flows
through (`agentToolSurface.ts`, `agentRunProtocol.ts`, `agentProviderTurn.ts`,
`agentExecutionPolicy.ts`, `agentRunPlan.ts`, or any per-tool parser/executor), run:

```
npx vitest run src/lib/automation/agent/agentRunProtocol.test.ts src/lib/automation/agent/agentProviderTurn.test.ts src/lib/automation/agent/agentToolSurface.test.ts src/lib/automation/agent/agentRunPlan.test.ts src/lib/automation/agent/agentExecutionPolicy.test.ts
```

Include the wire-idempotency guard's lesson: any new/changed wire shape must satisfy
`parse(canonical(x))` round-trip — extend the representative set in `agentRunProtocol.test.ts`
with your shape (Color Range shipped broken in IMP20 for exactly this omission).

**RULE 2 — the surface walk.** Final message enumerates every wiring spot touched, spot by spot:
"wired" or "deliberately not, because…".

**RULE 3 — shared-registry edits are line-additive, one entry per line, existing id order.**
Never carry a line you did not author; never anticipate another lane's content.

## 2. Frozen cross-lane contracts (code against these verbatim)

Lanes cannot see each other's worktrees. These shapes are fixed now; the merge assumes them.

**C1 — Plan step v2** (`agentRunProtocol.ts`):
```
interface AgentPlanStepV1 { readonly tool: AgentToolNameV1; readonly targetKind: AgentPlanTargetKindV1; readonly operation?: string }
```
`operation` is REQUIRED when `AGENT_PLAN_STEP_OPERATIONS_V1[tool]` is non-empty, FORBIDDEN when
empty. The map `AGENT_PLAN_STEP_OPERATIONS_V1: Readonly<Record<AgentToolNameV1, readonly string[]>>`
lives in `agentRunPlan.ts` (lane A authors it), values **imported** from existing closed
vocabularies, never retyped. Refusal code for a bad/missing/forbidden operation:
`'unknown-operation'` (added to `AGENT_RUN_PLAN_REFUSAL_CODES_V1`, line-additive).

**C2 — Deferrable classes** (`agentOperationAllowlist.ts`): `ADR_0010_NON_DESTRUCTIVE_CLASSES`
becomes exactly `['non-destructive-effects', 'layer-properties', 'selection-algebra',
'layer-mask-authoring', 'text-creation']` (lane B authors it; other lanes treat it as done).

**C3 — Plan-scoped proof hook** (`agentExecutionPolicy.ts`): `AgentExecutionPolicyOptions` gains
`approvedPlanStep?: { readonly tool: AgentToolNameV1; readonly targetKind: AgentPlanTargetKindV1; readonly operation?: string }`.
Lane B authors the semantics; lanes E/F consume the option name only.

**C4 — Budget numbers** (`agentRunProtocol.ts` + `agentRunPlan.ts`, lane C authors):
`AGENT_PLAN_MAX_STEPS_V1 = 8`; plan-derived budget `maxMutations = mutating steps (≤8)`,
`maxVisualObservations = maxMutations + 1 (≤9)`, `maxTurns = min(16, 2 × steps + 2)`; wire parse
ceilings 16/8/9; `MAX_AGENT_JOURNAL_ENTRIES = 48`. Flat no-plan defaults stay 8/4/5.
`MAX_AGENT_TURNS` becomes the wire ceiling 16; anything that meant "default run length" must key
off the budget object, not the constant.

**C5 — Consent scope** (workspace, lane D authors): `AgentPreviewConsentScopeV1 =
'generation' | 'plan'`; `'plan'` grantable only via the default-unchecked checkbox on the plan
approval card; dies with the plan (completion/teardown/revoke/continuation/30-min expiry);
persistent revoke chip. Receipts and preview bounds byte-identical to today.

## 3. Superseded IMP22 boundary

IMP22's "no lane touches a budget constant" is **superseded by ADR 0022 for lane C only**. Every
other lane still may not touch a budget or ceiling constant.

## 4. Parity baseline and prediction

Baseline at your branch point: **408 decisions · 198 agent-run · 131 reviewed-local · 79
manual-only.** This round adds no tools and promotes no commands: **every lane predicts delta
zero.** A nonzero parity delta is a stop-and-explain, not a table edit.

## 5. Verification per lane

Six gates green before you finish:

```
npm run typecheck
npm run docs:check
npm run automation:check
npm run automation:artifacts:check
npm run ui:contract:check
npm run agent:parity:check
```

Plus your scoped tests, plus RULE 1's files if applicable. Do **not** run the unscoped full
suite, `npm run build`, or Playwright (lane F excepted — Playwright is its purpose). Do not run
`npm install`.

## 6. Non-negotiable boundaries

- ADRs 0021/0022/0023 are ceilings, not floors: no authority beyond them. In particular, no
  parameter admission outside a matched approved plan step; no consent scope beyond `'plan'`;
  no plan crossing a continuation seam.
- Every new path goes through the same parser, execution policy, review gates, budget, and
  consent as existing ones. A path that skips one is a defect, not a feature.
- `agentCommandParityDecisions.ts` stays outside every execution path.
- Fail closed everywhere: unknown enum member, malformed args, control characters → refusal.
- Receipts: no shape change anywhere in this round. If your change would alter a receipt, stop
  and say so instead.
- Commit at every green milestone. Final message follows RULE 2 and states `produced_work`
  honestly — exit-0 with no commits is a failed lane; name the blocker.

## 7. Merge order

**A → C → B → E → D → F.** A (step vocabulary) lands the wire shape; C (budgets) and B
(authority/proof) build on it at merge time; E (local planner) needs A+B+C semantics; D is
UI-heavy in `AgentRunWorkspace.tsx`; F verifies the merged whole in a real browser. If you are
not lane A, write against C1 as given and do not restructure `agentRunPlan.ts` beyond your slice.
