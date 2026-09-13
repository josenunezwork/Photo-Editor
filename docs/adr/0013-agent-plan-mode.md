# ADR 0013: Agent Run Plan Mode

## Status

Accepted. Amended 2026-08-12 (see §Amendment below): the local planner's plan
OFFER is no longer gated on pre-arming; approval remains the sole authority
gesture. This ADR is an explicit **amendment to ADR 0008 (Graduated Agent
Authority)** and a **refinement of
[ADR 0010 (Session Operation Allowlists)](0010-session-operation-allowlists.md)**,
composed with
[ADR 0014 (Tighten-Only Agent Operation Policy)](0014-tighten-only-agent-policy.md).
It adds one closed proposal kind that lets the provider describe an ordered
plan **before** any mutation, and lets the operator approve that plan once. It
changes review *timing* only, and only inside the envelope ADR 0010 already
opened. It changes nothing else: profile budgets, per-mutation checkpoints,
witnesses, consent, the post-mutation visual-evidence invariant, and receipt
redaction remain literal and unchanged.

## Context

Agent Run has exactly one review tempo. `AgentTurnResponseV1` carries a single
`proposal` (`agentRunProtocol.ts:99`), and every non-deferred proposal pauses at
`awaitProposalReview` (`AgentRunWorkspace.tsx:2652-2666`). The only existing
relief is ADR 0010's per-class session allowlist, evaluated at
`agentTrustPolicy.ts:238`. That relief is **class-wide and sequence-blind**: a
grant on `non-destructive-effects` defers *every* effect mutation for the rest
of the run, in any order, in any quantity, up to the budget. An operator cannot
say "I approve *this ordered sequence*, and I want to be interrupted the moment
the provider departs from it."

The operator also never sees the whole intended run before the first mutation.
The first thing they review is already the first thing that will change pixels.

Measured surface, re-verified on the Lane F tip (`6a50ce3`) before any code was
written:

- `AgentProposalV1` is a closed **five**-kind union at `agentRunProtocol.ts:93-98`
  (`tool-call`, `visual-check`, `local-region-review`, `finish`,
  `capability-gap`). No plan shape existed anywhere in `src/**`.
- `AGENT_TOOL_NAMES` (`agentRunProtocol.ts:91`) holds **16** canonical tool
  names. ADR 0004:31's "exactly these 15" is stale; this ADR does not rewrite
  ADR 0004, it records the current count.
- The provider function catalog `agentProviderTurnToolDefinitionsV1()`
  (`agentProviderTurn.ts:423-445`) holds **19** declarations. ADR 0004:52-64's
  17-name list predates `gimpshop_inspect_rect` and `gimpshop_select_rect`.
- At most `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 14` declarations are sent
  per request (`agentProviderTurn.ts:453`), selected at `:507-546` as five
  always-present core declarations plus up to nine goal-relevant action slots.
- `AGENT_STEP_TOOL_CLASS_V1` (`agentStepExplanation.ts:254`) is the
  **exhaustive** tool → ADR 0010 operation-class map, keyed by all 16 tools,
  with a deliberate `null` for `gimpshop.revert_last_agent_change`.
- `AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1` (`agentOperationAllowlist.ts:60-81`)
  resolves today to exactly `non-destructive-effects` and `layer-properties`.

## Decision

### A plan is a description, never an authorization

A **plan proposal** is a sixth closed proposal kind:

```
{ kind: 'plan-proposal'; steps: readonly { tool, targetKind }[] }
```

with between `AGENT_PLAN_MIN_STEPS_V1 = 2` and `AGENT_PLAN_MAX_STEPS_V1 = 8`
steps. Both step fields are closed enums. There is **no free text, no handle,
no coordinate, no parameter value, and no identifier** anywhere in a plan, so a
plan is structurally incapable of carrying a target, a treatment, or a secret.

Approving a plan grants **no new tool, target, bypass, or persisted
authority**. ADR 0022 amends the original budget sentence: approval does
install the exact capped plan allowance shown on the card, which can authorize
up to eight listed edits. The plan state itself remains non-executable
(`authorityGranted: false`), and:

