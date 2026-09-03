# ADR 0034: Shipped-Preset Plan Steps For Qualitative Goals

## Status

Accepted. This ADR composes with
[ADR 0013 (Agent Run Plan Mode)](0013-agent-plan-mode.md),
[ADR 0021 (Plan-Scoped Step Authority)](0021-plan-scoped-step-authority.md),
[ADR 0024 (Keyless Agent Run Ships)](0024-keyless-agent-run-ships.md),
[ADR 0027 (Local Planner Clause Synthesis)](0027-local-planner-clause-synthesis.md),
and [ADR 0031 (Model-Facing Outcome/Policy Feedback)](0031-model-facing-outcome-and-policy-feedback.md).
It amends nothing about execution authority: the ADR 0021 `approvedPlanStep`
channel, the ADR 0014 tighten-only policy, every parser clamp, budget, consent
surface, checkpoint, and witness hold byte-unchanged. What it adds is a closed,
system-shipped **value vocabulary** that a provider-proposed plan step may
*reference by id* — so a qualitative goal can become an honest, concretely
described plan card instead of a guess or a refusal.

## Context

The program invariant reads: **"a value the operator never typed can never
execute."** For the provider seat it composes into a dead end on qualitative
goals (defect D9 in `.codex/north-star-agent-perception.md`):

- ADR 0014 proof binds every mutation parameter to literal goal text. "Warm
  this up a bit" names no numbers, so no direct mutation can ever be proven
  against it.
- ADR 0021 lets an approved plan step waive the parameter-mention proof — but
  the plan card renders only `tool · operation · target`. The operator approves
  a step that says "manage_effect · color-temperature · document" without ever
  seeing what values will run, and the model gets no guidance at all about
  *which* values are reasonable: the model's-seat audit found no fallback
  ranking and no value vocabulary anywhere in the provider surface.
- Meanwhile the **keyless seat already ships exactly these values.** The local
  planner's composite recipes carry fixed lexicon literals (temperature 0.25 /
  tint 0.05 for warm-vintage; contrast 0.22 for punchy-contrast; clarity −0.18 /
  radius 42 for portrait-warm-soft; …) and its intent table pins canonical
  example values by test. These are audited, versioned, operator-visible
  system constants — the same authority class as the
  `gimpshop.apply_portable_look` preset ids the plan grammar already admits as
  closed operations.

So the two seats disagree: the keyless planner answers "warm this up" with a
reviewable plan carrying shipped values; the provider seat can only guess
between looks, photo actions, and refusal.

## Decision

### 1. A closed shipped-preset table

`src/lib/automation/agent/agentPlanPresets.ts` ships
`AGENT_PLAN_PRESETS_V1`, a frozen `Record` keyed by a closed
`AgentPlanPresetIdV1` union. Every entry names:

- a **label** (operator-facing, local copy),
- the closed **tool**, **targetKind**, and (where the tool has an operation
  vocabulary) **operation** — always members of the existing
  `AGENT_PLAN_STEP_OPERATIONS_V1` vocabularies,
- the concrete **params**, system-shipped constants derived from the local
  planner's lexicon (composite-recipe literals where they exist, the intent
  table's pinned canonical values otherwise, sign-mirrored where the lexicon's
  own `goal-derived` direction admits both signs),
- an optional **expectation template** in the lexicon's closed
  `{metric, sign}` prediction shape, carrying only directions the fixed params
  honestly justify (the same physics arguments, restated per preset).

Preset ids match `^[a-z][a-z0-9-]{1,40}$`. The table covers every one of the
15 lexicon intents, with strength variants where the lexicon ships two
magnitudes (e.g. `warm-subtle` from portrait-warm-soft, `warm-strong` from
warm-vintage). `resolveAgentPlanPresetV1(id)` returns the frozen entry or
null; there is no other lookup path.

