# IMP61B — Plan Mode cannot afford the repair loop it is supposed to enable

**Written 2026-08-26 by the planning session (Claude), for implementation by Codex.**
Every `file:line` below was read on `main` at authoring time by the planning session itself, not
copied from a recon summary. Where a recon claim did not survive that reading it is corrected
inline and labelled.

## OWNER RULING (2026-08-26) — read before §1

The owner delegated these decisions to the planning session. Both are settled.

1. **Reversing IMP60B's pin is APPROVED.** `PLAN.md:9944-9949` recorded this arithmetic and chose to
   pin it as a test rather than fix it. That was a *scope* decision — the finding arrived inside a
   round that was not chartered to change budget derivation — not a ruling that the behaviour is
   correct. The entry itself calls the outcome "unintended for ADR 0026". A green test that
   certifies an unintended defect is the most expensive kind of debt this repo carries, because it
   converts a bug into a guarantee. Fix it, and rewrite the pin in both directions as §5 specifies.
2. **Proceed despite the possible Frontier-tier overlap.** The concern was that a future tier ADR
   re-derives this formula with plan turns 16 → 50, making this amendment churn. It does not: the
   `+2` relation is slope-1 in `M` and independent of the turn budget, and the only shapes where it
   fails to buy a repair today (N=8, M∈{7,8}) fail because the *turn* budget binds — exactly the
   constraint a 16 → 50 raise would dissolve. This change is forward-compatible with that raise and
   strictly better than waiting for it. Land it now.

> **RULING FALSIFIED BY IMPLEMENTATION (orchestrator, 2026-08-26).** Ruling 1 stands — reversing a
> pin that certifies an unintended defect is still right. **Ruling 2's premise was wrong, and so was
> this spec's central claim.** The lane built the `+2` change, proved the arithmetic pin bound in
> both directions, and then falsified the reachability claim it was supposed to deliver: the
> observation budget was never the binding constraint. `agentRunProtocol.ts:959-966`
> gross-counts journal rows — `entry.sideEffect === 'mutation' && entry.outcome !== 'skipped'` —
> so a failed mutation *and its proven revert* count as `M + 1` against a grant of `M`, and
> `parseAgentTurnRequestV1` returns `null`, killing the run **before provider dispatch**. Buying a
> spare observation buys nothing. The lane backed the change out rather than commit a green pin whose
> title would assert reachability the runtime does not have. That was the correct call.
>
> Two further corrections to my own text, both verified against source: **ADR 0022 does not merely
> restate ADR 0020's floor** — `docs/adr/0022:35-37` adopts `maxVisualObservations = maxMutations + 1`
> as an *exact* formula ("exactly ADR 0020's reachability invariant, scaled"), so a `+2` change
> **amends ADR 0022** and must be described that way, while preserving ADR 0020's floor. And the
> "exactly three call sites" count in §2 is wrong; the spec's own list shows two production and five
> test call expressions.
>
> **This spec is superseded, not merely blocked.** A replacement lane must own proven-revert
> gross/net accounting across `agentRunProtocol.ts` *and* `interactiveRunCheckpoint.ts:328` (same
> mismatch), plan-cursor identity across a revert, and only then the observation derivation. Because
> that is checkpoint-and-ledger territory, it should be scoped **with** IMP61C (the undo net) rather
> than as a standalone budget lane. See the six dated deviation blocks below for the full record.

## 1. The defect, in the owner's terms

IMP29 and ADR 0026 exist so that Agent Run can notice its own edit missed the goal, undo it under
proof, and try again. Plan Mode is the mode we tell operators to use for real multi-step work — it
is also the mode that makes a strict tool grammar usable at all, because an approved plan step
bypasses goal-grammar proof. Yet on an approved plan the repair loop **cannot run even once**. The
plan-derived budget grants `min(M + 1, 9)` visual observations for `M` mutations, and the reviewed
preview the operator already consented to before approval has spent one of them. That leaves
exactly one observation per mutation and zero spare. The first repair attempt's post-commit review
hits `visual-budget-exhausted`, which does not merely cancel the repair — it drives the whole run
to `finished`. So the operator clicks **Undo & Try Again** on an `AgentRepairOfferCard` and the run
dies instead of retrying.