- The inert plan proposal consumes no turn, mutation, or visual observation.
  Only the later human approval installs ADR 0022's fixed allowance for the
  listed steps.
- It does not satisfy the ADR 0004 segment consent. Consent still governs every
  outbound preview exactly as before.
- It does not skip a checkpoint (`agentMutationCheckpoint`), a witness
  (`agentCommitWitness`), an execution-policy proof, or the post-mutation
  visual-evidence invariant (`agentRunProtocol.ts:501-511`). All of these run
  identically for a planned step and an unplanned one.
- It never widens the ADR 0010 allowlist and never loosens the ADR 0014 policy.

What it changes is **when the human looks**, and only for steps that ADR 0010
already permits to be looked at later.

### Relief is a strict subset of the ADR 0010 envelope

A plan step is **deferrable** only if its operation class is in

```
AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1
  = { 'inspect-document' } ∪ AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1
  = { 'inspect-document', 'non-destructive-effects', 'layer-properties' }
```

which today makes exactly six of the sixteen tools plan-eligible:
`get_status`, `inspect_image`, `inspect_rect` (inspection, never mutating),
`add_adjustment`, `manage_effect` (non-destructive effects), and
`set_layer_properties` (layer properties). Every other class — destructive,
selection, spatial, geometric, canvas, text, export, cross-document, and the
class-less native undo — refuses the **whole plan** at plan review with
`plan-step-forbidden`, **before any mutation turn is spent**. A plan that mixes
one forbidden step into three permitted ones is refused whole; it is never
trimmed to the permitted prefix.

Deferral additionally requires the trust dial to sit at
`review-at-milestones`. An operator who has explicitly chosen
**Review Every Change** keeps every review, plan or no plan: a plan can refine
that dial, never override it. Deferred planned steps join the **existing**
deferred-milestone surface, so nothing is skipped — only re-timed.

The safety claim, stated plainly: **every step a plan can defer is a step an
ADR 0010 session grant could already have deferred, in the same dial position,
for the same class.** A plan is strictly narrower than a class grant, because
it additionally constrains the tool, the target kind, the order, and the count.

### Composition order, and the amended monotonicity invariant

The single admission call site (`AgentRunWorkspace.tsx`, the review-timing
block) evaluates, in this order:

1. **ADR 0014 policy.** `block` refuses before any review surface exists.
   `ask` and the degraded `policy-unreadable-forces-review` state force review
   now. Only `no-policy-opinion` continues.
2. **Mutation gate.** `proposalConsumesMutationV1`. Non-mutating proposals are
   never deferred, plan or no plan — that is unchanged behaviour.
3. **The disjunction of the two relief sources**: the ADR 0010 evaluation
   (`evaluateAgentProposalReviewV1`) **or** the plan evaluation
   (`evaluateAgentRunPlanProposalV1`).

ADR 0014's call-site comment asserted that the composed evaluation "can only
REMOVE a `defer-to-milestone` the ADR 0010 evaluation would have produced,
never introduce one". That sentence was true when the policy guard was the only
composed term, and this ADR **amends** it, because a plan structurally *does*
introduce deferrals ADR 0010 alone would not have produced. The amended
invariant, which the call site now states and the tests pin, is:

> The ADR 0014 policy term is a **leading guard** on the whole disjunction.
> Every relief source — ADR 0010's allowlist and ADR 0013's plan — sits strictly
> **inside** `policyDecision === 'no-policy-opinion'`, so a `block` or an `ask`
> the operator can see always wins over an approved plan. Relief sources may
> only ever be added inside that guard, never beside it.

That is the whole of the authority-creep argument: policy ≥ plan ≥ nothing.
The plan term can only widen deferral within a class the operator's policy has
declined to have an opinion about *and* ADR 0010 already lists as deferrable
*and* the dial already permits.

### Drift fails closed, and never aborts

After approval, the run holds an in-memory cursor into the approved step list.
For each subsequent proposal:

- A **`visual-check`** is always permitted and never advances the cursor. The
  post-mutation visual-evidence invariant requires these, so a plan must never
  make them look like drift.
