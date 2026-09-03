# ADR 0027: Local Planner Clause Synthesis

## Status

Accepted. This ADR composes with
[ADR 0013 (Agent Run Plan Mode)](0013-agent-plan-mode.md) as amended
2026-08-12 (the plan-proposal offer is inert and un-gated),
ADR 0021 (plan-scoped step authority),
[ADR 0022 (Plan-Scoped Budgets)](0022-plan-scoped-budgets.md), and
ADR 0024 (the keyless Agent Run ship). It does **not** amend ADR 0020's
mutation-authority decisions: no budget number, operation class, consent
surface, or allowlist changes here. It also carries the evidence-infrastructure
half of the same wave — closed expectation templates and one baseline observe
step for multi-step plans — which rides
[ADR 0025 (Cost Budgets Are Not Authority Budgets)](0025-cost-budgets-are-not-authority-budgets.md)
and makes
[ADR 0026 (Repair Attempts Refund On Proven Revert)](0026-repair-attempts-refund-on-proven-revert.md)
reachable keylessly.

## Context

The keyless local planner scores the WHOLE goal against its closed
single-intent table (`matchAgentLocalPlannerGoalV1`,
`agentLocalPlannerLexicon.ts`). Verified before this ADR: a two-clause goal
such as "warm it up and sharpen" ties two intents at the top score, the
matcher refuses `ambiguous` by design, and the planner turned that into a
terminal refusal — even though every downstream piece for N-step work already
exists: the `plan-proposal` wire grammar admits 2–8 steps, ADR 0022's
plan-derived budgets scale to 8 mutations, and the plan review card renders
any eligible steps.

Separately, composite recipe steps carried no outcome expectation and no
baseline observation, so ADR 0026's repair loop — shipped this cycle — was
unreachable in the keyless build: nothing measured, nothing to repair.

## Decision

### 1. The segmentation grammar is CLOSED, and this is it

A goal is split into clauses at exactly these boundaries, implemented as one
pinned regular expression (`AGENT_LOCAL_PLANNER_CLAUSE_BOUNDARY_V1`):

- The sentence-boundary characters `.` `!` `?` and the comma `,` — **unless**
  the character sits immediately between two ASCII digits, so `0.5` and
  `1,024` never split mid-number.
- The coordinating conjunctions `and` and `then`, when they stand as whole
  words (not adjacent to a letter or digit on either side; ASCII spelling,
  any case). An `and then` pair produces an empty fragment between its two
  boundaries, which is discarded, so it acts as one boundary.

Fragments containing no `[\p{L}\p{N}]+` word are delimiter residue and are
discarded. Clause text is the trimmed original substring — never normalized,
never repaired — because act-time argument extraction reads values out of
exactly what the operator typed. Nothing else splits: no nesting, no quoting,
no clause-internal grammar. Goal-level guards (length ≤ 2,000, no
control/bidi/zero-width characters) are the matchers' own guards, unchanged.

### 2. A clause must match exactly one intent, or the whole synthesis fails

Each clause is matched by the **unchanged** single-intent matcher. A clause
is consumed only when it matches EXACTLY ONE intent at a unique top score. A
clause that is ambiguous, unmatched, or unsafe-shaped fails the WHOLE
synthesis:

- an ambiguous clause refuses with the new code `goal-clause-ambiguous`,
  quoting the operator's own clause back (operator-authored text only — the
  planner has no model text anywhere);
- an unmatched clause makes synthesis add nothing, so the original whole-goal
  diagnosis (`goal-ambiguous` / `goal-unmatched`) stands;
- an unsafe term anywhere still vetoes the whole goal **before** synthesis is
  attempted, exactly as before.

**Partition is not built here.** Proposing the supported clauses and handing
the rest to a human list is future work under a separate ADR 0024 amendment
("the honest ceiling is a partition, not a veto"); this ADR deliberately
keeps clause failure whole-goal-fatal so no partial plan can masquerade as
the full goal.

### 3. A synthesized plan may only union individually-admissible intents

