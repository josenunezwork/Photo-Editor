# IMP60B — Turn-budget exhaustion, said out loud

**Written 2026-08-21 by the planning session (Claude), for implementation by Codex.**
Scoped from a verified multi-agent audit of the agentic subsystem; every `file:line` below was read
by a scoping agent, not inferred.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then the sections of `PLAN.md`
   this spec cites. `AGENTS.md` is the contract; where this spec and `AGENTS.md` disagree,
   `AGENTS.md` wins and you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying
   (`docs/agents/spec-authoring.md` §3: lanes editing `PLAN.md` is the one reliable source of merge
   conflicts). Instead, put the exact paragraph you would have written into your final report and
   the orchestrator will apply it. This overrides any "update PLAN.md" instruction in the scoping
   text reproduced below.
3. **Do not touch any file outside the File ownership list.** Lanes run concurrently in separate
   worktrees; an edit outside your list is what makes the merge fail.
4. **Spec-then-falsify.** Every factual claim below is a hypothesis, not a fact. The scoping agent
   read the code carefully but did not write it. If a claim dies on contact, record the deviation
   **in this spec file** as a dated blockquote —
   `> **DEVIATION (implementation, 2026-08-21): …**` — saying what was assumed, what is actually
   true with `file:line`, and what you built instead. Do not silently build the specced design
   anyway, and do not silently substitute your own.
5. **Never weaken a fail-closed test to make it pass.** Tests asserting `provider-unavailable`,
   consent, budget, witness, or quarantine behavior are the safety contract. If one blocks you, the
   fix is in your change — or you stop and flag it.
6. **Never delete an `eslint-disable` comment** to make a run clean; several carry hand-written
   justifications.
7. **Regenerate, don't hand-edit** `docs/generated/*` and `automation-agent-kit/*`. This lane should
   need neither; if you think it does, stop and flag it.
8. If you finish and a gate is red for a reason you did not cause, say so with the output rather
   than fixing it silently — a pre-existing red is information the orchestrator needs.

## Why this lane exists

IMP57 Stage B proposed raising the agent's cost budget (`maxTurns` 20→32,
`maxVisualObservations` 12→20, `MAX_AGENT_PLAN_TURNS_V1` 16→20), on the argument that the plan-turn
cap *"silently starves the longest plans it admits"* — an 8-step plan deriving `2 x 8 + 2 = 18`
turns against a cap of 16.

**The scoping agent falsified that claim by exhaustive enumeration: all 42 legal plan shapes (2–8
steps x 0–N mutating) fit under 16.** Real runtime cost is `N + 1` turns against
`min(16, 2N + 2)`. There is no starvation, so there is nothing to fix by raising a constant — and
`.codex/north-star-frontier-agency-plan.md:285-286` commits the flat default to staying
byte-identical through M5 anyway, with the M7 benchmark baseline deliberately sequenced first.

What *is* real is a legibility hole the enumeration turned up: **two exits finish a run without ever
naming turn exhaustion**, while a third exit already names it correctly. The operator watches a run
stop and is told nothing about why.

## Goal

Close the two silent turn-cap exits so a run that ends because it ran out of turns says so, using
the **existing** `'turn-budget-exhausted'` status code, and **change zero constants**. Then correct
IMP57's Stage B in the spec file itself with the falsified arithmetic.

**Escape hatch (binding):** this goal is stated as an intent, not a contract. If the graph honestly
does not allow it, get as close as it does allow and **report the number you actually reach** and
why. A goal stated as unconditional invites silent budget-tuning, which is worse than a shortfall.

## Constraints

1. **Change no constant.** `AGENT_RUN_DEFAULT_BUDGET_V1`, `AGENT_AUTHORITY_PROFILES`,
   `MAX_AGENT_PLAN_TURNS_V1`, `MAX_AGENT_PLAN_MUTATIONS_V1`, `MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1`
   and every wire ceiling in `agentRunLimits.ts` stay byte-identical. The scoping text lists the
   assertions that prove it; they must pass **unmodified**.
2. **Add no new status code.** `'turn-budget-exhausted'` already exists with prose that covers this
   case. A new key changes wire/receipt/journal parity and trips the pinned copy-policy tests.
3. **Order is load-bearing: cause first, consequence last — and this is about the order of
   `addTimeline` CALLS, not the order of async work.** `addTimeline` is last-writer-wins for the
   banner, so the `'turn-budget-exhausted'` row must be added *before* the row that reports the
   final preview, leaving the final-preview sentence owning the banner and the exhaustion cause
   sitting in the receipt tail. It does **not** matter whether `prepareExactPreview()` has already
   been awaited by then.

   > **ORCHESTRATOR CORRECTION (2026-08-21):** the first version of this constraint said "before the
   > final-preview *attempt*", which contradicted suggested Step 2 — at
   > `AgentRunWorkspace.tsx:2055-2072` the preview is awaited before `if (localFinalReview)` is
   > entered, so no insertion inside that block can precede the attempt. The Codex lane caught the
   > contradiction and stopped rather than guessing. The constraint above is the intended one; Step 2
   > stands as written.
4. **Four source-text scanners read `AgentRunWorkspace.tsx` as text, and `PLAN.md:9666` warns the
   most dangerous one fails open** — a green suite is *not* proof it ran. After editing, prove each
   scanner still executes over the file: introduce a deliberate violation, watch it go red, restore
   byte-identically. Report that you did this.
5. **Record the falsification in `.codex/imp57-on-device-cognition-and-autonomy.md` itself**, per
   rule 4. Correct only the Stage B table and the `MAX_AGENT_PLAN_TURNS_V1` paragraph; leave Stages
   A, C and D untouched — another lane owns them.