The part that makes this a culture problem rather than a bug is that it is **pinned as a passing
test** (`agentRunPlan.test.ts:363-389`), complete with a comment stating the zero-spare arithmetic
as intended. A green suite currently certifies the defect. IMP60B found the arithmetic and
deliberately recorded it rather than fixing it (`PLAN.md:9944-9949`: "Pinned as a test, not
changed."). This lane is the fix, and its central obligation is to **rewrite that pin to assert the
new intended invariant**, never to delete it.

## 2. Evidence

**The derivation.** `src/lib/automation/agent/agentRunPlan.ts:461-473`:

```ts
/** ADR 0022 candidate budget. This is the only source for plan-scoped caps. */
export function deriveAgentRunPlanBudgetV1(
  steps: readonly AgentPlanStepV1[],
): Readonly<AgentRunBudgetV1> {
  let maxMutations = 0;
  for (const step of steps) if (agentPlanStepMutatesV1(step.tool)) maxMutations += 1;
  maxMutations = Math.min(maxMutations, MAX_AGENT_PLAN_MUTATIONS_V1);
  return Object.freeze({
    maxMutations,
    maxVisualObservations: Math.min(maxMutations + 1, MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1),
    maxTurns: Math.min(MAX_AGENT_PLAN_TURNS_V1, 2 * steps.length + 2),
  });
}
```

`agentRunPlan.ts:475-477`: `MAX_AGENT_PLAN_MUTATIONS_V1 = 8`,
`MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1 = 9`, `MAX_AGENT_PLAN_TURNS_V1 = 16`. All three are
module-private (no `export`), so their blast radius is this file plus its test.

**Callers.** `deriveAgentRunPlanBudgetV1` is called from exactly three places, all in-module or
in-test: `agentRunPlan.ts:515` (admission fit), `agentRunPlan.ts:554` (`approveAgentRunPlanV1`
writes the budget onto the approved state), and `agentRunPlan.test.ts:333,334,349,368,741`.
Verified by `grep -rn deriveAgentRunPlanBudgetV1 src docs .codex PLAN.md AGENTS.md tests
automation-agent-kit`.

**The fit arithmetic.** `agentRunPlan.ts:376-382`:

```ts
  const turnsRemaining = Math.max(0, maxTurns - planTurn);
  const mutationsRemaining = Math.max(0, maxMutations - mutationsConsumed);
  const visualsRemaining = Math.max(0, maxVisualObservations - visualsConsumed);
  return Object.freeze({
    fits: mutationSteps <= mutationsRemaining
      && mutationSteps <= visualsRemaining
      && requiredTurns <= turnsRemaining,
```
with `requiredTurns = steps.length + mutationSteps` (`agentRunPlan.ts:356`). Each mutating step
therefore costs two turns on this accounting model (its own turn plus its review turn) and each
read step costs one.

**The preview has already been spent when the plan segment starts.** This is stated in the source,
not inferred. `src/ui/automation/AgentRunWorkspace.tsx:3817-3826`:

```tsx
          if (approved && planStateRef.current.budget !== null) {
            activeRunBudgetRef.current = planStateRef.current.budget;
            setActiveRunBudget(planStateRef.current.budget);
            // ADR 0022 budgets the approved sequence as its own segment. The
            // pre-approval planning turn is not charged to the plan. The
            // already prepared preview remains the plan segment's initial
            // observation and is therefore deliberately retained.
            turn = 0;
            setTurns(0);
          }
```
Note what moves and what does not: `turn` is reset to 0, `visuals` is **not**.

**Where the observation counter is spent, and the only place it resets.**
`AgentRunWorkspace.tsx:692` `const [visuals, setVisuals] = useState(0);`. The sole increment is
`AgentRunWorkspace.tsx:1962` `setVisuals((count) => (options.resetVisualBudget ? 1 : count + 1));`,
inside `prepareExactPreview`. `resetVisualBudget` is passed at exactly one call site,
`AgentRunWorkspace.tsx:5221` `resetVisualBudget: startNewRun,`, and `startNewRun` is defined at
`AgentRunWorkspace.tsx:5169-5171` as
`(stage === 'idle' || stage === 'finished' || stage === 'stopped') && !recoveryPreview`.

**The gate, and what it does on exhaustion.** `AgentRunWorkspace.tsx:1870-1877`:

```tsx
      const visualCount = options.resetVisualBudget ? 0 : visuals;
      if (visualCount >= activeRunBudgetRef.current.maxVisualObservations) {
        setStage('finished');
        addTimeline('visual-budget-exhausted', 'rejected');
        previewPreparationRef.current = false;
        return null;
      }
```
`setStage('finished')` is what makes this fatal rather than merely a declined repair.

**The repair path lands in `paused`, so its resume cannot reset the counter.**
`AgentRunWorkspace.tsx:6145-6228` (`acceptRepairOffer`) ends with `refundOneMutation()` — a
mutation refund, and only a mutation refund — followed by `setStage('paused')`
(`AgentRunWorkspace.tsx:6228`). `'paused'` is not in `startNewRun`'s stage set, so the re-attempt's
review preview increments `visuals` rather than resetting it. Nothing anywhere refunds a visual
observation; ADR 0026 says so on purpose (see below).

**The pin that certifies the defect.** `src/lib/automation/agent/agentRunPlan.test.ts:363-389`,
verbatim:

```ts
  it('keeps plan visual observations at the ADR 0022 reachability minimum', () => {
    for (let mutationCount = 1; mutationCount <= AGENT_PLAN_MAX_STEPS_V1; mutationCount += 1) {
      const steps = Array.from({ length: AGENT_PLAN_MAX_STEPS_V1 }, (_, index) =>
        index < mutationCount ? effectStep : readStep,
      );
      const budget = deriveAgentRunPlanBudgetV1(steps);
      // The initial reviewed preview spends one observation, leaving exactly
      // one per mutation and no spare slot for an ADR 0026 repair attempt.
      expect(budget.maxVisualObservations - 1).toBe(mutationCount);
      expect(
        agentRunPlanBudgetFitV1(steps, {
          ...budget,
          planTurn: 0,
          mutationsConsumed: 0,
          visualsConsumed: 1,
        }).fits,
      ).toBe(true);
      expect(
        agentRunPlanBudgetFitV1(steps, {
          ...budget,
          planTurn: 0,
          mutationsConsumed: 0,
          visualsConsumed: 2,
        }).fits,
      ).toBe(false);
    }
  });
```

The third assertion is the load-bearing one: it does not merely record today's number, it pins that
a second already-spent observation must **not** fit. It was written to force this conversation.

**The two other literals in the same file.** `agentRunPlan.test.ts:333-334`:

```ts
    expect(deriveAgentRunPlanBudgetV1([readStep, effectStep])).toEqual({ maxTurns: 6, maxMutations: 1, maxVisualObservations: 2 });
    expect(deriveAgentRunPlanBudgetV1(Array.from({ length: 8 }, () => effectStep))).toEqual({ maxTurns: 16, maxMutations: 8, maxVisualObservations: 9 });
```

**Step caps.** `agentRunProtocol.ts:242-243`: `AGENT_PLAN_MIN_STEPS_V1 = 2`,
`AGENT_PLAN_MAX_STEPS_V1 = 8`.

**ADR 0020, the origin of the relation** (`docs/adr/0020-agent-mutation-economics.md:14-17`):

> It limits unreviewed reach; the five-observation limit keeps the initial exact preview plus a
> fresh exact visual review after every permitted mutation reachable.

The operative verb is "keeps … reachable". This is stated as a **floor**, not an equality.

**ADR 0022 §Decision 2** (`docs/adr/0022-plan-scoped-budgets.md:35-38`):

> `maxVisualObservations` = `maxMutations + 1`, capped at **9** — the initial exact preview plus one
> fresh review after every permitted mutation, exactly ADR 0020's reachability invariant, scaled;

**ADR 0022 §Options considered** (`docs/adr/0022-plan-scoped-budgets.md:72-75`):

> **Observation budget decoupled from mutations**: rejected — ADR 0020's `mutations + 1`
> reachability relation is the review guarantee; scaling both together preserves it verbatim.

**ADR 0022 §Decision 3** (`docs/adr/0022-plan-scoped-budgets.md:40-42`) sets wire parse bounds
`maxTurns ≤ 16`, `maxMutations ≤ 8`, `maxVisualObservations ≤ 9`. **This bound is already
historical and no longer describes the code.** `src/lib/automation/agent/agentRunLimits.ts:17-22`:

```ts
export const MAX_AGENT_TURNS = 32;
export const MAX_AGENT_MUTATIONS = 8;
// Visual observations are provider-cost capacity, not document authority.
// Their ceiling intentionally does not track the mutation ceiling (ADR 0025).
export const MAX_AGENT_VISUAL_OBSERVATIONS = 24;
export const MAX_AGENT_JOURNAL_ENTRIES = 48;
```
`agentRunProtocol.ts:563` parses `maxVisualObservations` against `MAX_AGENT_VISUAL_OBSERVATIONS`,
i.e. **24**. A recon claim that this constant is 12 is wrong and was dropped: 12 is
`AGENT_RUN_DEFAULT_BUDGET_V1.maxVisualObservations` (`agentRunProtocol.ts:122-126`), the flat
default grant, not the parse ceiling. The consequence for this lane is important: the only live 9
is `MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1` at `agentRunPlan.ts:476`, and no wire bound is engaged
by anything proposed here.

**ADR 0025, which classifies this budget** (`docs/adr/0025-cost-budgets-are-not-authority-budgets.md:30-45`):

> - **Cost budgets** are provider-capacity settings: turns, visual observations, planning rounds,
>   output tokens, and dispatch interval. They may be tuned to verified provider capacity without a
>   new authority ADR.
> …
> The review question for every budget change is: **does raising it increase what the agent can
> change without review?**

**ADR 0026, which designates observations as the repair limiter**
(`docs/adr/0026-repair-attempts-refund-on-proven-revert.md`, §Decision):

> **Cost budgets are still spent.** Turns and visual observations are consumed per attempt and are
> never refunded. After ADR 0025 those are the binding limiter on a repair loop, which is the
> intended outcome: iteration is paid for in provider capacity, not in document authority.

ADR 0026's §Reachability and §Context are written against the **flat** grant (`maxMutations: 4`
against `maxVisualObservations: 12` — eight slots of slack). It nowhere states an observation
floor, and it never mentions the plan-derived budget.