Because every clause is matched by the closed single-intent matcher, a
synthesized plan can only union intents from the closed intent table —
operations the single-intent path already serves, in the classes ADR 0010/0013
already admit. Synthesis introduces **no new operation, argument, class, or
authority**.

**Argument values are still extracted from the operator's goal text at act
time** by the unchanged `buildAgentLocalPlannerProposalV1`, per clause. A
clause that states no value still refuses `no-safe-action` at its step —
approval of the plan's shape never invents a number. `agentExecutionPolicy.ts`
holds **byte-unchanged**: at execution time a synthesized step is admitted
through the same ADR 0021 `approvedPlanStep` channel a composite recipe step
already uses (tool + closed operation + target kind of the operator-approved
step), and without that channel the policy still demands the full explicit
command phrasing. Both facts are pinned by test
(`agentLocalPlanner.test.ts`, "emits synthesized acts the unchanged execution
policy admits only via the approved plan step").

### 4. Order and cap

Clauses execute in the order stated, duplicates permitted (each clause is its
own step). At most `AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1 = 7` clauses:
the plan-proposal wire grammar admits at most `AGENT_PLAN_MAX_STEPS_V1 = 8`
steps and one is the prepended baseline observe step (§6). More clauses
refuse with the honest new code `goal-too-many-steps` — never truncation. The
`7 + 1 = 8` relation is pinned by test.

### 5. Synthesis is a fallback, never an override

The planner tries synthesis only when the whole-goal match is `ambiguous` or
`unmatched`. A matched single intent and a matched composite recipe keep
their existing paths; a successful synthesis emits a plan-proposal exactly
like a composite recipe does — post-amendment ADR 0013: regardless of
`planArmed`, inert by protocol, becoming review-timing relief only after the
explicit human approval on the plan card, with the same journalled
plan-decision gates (`plan-declined` / `plan-approval-missing`).

### 6. Expectation templates and the baseline observe step (slate 2.2a)

Every composite recipe step now carries a CLOSED expectation template: zero
or more `{metric, sign}` predictions over the existing closed outcome-metric
vocabulary, derived from — and justified in a comment beside — the step's
fixed arguments. Synthesized steps reuse the predictions the unchanged build
already derives from the operator's goal-stated values. At act time the
planner renders predictions into the exact `agent-outcome-expectation-v1`
grammar the outcome evaluator and ADR 0026 repair loop read:

- with a same-revision measured baseline: `[1, headroom]` — any movement in
  the predicted direction, bounded by what the measurement proves possible;
  a provably immovable prediction is dropped, never asserted;
- without one (steps after an earlier mutation): `[1, 10000]` — the direction
  and nothing else, a band that cannot fail on overshoot.

Composite and synthesized plans prepend ONE `inspect_image` observe step so
that baseline exists. Per ADR 0025 this observation is **cost, not
authority** — it spends a turn and grants nothing. Intents and recipe steps
that genuinely cannot predict a direction (vibrance, black-white, blend mode,
selection and mask steps) keep expectation `null`: an unfalsifiable or
image-content-dependent expectation would turn the repair loop into a
false-positive machine. The chroma metric that would make vibrance
predictable is deliberately NOT added here — extending the metric vocabulary
means extending `agentImageInspection` first and is the ADR 0026-amendment
follow-up the improvement slate names.

## What this ADR does NOT grant

- No new operations, tools, or operation classes; no allowlist or consent
  change; no budget number changes (ADR 0022's arithmetic is untouched).
- No model text anywhere: refusal copy stays closed and enum-driven; the one
  new dynamic field (`detail` on a refusal) carries only a substring the
  operator typed.
- No metric vocabulary extension (see §6).
- No partition of mixed goals (see §2) — that is a future ADR 0024 amendment.
- No change to the provider path: synthesis, templates, and the observe step
  are local-planner behaviour only; nothing outbound changed.

## Consequences

- "Warm it up and sharpen"-shaped goals become reviewable plans instead of
  refusals, with per-step expectations the operator can see measured.
- The new refusal codes `goal-clause-ambiguous` and `goal-too-many-steps`
  join the closed copy table; the wrong-diagnosis reuse the slate flagged
  (1.3-adjacent) cannot recur for synthesis failures.
- Composite plans grow one leading observe step on the plan card and in the
  drift cursor; ADR 0022's plan-derived budget arithmetic already prices a
  non-mutating step as one turn.
- The repair loop's precondition (a parsed expectation and a baseline) now
  exists keylessly for every step whose template or goal-stated values
  justify a direction; wiring the repair *offer* into the workspace remains
  the workspace lane's follow-up.

## Amendments

> **Amendment — a value-less clause may select a shipped preset on the keyless seat (2026-09-03; Canvas Reply cr2).** §3's rule that “a clause that states no value still refuses `no-safe-action` at its step — approval of the plan's shape never invents a number” is **narrowed**, not deleted, and only for `runSource === 'local-planner'`. Where the goal is a single uniquely matched intent whose direct builder returns exactly `incomplete-command` because the operator supplied no numeric token, and where one unambiguous whole-word direction signal resolves through the frozen table to an existing `AgentPlanPresetIdV1`, the planner may propose that preset id on an inert first-turn plan. **Nothing invents a number:** the value is a repository-authored shipped constant the operator reads in full on the plan card before approving, so the sentence's purpose — that no number enters a run unseen and unauthored — is preserved, and only its *typed-by-the-operator* clause is narrowed. Multi-clause synthesis is untouched: §3's clause-by-clause `no-safe-action` still fires for every synthesized plan, and a value-less clause inside one still refuses whole-goal, so no partial plan can masquerade as the full goal. The relief is **counted** as exactly one preset-backed mutation step per run, beside the grammar-required non-mutating baseline read, and is **revocable** by Decline before execution, by Stop or Start Over, by any goal, document, revision or run-source change, by parser or policy refusal, by plan-drift teardown, and by native Undo after the checkpointed, witnessed commit. Every other rule of this ADR — the closed intent table, the unsafe-term veto before synthesis, clause order, the cap, and the byte-unchanged `agentExecutionPolicy.ts` — stands. Provider seats are unaffected. Companion to the ADR 0034 amendment of the same date; source `.codex/cr2-numbers-are-our-job.md` §2.

> **Amendment — one gesture-released magnitude may satisfy § 3's argument-authorship term (2026-09-03; Canvas Reply cr3).**
>
> ADR 0027 § 3's sentences hold **byte-unchanged** for clause synthesis: a synthesized plan still unions only individually-admissible intents, introduces no new operation, argument, class, or authority, and a clause that states no value still refuses `no-safe-action` at its step. They also hold byte-unchanged for **every** path on which no `AgentProposalStrengthReleaseV1` has been minted and consumed.
>
> § 3 is narrowed in exactly one place. Where it says argument values are extracted from the operator's goal text at act time and that approval of a plan's shape never invents a number, it is narrowed so that, on `runSource === 'local-planner'`, an **exact, one-use, operator-released magnitude** over an already-admissible proposal in the three scalar previewable families may satisfy the numeric-authorship term the execution policy otherwise proves from goal text. The released number is authored by the operator's hand on a displayed frame, not by the planner, the model, a preset, or durable taste data; nothing about clause matching, intent admission, operation/target proof, class, budget, or the ADR 0021 `approvedPlanStep` channel changes.
>
> **Narrow:** local planner only; magnitude-pure scalar `manage-effect` / `add-adjustment` parameters and `set-layer-properties.opacityBps`; one already-admissible proposal; no new operation, argument class, tool, target, or range; a refusal never becomes a proposal. **Count:** one release satisfies the numeric term for exactly one call, which may produce at most one mutation, checkpoint, witness and History entry. **Revoke:** every revocation term of ADR 0069 applies unchanged; on any failure the policy reverts to demanding the full explicit command phrasing, and there is no fallback to a looser proof.
>
> Companion to the ADR 0034 second amendment of the same date; source `.codex/cr3-the-handle.md` § 2; program: `.codex/north-star-canvas-reply.md` § 5, § 11.9.
