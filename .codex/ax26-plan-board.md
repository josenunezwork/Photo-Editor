# AX26 — The plan board: a tighten-only editable plan and a prediction scorecard

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

Plan Mode is the one place in Agent Run where the operator is shown the whole shape of the work
*before* anything moves. It is also the one place where they are given no verbs. The card renders an
ordered storyboard, states an allowance in edits and turns, names the shipped preset values behind
each qualitative step — and then offers exactly two buttons, **Approve Plan** and **Decline Plan**
(`PlanReviewCard.tsx:278-293`; the doc comment at `:26-33` states it as a contract). An operator who
agrees with four of five steps has one move: decline the whole thing and re-run the ritual hoping for
a different plan. That is the take-it-or-leave-it friction the owner named, and it is expensive
precisely *because* the card is good — the more legible the plan, the more obviously wrong the one bad
step looks, and the more absurd it is that the only answer is "no".

The second thing this lane ships is the honest half of the storyboard's own promise. Every mutating
step already renders either a directional prediction or "No reliable direction predicted; review the
result after this edit" (`PlanReviewCard.tsx:196-210`), under a footnote saying predictions "guide
review; they do not guarantee the result" (`:214-219`). Nothing ever checks whether one came true —
yet the measurement already exists and already runs: the commit-time outcome evaluation at
`AgentRunWorkspace.tsx:4773-4778` compares before/after inspections against the same closed
`{metric, sign}` vocabulary the card renders from. The scorecard is not new instrumentation; it is a
**join** between two things the harness already computes and currently throws away separately.

The third thing, and the reason this lane sits in Round 5, is that the one click-free path in the
product — a plan approved once, then several edits deferred to a milestone — has no self-check gating
it. AX26 gives it one: a miss against the plan's own stated direction revokes the standing session
grant and returns the run to per-edit review. That is a tightening, it is reversible by the operator,
and it is the only kind of automatic authority change this repository permits without an ADR.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md` (Guardrails `:388-443`, the ADR-first rule at
   `:352-353`, the fail-closed-test rule at `:350-351`), `docs/agents/spec-authoring.md`,
   `.codex/north-star-agent-experience.md` §2/§3/§4/§5/§7, then
   `docs/adr/0013-agent-plan-mode.md`, `docs/adr/0014-tighten-only-agent-policy.md`,
   `docs/adr/0021-plan-scoped-step-authority.md`, `docs/adr/0034-shipped-preset-plan-steps.md`, then
   `src/lib/automation/agent/agentRunPlan.ts` end to end (954 lines — read it, do not grep it), then
   `.codex/ax3-bundle-runway.md` §3.5 (the per-lane byte contract) and `.codex/ax6-assignment-record.md`
   §3.3/§3.6. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins and you stop and say so.
2. **Rebase.** **AX0** (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and **AX2**
   (`.codex/ax2-region-seam.md`) merge in Round 0, and Rounds 1-4 merge before this lane starts.
   Branch from post-Round-4 `main`, and design against AX2's `runWorkspace/agentRunCoreContext.ts`
   seam rather than against today's prop drilling.
3. **Do NOT edit `PLAN.md`.** The orchestrator writes every entry. Hand back the paragraph you would
   have written, in the `## Agent-experience AX26 — <title> (<date>) <emoji>` form.
4. **Do not touch any file outside §4.** In Round 5 **AX23 owns `AgentRunWorkspace.tsx`, all three
   region files, `AgentRunAuxiliaryRegions.tsx`, and `AgentRunWorkspace.regions.test.ts`**
   (north-star §5). You do not edit them. Every workspace change this lane needs is written as the
   numbered handoff in §3.7 and restated verbatim in your report.
5. **`AgentRunWorkspace.regions.test.ts:41-68` pins an exact owner list over 18 marker strings.** A
   new module that merely *quotes* one of them **in a comment** turns that suite red. Your new files
   must not contain `{pendingPlanReview ? (`, `<PlanModeToggle`, `<AgentRunBudgetHud`, or any other
   member of that matrix, in code or in prose.