## Ground truth (verified by the scoping agent — treat as hypothesis, per rule 4)

## The constants, verified

- `src/lib/automation/agent/agentRunProtocol.ts:121-127` — `AgentRunBudgetV1 { maxTurns; maxMutations; maxVisualObservations }` and `AGENT_RUN_DEFAULT_BUDGET_V1 = Object.freeze({ maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 })`, doc-commented `/** ADR 0022 and ADR 0025: flat runs retain an explicit cost/authority grant. */`.
- `src/lib/automation/agent/agentRunLimits.ts:17-22` — wire ceilings `MAX_AGENT_TURNS = 32`, `MAX_AGENT_MUTATIONS = 8`, `MAX_AGENT_VISUAL_OBSERVATIONS = 24`, `MAX_AGENT_JOURNAL_ENTRIES = 48`. Re-exported from the protocol hub (`agentRunProtocol.ts:107-112`). `normalizeAgentRunBudgetV1` (`agentRunProtocol.ts:561-565`) parses against those ceilings, so 32/20 would both parse.
- `src/lib/automation/agent/agentRunBudget.ts:14-30` — the cost/authority split: `AGENT_RUN_COST_BUDGET` (`maxTurns`, `maxVisualObservations`), `AGENT_RUN_AUTHORITY_BUDGET` (`maxMutations`), merged into `AGENT_RUN_OPERATIONAL_BUDGET`. `agentRunBudgetForProposalV1` (`:37-44`) grants the raised allowance only when `usesApprovedPlanAllowance`.
- `src/lib/automation/agent/agentRunPlan.ts:475-477` — `MAX_AGENT_PLAN_MUTATIONS_V1 = 8`, `MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1 = 9`, `MAX_AGENT_PLAN_TURNS_V1 = 16`.
- `src/lib/automation/agent/agentRunPlan.ts:462-473` — `deriveAgentRunPlanBudgetV1`: `maxTurns: Math.min(MAX_AGENT_PLAN_TURNS_V1, 2 * steps.length + 2)`, `maxVisualObservations: Math.min(maxMutations + 1, 9)`.
- Plan step cap: `agentRunProtocol.ts:242-243` — `AGENT_PLAN_MIN_STEPS_V1 = 2`, `AGENT_PLAN_MAX_STEPS_V1 = 8`.
- `src/lib/automation/agent/agentAuthorityProfile.ts:5` and `:45` — `'interactive-s'` carries `maxTurns: 20; maxMutations: 4; maxVisualObservations: 12; proofRule: 'each-mutation'` as **literal types**, not just values. `agentExecutionPolicy.ts:54` aliases it as `AGENT_RUN_EXECUTION_PROFILE_V1`.

## The starvation claim is FALSE — proved, not inferred

The spec (`.codex/imp57-...:121-123`) argues: "an 8-step plan derives `2 × 8 + 2 = 18` turns and is currently truncated to 16, so the cap silently starves the longest plans it admits."

That compares the *derivation formula* to the *cap* without comparing either to the *requirement*. The requirement is `agentRunPlanBudgetFitV1` (`agentRunPlan.ts:349-388`): `requiredTurns = steps.length + mutationSteps`, and `fits` needs `requiredTurns <= turnsRemaining`. Admission (`agentRunPlan.ts:515-520`) evaluates the fit against the **candidate** budget with `planTurn: 0`.

I ran the real exported functions over every legal shape (N = 2..8 steps, M = 0..N mutating). **All 42 combinations return `fits: true`.** The tightest is N=8, M=8: derived `16/8/9`, `requiredTurns = 16`, `turnsRemaining = 16` — exactly satisfied. Algebraically: `M <= N`, so `N + M <= 2N < 2N + 2`; the `2N+2` term never binds, and the `16` term would need `N + M > 16`, impossible when `N <= 8`. **`MAX_AGENT_PLAN_TURNS_V1 = 16` has never refused an admissible plan and never truncates below what the fit demands.**

Runtime is looser still. The fit's `requiredTurns` deliberately over-charges (comment at `agentRunPlan.ts:341-343`: "charges one verify turn per mutation step"), but the harness folds the post-mutation proof into the mutation's own turn: `AgentRunWorkspace.tsx:4462-4474` appends `'visual-review-' + turn` with `sideEffect: 'visual-observation'` immediately after `executeProposal`, in the same loop iteration. `planStepsProgress` (`agentLocalPlanner.ts:538-566`) then sees `hasVisualEvidenceAfterLastStep === true` on the next turn, so `agentLocalPlanner.ts:725-737` skips the separate verify turn. Real cost for an N-step approved plan is **N + 1 turns** (steps + the terminal `finish`), against a budget of `min(16, 2N+2)`. For N=8 that is 9 of 16 — 7 turns of slack. The existing test at `AgentRunWorkspace.test.tsx:2713` shows the card for exactly this case: *"up to 16 turns and 8 visual checks remaining"*.

> **DEVIATION (implementation, 2026-08-21):** `N + 1` is the canonical provider-free local-planner
> cost, not a universal run-loop invariant. `agentLocalPlanner.ts:725-737` emits that path, but an
> approved provider plan may interleave `visual-check` proposals without advancing its cursor; the
> terminal regression at `src/ui/automation/AgentRunWorkspace.test.tsx` deliberately does so. The
> admission proof remains the conservative and provider-independent `N + M <= 16`; Stage B now
> qualifies the runtime observation instead of using it as the safety proof.