- **`local-region-review`** and **`finish`** pass through the ordinary review
  path. Neither advances the cursor and neither tears the plan down.
- A **`capability-gap`** tears the plan down with the dedicated code
  `plan-capability-gap`: the provider has just said it cannot do what it
  planned, so the plan is no longer a description of this run.
- A **`tool-call`** is matched against the step at the cursor on canonical tool
  **and** derived target kind. A match advances the cursor (and completes the
  plan when the cursor passes the last step). **Any** mismatch — a different
  tool, a different target, a tool outside the eligible six, or a layer handle
  that is not the observed active layer — tears the plan down with `plan-drift`.
- A human-selected local proposal variant is compared canonically with the
  exact proposal already under review. A canonically equivalent **Proposed**
  choice keeps that exact reviewed proposal, its expectation, and its matching
  plan proof. A canonically different value cannot borrow the original step's
  proof or already-expanded budget, even when it keeps the matched tool,
  operation, and target: before execution, the plan tears down with
  `plan-drift`, standing plan preview consent is revoked, ordinary Interactive
  S limits are rechecked, and the chosen value must pass the ordinary goal and
  execution policy on its own.

Teardown means exactly one thing: the plan stops relieving anything and the run
returns to review-every-change. The drifted proposal itself is **not** rejected,
the run is **not** aborted, nothing is undone, and no budget is refunded or
consumed. The operator reviews the drifted proposal through the ordinary pause,
with a coded local notice that the plan was torn down.

### The plan grammar is a closed parse with coded refusals

Two parsers exist deliberately, and a test pins them to agree:

- `parseAgentProposalV1` (`agentRunProtocol.ts`) owns the **wire** shape and
  behaves like every other kind: exact keys, a dense 2–4 element array, closed
  enums, and `null` on any deviation. It cannot import the operation-class
  vocabulary, because `agentOperationAllowlist.ts` reaches the recipe catalog
  and `agentRunProtocol.ts` must not pull that graph toward the entry chunk
  (AGENTS.md IMP13 guardrail).
- `parseAgentRunPlanStepsV1` (`agentRunPlan.ts`) owns the **operator-facing**
  parse and names why a plan was refused, from a closed set.

The closed refusal set as shipped:

| Code | Meaning |
| --- | --- |
| `plan-malformed` | Not a plain data object / array, or a step with wrong keys |
| `plan-too-short` | Fewer than 2 steps |
| `plan-too-long` | More than 4 steps — never truncated to 4 |
| `unknown-tool` | A tool outside `AGENT_TOOL_NAMES` |
| `unknown-target` | A target kind outside the closed three |
| `plan-not-armed` | The operator has not armed Plan Mode for this run |
| `plan-already-proposed` | At most one plan proposal per run, whatever its outcome |
| `plan-dial-unavailable` | The trust dial is not at `review-at-milestones` |
| `plan-step-forbidden` | A step's class is outside the deferrable envelope |
| `plan-step-policy-blocked` | ADR 0014 policy blocks a step's class |
| `plan-step-policy-review-required` | ADR 0014 policy asks for, or is degraded into, review for a step's class |
| `plan-over-budget` | The plan does not fit the remaining budget |
| `plan-drift` | A post-approval proposal did not match the cursor |
| `plan-capability-gap` | The provider reported a capability gap mid-plan |

Nothing here is repaired, guessed, coerced, or truncated. A five-step plan is
`plan-too-long`, not a four-step plan.

### Budget: a plan must fit what is left, before it is approvable

Approval happens on the plan turn, so the plan turn is already spent. With
`MAX_AGENT_TURNS 8 / MAX_AGENT_MUTATIONS 4 / MAX_AGENT_VISUAL_OBSERVATIONS 5`
(`agentRunProtocol.ts:37-41`) unchanged, and integer arithmetic throughout:

```
turnsRemaining     = maxTurns - planTurn
mutationsRemaining = maxMutations - mutationsConsumed
visualsRemaining   = maxVisualObservations - visualsConsumed
mutationSteps      = steps whose derived class is not 'inspect-document'
requiredTurns      = steps.length + mutationSteps
```