**ADR 0026's default-posture position** (§Reachability), which this lane must respect:

> **The default posture is not automatic, and must not become so.** … The default posture therefore
> surfaces the decision as an offer, and the operator's own click performs the revert … **Making
> the default posture automatic requires a new ADR.**

Mirrored in `PLAN.md:6961-6968`.

**Repair caps** (`src/lib/automation/agent/agentRepairLoop.ts:39,42`):
`MAX_AGENT_REFUNDED_ATTEMPTS = 8`, `MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET = 3`.

**The standing-preview interaction.** `src/ui/automation/runWorkspace/agentPreviewConsent.ts:70-88`
(`grantAgentPlanPreviewConsentV1`) returns a scope/identity grant with **no count**. Under ADR 0023
the plan-scoped standing preview consent is bounded only by the observation budget. Raising the
budget by one therefore permits one additional off-device preview share per plan without a fresh
click, when the operator has ticked that checkbox.

**What is NOT pinned anywhere else.** Verified by grep:
- No file under `tests/e2e/`, `docs/`, `automation-agent-kit/`, or `docs/generated/` contains the
  plan-derived formula or the number 9 as an observation budget. `automation-agent-kit/manifest/agent-run-capabilities.json:6-11`
  carries only the wire ceilings (`32 / 8 / 24 / 48`), so no artifact regeneration is required.