Turn accounting is also segment-scoped, not cumulative: on plan approval `AgentRunWorkspace.tsx:3821-3823` sets `turn = 0; setTurns(0);` with the comment "The pre-approval planning turn is not charged to the plan." The loop is `while (... turn < activeRunBudgetRef.current.maxTurns)` at `:3177-3181` with `turn += 1` at `:3294`, so exactly `maxTurns` planner turns are available.

## What IS tight: visual observations, not turns

`deriveAgentRunPlanBudgetV1` gives `maxVisualObservations = min(M + 1, 9)`, and admission passes the **live** counter (`AgentRunWorkspace.tsx:3736` `visualsConsumed: visuals`). The initial reviewed preview has already spent visual #1 (`prepareExactPreview` at `:1962`, `resetVisualBudget` only at run start, `:5216`). So an M-mutation plan has exactly M visuals left for M mutation reviews — **zero slack, by design** (ADR 0022 §Decision 2 calls this "ADR 0020's reachability invariant, scaled").

Same shape on the flat budget, and here it is an off-by-one across ADRs. `agentRepairLoop.ts:39` `MAX_AGENT_REFUNDED_ATTEMPTS = 8`; a proven revert refunds a mutation unit (`AgentRunWorkspace.tsx:6203-6204`) and costs **no** visual, but each re-attempt commits a mutation which costs one. Worst case therefore needs `1 (initial) + 4 (kept) + 8 (reverted) = 13` visual observations against `maxVisualObservations = 12`. Reachability is bounded by `MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET = 3`, so this is arithmetic about the ceilings, not an observed failure — but it is the axis IMP57 should have been looking at, and it is the one place where raising `maxVisualObservations` would buy something real.

## Is exhaustion legible today? Mostly yes — one path is genuinely silent

Existing closed vocabulary (option (b) has plenty to extend, and mostly does not need to):
- `runWorkspace/copy.ts:216-221` — distinct prose for `'visual-budget-exhausted'`, `'mutation-budget-exhausted'`, `'turn-budget-exhausted'` ("This run has used all of its turns, so nothing more will start...").
- `agentRunProtocol.ts:258` — proposal kind `{ kind: 'finish'; outcomeCode: 'completed' | 'no-safe-action' | 'needs-user-input' | 'budget-exhausted' }`; `agentRunProtocol.ts:287` `JOURNAL_ERROR_CODES` includes `'budget-exhausted'`.
- `agentLocalPlanner.ts:728-739` emits `finish/budget-exhausted` rather than stalling; `:887` `if (input.turn > budget.maxTurns) return refusal('budget-exhausted')`.
- Continuation carries it forward: `RunContinuationCard.tsx:11,63`.
- Cross-run measurement already exists: `agentRunInsights.ts:853-855` `runsAtTurnBudget`, rendered at `:995` as *"N of M stored runs (X%) used every turn their budget allowed."*
- ADR 0026's six terminal outcomes are `agentRepairLoop.ts:44-51` (`repaired`, `non-converging`, `retry-budget-exhausted`, `refund-cap-reached`, `revert-failed`, `not-retry-eligible`), pinned key-for-key against `STATUS_COPY` by `runWorkspace/copy.repair.policy.test.ts:43-56`.

**Three exits hit the turn cap. One names it, two do not:**
1. `AgentRunWorkspace.tsx:3944-3985` (mutation preflight) — **correct**: journals `'no-safe-action'`/`'budget-exhausted'`, calls `addTimeline('turn-budget-exhausted', 'rejected', turn)` at `:3950`, *then* may add `'final-preview-prepared-locally'` at `:3980`.
2. `AgentRunWorkspace.tsx:4979-5010` (normal loop exit) — **defective**: `addTimeline('turn-budget-exhausted', 'ok', turn)` sits in the `else` at `:5009`. When there is no post-mutation visual evidence, the operator sees only `'final-preview-prepared-locally'` (`:5007`); if `prepared` is null, **nothing at all** is emitted before `setStage('finished')` at `:5010`.
3. `AgentRunWorkspace.tsx:2052-2083` (`requireVisualReview`) — **defective**: `localFinalReview = turn >= activeRunBudgetRef.current.maxTurns` at `:2055`, then `:2077` emits only `'final-preview-prepared-locally'`; if `prepared` is null the last banner stays `'visual-check-required'`. Turn exhaustion is never named.

> **DEVIATION (implementation, 2026-08-21):** An initial implementation audit mistook the syntactic
> `turn-budget-exhausted` selector at `src/ui/automation/AgentRunWorkspace.tsx:4303-4312` for a
> fourth reachable turn-cap exit. Reachability falsifies that: the enclosing strength-variant branch
> requires a live approved plan at `:4266`, whose plan segment is capped at 16 turns, while `:4285`
> compares against the ordinary 20-turn budget. The turn arm is unreachable under current constants.
> The spec's three reachable exits therefore stand; implementation changed only the two defective
> exits at `:2072-2081` and `:4980-5015`.

`addTimeline` (`:1143-1153`) appends to a 12-entry timeline **and** `setStatusCode(code)` — last call wins the banner. `RunReceiptTail.tsx:163-183` renders every timeline row through `statusMessage(entry.code)`, so a row is real operator-visible evidence.

## Suggested design

*Labeled **suggested**. Deviate with justification, recorded in this file per rule 4.*

Ship option (b), minimally, and change **zero constants**. Ordered:

### Step 1 — `src/ui/automation/AgentRunWorkspace.tsx:4979-5010`
Hoist the exhaustion timeline out of the `else` so it fires on both branches, before the final-preview attempt. Replace