and the plan refuses `plan-over-budget` when `mutationSteps > mutationsRemaining`,
or `mutationSteps > visualsRemaining`, or `requiredTurns > turnsRemaining`. The
`requiredTurns` term is deliberately conservative: it charges one verify turn
per mutation step because the post-mutation visual-evidence invariant will
demand one. On a fresh run that caps a plan at **three** mutation steps
(3 + 3 = 6 ≤ 7), which is the intended bound.

### Arrival: the declaration rides one armed turn, and how the gesture gets there

`gimpshop.propose_plan` (API-safe `gimpshop_propose_plan`) is defined with a
fully closed schema whose `tool` enum is *derived* from the plan-eligible six,
so a catalog change cannot silently widen it. It is declared on **exactly one
turn**: turn 1 of a run whose operator armed Plan Mode.

Eligibility is `agentProviderTurnPlanEligibleV1`, a three-term conjunction, and
every term must hold:

1. `planArmed === true` — the operator's gesture. Strict identity, so an absent,
   non-boolean, or truthy-but-not-`true` value is un-armed.
2. `request.turn === 1` — a plan describes a run *before it changes anything*.
3. `request.journal.length === 0` — nothing has happened for the plan to be
   describing after the fact.

**How the gesture reaches the turn builder.** The declaration set is chosen
inside `runAgentProviderTurnV1`, which runs in the local companion, while the
toggle lives in the browser. Two channels were available:

- A field on `AgentTurnRequestV1`. **Rejected.** The request body is what gets
  serialized toward the provider, `parseAgentTurnRequestV1`'s exact allowed-key
  list fails closed on an added key, and this lane's own constraint says the
  request gains no field. Plan state must never be outbound content.
- A local request header on the companion POST, the shape
  `LOCAL_AGENT_LIVE_EVAL_SCENARIO_HEADER` already uses to hand the local
  companion a turn-local, content-free selector. **Chosen.**

So `LOCAL_AGENT_PLAN_ARMED_HEADER` (`x-gimpshop-agent-plan-armed`) carries one
bit, set only when the operator armed the toggle, present only on an armed turn,
and read only by the local companion's turn route, which passes it to
`runAgentProviderTurnV1` as the `planArmed` **option** — beside `route`, not
inside `request`. It names nothing, is never serialized into the request body,
the journal, a receipt, or anything the provider sees, and it is dropped the
moment the turn ends.

**What the byte-identity rule now guarantees.** An un-armed run — every run of
every operator who never enables the feature — sends the pre-ADR-0013 request on
**every** turn: the same declarations in the same order, the same count, and
`AGENT_PROVIDER_SYSTEM_INSTRUCTIONS` byte for byte. So does an armed run on
every turn after the first. `agentProviderTurn.test.ts` asserts that shape
against the untouched selector and the untouched instruction constant rather
than merely checking that one name is absent, and
`agentCompanion.test.ts` asserts that an un-armed POST's header set and body are
identical to the pre-Plan-Mode POST.

On the one armed first turn, the declaration is appended **only into spare
capacity** under the 14-declaration cap: the un-armed selection is computed
first, unchanged, and is a byte-identical prefix of the armed one. Nothing is
removed, reordered, or crowded out, and a goal that already fills all fourteen
slots simply gets no plan declaration.

**The gesture grants nothing.** Arming decides only whether the provider is
*offered* a way to describe a plan. Admission (`admitAgentRunPlanV1`)
independently re-checks the same gesture from browser state, the first turn, and
the zero-mutation precondition before any review card exists, so a forged header
buys a provider one refused proposal and nothing else. And a `propose_plan` call
returned on a turn that did not declare it never collapses into a plan at all:
the collapse checks the declaration, so a call name alone can never become a
proposal.

