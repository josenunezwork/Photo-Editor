# IMP15 Lane E — Local Planner: provider-free Agent Run

Read `.codex/imp15-common.md` first. Branch: **`imp15-e-local-planner`**.
This is the round's largest and highest-value lane. Budget your time accordingly.

## Problem

Agent Run today requires a Keychain-backed Gemini credential and the Node
companion (`npm run automation:agent-companion`). With no key there is no agent
at all — the whole reviewed-execution pipeline (consent, exact preview,
checkpoints, witnesses, expectation scoring, receipts, history) sits idle.

That pipeline is the valuable part, and **none of it needs a remote model**. A
deterministic local planner that emits the *same* bounded proposals turns Agent
Run into something that works offline, at zero cost, with zero credentials, for
everyone — while exercising the identical safety machinery.

Verify absence first: `grep -rniE "localPlanner|offlinePlanner|deterministicPlan" src/`.

## Design constraints (read before writing code)

- Read `agentRunProtocol.ts` (proposal shapes, `AgentTurnResponseV1`, tool
  names, budgets), `agentCapabilityCatalog.ts` (availability/authority
  metadata), `agentCapabilityStarters.ts`, `agentOutcomeAssertion.ts`
  (the expectation grammar you must emit into), `agentImageInspection.ts`
  (the metric vocabulary), and `agentExecutionPolicy.ts`.
- The planner must produce proposals that pass **the existing validators
  unchanged**. You are not permitted to loosen `parseAgentProposalV1`,
  the execution policy, the trust policy, the allowlist, or any budget.
- The planner consumes turn and mutation budget **exactly like the provider
  path**. It gets no discount for being local.
- Every proposal still goes through consent, exact preview, human review,
  checkpoint, and witness. Nothing is auto-approved. If you find yourself
  writing a code path that skips review because "it's local", stop.

## Deliverables

### 1. `src/lib/automation/agent/agentLocalPlannerLexicon.ts` (+ `.test.ts`)

The closed goal lexicon, data only.

- A frozen table of **intents**, each with: a stable id, a set of match terms
  (lowercased, NFKC-normalized, whole-word matched — never substring, so
  "sharp" does not fire on "sharpen the contrast between..." incorrectly and
  "unsharp" is its own term), the capability/tool it maps to, the argument
  template, a direction (increase/decrease) where meaningful, and the metric(s)
  from `agentImageInspection` that its expectation should predict.
- Cover only what the catalog marks **`agent-run` + `agent-with-review`** and
  what is genuinely non-destructive. Suggested starting set — include an intent
  only if you verify the underlying capability is real and admissible:
  brighten / darken, raise / lower contrast, warm / cool, saturate / desaturate,
  grayscale, sharpen, denoise, layer opacity, layer visibility, blend mode.
  **Anything destructive, spatial, selection-based, export-related, text, or
  cross-document is out** — those stay provider-or-human territory.
- A matcher with a closed result: `matched` (with a ranked, deterministic
  ordering and a stable tie-break), `ambiguous` (two or more intents at equal
  rank — the planner must refuse rather than pick), `unmatched`, `unsafe-shape`
  (goal contains an intent this planner will not serve, e.g. "delete", "export",
  "crop", "select" — refuse *specifically* so the UI can say why).
- Deterministic and pure. Same goal string → same result, always.

### 2. `src/lib/automation/agent/agentLocalPlanner.ts` (+ `.test.ts`)

A pure state machine that plays the role the provider plays, one turn at a time.

```ts
export const AGENT_LOCAL_PLANNER_VERSION = 'agent-local-planner-v1' as const;
export const AGENT_LOCAL_PLANNER_SOURCE = 'local-planner' as const;
```

`planLocalTurn(input) → AgentLocalPlannerTurnV1` where input carries the goal,
the current `AgentObservationV1`, the journal so far, the remaining budget, and
prior local inspection results — i.e. the same facts an `AgentTurnRequestV1`
carries, minus anything outbound.