```ts
} else if (turn >= activeRunBudgetRef.current.maxTurns) {
  if (
    !agentJournalHasPostMutationVisualEvidenceV1(...)
  ) {
```
with
```ts
} else if (turn >= activeRunBudgetRef.current.maxTurns) {
  // The cause is named before the consequence, matching the mutation-preflight
  // exit above (`turn-budget-exhausted` then `final-preview-prepared-locally`).
  // `addTimeline` sets the banner last-writer-wins, so the final-preview
  // sentence still owns the banner and only the receipt tail gains the cause.
  addTimeline('turn-budget-exhausted', 'ok', turn);
  if (
    !agentJournalHasPostMutationVisualEvidenceV1(...)
  ) {
```
and delete the trailing `} else addTimeline('turn-budget-exhausted', 'ok', turn);` at `:5009`, leaving a bare `}`.

Banner behaviour is byte-identical in both existing branches; the only change is (i) a new timeline row in the no-evidence branch and (ii) the `prepared === null` sub-case now says something instead of nothing.

### Step 2 — `src/ui/automation/AgentRunWorkspace.tsx:2072-2081` (`requireVisualReview`)
Same treatment. Insert `addTimeline('turn-budget-exhausted', 'ok', turn);` as the first statement inside `if (localFinalReview) {`, before the `if (prepared)` block. Use `'ok'`, not `'rejected'`: nothing was refused, the run reached its bound.

Do **not** rename `localFinalReview` and do **not** move `addTimeline('visual-check-required', 'ok', turn)` at `:2056` — the region scanner and the copy scanner both read this file as text.

### Step 3 — no new copy key
`STATUS_COPY['turn-budget-exhausted']` already exists at `runWorkspace/copy.ts:220-221` and its prose already covers this case. **Do not add a new status code** — `copy.repair.policy.test.ts:46-52` pins the `repair-`-prefixed key set exactly, and every new key must be reachable per `copy.checkpoint.policy.test.ts`. Reusing the existing code keeps wire/receipt/journal parity untouched: no journal summary code, journal error code, proposal `outcomeCode`, receipt field, or continuation code changes.

### Step 4 — correct the spec in place
`.codex/imp57-on-device-cognition-and-autonomy.md` — replace the Stage B table and the `MAX_AGENT_PLAN_TURNS_V1` paragraph (`:111-131`) with the falsified result, per `docs/agents/spec-authoring.md` ("deviations recorded in the spec file itself"). State: (i) all 42 legal plan shapes fit at 16, with the enumeration as evidence; (ii) real runtime cost is `N + 1` turns against `min(16, 2N+2)`; (iii) the binding axis is `maxVisualObservations`, whose plan-scoped value is zero-slack by ADR 0022 design; (iv) the flat cost raise is deferred to frontier M5, which already commits to it. Leave Stage A, C, D untouched — another lane owns them.

### Step 5 — PLAN.md
Add an improvement-phase entry after the `## IMP59` block (PLAN.md ends at 9809), marked ✅, recording: no constant changed, the falsified starvation claim with the arithmetic, and the two exits fixed.

### What NOT to change (and why)
- `AGENT_RUN_DEFAULT_BUDGET_V1` 20 → 32 / 12 → 20: **no**. See adrObligations — AGENTS.md does not forbid it, but `.codex/north-star-frontier-agency-plan.md:285-286` commits that "**the flat unplanned default (20/4/12) stays byte-identical**", and `:14` deliberately sequences the M7 benchmark baseline *before* any budget move "so the tier's ADR prices authority against measured data instead of a vacuum". `agentRunInsights.ts:853` `runsAtTurnBudget` is the instrument that would produce that data and currently has no reading behind it. Raising now spends the measurement's whole point.
- `MAX_AGENT_PLAN_TURNS_V1` 16 → 20: **no**. Provably a no-op for admission (proved above), it churns the pinned expectation at `agentRunPlan.test.ts:334` and the card string at `AgentRunWorkspace.test.tsx:2713`, and it pre-empts M5's own planned 16 → 50 raise, which is coupled to `AGENT_PLAN_MAX_STEPS_V1` 8 → 24. A half-raise now makes M5's coupling test harder to write, not easier.
- `AGENT_AUTHORITY_PROFILES['interactive-s']`: untouched, therefore its literal types at `agentAuthorityProfile.ts:5` stay valid.

## Tests

## Source-scanning guard tests that bind the file being edited (the trap)

Five test files read repo source as **text**; the first three bind `AgentRunWorkspace.tsx` directly.

1. **`src/ui/automation/runWorkspace/copy.checkpoint.policy.test.ts`** — `readFileSync('../AgentRunWorkspace.tsx')` at `:24-27`. Enforces (`:76-87`) that no `setCheckpointStatus(` / `setReceiptFeedback(` call takes a string literal, and (`:68-74`) that every `CHECKPOINT_STATUS_COPY` key is read as `TABLE['code']` somewhere in agent-run presentation source. **Safe if you reuse `'turn-budget-exhausted'` via `addTimeline` and add no copy key.** It will go red if you inline a sentence.
2. **`src/ui/automation/AgentRunWorkspace.regions.test.ts`** — reads the workspace and every `runWorkspace/*.tsx` as text and asserts region membership by JSX marker strings (`REGION_MEMBERSHIP`). Safe: this change adds no JSX and moves no mount.
3. **`src/lib/automation/agent/agentRunRollback.test.ts:681-693`** — an allowlist of files permitted to reference rollback controls, including `'src/ui/automation/AgentRunWorkspace.tsx'` and `'src/ui/automation/AgentRunWorkspace.regions.test.ts'`. Read it before touching either; unaffected by this change but it is the scanner PLAN.md:9666 warns "fails **open**".
4. `src/ui/panels/AutomationPanel.test.ts:39-40` and `src/app/creativeStudioAgentRunHandoff.test.ts` — text scanners on other files, unaffected.
5. `src/ui/automation/runWorkspace/copy.repair.policy.test.ts:43-56` — pins the `repair-`-prefixed `STATUS_COPY` key set exactly against `AGENT_REPAIR_TERMINAL_OUTCOMES`. Only breaks if you add a `repair-*` key. Don't.