- `src/ui/automation/runWorkspace/PlanReviewCard.tsx` does not render `maxVisualObservations` at
  all, so no operator-facing plan-approval copy states the number and none needs changing.
- The remaining `maxVisualObservations` literals in `src/ui/**` tests (`5`, `12`, `3`) are receipt
  fixtures for history/replay/compare panels and are unrelated to plan derivation.
- Prose restatements of the relation exist at `docs/adr/0023-standing-preview-consent.md:60-62`
  (inside a *rejected option*, citing ADR 0022 descriptively), `PLAN.md:6741`, and
  `PLAN.md:9944-9949`. The two `PLAN.md` sites are closed historical entries.

## 3. Authority

**No new ADR. ADR 0022 is amended in place. ADR 0054 is NOT minted by this lane** — the number is
released for a sibling to claim.

Reasoning, checked rather than assumed:

1. **ADR 0022 is not violated; a floor is exceeded.** ADR 0020 states the relation as reachability
   ("keeps … reachable", `0020:14-17`) — a minimum. ADR 0022 §Decision 2 restates it as a
   construction formula and §Options considered names the property it actually defends: *not
   decoupled from mutations*. `min(M + 2, 9)` is still a linear function of `M` with slope 1; it is
   the same relation re-based by one, not a decoupling. What it does contradict is ADR 0022's
   **literal text** in §Decision 2 and its §Consequences line "8 mutations, 9 observations, 16
   turns". Text that a change contradicts must be amended, not silently outrun.
2. **ADR 0025 already classifies this budget as tunable without a new authority ADR**
   (`0025:30-37`), and its review question — "does raising it increase what the agent can change
   without review?" — answers no here: `maxMutations` is untouched, `agentJournalHasPostMutationVisualEvidenceV1`
   remains the separate mandatory completion proof (ADR 0022 §Decision 4), and the extra slot buys
   one more *look*, not one more committed edit. **State the limit of this argument honestly in the
   amendment:** ADR 0025's clause authorizes tuning "to verified provider capacity", and this
   lane's justification is reachability of ADR 0026, not a capacity measurement. That is why the
   amendment carries its own reachability reasoning rather than leaning on ADR 0025 alone.
3. **ADR 0022 §Decision 3's `maxVisualObservations ≤ 9` is already superseded in code** by ADR 0025
   (`agentRunLimits.ts:19-21` says so in a comment; the constant is 24). No wire bound moves here,
   because the ceiling this lane touches — `MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1` — is
   module-private to `agentRunPlan.ts`. Do **not** "fix" §Decision 3's stale number as a drive-by;
   that is a separate, larger reconciliation.
4. **Do ADRs 0022 and 0026 genuinely conflict?** No — they are sequential, and the conflict is with
   ADR 0022's *number*, not its *decision*. ADR 0026 designates observations as the repair
   limiter; a limiter set to exactly zero is not a limiter, it is a prohibition, and ADR 0026 never
   decided to prohibit repair inside Plan Mode — it never considered Plan Mode's derived budget at
   all. Where the two touch, **ADR 0022 yields**: its formula was written before ADR 0026 existed,
   its own justification is a reachability floor, and it is the later ADR whose stated decision is
   being nullified. Say this in the amendment in one sentence.

**Required ADR edit**, dated in place in `docs/adr/0022-plan-scoped-budgets.md`, following the
amendment pattern the IMP60 round used for ADR 0003:

- §Decision 2's second bullet: `maxVisualObservations` = `maxMutations + 2`, capped at 9 — the
  initial exact preview, one fresh review after every permitted mutation, and **one spare** so that
  ADR 0026's repair loop is reachable inside a plan.
- §Options considered: keep the "decoupled" rejection verbatim and add one sentence saying the
  amendment re-bases the relation rather than decoupling it.
- §Consequences: replace "8 mutations, 9 observations, 16 turns" with the corrected clamp
  arithmetic, and record the two plan shapes where a repair is still unaffordable and why (§6
  criterion 4).
- A dated amendment note naming this spec and ADR 0026 as the reason.

## 4. Scope — the exact file-ownership list

An implementer lane may create or edit **only** these paths:

- `src/lib/automation/agent/agentRunPlan.ts` — the single expression at `:470` and, if the constant
  comment needs it, the comment block at `:475-477`. Nothing else in this file.
- `src/lib/automation/agent/agentRunPlan.test.ts` — rewrite the pin at `:363-389`, update the one
  literal at `:333` that moves, add the new cases named in §6. Do not touch any other test.
- `docs/adr/0022-plan-scoped-budgets.md` — the dated in-place amendment described in §3.
- `.codex/imp61b-plan-observation-budget.md` — **this file**, and only to append dated
  `> **DEVIATION (implementation, 2026-08-26): …**` blockquotes. Do not restructure the spec.

`PLAN.md` is deliberately excluded. Put the paragraph you would have written into your closing
report and the orchestrator will apply it; lanes editing `PLAN.md` is this repo's one reliable
source of merge conflicts.

## 5. Out of scope

- **Making the default posture's repair automatic.** ADR 0026 §Reachability forbids it explicitly
  ("Making the default posture automatic requires a new ADR"), and `PLAN.md:6961-6968` records the
  same. Under Review Every Change the repair is an `AgentRepairOfferCard` awaiting a human click,
  and it must stay that way.
  **A reachable budget is useful without it, and that is the whole point of this lane.** The
  operator-click path is the one that is broken today: the human clicks **Undo & Try Again**, the
  revert succeeds, the mutation unit is refunded (`AgentRunWorkspace.tsx:6209-6210`), the run
  pauses, and then the re-attempt's review preview hits the exhausted budget and finishes the run.
  A budget with one spare slot fixes exactly that, with no change to who decides anything. It also
  fixes the milestone-deferred automatic path, which shares the same counter.
- **Raising `MAX_AGENT_PLAN_TURNS_V1` (16) or `MAX_AGENT_PLAN_MUTATIONS_V1` (8).** The turn axis is
  genuinely also exhausted at the largest plan shapes (§6 criterion 4). Raising it is a separate
  argument and, per `.codex/north-star-frontier-agency-plan.md`, is already claimed by the planned
  Frontier tier ADR (plan turns 16 → 50). Do not pre-empt it. `maxMutations` is an **authority**
  budget under ADR 0025 and is off-limits without its own ADR.
- **Raising `MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1` from 9 to 10.** Tempting, because it would give
  the 8-mutation plan a spare observation. Rejected: at 8 mutating steps the turn budget is *also*
  exactly zero (§6 criterion 4), so the extra observation would be unusable headroom — a number
  that looks like a fix and is not. This repo does not ship those.
- **Refunding a visual observation on a proven revert.** ADR 0026 decided the opposite in terms
  ("never refunded … the binding limiter"). Reversing it is a new ADR, not a lane.
- **The flat unplanned budget** (`AGENT_RUN_DEFAULT_BUDGET_V1`, 20/4/12) and the wire ceilings in
  `agentRunLimits.ts`. Untouched. Note that IMP60B recorded a flat-budget worst case of
  `1 + 4 + 8 = 13` against 12 (`PLAN.md:9944-9948`); that is a real second finding and it is **not**
  this lane. Do not fix it here.
- **`agentRunProtocol.ts`, `agentRunBudget.ts`, `AgentRunWorkspace.tsx`, `agentRepairLoop.ts`,
  `agentRepairLedger.ts`, `AgentRepairOfferCard.tsx`.** No wiring change is needed: the workspace
  already reads the plan budget through `activeRunBudgetRef` (`AgentRunWorkspace.tsx:3818`) and the
  gate at `:1871` already reads `maxVisualObservations` from it.
- **`docs/adr/0020`, `0023`, `0025`, `0026`.** ADR 0023:60-62 cites the relation inside a rejected
  option and remains true as a citation of ADR 0022, which will carry the dated amendment. ADR 0025
  and 0026 are the *authorities* for this change and are not edited by it.
- **`automation-agent-kit/*` and `docs/generated/*`.** Verified to carry only the wire ceilings; no
  regeneration. If you believe otherwise, stop and report rather than regenerating.
- **`CHANGELOG.md`.** Internal budget/tests/ADR change with no user-visible surface
  (`CHANGELOG.md:12-13`). If you conclude otherwise, say so rather than editing it.

## 6. Acceptance criteria

Each is independently checkable, and each names how.

1. **The derivation grants one spare.** `agentRunPlan.ts:470` reads
   `maxVisualObservations: Math.min(maxMutations + 2, MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1),` and
   `MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1` is still `9`. *Checked by reading the two lines and by
   `grep -rn "maxMutations + 2\|MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1 = " src/`.*
2. **The pin is rewritten, not removed.** `agentRunPlan.test.ts` still contains exactly one `it`
   covering this invariant across `mutationCount` from 1 to `AGENT_PLAN_MAX_STEPS_V1`, with a
   comment saying what changed and why (that the admission preview spends one, that ADR 0026 needs
   one spare, and that ADR 0022 was amended on 2026-08-26). Its title must no longer say
   "reachability minimum" — the new name states the new invariant, e.g. *"gives an approved plan one
   spare observation so the ADR 0026 repair loop is reachable"*. *Checked by
   `git diff src/lib/automation/agent/agentRunPlan.test.ts` showing a modified `it`, not a deleted
   one, and by the test count for the file being unchanged or higher.*