The state machine, in order:

1. **Observe.** If no whole-image inspection exists for the current revision,
   propose `gimpshop.inspect_image`. (Read tool, no mutation authority.)
2. **Act.** With metrics in hand, emit exactly **one** bounded mutation proposal
   for the matched intent, with arguments derived from the measured metrics
   rather than a constant where the metric supports it (e.g. brighten targets a
   measured luminance shortfall) — and clamped to the capability's own valid
   range. Document the derivation in the module comment.
3. **Verify.** After a proven mutation, propose a `visual-check`.
4. **Complete.** Emit the terminal proposal with the appropriate status.

Every emitted turn must carry:
- a **local** `intent` string built from enum copy — clearly local in wording,
  never impersonating model narration;
- a real `expectation` document that **parses and scores** under
  `agentOutcomeAssertion.ts` (add a test that runs the emitted expectation
  through the real parser and evaluator against synthetic before/after metrics
  and gets a definite verdict — this is the lane's proof that local proposals
  are first-class, not decorative);
- a deterministic `actionId` / digest consistent with what the browser trust
  boundary expects.

Refusals are coded and closed: `goal-ambiguous`, `goal-unmatched`,
`goal-unsafe-for-local-planner`, `observation-unavailable`,
`capability-unavailable`, `budget-exhausted`, `no-safe-action`. Each has enum
copy. **The planner never guesses an intent it did not clearly match.**

### 3. Workspace integration — `src/ui/automation/AgentRunWorkspace.tsx`

**Anchor: the run-start controls region (the goal form's submit area, near the
`<textarea>` at ~4672 — coordinate with Lane G, which owns the textarea itself;
you own the *source selector and the turn-source dispatch*, not the input).**

- A **run source** selector with two positions:
  `Local planner (no provider, offline)` and `Gemini (companion)`.
  Default to the local planner **when the companion/agent-run provider surface is
  unavailable**, and to the existing behaviour otherwise. Never silently switch
  sources mid-run; changing the source invalidates preview/consent exactly the
  way changing the goal already does — reuse that existing invalidation path.
- Wire the local planner into the same turn loop the provider uses: where the
  workspace dispatches a provider turn, a local-source run instead calls
  `planLocalTurn` and continues through **identical** validation, review,
  preview, execution, checkpoint, witness, telemetry, receipt, and history code.
  Do not fork the pipeline. If the pipeline is not factored to allow this,
  introduce the smallest possible seam (a turn-source function passed in) rather
  than duplicating the loop.
- **Consent and labelling.** A local run makes no network request, so the
  outbound-content consent copy must not claim otherwise: a local run must state
  plainly that nothing leaves the browser. Do not reuse remote-content consent
  text for a local run, and do not let a local run set `allowRemoteContent`.
- **Provenance must be unmistakable.** Local `intent` renders in a visually
  distinct block labelled as locally generated — it must never appear inside, or
  look like, the ADR 0009 "Agent says" model-narration block. Add a test for
  this.
- Telemetry: a local run records zero provider requests and zero latency
  samples. Assert this.
- Receipts: the receipt's `model` field must honestly identify the local planner
  (a stable local identifier matching the existing `MODEL` pattern), never a
  Gemini model id. Verify the receipt builder accepts it; if the grammar forbids
  it, report that rather than widening the grammar silently.

### 4. Docs

Add a short subsection to `docs/AUTOMATION.md` under the Agent Run V2 material
describing the local planner: what it is, what it can and cannot do, that it
makes no network request, that it consumes the same budget, and that every
safety boundary is unchanged. Match the surrounding document's tone — precise,
claim-bounded, no marketing. (`npm run docs:check` must stay green.)

## Out of scope

Any learning, adaptation, persistence, or memory across runs. Any spatial,
destructive, selection, export, or text capability. Multi-mutation plans beyond
what the existing budget permits. Do not touch the Gemini path's behaviour.