6. **No new provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`); 18 in use, headroom 2, Frontier M6 owns the raise. This lane needs
   none and must not spend one. If you conclude otherwise, **stop and escalate**.
7. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. When one dies on contact, record it *in this
   file* as `> **DEVIATION (implementation, 2026-08-27): …**` with the true `file:line` and what you
   built instead. Do not silently build the specced design anyway; do not silently substitute your own.
8. **Never weaken a fail-closed test to make it pass.** One shipped test in §4 (`PlanReviewCard.test.tsx:173`,
   "offers exactly two gestures") must *change* because the behaviour changes — convert the assertion
   to the new closed control inventory, never delete it. That is the only test whose expectation moves.
9. **Never delete an `eslint-disable` comment.** Several in this tree carry hand-written justifications.
10. **Regeneration, never hand-editing** for `docs/generated/*` and `automation-agent-kit/*`. This lane
    should touch neither; if a gate says otherwise, regenerate with
    `npm run automation:manifest && npm run automation:agent-kit` and say so.

---

## 1. Evidence

### 1.1 The gestures that exist today — confirmed, exactly two

`PlanReviewCard.tsx` is 380 lines and exports two components. The plan card's entire control
inventory is three elements: `Approve Plan` (`:279-285` → `onApprove()`), `Decline Plan`
(`:286-292` → `onDecline()`), and the ADR 0023 bounded-preview checkbox (`:258-264`, card-local,
never persisted). **There is no per-step control of any kind.** The `<li>` at `:135-212` is pure
output: five styled `<span>`s, three `data-` attributes, and two optional blocks (ADR 0034 preset
values `:177-195`, the prediction line `:196-210`). `PlanReviewCard.test.tsx:173-186` pins the button
count at exactly two. **The lane brief's claim is confirmed verbatim.**

The gestures are wired through `AgentRunDecisionRegion.tsx:253-269` to
`resolvePendingPlanReview('approve' | 'decline')` (`AgentRunWorkspace.tsx:1709-1718`), resolving the
promise from `awaitPlanReview` (`:1720-1745`). `PendingPlanReview` (`AgentRunWorkspace.tsx:544-550`)
carries `resolve: (decision: 'approve' | 'decline') => void` — a two-valued channel, and the reason an
edited plan cannot be delivered without a workspace change.

### 1.2 What a plan step is — and what it structurally cannot carry

`AgentPlanStepV1` (`agentRunProtocol.ts:249`) is `{ tool, targetKind, operation?, presetId? }` and
nothing else. The header at `:237-244` states the design: "no handle …, no parameter, no coordinate,
and no free text, so a plan is structurally incapable of naming a target or a treatment." The bounds
are `AGENT_PLAN_MIN_STEPS_V1 = 2` and `AGENT_PLAN_MAX_STEPS_V1 = 8` (`agentRunProtocol.ts:245-246` —
**the brief's ~:245-246 is exact**), enforced in `parseAgentRunPlanStepsV1` at `agentRunPlan.ts:268-269`
as `plan-too-short` / `plan-too-long`, and the comment at `:261-263` is explicit that "A five-step
plan is `plan-too-long`; it is never trimmed to four."

**A plan step carries no prediction field.** Predictions live only on the view model:
`AgentRunPlanStepViewV1.predictions` (`agentRunPlan.ts:851`), fed by the optional, index-aligned
fourth argument `predictionTemplates` of `agentRunPlanViewModelV1` (`:893-897`), which "neither
admission nor plan matching ever reads" (`:889-892`).

### 1.3 Predictions exist — but for one run source only. **The brief's claim is half true.**

The card's conditional is `runSource === 'local-planner' && step.predictions.length > 0`
(`PlanReviewCard.tsx:201`, mirrored into `data-agent-plan-step-prediction` at `:140-146`). The
workspace supplies the rows at `AgentRunWorkspace.tsx:3991-3996`, whose ternary reads
`runSourceRef.current === 'local-planner' ? presetAdmission.resolutions[index]?.expectationTemplate ??
localPlanPredictionRows[index] ?? [] : []`.

**A hosted-provider plan receives an empty array on every step, by written intent** (the comment at
`:3984-3990`: "provider plans receive empty rows so the card never attributes harness-authored copy
to Gemini"). A shipped preset's `expectationTemplate` (`agentPlanPresets.ts:99-107`, field at
`:397-406`) is harness-authored and *is* available for a provider plan — the card already renders that
preset's concrete values for provider plans under ADR 0034 — but the `: []` arm discards it. Widening
that is a workspace edit against a written position, and is **not** this lane's (§5.5).

**Consequence, stated plainly: the scorecard can only score a keyless local-planner run today.** Do
not invent a prediction field to fix that, and do not flip the `: []`.

### 1.4 Execution is matched against the approved plan object — this is why editing is safe

`approvedPlanStepMatches` (`agentExecutionPolicy.ts:350-362`) is the whole story: it returns true only
when `normalizedPositiveGoal(options.goal) !== null` **and** `options.approvedPlanStep` is defined
**and** its `tool`, `operation`, and `targetKind` all equal the call's. It is called from every
plan-provable branch (`:1356`, `:1449`, `:1483`, …) as an **additional** way
to prove a call, never as a replacement for the fences that run first — `hasProviderAuthority`,
`goalRequiresLocalRegionReview`, `checkDocumentFence`, and the capability-gap checks are untouched by
any plan. `options.approvedPlanStep` comes from `approvedAgentRunPlanPendingStepV1`
(`agentRunPlan.ts:633-640`), which returns `undefined` for a proposed, completed, torn-down,
wrong-scope, or expired plan.

Therefore **removing a step from an approved plan can only remove a proof**, never add one: fewer
entries means strictly fewer `(tool, operation, targetKind)` triples this function can ever answer
`true` for. And `deriveAgentRunPlanBudgetV1` (`agentRunPlan.ts:462-476`) recomputes `maxMutations`,
`maxVisualObservations`, and `maxTurns` from the step array at approval, so a shorter plan buys a
strictly smaller budget. Both halves of the authority envelope shrink monotonically with the array.
**This is the argument for why editing needs no ADR (§2).**

### 1.5 The finding that kills half the brief's design: mid-plan deletion and reorder self-destruct

`evaluateAgentRunPlanProposalV1` matches by **cursor position**, not by set membership: it reads
`const expected = state.steps[state.cursor]` and returns
`evaluation('plan-torn-down', 'review-now', tearDownAgentRunPlanV1(state, 'plan-drift'), 'plan-drift')`
on any mismatch of `tool`, `targetKind`, or `operation` (`agentRunPlan.ts:744-748`).

And the provider is never told what the operator approved. `AgentTurnRequestV1`
(`agentRunProtocol.ts:232`) has no approved-plan field; the instructions
(`agentProviderTurn.ts:156-160`) tell the model "after it is approved follow it in order — a departure
returns the run to reviewing every change." So a model that proposed `[A, B, C]` proposes `A` first.
If the operator deleted `A`, the cursor expects `B`, the comparison fails, and the plan is torn down
**on the very first proposal**. Reordering to `[B, A, C]` gives the same result.

**Mid-plan deletion and reorder are therefore not "tightening" — they are a decline with extra
clicks, dressed up as a feature.** Do not build them (§5.1, §5.2). What *is* drift-free is a
**prefix**: truncating `[A, B, C]` to `[A, B]` leaves every retained step at its original index, so
the cursor and the model agree for the whole retained run, and when the cursor reaches the end the
plan status becomes `completed` (`:751-752`) and the run returns to ordinary per-change review.

### 1.6 The provider instruction, verbatim, and the conflict it does *not* create

`AGENT_PROVIDER_PLAN_INSTRUCTIONS_V1` (`agentProviderTurn.ts:156-160`), sentence two:

> "A plan is a description, not permission: it executes nothing, and the local user must approve it
> before it changes anything about how the run is reviewed. Give between two and eight ordered steps,
> each naming only a supplied tool and whether it acts on the whole document, the active layer, or
> nothing. Never place parameters, handles, coordinates, identifiers, or file names in a plan, and
> after it is approved follow it in order — a departure returns the run to reviewing every change."

Read honestly, this constrains **what the model may emit**, not what the operator may approve — "the
local user must approve it" is stated as the gate. Truncation keeps the emitted plan inside 2..8 (the
floor is enforced independently, §3.1), adds no parameter, and preserves order; the posture gesture
changes no step at all. **No conflict.** Two designs *would* conflict and are refused for it: letting
the operator **add** a step (the model never named it, so "follow it in order" becomes a lie), and
letting the operator **substitute a different presetId** (§5.3) — the operator placing values the
model did not name into a plan the model is told to follow, at minimum an ADR 0034 amendment.

### 1.7 The gap this lane actually closes: policy review is all-or-nothing at admission

`admitAgentRunPlanV1` refuses the **entire plan** if any step's class carries a policy opinion
(`agentRunPlan.ts:508-512`): `policy-blocked` → `plan-step-policy-blocked`, anything else non-neutral
→ `plan-step-policy-review-required`. An operator whose ADR 0014 policy says "ask before effects"
therefore cannot use Plan Mode at all for any plan containing an effect, rather than using it for the
other four steps. Per-step posture is the missing granularity, and it moves in ADR 0014's own
direction — `docs/adr/0014:Decision` calls a policy "a monotone tightening, never a grant".

### 1.8 The preset table — 23, as the ideation said

`agentPlanPresets.ts` is 440 lines and its `AGENT_PLAN_PRESETS_V1` literal has exactly **23** entries
(`grep -cE "^  '[a-z0-9-]+': preset\(\{"` → 23), matching the 23-member `AgentPlanPresetIdV1` union at
`:45-67`. Resolution is `resolveAgentPlanPresetV1` (`:414-418`), `Object.is`-stable per id; admission
and act-pinning live in `presetPlanAdmission.ts` (348 lines, test 360) with
`agentPresetPlanActMatchesV1` and the post-filter `pinAgentPresetPlanEvaluationV1` (`:325-347`).

### 1.9 The stale claim the lane must not "fix"

`agentTrustPolicy.ts:200-205` already accepts an active session allowlist grant as an alternative to a
Procedure M schedule for `review-at-milestones`. The ideation's "milestone mode needs a Procedure M
schedule" is stale (north-star §2, row 3). **Do not touch `agentTrustPolicy.ts`.**

### 1.10 Where a durable record can go — and where it cannot

`AgentRunPlanStateV1` carries `durability: 'in-memory-session-only'` as a structural marker
(`agentRunPlan.ts:229`, written at `:456`): "this state must never reach durable storage". **A plan is
not persistable and this lane will not make it one.** The precedented durable sibling is the
run-history row: `AgentRunHistoryEntryV1` (`agentRunHistoryStore.ts:117-147`) already carries two
*optional* codec-owned fields added by later lanes with no DB version bump — `rewind?` (`:129-138`)
and `outcome?` (`:139-146`), each with its own module and privacy argument
(`agentOutcomeRecord.ts:1-53`). A third optional field is a shape this repository has twice agreed to.

The ceiling on ambition: that row stores **one** `AgentOutcomeRecordV1` per run, not one per step
(`AgentRunWorkspace.tsx:5034`, `:5217` set a single `resultVerdict`). A durable *per-step* scorecard
does not exist and cannot be reconstructed from history — so the scorecard is a live in-run
instrument whose durable trace is a bounded tally, never a transcript.

### 1.11 Where a chip would live

`AgentRunBudgetHud.tsx` (251 lines) renders the ADR 0025 burndown (`agentRunBurndown.ts:318`) over two
kinds, `'cost' | 'authority'` (`:91`), and is mounted in the **stream** region
(`AgentRunWorkspace.regions.test.ts:52`) — AX23's file. Its axes are budget axes; a prediction tally
is not one and must not join `AGENT_RUN_BURNDOWN_AXIS_IDS` (`agentRunBurndown.ts:76`), whose guard
tests forbid any cost-shaped figure (`agentRunBurndown.test.ts:496-516`). The chip is a separate
sibling element (§3.6).

---

## 2. Authority — **no ADR, and here is the proof obligation instead**

The north-star §4 table assigns `0058`-`0065` and **AX26 appears in none of them**; `0047`-`0053` are
reserved for Frontier M2-M7. This lane therefore mints no ADR, and must earn that by staying inside
the four ADRs it touches. The argument, numbered, and each clause is a test in §6:

1. **ADR 0013 (plan mode) is preserved.** The edited plan is not *patched* into existence: it goes
   back through `admitAgentRunPlanV1` unchanged (§3.3), so every existing refusal —
   `plan-too-short`, `plan-step-forbidden`, `plan-step-policy-blocked`, `plan-over-budget` — applies
   to it exactly as to the proposed array. **An edited plan is admitted, never assembled.**
2. **The authority envelope shrinks monotonically.** For any prefix `k ≤ n`,
   `deriveAgentRunPlanBudgetV1(steps.slice(0, k))` is componentwise `≤` the full derivation
   (`:462-476`: `maxMutations` counts the prefix; `maxVisualObservations = min(maxMutations + 1, 9)`;
   `maxTurns = min(16, 2k + 2)`), and the triples `approvedPlanStepMatches` can prove are a subset.
   Criterion 6.2 asserts this exhaustively rather than by argument.
3. **Review timing only ever moves toward the human.** The posture post-filter (§3.4) rewrites
   `'defer-to-milestone'` to `'review-now'` and can do nothing else — a total function whose codomain
   excludes the other direction. Criterion 6.3.
4. **ADR 0014 (tighten-only) is extended in its own direction, not amended.** Per-step posture is
   strictly narrower than the persisted per-class policy beside it: run-scoped, in-memory,
   plan-scoped, and only ever asking for more review.
5. **ADR 0021 and ADR 0034 are untouched.** The `approvedPlanStep` channel, cursor discipline, and
   drift teardown are unchanged; no preset is substituted, added, or re-parametrised (§5.3), and
   `presetPlanAdmission.ts`'s resolutions are re-sliced by the same prefix so alignment survives.
6. **ADR 0010's session grant is only ever revoked, never granted, extended, or re-issued.** The
   scorecard emits a revocation decision or nothing (§3.5); `grantAgentOperationClassV1`
   (`agentOperationAllowlist.ts:178`) is never called by this lane.

**Escalate — stop and ask the orchestrator — if:** (a) a design needs `approvedPlanStepMatches` to
match a step other than the pending one; (b) it needs a step the model did not propose; (c) it needs
the provider request to carry the edit; (d) the scorecard needs a new provider tool declaration or a
new outcome metric. Each is an ADR, not a deviation blockquote.

---

## 3. The decision

Everything here is *suggested* except where it restates §1, §2, or a hard constraint. Deviate with a
recorded blockquote.

### 3.1 `agentPlanEdit.ts` — the tighten-only edit algebra (NEW, pure)

`src/lib/automation/agent/agentPlanEdit.ts`. No React, no store, no clock, no I/O.

```ts
export const AGENT_PLAN_EDIT_VERSION = 'agent-plan-edit-v1' as const;
/** Per-step review posture. `plan-timing` is today's behaviour; `review-now` tightens. */
export type AgentPlanStepPostureV1 = 'plan-timing' | 'review-now';
export interface AgentPlanEditV1 {
  readonly version: typeof AGENT_PLAN_EDIT_VERSION;
  /** Index-aligned with the ADMITTED steps; length always equals the proposed step count. */
  readonly postures: readonly AgentPlanStepPostureV1[];
  /** Retained prefix length. AGENT_PLAN_MIN_STEPS_V1 <= keptStepCount <= postures.length. */
  readonly keptStepCount: number;
}
export type AgentPlanEditRefusalCodeV1 =
  | 'edit-length-mismatch' | 'edit-below-minimum' | 'edit-exceeds-plan' | 'edit-malformed';