3. **The new assertions pin a spare of exactly one, in both directions.** For every
   `mutationCount` in 1..7: `visualsConsumed: 2` now `fits`, and `visualsConsumed: 3` does **not**.
   For `mutationCount === 8`: `visualsConsumed: 1` fits and `visualsConsumed: 2` does not, with the
   clamp stated in a comment. *Checked by reading the assertions and by mutation audit (§7).*
4. **The clamp and the turn interaction are stated, not glossed.** The test (or its comment) and
   ADR 0022's amended §Consequences both record the following arithmetic, which the implementer
   must re-derive rather than copy on trust. For a plan of `N` steps with `M` mutating steps,
   spare turns are `min(16, 2N + 2) − (N + M)` and a repair attempt costs two turns on the
   `requiredTurns` model (`agentRunPlan.ts:356`):
   - For `N ≤ 7`, spare turns are `N + 2 − M ≥ 2` because `M ≤ N`. Affordable.
   - For `N = 8`, `maxTurns` clamps to 16 and spare turns are `8 − M`. Affordable only for `M ≤ 6`.
   - Observations after this change: `min(M + 2, 9) − 1` slots for `M` reviews, i.e. one spare for
     `M ≤ 7` and zero for `M = 8`.
   - **Net: after this change one repair attempt is affordable for every admissible plan shape
     except `N = 8, M = 7` and `N = 8, M = 8`, where the binder is the turn budget, not the
     observation budget.** That is why the observation ceiling stays at 9.
   *Checked by reading the amended ADR §Consequences and the test comment against this list.*
5. **Exactly one existing literal moves.** `agentRunPlan.test.ts:333` becomes
   `maxVisualObservations: 3` (M = 1 → `min(3, 9)`); `agentRunPlan.test.ts:334` stays
   `maxVisualObservations: 9` (M = 8 → `min(10, 9)` clamps). *Checked by `git diff` showing one
   changed number on `:333` and no change on `:334`.*
6. **ADR 0022 carries the dated in-place amendment** described in §3, and its §Consequences no
   longer asserts "8 mutations, 9 observations, 16 turns" without qualification. *Checked by
   reading `docs/adr/0022-plan-scoped-budgets.md`.*
7. **Nothing outside the §4 list changed.** *Checked by `git status --short` and `git diff --stat`.*
8. **Gates.** `npm run lint` (`eslint .`), `npm run typecheck` (`tsc --noEmit`), `npm run build`
   (exactly `tsc -b && vite build` — it does **not** run the bundle-budget gate), and `npm run test`
   (`vitest run`). Script definitions verified against `package.json:11,13,14,16`. A bundle-budget
   run is not required — this lane changes one integer expression and one test file, adds no
   module, and moves no import edge; if you believe it could move a chunk, run
   `npx vite-node scripts/check-bundle-budget.ts` and report the figures rather than asserting.
9. **`npm run docs:check`** (`vite-node scripts/check-docs.ts`, `package.json:25`) is green after
   the ADR edit, since `check-docs.ts` link-walks `docs/**`.

## 7. Verification — what the implementer must prove, and what the proof does not establish

**Required proof.**

1. **Mutation audit of the rewritten pin**, per `CLAUDE.md`'s audit-by-mutation rule. Each mutation
   applied alone, the named test observed red, then restored byte-identically:
   - `maxMutations + 2` → `maxMutations + 1`: the `visualsConsumed: 2` assertion must go red.
   - `maxMutations + 2` → `maxMutations + 3`: the `visualsConsumed: 3` assertion must go red. This
     is the one that proves the pin bounds the spare rather than merely permitting it — without it,
     a future "+4" would slide through green.
   - `MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1` 9 → 10: the `mutationCount === 8` clamp assertion must
     go red.
   Report each mutation, the exact test name that went red, and confirmation of byte-identical
   restoration. **Beware the equivalent mutant:** if any of the three mutations leaves the suite
   green, the corresponding assertion is not load-bearing and must be strengthened before the lane
   is done — do not report a green as "no coverage gap found".
2. **The full gate output** from §6 criterion 8, with actual vitest file/test counts, not the phrase
   "all tests pass". A count is evidence; a claim is not.
3. **A statement of every test file outside `agentRunPlan.test.ts` that went red**, if any, with the
   output. This lane predicts zero; a non-zero answer means the grep in §2 missed a pin, and that is
   information the orchestrator needs before merge.
4. **The `PLAN.md` paragraph** you would have written, in your closing report (you do not apply it).

**What the proof explicitly does NOT establish.** State these as non-claims in your report:

- **It does not prove a repair loop actually completes inside Plan Mode.** These are pure-function
  budget tests. The end-to-end path — mutation, failing verdict, `AgentRepairOfferCard`, operator
  click, proven revert, refund, resume, re-attempt, fresh review — runs through
  `AgentRunWorkspace.tsx` and a live provider and is **not** exercised here. The claim this lane may
  make is precisely: *the budget no longer refuses the attempt.* Whether every other guard on that
  path lets it through is unverified.