A pinned test proves **every preset's params pass the same closed parser the
equivalent direct tool call would face** (`parseAgentAddAdjustmentV1`,
`parseAgentManageEffectV1`, `parseAgentSetLayerPropertiesV1`): a preset that
could not execute legally is impossible to ship. A second pinned test proves
the recipe-derived values are byte-equal to the lexicon literals they cite, so
the two seats cannot drift apart silently.

### 2. A plan step may reference a preset id

The provider's `propose_plan` step schema gains one optional key, `presetId`,
constrained to the closed id set. A preset-bearing step still names its
`tool`, `targetKind`, and `operation` — the preset never widens what a plan
step can say; it only supplies the values the card will show.

### 3. Harness-side resolution, closed refusals, concrete card copy

`src/ui/automation/runWorkspace/presetPlanAdmission.ts` resolves preset steps
**before** `admitAgentRunPlanV1` runs, as a pure function with no store
access:

- an id is resolved against the closed table only — `preset-id-malformed` and
  `unknown-preset` refuse the plan exactly like any other plan-admission
  refusal (closed code, timeline entry, no card);
- the step's own `tool`/`operation`/`targetKind` must equal the preset's
  (`preset-tool-mismatch` / `preset-operation-mismatch` /
  `preset-target-mismatch`), so a preset can never be smuggled onto a
  different operation than the one it was audited for;
- a well-formed operator goal must exist (`goal-malformed`), mirroring the
  ADR 0021 relief's own positive-goal requirement;
- on success the module returns the exact `AgentPlanStepV1`-shaped step for
  admission, the concrete act (`tool` + fully-parametrized args, byte-stable
  across calls), and **display rows naming every concrete value** for the
  plan card. The operator who approves the plan approves the displayed
  values, not a tool name.

### 4. Execution flows only through the existing ADR 0021 channel

Approval, drift matching, deferral timing, budgets, checkpoints, witnesses,
and the execution policy are untouched. A preset-born step executes exactly
like any approved plan step: the run loop supplies the pending step through
`AgentExecutionPolicyOptions.approvedPlanStep`, and the parsers remain the
safety floor. In addition, the admission module exports a strict pure
comparator (`agentPresetPlanActMatchesV1`) so the workspace can hold a
preset-born step's act to the **displayed** values: an act whose args deviate
from the preset the operator saw is treated as ADR 0013 plan drift — teardown
to review-every-change, never execution under the preset's name. Deviation
tightens; it never widens.

## Threat model

**Can the model smuggle a value through a preset?** No, structurally:

- The id resolves harness-side against a closed, frozen, null-prototype
  table. An unknown or malformed id is a plan refusal — there is no partial
  resolution, no fuzzy match, no fallback.
- The model authors an *id*, never a number. Every number that reaches the
  card and the executor is a shipped constant this repository ships, reviews,
  and pins by test — the same trust class as portable looks and the local
  planner's recipe literals, which already execute today under operator
  approval.
- The preset cannot escape its audited operation: tool/operation/target
  mismatches refuse closed.
- Nothing executes at resolution time. The resolved step still needs the
  operator's plan approval (the card now showing concrete values), still
  drift-matches per proposal, still passes the unchanged execution policy and
  parser clamps, and a value deviation from the displayed preset is drift.
- The id string itself is bounded (`^[a-z][a-z0-9-]{1,40}$`) and is never
  rendered as free text — the card renders the table's own label and values.

## Why this is NOT the held IMP36 feature

IMP36 ("operator-picked repair values", held for explicit owner review) would
let an operator type or pick **new** parameter values mid-run, and its ADR
must therefore supersede the invariant. This ADR does the opposite: **no one
picks a value at run time.** Every executable number is a pre-approved,
shipped constant that existed in the repository before the run started; the
operator's mid-run gesture is the same plan approve/decline ADR 0013 already
defines, now better informed. The invariant is *routed through* — the
operator approves the displayed shipped values on the plan card — never
superseded, and IMP36 remains held.

## Options considered