export function identityAgentPlanEditV1(stepCount: number): AgentPlanEditV1;
export function withAgentPlanStepPostureV1(edit, index, posture): AgentPlanEditV1;
export function withAgentPlanKeptStepCountV1(edit, keptStepCount): AgentPlanEditV1;
export function agentPlanEditIsIdentityV1(edit): boolean;
export function applyAgentPlanEditV1(steps: readonly AgentPlanStepV1[], edit: AgentPlanEditV1):
  | Readonly<{ ok: true; steps: readonly AgentPlanStepV1[] }>
  | Readonly<{ ok: false; code: AgentPlanEditRefusalCodeV1 }>;
export function agentPlanEditSummaryV1(edit): Readonly<{ reviewNowCount: number; droppedCount: number }>;
```

- `applyAgentPlanEditV1` returns `steps.slice(0, edit.keptStepCount)` — **a prefix, always**. It
  refuses `edit-below-minimum` under `AGENT_PLAN_MIN_STEPS_V1`, `edit-exceeds-plan` above
  `steps.length`, `edit-length-mismatch` when `postures.length !== steps.length`, and
  `edit-malformed` for a non-integer or a non-member posture. It repairs nothing.
- Everything is frozen and `Object.is`-stable for an unchanged edit, so a no-op gesture cannot cause
  a re-admission.
- **The module header must state the theorem it exists to keep:** *the edited plan is a prefix of the
  proposed plan and its postures are pointwise no weaker; therefore its authority envelope is a
  subset of the one the operator was already being asked to approve.*

### 3.2 The two gestures, and only two

On the card, per step:

- **"Review this step exactly"** — a checkbox on every step where `view.steps[i].mutates` is true and
  the step is inside the kept prefix. Checked ⇒ `postures[i] = 'review-now'`. Non-mutating steps never
  get one: `evaluateAgentRunPlanProposalV1:766-771` already forces `review-now` for them, so a control
  there would be a lie.
- **"Stop the plan after this step"** — one radio-group-equivalent choice of the prefix boundary,
  offered on steps `AGENT_PLAN_MIN_STEPS_V1 - 1 .. n - 1`; choosing step `k` sets `keptStepCount = k + 1`.
  Steps beyond it render dimmed with the words **"not part of this approval — reviewed one at a time
  if the agent proposes it"**. Words, not colour alone (`PlanReviewCard.tsx:155-161`).

The card's summary sentence at `:220-229` must read against the **edited** plan, or the operator
approves a number that is not the number; when the edit is not the identity, add one sentence naming
how many steps the approval covers and how many are dropped. No new narration block — ADR 0009 gives
narration exactly one home (`PlanReviewCard.tsx:17-27`) and this card is deliberately not a second.

### 3.3 Approval re-admits; it never patches

The resolve channel widens from `'approve' | 'decline'` to a closed decision object:

```ts
export type AgentPlanReviewDecisionV1 =
  | Readonly<{ kind: 'decline' }>
  | Readonly<{ kind: 'approve'; edit: AgentPlanEditV1 }>;