> **DEVIATION (implementation, 2026-08-21):** Eight scanners, not four, bind the workspace. This
> correction supersedes Constraint 4 and Risk 4 wherever they say four: the five scanners previously
> identified by implementation plus the three newly identified recursive readers make eight. They are
> `src/ui/automation/runWorkspace/copy.checkpoint.policy.test.ts`,
> `src/ui/automation/AgentRunWorkspace.regions.test.ts`,
> `src/lib/automation/agent/agentRunRollback.test.ts`,
> `src/ui/automation/runWorkspace/providerRecipientCopy.test.ts`,
> `src/model/toolRegistry.contract.test.ts`, `src/app/creativeStudioReviewFence.test.ts`,
> `src/lib/automation/spatial/localSegmentationAcceptedStore.test.ts`, and
> `scripts/check-ui-contract.test.ts`. The three newly identified recursive readers were proved, not
> inferred: naming `markCreativeStudioPreviewPresented` in the workspace made the review fence report
> that exact offender; naming `registerAcceptedLocalSegmentationMask` made the accepted-store guard
> report the workspace as a third issuer; and reversing one workspace precondition to “Create or open”
> made the shipping-tree UI contract report that exact file and line. Each mutant went red, the
> workspace was restored after each to SHA-256
> `cd32e270b8fe7f44a5781f870ee1063b275f20eaa81cfe371159d3ccb33a9e1a`, and the restored three-file
> run passed 33/33 tests. Item 3 also misattributes PLAN.md's fail-open warning:
> `PLAN.md:9556-9566` names the old single-file `providerRecipientCopy.test.ts` scanner, and
> `PLAN.md:9750-9756` records IMP59 R3's recursive production-`.tsx` rewrite, which now binds the
> workspace. The rollback allowlist at `agentRunRollback.test.ts:672-720` is itself fail-open for this
> already-allowed file, but its sibling assertion at `:731-748` pins the workspace's exact two
> `executeRunRollback` and four `executeRunRewind` occurrences plus their wiring, so the test file
> still binds it. `AutomationPanel.test.ts`, `creativeStudioAgentRunHandoff.test.ts`, and
> `copy.repair.policy.test.ts` scan other sources or vocabulary and are not part of the eight.

## Existing tests to run and possibly update

- `src/ui/automation/AgentRunWorkspace.test.tsx` — `:3073` queries `[data-agent-run-status-code="mutation-budget-exhausted"]`; this is the harness idiom to copy. Check any test that asserts the *final* status code after a run that finished on the turn cap: the `prepared === null` sub-cases now report `turn-budget-exhausted` instead of the previous code. Also `:481-488` and `:2742` pin the budget constants — unchanged by this lane, so they must stay green untouched (they are your proof no constant moved).
- `src/ui/automation/runWorkspace/RunReceiptTail.test.tsx` — the timeline renderer; new row must render its prose.
- `src/ui/automation/AgentRunWorkspace.localPlanner.test.tsx`, `.repair.test.tsx`, `.rewind.test.tsx` — full-run integrations most likely to observe a changed timeline length or last-status.
- `tests/e2e/agent-run.browser.spec.ts` — do not modify. `:342`, `:1769`, `:2820-2823` all read the constants; they prove the constants did not move.

## New tests to add

Put them in **`src/ui/automation/AgentRunWorkspace.test.tsx`** (the file already owns budget-exhaustion coverage at `:3073`), one `describe` block:

1. *"names turn exhaustion even when it also prepares a final local preview"* — drive a run to `turn === maxTurns` with no post-mutation visual evidence; assert the receipt tail contains the `turn-budget-exhausted` prose (`getByText(/used all of its turns/)`) **and** that the banner still reads the final-preview sentence. Keep the run short by approving a 2-step read-only plan: `deriveAgentRunPlanBudgetV1` then yields `maxTurns: 6` (verified), so the cap is reachable in six turns instead of twenty.
2. *"names turn exhaustion when the final visual review is required on the last turn"* — exercise the `requireVisualReview` path (`:2052`) with `turn >= maxTurns`.
3. A pure guard in **`src/lib/automation/agent/agentRunPlan.test.ts`**, beside the existing `:333-334` pins, recording the falsified claim so it cannot regress silently: assert that `agentRunPlanBudgetFitV1(steps, { ...deriveAgentRunPlanBudgetV1(steps), planTurn: 0, mutationsConsumed: 0, visualsConsumed: 0 }).fits === true` for every `N` in 2..`AGENT_PLAN_MAX_STEPS_V1` and every `M` in 0..N — i.e. `MAX_AGENT_PLAN_TURNS_V1` never refuses an admissible plan. Derive the loop bound from `AGENT_PLAN_MAX_STEPS_V1`, not a literal 8.

> **DEVIATION (implementation, 2026-08-21):** Test 1's proposed two-step read-only fixture cannot
> establish its stated precondition. With no mutation,
> `agentJournalHasPostMutationVisualEvidenceV1` returns true
> (`src/lib/automation/agent/agentRunProtocol.ts:891-900`), and an all-read plan derives only one
> visual slot, already spent by the initial preview. The implemented regression uses the flat
> 20-turn budget: a failed measured mutation is human-undone through the proven ADR 0026 repair
> path, making the revert the last mutation after the last journaled visual; bounded read turns then
> reach the normal cap and leave enough visual headroom for a final local preview. This exercises
> the actual no-post-mutation-evidence branch and preserves the required banner/receipt ordering.