**An earlier revision of this lane got this wrong twice, recorded here so it is
not re-litigated.** It first approximated eligibility as
`request.turn === 1 && request.journal.length === 0` — turn 1 of *any* run —
which put an extra declaration and two instruction sentences on runs whose
operator never enabled the feature, and let an un-armed run spend a turn on a
plan admission would always refuse with `plan-not-armed`. The remediation then
removed the declaration from every turn, which held the byte-identity rule but
left the whole plan subsystem unreachable while the toggle still promised the
operator a plan. Neither was shippable. The header is the wire that makes the
narrow, correct version of rule 1 true.

### The instruction sentences are conditional on the declaration

`AGENT_PROVIDER_SYSTEM_INSTRUCTIONS` is a joined module constant passed
unconditionally on every turn. Appending plan sentences to it would change the
outbound bytes of **every turn of every run**, including runs that never see a
plan declaration — a direct contradiction of this lane's own byte-identity
constraint.

So the constant is left byte-unchanged and still exported, and the run calls
`agentProviderSystemInstructionsV1(planDeclared)`, which appends two fixed
sentences **exactly when the plan declaration is present in this request's
definition list**. The rule is coupling, not coincidence: the instructions teach
a call iff the call exists, so a turn without the declaration cannot send a plan
sentence even by accident.

The two sentences are fixed bytes — identical for every user, document, goal,
and run — and contain no local state. They are the **only** outbound addition
this lane makes, and they ride the single armed first turn along with the single
declaration they teach. Every other turn of every run, and every turn of every
un-armed run, is byte-identical to the pre-ADR tree. The companion POST gains
one local header on an armed turn and nothing else: no body field, and nothing
that reaches the provider.

### The plan carries no free text, and no narration

The `intent` and `expectation` envelope fields are available on the plan
function exactly as on every other function, and they are handled exactly as
ADR 0009 requires: `intent` renders **only** in the labelled "Agent says"
surface (`AgentSaysLiveStream`, and the conversation projection's `agentSays`),
and never reaches the plan card. Every string on the plan card is local
enum-driven copy derived from the closed step vocabulary and the capability
catalog's own labels.

### In-tab state only

Plan state lives in component/module memory. It is scoped to the exact document
and run, ages out after the same bounded 30-minute in-session lifetime as an
ADR 0010 grant, and expires on run end, goal edit, fresh preview, Stop, source
change, and document switch — the same boundaries that break the consent
segment. It is never written to `localStorage`, never to a project file, never
to an export, and never to the control plane. The ADR 0010 allowlist
persistence prohibition and its test are untouched.

### Receipts get nothing

The spec permitted at most an optional `plan: { digest, drift }` block. This
ADR **declines it**, for the same reason ADR 0014 declined a policy digest.

A plan digest's preimage space is small enough to enumerate: at most four steps
drawn from six tools × three target kinds, so fewer than 18⁴ ≈ 10⁵ plans, plus
the 2–4 length choice. That is not a one-way function in any useful sense — a
digest of it is a *reversible encoding* of the exact approved plan, including
steps that never executed. The receipt journal discloses tools that **ran**; a
reconstructable plan digest would additionally disclose the operator's approved
but unexecuted intent, which is strictly more than the receipt carries today.
A bare `drift: boolean` was also declined: it is nearly content-free but still
requires opening `buildAgentRunReceiptV1`'s exact-own-keys contract for
negligible value.

`AgentRunReceiptV1` is therefore untouched by this lane. Plan legibility lives
where the rest of the run's local legibility lives: the in-tab timeline and the
existing device-only Run History database, under their existing norms.

## Amendment (2026-08-12): the local planner's plan OFFER is no longer gated on pre-arming

### What changed

`planLocalTurn`'s composite branch (`agentLocalPlanner.ts`,
`planCompositeLocalTurn`) previously emitted its `plan-proposal` only when
`planArmed === true` on turn 1 with an empty journal; otherwise a goal that had
**matched** a closed composite recipe fell through to the refusal
`goal-unsafe-for-local-planner`. As of this amendment, a matched composite
recipe on turn 1 with an empty journal emits the plan-proposal **regardless of
`planArmed`**. Arming becomes a preference that pre-expands plan UI, not a gate
on the offer.