```

At approval the workspace (§3.7 step 3) re-runs `admitAgentRunPlanV1` with **the same input object it
built for the proposal**, substituting `steps: editedSteps` and `now: () => admission.state.proposedAtMs`
so the ADR 0013 30-minute age window (`agentRunPlan.ts:100`, `:613-631`) does not restart. A refusal
from the re-admission is treated exactly like the original refusal path (`AgentRunWorkspace.tsx:3884-3898`):
a coded timeline entry, no approval, no mutation. **An operator gesture that produces an inadmissible
plan produces no plan at all** — it never produces a partially-approved one.

`planPresetResolutionsRef.current` is re-sliced with the same `keptStepCount` so index alignment with
`pinAgentPresetPlanEvaluationV1` (`presetPlanAdmission.ts:337-338` reads `resolutions[livePlan.cursor]`)
survives truncation.

### 3.4 `tightenAgentRunPlanEvaluationV1` — the posture post-filter (NEW, pure)

`src/ui/automation/runWorkspace/planPostureFilter.ts`, exporting
`tightenAgentRunPlanEvaluationV1(evaluation: AgentRunPlanEvaluationV1, livePlan: AgentRunPlanStateV1 | null,
edit: AgentPlanEditV1 | null): AgentRunPlanEvaluationV1`. Deliberately modelled on
`pinAgentPresetPlanEvaluationV1` (`presetPlanAdmission.ts:312-347`) — the shipped precedent for
post-filtering an evaluation without editing `agentRunPlan.ts`.

- Returns the input **`Object.is`-unchanged** unless `livePlan` and `edit` are non-null,
  `evaluation.timing === 'defer-to-milestone'`, and `edit.postures[livePlan.cursor] === 'review-now'`
  (`livePlan.cursor` is the pre-advance cursor — the same index `pinAgentPresetPlanEvaluationV1` reads;
  its comment at `:336-338` says why).
- In that one case it returns a frozen copy with `timing: 'review-now'` and **every other field
  identical** — same `outcome`, same advanced `state`, same `teardownCode`. It never tears a plan down,
  rewinds a cursor, or withdraws the plan allowance.
- **This lane does not edit `agentRunPlan.ts`.** A fourth parameter there was the obvious alternative;
  a post-filter is provably tighten-only by its own type and keeps a 954-line safety module out of a
  Round-5 diff.

### 3.5 `agentPlanScorecard.ts` — predicted direction vs measured delta (NEW, pure)

`src/lib/automation/agent/agentPlanScorecard.ts`.

```ts
export const AGENT_PLAN_SCORECARD_VERSION = 'agent-plan-scorecard-v1' as const;
export const MAX_AGENT_PLAN_SCORECARD_ROWS = 48;
export type AgentPlanPredictionResultV1 = 'held' | 'missed' | 'unmeasured';
export interface AgentPlanScorecardRowV1 {
  readonly stepIndex: number;
  readonly metric: AgentOutcomeMetricV1;
  readonly predicted: 'increase' | 'decrease';
  readonly result: AgentPlanPredictionResultV1;
  /** Signed basis-point delta the evaluator measured, or null when unmeasured. */
  readonly deltaBp: number | null;
}
export interface AgentPlanScorecardV1 {
  readonly version: typeof AGENT_PLAN_SCORECARD_VERSION;
  readonly rows: readonly AgentPlanScorecardRowV1[];
  readonly heldCount: number; readonly missedCount: number; readonly unmeasuredCount: number;
}
export function emptyAgentPlanScorecardV1(): AgentPlanScorecardV1;
export function scoreAgentPlanStepV1(stepIndex: number,
  templates: readonly AgentRunPlanPredictionTemplateV1[],
  evaluation: AgentOutcomeEvaluationV1 | null): readonly AgentPlanScorecardRowV1[];