- **It does not prove the two-turns-per-repair-attempt model.** Criterion 4's turn arithmetic is
  derived from `agentRunPlanBudgetFitV1`'s own `requiredTurns = steps + mutationSteps` accounting.
  If the workspace's live `turn` increments differ from that model, the `N = 8` conclusions shift.
  If you find they differ, record a DEVIATION with the `file:line` rather than adjusting the spec's
  arithmetic silently.
- **It does not measure provider capacity.** ADR 0025's tuning clause names verified capacity; this
  change is justified by reachability instead, and the amendment says so.
- **It does not address the flat-budget worst case** (`1 + 4 + 8 = 13` against 12,
  `PLAN.md:9944-9948`). That defect survives this lane untouched and should be reported as still
  open.
- **It does not claim Plan Mode is now generally repairable.** Two plan shapes remain unrepairable
  for turn-budget reasons (criterion 4), by design.

## 8. Risks / known failure modes

1. **Deleting the pin instead of rewriting it.** This is the single most likely failure, because
   the pin's third assertion goes red the moment the fix lands and deleting it is the fastest green.
   `AGENTS.md` and `CLAUDE.md` both forbid it, and criterion 2 exists to catch it. If the rewritten
   pin is smaller or weaker than the original, the lane has failed even if everything is green.
2. **Over-reaching to "finish the job" at `M = 8`.** Raising the ceiling to 10, or raising
   `MAX_AGENT_PLAN_TURNS_V1`, both look like completing the fix and are both explicitly out of
   scope (§5). The honest outcome is a fix that covers every plan shape it can and names the two it
   cannot.
3. **One more off-device preview under ADR 0023 standing consent.** `grantAgentPlanPreviewConsentV1`
   (`agentPreviewConsent.ts:70-88`) is a scope grant with no count, so the observation budget is the
   only bound on how many previews a ticked "share previews for this plan" checkbox authorizes.
   This change permits one more per plan. It is a real, small consequence and belongs in the ADR
   amendment's §Consequences — not because it is dangerous, but because leaving it unstated is how
   the next reader gets surprised.
4. **A hidden pin the §2 grep missed.** The grep covered `src/`, `tests/`, `docs/`,
   `automation-agent-kit/`, `docs/generated/`, `PLAN.md`, `AGENTS.md`, and `.codex/`. A pin computed
   rather than written as a literal (e.g. a receipt round-trip asserting a derived budget) would not
   show up. Criterion/verification item 3 is the net for this.
5. **Amending ADR 0022 too broadly.** The amendment is one bullet, one added sentence in §Options
   considered, a corrected §Consequences line, and a dated note. Rewriting §Decision 3's stale
   `≤ 9` wire bound — already superseded by ADR 0025 per `agentRunLimits.ts:19-21` — is a separate
   reconciliation and is out of scope; touching it here couples this lane to the ADR-0025 history.
6. **Collision with the planned Frontier tier ADR.** `.codex/north-star-frontier-agency-plan.md`
   plans an ADR (in the reserved 0047-0053 range) that raises plan caps to 24 steps / 50 plan turns
   and amends ADR 0022 again. That work will re-derive this formula. Keep this lane's amendment
   dated and self-contained so the later one can supersede it cleanly, and do **not** anticipate its
   numbers.
7. **Assuming a green suite means the loop is reachable.** See §7's non-claims. The pinned test
   proves the budget admits the attempt; it proves nothing about the ten other guards between the
   operator's click and a committed re-attempt. Report it that way.

> **DEVIATION (implementation, 2026-08-26):** The spec's §2 inventory and §6 criterion 5 said that
> `agentRunPlan.test.ts:333` was the only existing literal that would move. The first focused run
> instead failed 2 of 51 tests: the same file also pinned the one-mutation admission fit at
> `src/lib/automation/agent/agentRunPlan.test.ts:492` and its over-budget refusal threshold at
> `src/lib/automation/agent/agentRunPlan.test.ts:501-515`. The amended derivation makes the exact
> fit remainder 3 and the exact refusal threshold `visualsConsumed: 3`, so both assertions and the
> refusal comment were updated in place. No test was deleted or weakened; the focused failure was
> the evidence that these were additional load-bearing pins missed by the authoring grep.