**Teach the model to echo lexicon values into goal text or arguments**:
rejected — model-authored numbers in executable arguments are exactly what
the invariant forbids, and "the model repeats the right constant" is not a
closed channel, it is a spelling test with an execution consequence.

**Reuse `gimpshop.apply_portable_look` for qualitative goals**: rejected —
looks are whole-image LUT-style treatments with their own catalog; they
cannot express single-operation intents ("just warm it slightly"), and
widening the look catalog into a parameter vocabulary would fork the value
source away from the lexicon the keyless seat ships.

**Let the plan card render model-proposed parameters directly**: rejected —
that is a value channel wearing a display label; the card would launder
model-authored numbers into operator consent. Closed ids resolving to shipped
constants keep authorship where the audit can see it.

## Consequences

- "Warm this up a bit" becomes serviceable on the provider seat: the model
  references `warm-subtle`, the card shows "Color temperature — temperature
  0.18, tint 0.04", and one approval runs it through the unchanged ADR 0021
  machinery.
- Both seats now speak one value vocabulary, pinned to each other by test;
  widening it is a reviewed edit to one closed table.
- Six new closed refusal codes exist at plan admission
  (`preset-id-malformed`, `unknown-preset`, `preset-tool-mismatch`,
  `preset-operation-mismatch`, `preset-target-mismatch`, `goal-malformed`),
  all exhaustively tested; none reaches the wire.
- The provider-visible surface grows by one optional schema key and one
  taught catalog string (`AGENT_PLAN_PRESET_TEACHING_V1`), both
  cache-stable constants.
- The preset table becomes load-bearing shipped copy: renaming a preset id is
  a breaking change to taught model behavior and must be treated like a
  command-id change (deliberate, with the teaching string and tests moving
  together).

## Amendments

> **Amendment — keyless direction-only preset routing (2026-09-03; Canvas Reply cr2).** For `runSource === 'local-planner'` only, this ADR's preset-reference eligibility is **narrowed** to a frozen mapping from one uniquely matched local-planner intent and one unambiguous whole-word direction signal to an existing `AgentPlanPresetIdV1`. When and only when the direct local builder returns `incomplete-command` because the operator supplied no numeric token, the planner may place that existing `presetId` on an inert first-turn plan proposal; `target-unavailable`, `no-op`, malformed or partial numeric text, attempted parameter bindings, missing, reverse, or conflicting direction, unknown content residue, spatially qualified scope, unsafe or negated goals, multi-mutation synthesis, and layer-property goals never use this relief. The allowance is **counted** as exactly one preset-backed mutation step, plus the plan grammar's non-mutating baseline read, and remains **revocable** by Decline before execution, Stop or Start Over, goal or document invalidation, policy or parser refusal, plan-drift teardown, and native Undo after the checkpointed, witnessed commit. Before `Approve Plan`, the card shows the repository-authored preset label and every shipped value; the local planner and every model may author only the preset id, never a number. Execution still requires the matching ADR 0021 `approvedPlanStep`, existing parser clamps, mutation checkpoint, and commit witness; no provider request, tool, operation, target, budget, durable grant, or parallel execution channel is added. This amendment narrows ADR 0027 §3 for the same enumerated keyless case; see the companion blockquote appended to ADR 0027. Source: `.codex/cr2-numbers-are-our-job.md` §2; program: `.codex/north-star-canvas-reply.md` §5, §11.9.