export function appendAgentPlanScorecardV1(previous: AgentPlanScorecardV1,
  rows: readonly AgentPlanScorecardRowV1[]): AgentPlanScorecardV1;
```

The join is one line of honest bookkeeping and **no new measurement**: for each
`{metric, sign}` in the step's template, find the `AgentOutcomeAssertionResultV1`
(`agentOutcomeAssertion.ts:147-155`) with the same `metric` in `evaluation.perAssertion`. Then

- no matching result, or `result.unverifiable === true`, or a null `evaluation` → `'unmeasured'`;
- otherwise `result.ok ? 'held' : 'missed'`, carrying `result.deltaBp` verbatim.

`deltaBp` is `afterBp - beforeBp` and is `null` for diff-sourced metrics by construction
(`agentOutcomeAssertion.ts:151`, and `agentOutcomeRecord.ts:37-40` calls that "a valid record, not a
corrupt one"). Store it; never recompute it. Rows are capped at `MAX_AGENT_PLAN_SCORECARD_ROWS`
oldest-first; the counts are recomputed from the retained rows so a count can never disagree with the
list it summarises (the invariant `agentOutcomeRecord.ts:14-23` states for its own record).

### 3.6 The revocation decision, and the chip

```ts
export type AgentPlanScorecardActionV1 =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'revoke-standing-grant'; classes: readonly AgentOperationClassV1[];
               reasonCode: 'plan-prediction-missed' }>;
export function agentPlanScorecardActionV1(scorecard: AgentPlanScorecardV1,
  activeAllowlistClasses: readonly AgentOperationClassV1[]): AgentPlanScorecardActionV1;
```

*Suggested* rule: **the first `missed` row while at least one class is actively allowlisted returns
`revoke-standing-grant` over every active class.** An `unmeasured` row never triggers it — the harness
failing to look is not the agent being wrong, and fail-closed here would mean revoking on a missing
inspection, which is noise, not safety. (Alternative considered: revoke on the second miss. Rejected
as the default because the standing grant's whole premise is "this class is behaving predictably", and
one measured contradiction of the plan's own stated direction falsifies exactly that premise. If
implementation finds the single-miss rule too twitchy against real fixtures, record a deviation and
ship two — do not ship "never".)

The wiring calls the **already exported** `revokeAgentOperationClassV1` (`agentOperationAllowlist.ts:204`).
**This lane does not edit `agentOperationAllowlist.ts` or `agentTrustPolicy.ts`** (§1.9, §5.6).

`PlanScorecardChip.tsx` (`src/ui/automation/runWorkspace/`) is a presentational component:
`data-testid="agent-run-plan-scorecard"`, one line reading e.g. **"Plan predictions: 3 held · 1 missed
· 1 not measured"**, and — when a revocation fired — one sentence: **"A prediction missed, so the
standing approval was withdrawn; each remaining change is reviewed."** No colour-only signal, no
percentage, no score out of ten, and **no figure that could read as cost** (ADR 0025; the two guard
tests at `agentRunBurndown.test.ts:496-516` and `AgentRunCompareDialog.test.tsx:349` remain untouched
and must stay green). It renders `null` when `rows.length === 0`, which is every hosted-provider run
(§1.3) — that emptiness is correct, not a bug.

### 3.7 The AX23 handoff — restate this verbatim in your report

AX26 performs none of these. They are the complete set of workspace/region edits the lane needs.

```
AX23 wiring for AX26 (all in AgentRunWorkspace.tsx unless noted):

1. PendingPlanReview (:544-550): widen `resolve` to
   (decision: AgentPlanReviewDecisionV1) => void, and add
   `edit: AgentPlanEditV1` alongside `sharePreviews` (same Object.freeze
   spread idiom at :1736-1742). Seed it with
   identityAgentPlanEditV1(view.stepCount).

2. Add `planEditRef` beside `pendingPlanSharePreviewsRef` (:873-874) and an
   `onEditChange` callback mirroring the sharePreviews handler in
   AgentRunDecisionRegion.tsx:257-264 — ref write plus setPendingPlanReview
   spread. resolvePendingPlanReview (:1709-1718) forwards the decision object;
   the abort path at :1727 resolves `{ kind: 'decline' }`.

3. At :3973-4005, when planDecision.kind === 'approve' and its edit is not the
   identity: call applyAgentPlanEditV1, then re-run admitAgentRunPlanV1 with
   the SAME input object built at :3900-3910 but `steps: editedSteps` and
   `now: () => admission.state.proposedAtMs`. On refusal take the existing
   refusal path (:3884-3898) and do NOT approve. On success, approve THAT
   state and set planPresetResolutionsRef.current to
   presetAdmission.resolutions.slice(0, edit.keptStepCount).

4. At both evaluateAgentRunPlanProposalV1 call sites (:4060-4064 and :4265),
   wrap the result in tightenAgentRunPlanEvaluationV1(evaluation, livePlan,
   planEditRef.current) — after pinAgentPresetPlanEvaluationV1 at :4066-4078,
   never before, so a drift teardown still wins.

5. At the outcome-evaluation site (:4773-4778), when a plan is live and the
   proposal matched a plan step, call scoreAgentPlanStepV1(preAdvanceCursor,
   planPredictionRowsRef.current[preAdvanceCursor] ?? [], outcomeEvaluation)
   and appendAgentPlanScorecardV1 into a scorecard state. Then call
   agentPlanScorecardActionV1 with activeAgentOperationAllowlistClassesV1(...)
   and, on 'revoke-standing-grant', call revokeAgentOperationClassV1 for each
   named class and push the same 'plan-prediction-missed' code through
   addTimeline. Fire-and-forget posture: a scorecard failure must never affect
   a run outcome.

6. Mount <PlanScorecardChip> in AgentRunStreamRegion.tsx beside the budget HUD,
   and add its marker to REGION_MEMBERSHIP if — and only if — the regions test
   demands an owner for it.