> **DEVIATION (implementation, 2026-08-21):** Test 2's proposed prior banner is also inaccurate for
> the zero-slack fixture. `prepareExactPreview` sees the spent visual allowance and emits
> `visual-budget-exhausted` at `src/ui/automation/AgentRunWorkspace.tsx:1873-1878`; it does not leave
> `visual-check-required` live. The regression asserts that the terminal turn cause replaces that
> visual-budget consequence. Complementary success/failure cases also pin cause-before-consequence
> ordering for both edited exits.

## Mutation audit (required by CLAUDE.md — a passing test is a claim, not evidence)

- Delete the hoisted `addTimeline('turn-budget-exhausted', ...)` at step 1 → test 1 must go red. Restore byte-identically.
- Delete the one at step 2 → test 2 must go red.
- Change `MAX_AGENT_PLAN_TURNS_V1` to `15` → new test 3 must go red, at `N=8, M=8` only.

  > **ORCHESTRATOR CORRECTION (2026-08-21):** this line originally said "change to `14` → red at
  > N=7,M=7 and N=8,M=8", which is wrong and the Codex lane proved it. `requiredTurns = N + M`, so
  > `N=7, M=7` needs exactly 14 and still *fits* at a cap of 14. **15 is the sharp
  > minimum-sufficiency mutant** — the largest value that still fails — and failing at `N=8, M=8`
  > alone is what proves 16 is exactly sufficient rather than accidentally generous. Use 15.

> **DEVIATION (implementation, 2026-08-21):** This mutation instruction requires editing
> `src/lib/automation/agent/agentRunPlan.ts:477`, but that production file is absent from the
> exhaustive File ownership list at this spec's lines 311-333, and rule 3 forbids touching it even
> temporarily. I therefore exercised the equivalent sharp mutant entirely in the owned
> `src/lib/automation/agent/agentRunPlan.test.ts`: cap each real derived budget at 15 and retain the
> expectation that every legal shape fits. The test failed only at N=8, M=8, after which the owned
> test file was restored byte-identically. The permanent exhaustive guard still goes red if the
> unowned production constant is ever changed to 15.
- Beware an equivalent mutant: test 1 must assert the *receipt-tail row*, not the banner. If it only asserts the banner it will pass with the code deleted, because the banner sentence is unchanged.

## Gates
`npm run lint` (0 errors) · `npm run typecheck` · `npm run build` · `npm run test` · `npm run docs:check` · `npm run agent:parity:check` · `npm run automation:check` · `npm run ui:contract:check` · `npm run privacy:inspect:dist` · `npx vite-node scripts/check-bundle-budget.ts`. Bundle: this adds ~2 lines to an on-demand chunk; no budget raise is acceptable.

> **FLAKE NOTE (audit, 2026-08-21):** The reported “Elapsed 1:05” versus “0:00” failure did not reproduce in 14 controlled full parallel runs: six at this HEAD, five at base, and three under deliberate 24-way CPU contention.

## ADR and doc obligations

## Does AGENTS.md require an ADR? Answered from its actual text.

`AGENTS.md:346-348` is the only ADR-first rule that could apply:

> **New agent authority requires an ADR first** (export, network, filesystem, spatial, cross-document, or any consent-model change) — follow the ADR 0004–0008 pattern: closed grammar, invariant proof, receipt.

**For the recommended change (option b): no ADR.** It adds no authority, no grammar member, no consent gesture, no receipt field. It renders an existing closed status code on a path that already terminates the same way.

**For option (a), had it been chosen: also no *new* ADR — but that is not permission to do it.** `docs/adr/0025-cost-budgets-are-not-authority-budgets.md` §Decision is explicit:

> **Cost budgets** are provider-capacity settings: turns, visual observations, planning rounds, output tokens, and dispatch interval. They may be tuned to verified provider capacity **without a new authority ADR**.

`maxTurns` and `maxVisualObservations` are cost by that definition; `maxMutations` is authority and IMP57 correctly declines to touch it. So the IMP57 spec's own claim that a flat mutation raise "is an authority change requiring an ADR" is right, and AGENTS.md does **not** gate the cost half. The blocker is not the ADR rule — it is that `.codex/north-star-frontier-agency-plan.md:285-286` commits the flat default to staying byte-identical through M5, and `:14` sequences the M7 measurement first. That is a program-sequencing objection, not a governance one, and it is the stronger of the two.

Note also that ADR 0025's own Consequences clause ("may be tuned to **verified** provider capacity") makes a raise conditional on evidence. `agentRunInsights.ts:853-855`/`:990-996` already computes and renders that evidence (`runsAtTurnBudget`); nobody has read it. Raising before reading it is exactly the failure ADR 0025 was written to prevent.

## If the owner overrides and takes option (a) anyway

Doc/ADR obligations then become non-trivial, which is another reason to keep them separate from this lane:
- **Amend ADR 0020** (`docs/adr/0020-agent-mutation-economics.md`) and **ADR 0025** using the repo's in-file idiom — `## Amendment (YYYY-MM-DD): <headline>`, as `docs/adr/0013-agent-plan-mode.md:378` and `docs/adr/0024-keyless-agent-run-ships.md:171` do. Do not create a new ADR number for a cost tune.
- **`docs/AUTOMATION.md`** — three separate paragraphs hard-state the numbers: `:709` ("bounded segment of up to 20 UI turns" and "hard maximum of 40 provider requests across a full 20-turn run"), `:713` ("20 turns, four local mutations, and 12 visual observations"), `:807` ("3 of 20 turns used"), `:815` ("20 turns, four mutations, 12 visual observations"). `scripts/check-docs.ts` does **not** pin these numbers, so they would rot silently.
- **`docs/manual/agent-run.md`** — `:338`, `:487`, `:985`.
- `docs/CAPABILITY_MATRIX.md` per the spec's Stage D.
- `automation-agent-kit/manifest/agent-run-capabilities.json` carries only wire ceilings (32/8/24/48) and is unaffected — but it is regenerate-never-hand-edit (`AGENTS.md:349-350`).