> **Amendment — one released strength inside one approved keyless preset step (2026-09-03; Canvas Reply cr3; the second amendment to this ADR).**
>
> This is the **second** amendment to ADR 0034 and it stands on the first: the **2026-09-03 amendment "keyless direction-only preset routing"** minted for cr2, which lets a uniquely matched local-planner intent plus one direction word place an existing `AgentPlanPresetIdV1` on an inert first-turn plan proposal. This amendment applies **only** to a plan step created under that first amendment, and it changes nothing about how that step is routed, resolved, or displayed before `Approve Plan`.
>
> ADR 0034 Decision 4's exact displayed-act comparator remains the default. It gains one narrow exception for `runSource === 'local-planner'`: after the operator has approved a preset-bearing plan card, and before that exact pending step executes, the UI may ask the operator to author a replacement magnitude with the Canvas Reply strength handle. The starting preset remains displayed and is the 1000-per-mille reference. The handle may preview and release 0–2000 per mille of the preset delta. A release preserves the same tool, operation, target, and proposal family, passes the same closed parser clamps, and carries a canonical fingerprint over the exact resulting args. Zero means the operation registry's neutral baseline (fully opaque for opacity), never an unscaled numeric zero or a promise to restore the current document.
>
> **What the operator is shown, and in what order.** Once the rail is live for that step, **the rail's exact-value readout supersedes the plan card's displayed preset values as the authoritative statement of what will run**, and the released values are **re-displayed before commit** — the settled readout states the concrete parameters of the exact proposal that is about to be approved, and no commit may occur while the card's superseded numbers are the only values on screen. The preset values remain visible as the labelled 100% reference so the operator can see what they moved away from; they no longer describe the act.
>
> **Gesture.** The release gesture this amendment authorizes is the narrowed AX33 § 3.5 gesture described in the companion AX33 narrowing of the same date: one captured pointer release inside the rail's own 44 px hit area, or Enter while that `role="slider"` holds focus, resolving only `approve`, with the phone strip's labelled `Apply <N>%` button as a first-class twin. Without that companion narrowing this amendment authorizes nothing.
>
> This is a second explicit review of the value, not authority inherited from the preset and not model authorship. The existing ADR 0034 comparator remains exact and continues to evaluate the original response proposal before review; this amendment does not change preset resolution or `pinAgentPresetPlanEvaluationV1`. After review returns an approved changed proposal, the later swapped-proposal teardown may retain the captured `approvedPlanStep` only when the run loop atomically validates and consumes the staged one-use `AgentProposalStrengthReleaseV1` for the current run, action, original step/plan cursor transition, document object/id/revision/generation, source proposal fingerprint, released proposal fingerprint, and integer strength. A mismatch takes the existing post-review plan-drift teardown; there is no fallback from failed gesture proof to the preset or to ordinary numeric proof.
>
> **Narrow:** local planner only; one already-approved preset step; the magnitude-pure scalar portions of `manage-effect`, `add-adjustment`, and `set-layer-properties.opacityBps`; no new tool, operation, target, class, or range. **Count:** one release, one pending proposal, one plan step, and at most one ordinary mutation/checkpoint/witness/History entry; the existing executor no-op outcome produces zero. **Revoke:** Escape, pointercancel, Stop, source change, pending-review replacement, exact plan/step object or before→after cursor transition mismatch, document object/id/revision/generation change, base or released fingerprint change, slot replacement before the displayed-frame proof is sealed, slow-device withdrawal, unmount before handoff, first consume, or any failed admission. The normal slot teardown after a successful sealed handoff does not revoke the staged token; that token remains usable only by the already-resumed review promise and is consumed before its plan-proof exception.
>
> The plan's original magnitude expectation is not reused. For a positive scalar release, only an `increase`/`decrease` assertion's metric and direction may survive, with its magnitude widened to the valid direction-only band `[1, 10000]`; `within`, `unchanged`, diff-only, empty, and 0% expectations are dropped. No pre-authorized repair grant is minted for a changed strength.
>
> This amendment supersedes ADR 0034's sentence “no one picks a value at run time” only for the exact keyless plan-bound gesture above. Shipped preset resolution, card display, ordinary exact matching, provider plans, budgets, preview consent, checkpoints, witnesses, repair arithmetic, and every non-handle step are unchanged. Durable taste data may choose where the visible handle starts but may never satisfy, recreate, or extend the token.
>
> Source: `.codex/cr3-the-handle.md` § 2; program: `.codex/north-star-canvas-reply.md` § 5, § 11.9.