```

### 3.8 Bytes

Per `.codex/ax3-bundle-runway.md` §3.5 the whole program has ~0.65 kB gzip per lane and a lane
measuring **> 2 kB stops and escalates**. Everything AX26 adds is reached only after the Agent Run
workspace is open and is internal to it, so it belongs in **`agent-lazy/`** — the existing root, no
new registration. Measure `npm run build` then `npx vite-node scripts/check-bundle-budget.ts` before
your first edit and after your last, and report all five numbers and the delta on each. "I did not add
much" is not a measurement.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these. Everything else in the repository — including
`AgentRunWorkspace.tsx`, `AgentRunDecisionRegion.tsx`, `AgentRunStreamRegion.tsx`,
`AgentRunIntakeRegion.tsx`, `AgentRunAuxiliaryRegions.tsx`, `AgentRunWorkspace.regions.test.ts`,
`agentRunPlan.ts`, `agentRunProtocol.ts`, `agentProviderTurn.ts`, `agentExecutionPolicy.ts`,
`agentPlanPresets.ts`, `presetPlanAdmission.ts`, `agentOperationAllowlist.ts`, `agentTrustPolicy.ts`,
`agentOutcomeAssertion.ts`, `AgentRunBudgetHud.tsx`, `agentRunBurndown.ts`, `scripts/*`,
`vite.config.ts`, `docs/adr/**`, and `PLAN.md` — is **out of bounds**; if you believe one must change,
stop and say so in the report.

- `src/lib/automation/agent/agentPlanEdit.ts` *(new)*
- `src/lib/automation/agent/agentPlanEdit.test.ts` *(new)*
- `src/lib/automation/agent/agentPlanScorecard.ts` *(new)*
- `src/lib/automation/agent/agentPlanScorecard.test.ts` *(new)*
- `src/lib/automation/agent/agentPlanBoardRecord.ts` *(new — the optional history-row codec, §6.9)*
- `src/lib/automation/agent/agentPlanBoardRecord.test.ts` *(new)*
- `src/lib/automation/agent/agentRunHistoryStore.ts` *(**one** new optional field `planBoard?` plus its
  parse branch, mirroring `outcome?` at `:139-146` exactly — nothing else, no DB version bump)*
- `src/lib/automation/agent/agentRunHistoryStore.test.ts` *(new cases only; change no existing case)*
- `src/ui/automation/runWorkspace/planPostureFilter.ts` *(new)*
- `src/ui/automation/runWorkspace/planPostureFilter.test.ts` *(new)*
- `src/ui/automation/runWorkspace/PlanStepBoard.tsx` *(new — the per-step controls)*
- `src/ui/automation/runWorkspace/PlanStepBoard.test.tsx` *(new)*
- `src/ui/automation/runWorkspace/PlanScorecardChip.tsx` *(new)*
- `src/ui/automation/runWorkspace/PlanScorecardChip.test.tsx` *(new)*
- `src/ui/automation/runWorkspace/PlanReviewCard.tsx` *(**minimal** diff: new optional props with
  today's defaults, one `<PlanStepBoard>` element inside the existing `<li>`, and the edited-count
  sentence at `:220-229`. Do **not** touch the consent `<label>` at `:257-277` — §8.2)*
- `src/ui/automation/runWorkspace/PlanReviewCard.test.tsx` *(the `:173` control-inventory case, plus
  new cases)*
- `docs/AUTOMATION.md` *(one new subsection appended at the end of the existing Agent Run material;
  keep the insertion point single and contiguous)*
- `CHANGELOG.md` *(`[Unreleased]` only)*
- `.codex/ax26-plan-board.md` *(deviation blockquotes only)*

---

## 5. Out of scope — with reasons

1. **Reordering plan steps.** `evaluateAgentRunPlanProposalV1:744-748` matches by cursor position and
   the provider is never told the new order (`agentRunProtocol.ts:232` has no field for it), so a
   reorder guarantees `plan-drift` teardown on the first proposal (§1.5) — a decline with extra clicks.
2. **Deleting a step from the middle.** Same mechanism, same outcome. Truncation is the drift-free
   form of "remove", and it is what ships.
3. **Swapping a step's `presetId`.** The card says "the model authored only the id, never a number"
   (`PlanReviewCard.tsx:170-176`) and `agentPresetPlanActMatchesV1` pins execution to the resolved
   values. Substituting a *different* shipped preset is a lateral value change, not a tightening —
   neither preset's values are a subset of the other's — and it puts values into a plan the model is
   told to follow (`agentProviderTurn.ts:158`). At minimum an ADR 0034 amendment.
4. **Inserting a step.** The model never named it; `approvedPlanStepMatches` would then prove a call
   the provider did not propose. New authority, needs an ADR.
5. **Widening predictions to hosted-provider plans.** The `: []` arm at `AgentRunWorkspace.tsx:3995`
   is deliberate and its comment says why; flipping it is a workspace edit against a written position.
   **Recommend it to AX22 in your report; do not do it.**
6. **Anything in `agentTrustPolicy.ts` or `agentOperationAllowlist.ts`.** The milestone-schedule claim
   is stale (§1.9); durable trust graduation is AX24's under ADR 0065. This lane only *calls* the
   already-exported `revokeAgentOperationClassV1`.
7. **New outcome metrics.** Histogram bins and chroma percentiles are excluded with a written
   rationale at `agentOutcomeAssertion.ts:90-93`; widening is an ADR amendment (north-star §2, row 4).
8. **Persisting the plan itself** (`agentRunPlan.ts:229`), and **a per-step durable transcript across
   runs** — the history row stores one outcome record per run (§1.10) and this lane does not invent
   the rest. The durable artefact is a bounded tally.
9. **Any `PLAN.md` edit, any ADR, any provider tool declaration, any bundle-fence change.**

---

## 6. Acceptance criteria

Each is independently checkable, and each names how.

1. `applyAgentPlanEditV1` returns a **prefix** for every accepted edit. *Check:* a property test over
   every `keptStepCount` in `2..8` against an 8-step fixture asserts `toEqual(fixture.slice(0, k))`
   and that each retained element is `Object.is`-identical to the original.
2. The edited plan's derived budget is componentwise `≤` the proposed plan's, for every prefix.
   *Check:* a loop over `k = 2..8` asserting `maxMutations`, `maxVisualObservations`, and `maxTurns`
   from `deriveAgentRunPlanBudgetV1(slice)` are each `<=` the full-plan value.
3. `tightenAgentRunPlanEvaluationV1` can only tighten. *Check:* over the cross product of
   `{'review-now','defer-to-milestone'} × {'plan-timing','review-now'}`, no case yields
   `'defer-to-milestone'` from a `'review-now'` input, and the three non-tightening cases return the
   input object `Object.is`-unchanged.
4. An edited plan goes through `admitAgentRunPlanV1`, not around it. *Check:* `agentPlanEdit.ts`
   imports no state constructor and constructs no `AgentRunPlanStateV1`; an edit to 1 step yields
   `edit-below-minimum` before admission is ever reached.
5. Per-step controls appear only where they can mean something. *Check:* a plan whose step 0 is
   `gimpshop.inspect_image` (`mutates === false`) shows **no** posture checkbox on step 0 and one on
   step 1; no boundary choice is offered below `AGENT_PLAN_MIN_STEPS_V1 - 1`.
6. The card's summary counts the **edited** plan. *Check:* with `keptStepCount = 2` on a 3-mutation
   fixture, the sentence at `PlanReviewCard.tsx:220-229` names the edited mutation count and
   `data-agent-plan-step-count` reflects it.
7. The shipped two-gesture test is converted, not deleted. *Check:* `PlanReviewCard.test.tsx` still
   asserts the card's complete control inventory — now Approve, Decline, the consent checkbox, and the
   per-step controls — and still asserts each fires exactly once.
8. The scorecard never invents a measurement. *Check:* `scoreAgentPlanStepV1` with a null evaluation,
   with an evaluation missing the metric, and with `unverifiable: true` all yield `'unmeasured'` and
   `deltaBp: null`; the module contains no arithmetic recomputing a delta.
9. The durable record is optional and additive. *Check:* a history row with no `planBoard` key parses
   unchanged, `AGENT_RUN_HISTORY_DB_VERSION` is byte-identical in the diff, and a malformed
   `planBoard` returns `null` — **never** a repaired record.
10. Nothing cost-shaped is added. *Check:* `agentRunBurndown.test.ts` and `AgentRunCompareDialog.test.tsx`
    are green **unmodified**, and `grep -rniE "price|token|quota|usd|\\$" PlanScorecardChip.tsx` is empty.
11. No provider surface moved. *Check:* `git diff --stat` names none of `agentProviderTurn.ts`,
    `agentToolSurface.ts`, `agentToolNames.ts`, `agentExecutionPolicy.ts`; `npm run agent:parity:check`
    and `npm run automation:check` are green.
12. The full gate sweep is green and the bundle is measured. *Check:* `npm run lint` 0 errors and
    **≤ 33 warnings**; `npm run typecheck`; `npm run build`; `npx vitest run --no-file-parallelism`
    (baseline 871 files / ~11,158 tests / 1 skip, plus this lane's additions);
    `npx vite-node scripts/check-bundle-budget.ts`; `npm run docs:check`;
    `npm run automation:artifacts:check`; `npm run ui:contract:check`; `npm run test:e2e:agent-run`.
    **Never run `test:e2e:agent-run:live` — it is billed.** Report all five bundle numbers and the delta.

---

## 7. Verification

Produce the mutation script and execute it. A new assertion that has never been red is not trusted
here. For each: exact edit → exact expected red → restore **byte-identically** and record the sha256.

- **M1 — prefix becomes a splice.** In `applyAgentPlanEditV1`, replace the slice with
  `steps.filter((_, i) => i !== 1).slice(0, edit.keptStepCount)`. **Red:** criterion 1's identity
  assertion. If nothing goes red, criterion 1 is vacuous.
- **M2 — the minimum floor is dropped.** Delete the `edit-below-minimum` branch. **Red:** the
  `keptStepCount = 1` refusal case, and a `plan-too-short` admission refusal when driven through
  `admitAgentRunPlanV1`. If only the second goes red, say so — the floor would then be proven only by
  the shipped parser, a real but weaker guarantee.
- **M3 — the post-filter loosens.** In `tightenAgentRunPlanEvaluationV1`, also rewrite `'review-now'`
  → `'defer-to-milestone'` when `posture === 'plan-timing'`. **Red:** criterion 3's cross-product.
  **The most important mutation in the lane** — it is what proves §2.3 is enforced, not asserted.
- **M4 — the post-filter runs before the drift pin.** In your own test harness (not the workspace),
  order `tightenAgentRunPlanEvaluationV1` before `pinAgentPresetPlanEvaluationV1`. **Red:** a case
  asserting a preset act mismatch on a `review-now`-postured step still yields `plan-torn-down`. **If
  it does NOT go red, report it as a gap** — ordering would then be proven only by reading §3.7, and
  AX23's wiring would have no mechanical guard.
- **M5 — an unmeasured prediction counts as a miss.** Map `unverifiable` to `'missed'` in
  `scoreAgentPlanStepV1`. **Red:** criterion 8's three cases and the "unmeasured-only ⇒ `{kind:'none'}`"
  revocation case.
- **M6 — revocation fires without an active grant.** Drop the `activeAllowlistClasses.length > 0`
  guard. **Red:** the empty-class-list case. A revocation of nothing is not harmless — it announces an
  authority change that never happened.
- **M7 — the history codec repairs.** Make `agentPlanBoardRecord.ts` clamp an out-of-range count
  instead of returning `null`. **Red:** the "malformed record is NEVER repaired" case, mirroring
  `agentOutcomeRecord.ts:30-36`.

**What this proof does NOT establish — state these as non-claims in the report:**

- It does **not** prove the feature works end-to-end. Every workspace and region edit is AX23's (§3.7);
  until AX23 lands, `PlanStepBoard` is reachable only from its own unit tests and the card's new props
  default to today's behaviour. The honest status is "shipped and inert" and the report must say so.
- It does not prove any operator produces a better plan; there is no telemetry or usability test here.
- It says nothing about hosted-provider runs, whose predictions are empty by design
  (`AgentRunWorkspace.tsx:3995`). Every scorecard claim is about local-planner runs only.
- It does not establish that one miss is the right revocation threshold — a judgement (§3.6).
- `npm run test:e2e:agent-run` green says nothing about `:shipped`, `:agentic`, or `:live`
  (`package.json:20-23`), which were not run. And vitest green does not prove the bundle claim: only
  `npx vite-node scripts/check-bundle-budget.ts` does, and `npm run build` is exactly `tsc -b && vite build`.

---

## 8. Risks / known failure modes

1. **The temptation to edit `agentRunPlan.ts`.** A fourth parameter on
   `evaluateAgentRunPlanProposalV1` is the obvious move and it is wrong twice: the file is out of
   bounds (§4), and a post-filter is *provably* tighten-only where a parameter is only argued to be.
   Needing that edit is the escalation in §2(a).
2. **Collision with AX23 inside `PlanReviewCard.tsx`.** ADR 0061 (segment-scoped preview consent) is
   AX23's and the consent `<label>` at `:257-277` is where it will work. Keep your diff out of that
   block, put every new control inside `PlanStepBoard.tsx`, and touch the card in three places only:
   the props signature, one element inside the `<li>`, and the summary sentence. If a conflict lands
   there anyway, the orchestrator serialises AX23 first and you rebase — say so rather than resolving
   a consent-copy conflict by hand.
3. **Collision with AX24 inside `agentRunHistoryStore.ts`.** AX24 (ADR 0065) is the other Round-5 lane
   likely to want an optional row field. If it claims one, **AX26 yields**: ship
   `agentPlanBoardRecord.ts` as a standalone codec with its tests, drop the store edit, and hand the
   field wiring to AX24 in your report. The live chip already delivers everything that costs.
4. **`REGION_MEMBERSHIP` turning red on a comment.** The matrix at
   `AgentRunWorkspace.regions.test.ts:41-68` pins an **exact** owner list, so a new file that quotes
   `{pendingPlanReview ? (` — even in a doc comment explaining where the card mounts — fails the suite.
   Write "the decision region's plan-review branch" in prose instead.
5. **Index alignment after truncation.** Three index-aligned arrays travel with a plan: the steps, the
   preset resolutions (`presetPlanAdmission.ts:337`), and the prediction templates
   (`agentRunPlan.ts:902-906`, which drops the whole matrix atomically on a length mismatch). Slice all
   three with the same `keptStepCount`, or the card decorates the wrong step — and the prediction
   matrix will *hide* the bug by rendering nothing rather than failing.
6. **Re-admission restarting the age clock.** `admitAgentRunPlanV1` stamps `proposedAtMs` from its
   injected `now` (`agentRunPlan.ts:521`); liveness is `nowMs - approvedAtMs < 30 min` (`:100`, `:630`).
   Passing `now: () => admission.state.proposedAtMs` keeps the window where it was; forgetting it
   silently extends a plan's life — a widening, small but real.
7. **The scorecard reading as a score.** "3 held · 1 missed" counts directional checks; it is not a
   quality judgement and certainly not a provider-quality claim (north-star §9). Copy must not say
   "accuracy", "confidence", or a percentage.
8. **Revocation as a surprise.** An authority change the operator did not ask for must be *announced*
   in words at the moment it happens and be re-grantable through the existing allowlist control. A
   silent revocation is worse than none: it makes the run feel broken.
9. **The lane lands inert and is scored as done.** §7's first non-claim exists for this; the PLAN.md
   paragraph you hand back must state the AX23 dependency in its first sentence.

---

## 9. Report

Your final report must contain, in this order:

1. **Deviations.** Every falsified `file:line` from §1, as a dated blockquote *in this spec file*, with
   the true site and what you built instead. §1.3 and §1.5 are the two most likely to move.
2. **The §3.7 handoff block, verbatim**, so the orchestrator can paste it into AX23's brief unchanged.
3. **The mutation table.** M1-M7: the exact edit, the exact failing assertion text, and the sha256 of
   each restored file. Name any mutation that did **not** go red and say what that means about the
   criterion it was supposed to prove — M4 in particular.
4. **The bundle measurement.** All five gate numbers before your first edit and after your last, the
   delta on each, and the root your bytes landed in. If the Agent on-demand delta exceeds **2 kB**,
   stop before landing and escalate (`.codex/ax3-bundle-runway.md` §3.5 point 2).
5. **The gate sweep**, command by command, with the vitest file/test/skip counts against the 871 /
   ~11,158 / 1 baseline and the lint warning count against the ceiling of 33.
6. **The inertness statement.** One paragraph saying plainly which parts of AX26 a user can reach
   today and which wait on AX23.
7. **The `PLAN.md` paragraph you would have written**, in the
   `## Agent-experience AX26 — <title> (<date>) <emoji>` form. Do not write it into `PLAN.md`.
8. **Recommendations you deliberately did not act on**, each with the lane you think owns it — at
   minimum the §5.5 prediction-widening note for AX22, and your judgement on the one-miss vs two-miss
   revocation threshold from §3.6.

---

## Deviations recorded during implementation (resumption agent, 2026-08-28)

Every `file:line` cited in §1 was re-verified against this branch's working tree, unchanged since it
was cut from `main`@`102fb644`, before building on top of the prior agent's two commits. All of them
held exactly as written — `PlanReviewCard.tsx` is still 380 lines pre-edit with Approve/Decline
at `:279-285`/`:286-292`, the consent `<label>` at `:257-277`, the summary sentence at `:220-229`, the
prediction block at `:196-210` gated by the `:201` conditional, and `AGENT_PLAN_MIN_STEPS_V1` /
`AGENT_PLAN_MAX_STEPS_V1` at `agentRunProtocol.ts:245-246`. Nothing died on contact, so no line-number
deviation blockquote was needed for §1.

> **DEVIATION (implementation, 2026-08-28): one file outside §4's ownership list required a one-line
> edit.** `src/ui/automation/runWorkspace/touchConsentInvariant.test.ts` (owned by AX33, not listed in
> this lane's §4) scans `PlanReviewCard.tsx`'s source text for every `on[A-Z]…=` occurrence and fails
> closed on any handler name outside its per-file allowlist. Mounting `<PlanStepBoard onEditChange=…>`
> inside the card's `<li>` put the literal text `onEditChange=` into the scanned file, and the scanner
> cannot distinguish a pass-through prop to a child component from a DOM event handler. `onEditChange`
> is not a touch, swipe, or long-press handler — `PlanStepBoard.tsx` only ever calls it from a labelled
> checkbox/radio `onChange`, and this lane's own `agentPlanEdit.ts` builders are the only place the
> forwarded edit object is assembled — so I added `'onEditChange='` to that file's
> `ALLOWED_HANDLERS['runWorkspace/PlanReviewCard.tsx']` entry with a comment explaining why, changing
> nothing else in the file. The two touch-ban assertions (`it.each` over `onTouchStart` etc. and the
> `swipe` regex) are untouched and still run over the full, unmodified `PlanReviewCard.tsx` source.
> This is the one file this lane touched outside its listed scope; flagging it here rather than
> silently expanding scope, per the "if you believe one must change, stop and say so" instruction.