## Doc obligations for the recommended change
- **`PLAN.md`** — new ✅ improvement-phase entry appended after the `## IMP59` block (file currently ends at line 9809). No existing section needs editing.
- **`.codex/imp57-on-device-cognition-and-autonomy.md`** — Stage B correction in place, per `docs/agents/spec-authoring.md`.
- No `docs/` file changes: no user-visible number or vocabulary moves.

## File ownership

This lane owns exactly these paths and nothing else. `PLAN.md` is **excluded** by rule 2 even where
the scoping text below names it.

- src/ui/automation/AgentRunWorkspace.tsx
- src/ui/automation/AgentRunWorkspace.test.tsx
- src/lib/automation/agent/agentRunPlan.test.ts
- .codex/imp57-on-device-cognition-and-autonomy.md
- PLAN.md

### Added by the orchestrator after the first handoff attempt (2026-08-21)

Two lanes correctly refused to start because this list was incomplete. It now also includes:

- **this spec file itself** — rule 4 requires deviations to be recorded here, which is impossible if
  the file is unowned. Edit it *only* to add dated `> **DEVIATION (implementation, 2026-08-21): …**`
  blockquotes; do not restructure or rewrite the spec.
- **`CHANGELOG.md`** — `AGENTS.md:282` requires an `[Unreleased]` entry for any user-visible or
  behavior-altering change, and this lane's change is one. Append your bullet at the **very end of
  the `[Unreleased]` section**, in the existing house voice (plain prose describing what a user will
  now experience, not a commit subject). Other lanes are appending there too; the orchestrator
  resolves the merge, so do not try to place your bullet anywhere clever.

## Risks — what could silently break

## What could silently break

1. **`addTimeline` is last-writer-wins for the banner** (`AgentRunWorkspace.tsx:1143-1153`). If the implementer puts the new call *after* `'final-preview-prepared-locally'` instead of before, the banner changes from the final-preview sentence to the exhaustion sentence, and a run that just prepared a result preview will stop telling the operator to look at it. **Order is load-bearing: cause first, consequence last.** This mirrors the already-correct exit at `:3948-3980`.
2. **Timeline is capped at 12 entries** (`.slice(-12)` at `:1148`). Adding a row to the no-evidence branch can evict the oldest row. Any test asserting timeline length or the presence of an early row on a long run may flake. Grep for `agent-run-timeline-disclosure` before assuming otherwise.
3. **The `prepared === null` sub-cases change their reported code** (from `'final-preview-prepared-locally'`-absent/`'visual-check-required'` to `'turn-budget-exhausted'`). This is the intended improvement, but it is the one observable behaviour change and it is where an existing assertion is most likely to sit.
4. **Four source-text scanners bind `AgentRunWorkspace.tsx`** and PLAN.md:9666 warns the most dangerous one *fails open* — a green run is not proof the scanner ran. After editing, confirm each scanner actually executes over the file (add a deliberate violation, watch it go red, revert byte-identically) rather than trusting a green suite.
5. **`AgentRunWorkspace.tsx` is ~8,900 lines and is the file every agentic lane wants.** Run this in its own worktree and merge it early or last, never in parallel with a lane that restructures the run loop.

## What the implementer must NOT do

- **Must not change any constant.** `AGENT_RUN_DEFAULT_BUDGET_V1`, `AGENT_AUTHORITY_PROFILES['interactive-s']` (both the literal type at `agentAuthorityProfile.ts:5` and the value at `:45`), `MAX_AGENT_PLAN_TURNS_V1`, `MAX_AGENT_PLAN_MUTATIONS_V1`, `MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1`, and every wire ceiling in `agentRunLimits.ts` stay byte-identical. The nine assertions listed below are the proof and must pass **unmodified**: `agentRunProtocol.test.ts:337`, `agentRunBudget.test.ts:15,17`, `agentAuthorityProfile.test.ts:20`, `agentExecutionPolicy.test.ts:42`, `agentRunBurndown.test.ts:177` and `:253-290`, `AgentRunWorkspace.test.tsx:481-488` and `:2742`, `AgentRunBudgetHud.test.tsx:157-158`, `agentRunPlan.test.ts:333-334`, `tests/e2e/agent-run.browser.spec.ts:2820`. If any of them needs editing, the change is out of scope — stop.
- **Must not add a new status code, journal summary code, journal error code, proposal `outcomeCode`, plan refusal code, plan teardown code, or repair terminal outcome.** Each is a closed vocabulary with a parity test; `'turn-budget-exhausted'` already exists with correct prose.
- **Must not weaken or delete a fail-closed assertion** to make a run green (`AGENTS.md:343-345`), and must not delete an `eslint-disable` comment.
- **Must not touch Stage A / C / D of the IMP57 spec** (`agentOnDeviceCognition.ts`, `AgentRunSourceV1`, ADR 0024 amendments) — a separate lane owns those, and the spec file is shared.
- **Must not `git add -A`** in a shared worktree, and must not `git checkout -- <file>`.

