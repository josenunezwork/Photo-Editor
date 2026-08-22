# IMP57 — On-device cognition, and an autonomy budget that matches it

**Opened 2026-08-20.** Owner-directed: *"default should have llm Cognition ... also increase
autonomy."* Two decisions were taken by the owner before this spec was written:

1. **Cognition** — ship Chrome's on-device Prompt API as the default planner, with the existing
   deterministic lexicon planner as the automatic fallback. Chrome/Edge users get an LLM; every
   other browser keeps today's behaviour exactly.
2. **Autonomy** — raise the interactive budget from 4 → 8 mutations and 20 → 32 turns, using
   headroom the wire protocol **already sanctions**. No wire constant is raised and no safety ADR
   is superseded.

## Why this is possible without breaking a single guardrail

`AGENTS.md:143-145` is the rule that has kept a model out of the default build:

> Provider credentials and network transports remain Node or same-device loopback concerns.
> Browser/static code may prepare reviewed payloads but must not contain provider credentials or a
> direct provider transport.

Chrome's `LanguageModel` is **neither a credential nor a transport**. It is a browser API backed by
an on-device model; inference makes no network request and needs no key. Every gate that blocks a
provider therefore passes unchanged:

| Gate | Why it passes |
| --- | --- |
| `AGENTS.md:143-145` | no credential, no transport — a platform API, like `crypto.subtle` |
| `inspect-client-privacy-dist.ts:5` | forbids `api.openai.com` / `generativelanguage.googleapis.com`; neither string appears |
| CSP `connect-src 'self'` (`cspPolicy.ts:13`) | the API issues no fetch at all |
| bundle budgets | the model ships with the browser; adapter is source-only, on the already-lazy `agent-lazy/` path |
| offline premise (`AGENTS.md:5-10`) | on-device inference works with the network down |

**Verified availability (2026-08-20):** Chrome 148 (May 2026) shipped the Prompt API and Gemini Nano
as stable, on by default. Unsupported in Edge, Firefox, and Safari at time of writing — hence the
mandatory fallback below.

## What is NOT changed

These are the invariants IMP57 must leave byte-identical. Any of them relaxing is a defect, not a
feature:

- **Goal-text binding stays.** `locallyBindsNumericValue` (`agentExecutionPolicy.ts:735-760`)
  continues to require every numeric mutation parameter to appear literally in the reviewed goal.
  *A value the operator never typed can never execute — including one a model inferred.* The
  on-device model buys intent understanding and decomposition, never parameter invention.
- **One proposal per turn.** `MAX_AGENT_RECIPE_STEPS_PER_PROPOSAL = 1` is unchanged.
- **Per-mutation visual proof.** `proofRule: 'each-mutation'` is unchanged, so raising the mutation
  count lengthens the run without lengthening the gap between human-visible checkpoints.
- **Every wire ceiling.** `MAX_AGENT_TURNS = 32`, `MAX_AGENT_MUTATIONS = 8`,
  `MAX_AGENT_VISUAL_OBSERVATIONS = 24`, `MAX_AGENT_JOURNAL_ENTRIES = 48`
  (`agentRunLimits.ts:17-22`) are untouched. This milestone spends existing headroom; it does not
  mint any.
- **The whole downstream path.** Validation, consent, exact preview, human review, checkpoint,
  witness, telemetry, receipt, history are the identical code for an on-device turn.

## Stage A — the cognition adapter

New module `src/lib/automation/agent/agentOnDeviceCognition.ts`.

**Contract: a drop-in for `planLocalTurn`.** It takes `AgentLocalPlannerInputV1` and returns
`Promise<AgentLocalPlannerTurnV1>` — the identical signature — so the workspace call site changes by
one function reference, not by a new branch through the run loop.

**Mechanism.**

1. `LanguageModel.availability({ expectedInputs, expectedOutputs })` → `unavailable` / `downloading`
   / `available`. Anything but `available` returns the lexicon planner's result immediately.