> **DEVIATION (implementation, 2026-08-26):** The owner brief and §6 criterion 4 say that one
> repair attempt costs two turns and that only `N = 8, M ∈ {7, 8}` remains unaffordable. That is
> true only inside `agentRunPlanBudgetFitV1`'s admission model (`agentRunPlan.ts:354-382`), not in
> the live repair path. `AgentRunWorkspace.tsx:3295-3296` increments once per provider response,
> and the post-commit preview and outcome evaluation remain inside that same turn
> (`AgentRunWorkspace.tsx:4428-4636`). Plan matching advances the cursor before execution
> (`agentRunPlan.ts:744-762`), while a proven repair revert does not rewind it
> (`AgentRunWorkspace.tsx:6226-6229`). A retry of the failed step therefore normally loses plan
> allowance and falls back through `agentRunBudgetForProposalV1` to the ordinary 20 / 4 / 12 grant
> (`AgentRunWorkspace.tsx:3867-3901,4106-4126`; `agentRunBudget.ts:32-43`). After a refund, failure
> on the fifth or later mutating step leaves at least four committed mutation units, so the retry
> is refused by the ordinary mutation preflight (`AgentRunWorkspace.tsx:3920-3955`). The `+2`
> change still has a real bounded effect: it newly admits the post-revert re-entry preview after a
> final failed mutation when `M <= 7`, and a complete retry can then proceed under the ordinary
> fallback when that failure is the first through fourth mutating step. `M = 8` remains clamped;
> raising the ceiling to 10 would only bridge into the existing authority refusal. I qualified the
> ADR's turn arithmetic as the pure admission model and recorded this narrower live reachability;
> cursor rewind and late-plan retry authority remain out of scope and would need a separate design.

> **DEVIATION (implementation, 2026-08-26):** A later request-boundary audit found that even the
> narrower final-step retry described above cannot reach the provider. `parseAgentTurnRequestV1`
> counts every non-skipped mutation journal row gross (`agentRunProtocol.ts:959-967`). After the
> failed `M`th mutation and its proven revert, the outgoing retry journal has `M + 1` mutation rows
> against the plan grant of `M`, although the live mutation counter was correctly refunded; the
> request therefore fails self-parse at `AgentRunWorkspace.tsx:3404-3409` and stops through the
> request-preflight failure path at `AgentRunWorkspace.tsx:5017-5037`. Durable checkpoint parsing
> has the same net-counter-versus-gross-receipt mismatch at
> `src/lib/automation/project/jobs/interactiveRunCheckpoint.ts:328-361`. Old `M + 1` already
> admitted post-revert re-entry before a non-final failure by borrowing future observation slots;
> `M + 2` would newly admit only the final-failure preview for `M <= 7`, after which this parser
> refusal still prevents dispatch. The ordinary approved-plan posture also auto-defers a matched
> mutation (`agentRunPlan.ts:763-773`; `AgentRunWorkspace.tsx:4128-4149`), so its failed outcome
> follows the milestone auto-revert branch rather than the brief's ordinary “Undo & Try Again”
> offer (`AgentRunWorkspace.tsx:4642-4734`). Finally, the unconditional formula grants a read-only
> `M = 0` plan a second observation even though no repair target exists. These facts falsify the
> claim that the expression change alone makes the ADR 0026 loop reachable; gross/net repair
> accounting, explicit failed-step identity/cursor behavior, and the read-only grant need a wider
> authority-and-persistence design before that claim can be pinned green.

> **DEVIATION (implementation, 2026-08-26):** The spec excludes `CHANGELOG.md` on the premise that
> this is not user-visible, but the active approved-plan budget is rendered as turns, edits, and
> views in `src/ui/automation/runWorkspace/AgentRunSettingsDisclosure.tsx:155-162,376-383`.
> `AGENTS.md` and `CHANGELOG.md:11-13` require an `[Unreleased]` entry for a visible behavior-
> altering fix. Because `CHANGELOG.md` is outside §4 ownership, the brief says AGENTS.md wins and
> requires the lane to stop, and the runtime audit above shows that the scoped expression change
> would not achieve the named repair-loop outcome anyway. I therefore backed out the draft source,
> test, and ADR amendment instead of committing a green but misleading reachability pin. The first
> deviation block records additional load-bearing tests discovered while exercising that draft;
> those draft assertion updates were not retained. This branch closes the attempted lane with only
> these dated spec corrections and requires an owner-authored replacement scope before product
> implementation resumes.

> **DEVIATION (implementation, 2026-08-26):** The final post-build bundle measurement on the
> restored baseline reported boot-critical `521.08 / 522.00 kB` (`0.92 kB` headroom) and
> install-precached `1117.23 / 1118.00 kB` (`0.77 kB` headroom), not the brief's `0.90 kB` and
> `0.57 kB`. No product source remained changed, so these figures are the current baseline
> measurement rather than a lane delta. The entry, boot-critical, install-precached, on-demand,
> shape, WASM, and service-worker precache checks all passed.

> **DEVIATION (implementation, 2026-08-26):** The §2 statement that the derivation is called from
> “exactly three places” is arithmetically wrong: the locations listed immediately after it are
> two production calls and five test calls, or seven call expressions excluding the definition.
> The stated module-and-test blast radius remains correct. The §3 heading “ADR 0022 is not
> violated; a floor is exceeded” is also imprecise: ADR 0022 §Decision 2 adopted `maxMutations + 1`
> as an exact formula, so `+2` would amend that decision while continuing to satisfy ADR 0020's
> reachability floor. This does not by itself require a new authority ADR under ADR 0025's
> cost-budget classification, but it must not be described as leaving ADR 0022's decision intact.