Two matched-but-blocked states that previously reused
`goal-unsafe-for-local-planner` now carry their own honest closed codes in the
planner's refusal union: `plan-declined` (the operator declined the offered
plan) and `plan-approval-missing` (a composite goal mid-run with no plan
decision on record). Both say the goal was matched and only the plan decision
blocks it; neither claims the goal was unsafe.

### Why

The proposal kind is **inert by protocol** (`agentRunProtocol.ts`, the
`plan-proposal` union member): it consumes no budget (`proposalSideEffectV1`
falls through to `'none'`), executes nothing, and becomes review-*timing*
relief only after an explicit human approval on the plan card. Gating the
OFFER on a pre-run toggle therefore bought no safety — the toggle guarded a
description — and it cost the feature its discoverability: the manual's own
advertised starter goals ("Give this a warm vintage look.") refused in the
shipped build unless the operator had first found the Plan Mode checkbox,
leaving the composite lexicon, the plan-derived budgets (ADR 0022), and the
plan review card all dark. The refusal was also a wrong diagnosis: the goal
was matched, not unsafe, and the copy sent the operator away from a feature
that was one approval gesture from working.

### What is unchanged

- **Approval remains the sole authority gesture.** The plan card's explicit
  human approval is still the only thing that turns a described plan into
  review-timing relief. The offer authorizes nothing.
- **Decline semantics are preserved exactly.** A declined plan still refuses
  (`plan-declined`) rather than falling back to a sequence of ordinary calls —
  that fallback would be a bypass, and the planner's comment to that effect
  stays true.
- **No budget number changes.** ADR 0022's plan-derived budgets and the flat
  defaults are untouched.
- **The provider path's arming wire (§Arrival) is untouched by this
  amendment**: `agentProviderTurnPlanEligibleV1`, the
  `x-gimpshop-agent-plan-armed` header, and the byte-identity rule for
  un-armed provider runs are provider-path mechanics with real outbound
  consequences, which the local planner does not share (nothing it does is
  outbound).
- **Admission is not amended here.** `admitAgentRunPlanV1` still refuses
  `plan-not-armed` when its `armed` input is not `true`; whether the workspace
  should pass the local-planner source as always offer-eligible is a
  workspace-owner decision recorded as follow-up work, not silently changed by
  this amendment.

## Consequences

The proposal union grows from five kinds to six. There are no `never`-based
exhaustiveness assertions on `proposal.kind` anywhere in `src/**` or
`scripts/**` — every consumer uses a `!== 'tool-call'` early-out — so the sixth
kind does not cascade. `proposalSideEffectV1` falls through to `'none'` for it,
which is asserted by a test rather than achieved by editing the function.

All plan logic — parse, admission, budget arithmetic, matcher, state machine,
expiry — is a single pure module (`agentRunPlan.ts`) with closed unions, frozen
outputs, integer arithmetic, and an injectable clock. It performs no DOM access,
no I/O, and reads no wall clock. The card is a thin renderer over a frozen
view-model.

The relief this adds is bounded by construction: at most three mutation steps
per run, only in three operation classes, only at one dial position, only with
no contrary policy opinion, and only while the provider stays exactly on the
approved sequence.

## Compatibility

ADR 0004's segment consent, ADR 0005–0007 procedures, ADR 0008 profile budgets,
ADR 0009 narration and streaming, ADR 0010's allowlist and its dial semantics,
and ADR 0014's tighten-only policy are all unchanged in behaviour. ADR 0014's
call-site monotonicity sentence is amended as stated above; its evaluator, its
return type, its storage, and its receipt posture are untouched.

An un-armed run behaves exactly as before on the wire: no turn declares the plan
function, no turn's instruction bytes changed, and the companion POST carries no
extra header. An armed run differs on exactly one turn — its first — by one
declaration and two fixed sentences (§Arrival). The `AGENT_TOOL_NAMES` list is
unchanged at 16, so the provider-visible journal tool enum does not grow; the
plan function follows the `gimpshop.select_rect` precedent of not being a
browser-executable tool.

## Rollback