2. `LanguageModel.create()` inside the user-activated Run gesture, with `initialPrompts` carrying a
   trimmed system instruction derived from the existing
   `AGENT_PROVIDER_SYSTEM_INSTRUCTIONS`.
3. `session.prompt(observationText, { responseConstraint: AGENT_ON_DEVICE_RESPONSE_SCHEMA_V1 })`.
   Structured output is a supported first-class feature of this API, which is what makes the
   existing closed protocol expressible without native tool-calling.
4. The returned JSON goes through the **unchanged** `parseAgentProposalV1` /
   `parseAgentTurnResponseV1`. A response that fails the grammar is **refused, never repaired** —
   the standing invariant — and the turn falls back to the lexicon planner.

**Model identity.** `AGENT_ON_DEVICE_MODEL_V1 = 'chrome-prompt-api/gemini-nano'`, carried in the
envelope's `model` field. Unlike the lexicon planner, an on-device turn **is** a model turn: it may
therefore populate the ADR 0009 `intent` narration field, subject to `sanitizeAgentIntentV1`. It
must never impersonate a Gemini API model id.

**Fallback is total and silent-by-default.** Unavailable API, download pending, session error,
timeout, context overflow, schema-invalid output, or a proposal the grammar rejects — every one
delegates to `planLocalTurn`. The user always gets a working agent; on capable browsers they get a
better one. The UI states which planner served the turn.

## Stage B — the autonomy budget

**A correction to this spec's first draft, and to what the owner was told when they chose this
option.** The draft proposed raising the flat default from 4 → 8 mutations, described as spending
headroom the wire protocol already sanctions. **Reading the code disproved that.** The 8-mutation
ceiling is not unspent headroom — it is already reachable, and it is what **plan approval buys**:

- `agentRunBudget.ts:14-30` splits the budget deliberately into `AGENT_RUN_COST_BUDGET`
  (`maxTurns`, `maxVisualObservations`) and `AGENT_RUN_AUTHORITY_BUDGET` (`maxMutations`).
- `agentRunBudgetForProposalV1` grants the raised allowance **only for the exact next step that
  matched an approved plan**; "false always fails back to Interactive S".
- `deriveAgentRunPlanBudgetV1` (`agentRunPlan.ts:462-473`) derives an approved plan's budget from
  *the steps the human actually approved* — one mutation unit per mutating step, capped at
  `MAX_AGENT_PLAN_MUTATIONS_V1 = 8`.
- `agentMutationEconomics.test.ts:39-41` pins the intent outright: *"the canonical workflow fills
  the FLAT default budget exactly; the raised wire ceiling (8) is reachable only through an approved
  plan."*

So authority is a function of consent, not a global constant. Raising the flat default to 8 would
give an **unplanned** run the full authority of an **approved-plan** run, erasing what plan approval
is for. That is an authority change requiring an ADR, not a budget tune — and this milestone
declines to make it.

> **DEVIATION (implementation, 2026-08-21):** Stage B assumed the 16-turn plan cap starved an
> admitted eight-step plan. The actual fit charges `requiredTurns = steps.length + mutationSteps`
> (`src/lib/automation/agent/agentRunPlan.ts:350-388`), while the candidate cap is
> `min(16, 2 * steps.length + 2)` (`agentRunPlan.ts:462-477`). Exhaustive enumeration of every
> legal shape — 2–8 steps and 0–N mutations, 42 combinations — fits; the tight 8-step/8-mutation
> shape needs and receives exactly 16 turns. Runtime is looser on the canonical provider-free local
> planner path: mutation proof is appended in the mutation turn
> (`src/ui/automation/AgentRunWorkspace.tsx:4459-4477`), so that path costs N + 1 turns including
> `finish`. Stage B therefore changes no budget constant; IMP60B instead
> makes the two silent turn-cap exits report the existing `turn-budget-exhausted` status.

**What IMP57 changes instead — no Stage B budget constant:**