## Files another agentic lane is likely to want
- `src/ui/automation/AgentRunWorkspace.tsx` — **highest contention in the repo.** IMP57 Stage A/C both wire the planner call site and the source selector into this file.
- `.codex/imp57-on-device-cognition-and-autonomy.md` — Stage A's lane will edit the same document. Confine edits to the Stage B section (`:88-131`) and say so in the commit message.
- `PLAN.md` — every lane appends. Append only; never reflow neighbouring entries.
- `src/ui/automation/AgentRunWorkspace.test.tsx` — travels with the workspace; same contention.

## Open decisions (resolved by the orchestrator unless noted)

- Owner call: accept that IMP57 Stage B's flat cost raise (20→32 turns, 12→20 visual observations) is deferred to frontier M5, which already commits at .codex/north-star-frontier-agency-plan.md:285-286 that 'the flat unplanned default (20/4/12) stays byte-identical' and at :14 that the M7 benchmark baseline lands first. If the owner wants it now anyway, it is a separate lane with its own ADR 0020/0025 amendments and four doc files — not this one.
- Read the instrument before raising the budget: agentRunInsights.ts:853-855 already computes runsAtTurnBudget and renders it at :995 as 'N of M stored runs used every turn their budget allowed.' Nobody has reported a reading. A one-session exercise of Agent Run with the insights panel open would settle whether turn pressure exists at all — and would be the 'verified provider capacity' evidence ADR 0025 §Decision actually requires.
- New finding, not in the spec, worth the owner's attention: the visual-observation budget is the tight axis, not turns. On the flat budget the worst case needs 1 (initial preview) + 4 (kept mutations) + 8 (MAX_AGENT_REFUNDED_ATTEMPTS re-attempts) = 13 visual observations against maxVisualObservations = 12 — a revert costs no visual (AgentRunWorkspace.tsx:6190-6204) but each re-attempt's commit costs one. On an approved plan it is worse: deriveAgentRunPlanBudgetV1 gives min(M+1, 9) and the initial preview has already spent one at admission (visualsConsumed at :3736), so an M-mutation plan has exactly M left and cannot afford a single ADR 0026 repair attempt. This is deliberate for ADR 0022 (the 'reachability invariant') and unintended for ADR 0026, which landed later. Recommend measuring before acting; if it is real, the honest fix is a visual raise justified by that arithmetic, which is a far better-argued IMP57 Stage B than the turn raise.
- Should the plan card or receipt gain a distinct signal when an approved plan segment ends with cursor < steps.length (plan started, did not finish)? Today the plan state simply stays 'approved' mid-cursor (agentRunPlan.ts:750-763 only sets 'completed' when the cursor advances past the last step) and the receipt carries no plan status at all. That is a genuine legibility gap — but it is a receipt/wire shape change with parity obligations, strictly larger than this lane, and it is unreachable in practice until the visual-budget interaction above is understood. Recommend deferring.

## A separate finding to pin, not to fix

The scoping agent found — and this is **not** in IMP57 — that the tight axis is
`maxVisualObservations`, not turns:

* Flat budget worst case: `1 (initial preview) + 4 (kept mutations) + 8 (MAX_AGENT_REFUNDED_ATTEMPTS
  re-attempts) = 13` visual observations against `maxVisualObservations = 12`.
* On an approved plan it is worse: `deriveAgentRunPlanBudgetV1` gives `min(M + 1, 9)` and the initial
  preview has already spent one at admission, so an M-mutation plan has exactly `M` left and
  **cannot afford a single ADR 0026 repair attempt**.

That is deliberate for ADR 0022's reachability invariant and unintended for ADR 0026, which landed
later. **Do not change any behaviour here.** Add a test to `agentRunPlan.test.ts` that pins this
arithmetic as it stands today, with a comment naming the ADR 0022/0026 interaction, so the
interaction is visible in the suite rather than latent. Then report it; the owner decides.

## Acceptance

Run the full gate sweep from the lane worktree root:

```
npm run lint          # eslint . — zero errors (warnings are the exhaustive-deps backlog)
npm run typecheck     # tsc --noEmit
npm run build         # tsc -b && vite build ONLY — it does NOT run the bundle gate (corrected 2026-08-26)
npm run test          # vitest run
npm run docs:check
npm run automation:check
npm run automation:artifacts:check
npm run agent:parity:check
npm run ui:contract:check
npx vite-node scripts/check-bundle-budget.ts
```

Every one must be green.

> **ORCHESTRATOR CORRECTION (2026-08-21):** this paragraph originally claimed `npm run build` also
> runs the bundle-budget gate. **It does not**, and three lanes independently found this. `package.json`
> defines `build` as exactly `tsc -b && vite build`, and `vite.config.ts`'s `closeBundle` hook only
> rewrites the CSP header and stamps the service worker. The authoritative budget evidence is the
> explicit `npx vite-node scripts/check-bundle-budget.ts` command listed above — run it separately and
> report its figures.

If a budget trips, the fix is **not** to raise a budget constant.

## Report

Your closing summary must contain, concretely:

1. **What you built**, file by file, with the actual symbol names and constant values you used.
2. **Every deviation** from this spec, each also recorded as a dated blockquote in this file.
3. **Gate evidence**: the actual numbers — vitest file/test counts, typecheck/lint/build status,
   and the four bundle-budget figures (entry / boot / install-precached / on-demand agent-run) with
   their headroom. "All tests pass" is a claim; the counts are evidence.
4. **The `PLAN.md` paragraph** you would have written (rule 2 — you do not apply it yourself).
5. **Anything you deliberately did not do**, and why. A spec's "treat X as follow-up only if needed
   — and say so rather than half-landing it" clause is binding.