Rollback is the toggle. With Plan Mode off — its default, and the state of every
operator who never touches it — `planArmed` is `false`, the arming header is
absent, `gimpshop.propose_plan` is declared on no turn, no plan instruction byte
is sent, `admitAgentRunPlanV1` refuses every plan with `plan-not-armed`, the plan
evaluation returns `plan-inactive` for every proposal, and the composed deferral
term collapses back to the ADR 0010 disjunct alone. That is already the
behaviour of the pre-ADR tree, reached without a code change.

To roll the feature back permanently, remove the toggle and the `planArmed`
option; nothing durable was written, so there is no migration and no data to
clean up.

## Evidence

Unit coverage exercises, at the time of writing: the sixth-kind wire parse
(exact keys, 2–4 bounds, closed enums, dense arrays, rejection of a 5-step plan
rather than truncation); the two parsers agreeing on every accept/reject; a plan
proposal consuming no budget through `proposalSideEffectV1`; digest coverage for
the new kind and byte-identical digests for the existing five; the closed
refusal set with every code reachable; the budget arithmetic edges (three
mutation steps fit a fresh run, four do not); the matcher's match / advance /
complete / interleave / drift / teardown transitions; expiry and scope mismatch
under an injected clock; admission refusing a plan that arrives after turn 1 or
after a mutation has landed; the budget arithmetic failing closed on any count
that is not a non-negative safe integer; the eligibility conjunction, including
truthy-but-not-`true` arming values; an un-armed run's whole request shape —
declaration list, order, count, and instruction bytes — matching the untouched
selector and instruction constant on turn 1, turn 2, and turn 4; an armed first
turn declaring exactly the plan function plus its two sentences, appended after
a byte-identical prefix; an armed run declaring nothing after turn 1; a
`propose_plan` call being refused on any turn that did not declare it, including
mid-run after two journalled mutations; the arming gesture riding a header with
an identical POST body either way; the companion route threading that header end
to end through the real turn module; a full reachability walk from an armed
first turn through collapse, admission, approval, and a deferred matching step;
narration splitting out of an armed plan call and staying display-only; the
collapse grammar itself, exercised directly; the plan-outcome status copy being
real prose rather than the humanized code; and the card rendering no provider
narration.

### Evidence Limitations

The lane's original commits shipped their tests UNRUN, under an explicit owner
directive waiving suite verification for IMP18. The arming-wire pass that
followed **did** run them: `npx tsc --noEmit`, the three plan suites, the
`src/lib/automation/agent` and `src/ui/automation` suites, the companion-boundary
suite, and the Vite companion-plugin suite all pass. Playwright and the
production build remain unrun in this lane, so no browser-level or bundle-level
claim is made here.

This ADR makes no claim about provider quality: whether a given model produces
useful plans, or stays on an approved plan, is unmeasured. It makes no claim
about hostile-input coverage beyond the parsers' closed grammars. The
"static and content-free" characterization of the outbound additions — one
declaration, two fixed sentences, one local header, all on an armed turn only —
is an argument recorded for owner review, not a settled ruling.

## Amendments

> **Amendment — keyless Instant sessions with restore-backed review windows (2026-09-03; Canvas Reply cr4, minted with [ADR 0070](0070-keyless-instant-sessions.md)).**
>
> **ADR 0013 — Agent Plan Mode.** Narrow the requirement to pause before each admissible local step only when the operator has explicitly chosen Instant for the accepted plan and durable admission has succeeded. Count authorization by exact child run, plan digest, action id, operation class, and remaining window slot. Revoke on any mismatch, refusal, foreign change, or exit; plan edits require a new admission.
>
> Source: `.codex/cr4-undo-is-the-consent.md` § 2; program: `.codex/north-star-canvas-reply.md` § 5, § 11.9.

> **Amendment — ADR 0087 Autopilot task grant (2026-09-12).**
>
> An Autopilot task is not an armed plan and may not fabricate plan approval or
> a deferrable step. Its live exact-call grant may replace only the goal/value
> proof specified by ADR 0087. Plan Mode's explicit arming, plan grammar and
> ordinary review behavior remain unchanged.