| Field | Class | Before | After | Wire ceiling |
| --- | --- | ---: | ---: | ---: |
| `maxTurns` | cost | 20 | **20 — unchanged** | 32 |
| `maxVisualObservations` | cost | 12 | **12 — unchanged** | 24 |
| `maxMutations` | **authority** | 4 | **4 — unchanged** | 8 |

`MAX_AGENT_PLAN_TURNS_V1` stays 16. For N legal steps and M mutating steps, admission requires
`N + M` turns and derives `min(16, 2N + 2)`; because `M <= N <= 8`, all 42 legal shapes fit. The
tight case is N=8/M=8: 16 required, 16 available. On the canonical provider-free local-planner path,
the run loop folds each post-mutation visual proof into the mutation turn, so runtime cost without
provider-inserted visual-check interleaves is N + 1 turns against that same derived cap.

The binding plan-cost axis is visual observations, not turns. A plan receives
`min(M + 1, 9)` visual observations; its initial reviewed preview has already spent one, leaving
exactly M checks for M mutations and no repair slack. That zero-slack value is ADR 0022's deliberate
reachability minimum and is recorded here rather than changed. Any expanded autonomy budget is
deferred to frontier M5 after the M7 baseline; that plan explicitly keeps the flat 20/4/12 default
byte-identical and introduces a separately consented tier instead of silently widening this one.

**The real autonomy unlock is Stage A, not Stage B.** The 8-mutation path already exists; what has
been missing is a planner capable of proposing a 2-8 step plan worth approving. The lexicon matcher
can barely author one. An on-device model can — so shipping cognition is what makes the existing
higher-authority path reachable in practice, without moving the authority line at all.

`AGENT_AUTHORITY_PROFILES['interactive-s']` remains byte-identical at 20 turns, 4 mutations, and 12
visual observations; its `proofRule: 'each-mutation'` is unchanged.

## Stage C — source resolution and UI

`AgentRunSourceV1` gains a third member `'on-device'`.
`resolveAgentRunSourceV1(choice, companionReady)` resolution order for `'auto'`:

1. `'on-device'` when the Prompt API reports `available`
2. `'local-planner'` otherwise
3. `'gemini'` only on an explicit choice with a ready companion (unchanged)

The workspace surfaces which planner ran, and renders the `downloading` state honestly rather than
silently degrading — a first run on a capable browser may be waiting on a browser-managed model
download it did not ask for.

## Stage D — ADRs and docs

- **New ADR: on-device cognition.** Records the guardrail analysis above, the fallback ladder, and
  the explicit non-claim below.
- **Amend ADR 0024.** Its decision — "A build ships the local planner path only: no network request,
  no credential, no companion, no backend" — remains **true**, and this milestone must not weaken
  it. The amendment records that the local planner is now the *fallback* rather than the only path,
  and that the new default still makes no network request, holds no credential, and needs no
  backend.
- **Amend ADR 0020** with the budget change and the each-mutation argument above.
- Update `docs/CAPABILITY_MATRIX.md`, `docs/AUTOMATION.md`, `AGENTS.md`.

## The non-claim

Consistent with every agent ADR in this repository:

> This milestone makes **no provider-quality claim**. Gemini Nano is a small on-device model;
> whether it produces better plans than the lexicon matcher is unmeasured, and no task-success
> benchmark exists for either. What is claimed is narrower and checkable: the default build gains a
> model-backed planner that makes no network request, holds no credential, and cannot exceed any
> authority the deterministic planner could not also exceed.

Establishing a task-success benchmark is the natural IMP58 and is deliberately **not** folded in
here — inventing one inside an implementation milestone is how a number that reports success about
something broken gets born.

## Verification

`npm run lint` · `npm run typecheck` · `npm run build` · `npm run test` · `npm run docs:check` ·
`npm run privacy:inspect:dist` (must stay green **unchanged** — the proof that no transport was
added) · `npx vite-node scripts/check-bundle-budget.ts` · real-browser exercise in Chrome for the
available path and in a non-Chrome engine for the fallback path.
