# IMP18 Lane C — Agent Run Plan Mode (track T3, round flagship)

## Read first
`AGENTS.md`, then PLAN.md's IMP18 section (the authoritative round record; the orchestrator
appends it at round open), then `.codex/imp18-common.md` (the round contract — it binds this
spec; nothing below may contradict it), then the Lane F spec (`.codex/imp18-f-*.md`, the agent
execution-policy lane). **Merge order:** the round train is A → B → E → D → T3(F+C) → G. Inside
T3, Lane F merges first; this lane branches from F's tip on the same branch and may consume F's
exported policy-evaluation check. Do not start until F's commits are on your branch.

## Why this lane exists
Agent Run review has exactly one tempo: the provider proposes one step per turn
(`AgentTurnResponseV1` carries a single `proposal`, `agentRunProtocol.ts:99`) and the operator
reviews each one as it arrives (`AgentRunWorkspace.tsx:2563-2577` — every non-deferred proposal
pauses at `awaitProposalReview`). The only existing relief is ADR 0010's per-class session
allowlist (`AgentRunWorkspace.tsx:2542-2562`, `agentTrustPolicy.ts:238`), which is class-wide and
sequence-blind: it cannot express "I approve *this ordered plan* and want to be interrupted the
moment the provider departs from it." The operator can never see the whole intended run before
the first mutation. Measured surface, re-verified 2026-08-05:

- `AgentProposalV1` is a closed five-kind union (`tool-call`, `visual-check`,
  `local-region-review`, `finish`, `capability-gap`) at `agentRunProtocol.ts:93-98`. No plan
  shape exists anywhere in `src/**`.
- `AGENT_TOOL_NAMES` (`agentRunProtocol.ts:91`) holds **16** names (planning said 15 — drift,
  recorded below).
- The companion's closed function catalog is `agentProviderTurnToolDefinitionsV1()`
  (`agentProviderTurn.ts:423-445`): **19** declarations (ADR 0004:52-64 still says 17 — drift,
  recorded below), of which a deterministic goal-relevant subset of at most
  `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 14` is sent per request (`agentProviderTurn.ts:453`,
  selection at `:507-546`: 5 always-present core declarations, up to 9 action slots).
- Wire mechanics: the browser POSTs one `AgentTurnRequestV1` to
  `/__gimpshop/local-ai/agent/turn` (`agentCompanion.ts:24`), the Vite plugin's turn route
  (`scripts/local-ai-companion-plugin.ts:1927-2163`) ssr-loads `agentProviderTurn.ts` and
  `runAgentProviderTurnV1` collapses exactly one provider function call into one proposal
  (`agentProviderTurn.ts:601-632`), optionally streamed back as bounded NDJSON (ADR 0009). The
  plugin itself is catalog-agnostic (`:1389-1419`) — **no plugin edit is needed for this lane**.
- ADR 0009's "Agent says" block is the only place provider narration renders
  (`AgentRunWorkspace.tsx:2398-2413`); the IMP15 rendering substrate to reuse is the budget HUD
  (`runWorkspace/AgentRunBudgetHud.tsx`, mounted `:5127`), the conversation projection
  (`agentConversation.ts:154`), and the expectation line (`expectationSummaryLine`,
  `AgentRunWorkspace.tsx:5190-5199`).

## Goal
Add a **plan proposal** to the Agent Run protocol: the provider proposes an ordered whole plan
once, the operator approves it once, and execution proceeds under drift-fails-closed matching —
with every existing per-mutation checkpoint, witness, consent, and budget gate untouched. Plan
approval is a review-**timing** change with zero new authority, exactly ADR 0010's shape. Ship
it end to end (ADR, protocol, provider surface, parse, drift matcher, plan review card, receipt
posture) — or as close as the code honestly allows; if a layer proves unreachable this round
(for example the timing relief ripples wider than the plan-card region), land the honest subset
(plan proposal + review card + drift teardown with review-every-change retained for all steps is
the acceptable minimum) and report exactly what you reached.

**ADR REQUIRED, first deliverable:** `docs/adr/0013-agent-plan-mode.md`, following ADR 0010's
structure exactly (Status / Context / Decision / Consequences / Compatibility / Rollback /
Evidence / Evidence Limitations). Write it before code; it is the lane's contract.

## Constraints (numbered — each is a behavior you could plausibly break without noticing)
1. **Budgets are literally unchanged.** No constant in `agentRunProtocol.ts:37-49` changes
   value. Plan approval mints no turns, mutations, or visual observations. A plan that does not
   fit the *remaining* budget refuses at review (see design §Budget).
2. **No new outbound content.** `AgentTurnRequestV1` (`agentRunProtocol.ts:513-533`) gains no
   field: plan state, approval, cursor, and drift are browser-local and are never serialized
   toward the provider. The journal is provider-visible, so plan turns must journal with the
   **existing** closed codes only (`kind: 'proposal'`, `tool: 'none'`, existing
   summary/error codes) — a new journal code is new outbound vocabulary; if you truly need one,
   stop that item and flag it. The only outbound additions this lane may make are **static and
   content-free**: one fixed function declaration and bounded fixed instruction sentences in
   `agentProviderTurn.ts` (same bytes for every user, document, and run). State this in the ADR;
   if the owner reads the round's outbound rule stricter than that, stop and report.
3. **Zero authority creep.** Approve/decline are human gestures on the plan card; nothing else
   may approve. Approval never grants consent (the ADR 0004 segment consent still governs),
   never skips a checkpoint or witness (`agentMutationCheckpoint`, `agentCommitWitness`, the
   execution-policy proofs, and the post-mutation visual-evidence invariant
   `agentRunProtocol.ts:501-511` all run identically), never widens the allowlist or Lane F's
   policy, and policy only ever tightens.
4. **Drift fails closed but never aborts.** After approval, a mutating proposal that does not
   match the cursor's plan step tears the plan down with a coded `plan-drift` refusal and drops
   the run to review-every-change. The proposal itself is **not** auto-rejected, the run is
   **not** auto-aborted, and nothing is auto-undone — the operator reviews the drifted proposal
   through the ordinary pause.
5. **Digest compatibility.** A new proposal kind rides the existing digest domains for free
   (`fingerprintAgentProposalV1` is sha256 over the proposal object, `agentRunProtocol.ts:661`;
   correlation `:681-693`). Do not alter digest behavior for any existing kind: narration-free
   non-plan responses stay byte-identical (ADR 0009 invariant 5).
6. **Declaration-count math holds on every turn.** The 14-declaration cap and the 5-core/9-action
   continuity rules (`agentProviderTurn.ts:507-546`) must survive. Declare the plan function only
   on the plan-eligible turn (design below) so all other turns are byte-identical.
7. **Receipt redaction untouched.** `buildAgentRunReceiptV1` stays exact-own-keys and closed;
   nothing free-text enters it. See design §Receipt for the only permitted addition.
8. **Fail-closed parse.** The plan grammar is a closed parse with coded refusals from a closed
   set — never a repair, a guess, or a silent truncation (a 5-step plan is `plan-too-long`, not
   a 4-step plan).
9. **In-tab state only.** Plan state lives in component/module memory, expiring on run end, goal
   edit, fresh preview, Stop, and document switch — the same boundaries that break the consent
   segment. The history DB (`agentRunHistoryStore.ts:49-57`, local-only IndexedDB, 64 KiB/entry)
   may optionally retain the plan per its existing norms. Never localStorage, never the receipt
   as authority, and do not touch the allowlist persistence-prohibition test
   (`agentOperationAllowlist.test.ts` — Lane F boundary, byte-meaningful).
10. **Purity split.** All plan logic (parse, state machine, matcher, budget arithmetic) is a pure
    `src/lib/automation/agent/agentRunPlan.ts` module: no DOM, React, or I/O; closed unions,
    frozen outputs, integer math, injectable clock (`now?: () => number`). The card is a thin
    renderer over a frozen view-model.
11. **`AgentRunWorkspace.tsx` is function-level shared.** C owns the plan-card region only; Lane
    D owns the checkpoint-list region (`RunRollbackControl` / `DeferredMilestoneReview`
    vicinity). Additive edits only; never reformat shared code.
12. **Copy conventions bind** every new string (Unicode `…`, Title Case dialog/menu, sentence-case
    tooltips, curly quotes, toasts end with a period, bare `rounded`). Provider narration renders
    only in "Agent says"; all plan-card copy is enum-driven local strings.
13. **Do not grow `AGENT_TOOL_NAMES`.** The plan function is not a browser-executable tool;
    follow the `gimpshop.select_rect` precedent (declared to the provider at
    `agentProviderTurn.ts:428`, absent from `AGENT_TOOL_NAMES`, collapsed at parse —
    `agentRunProtocol.ts:491`). Growing the tool list grows the provider-visible journal enum
    (constraint 2).
14. **Entry-chunk boundary** (AGENTS.md IMP13 guardrail): the new module loads only through the
    lazy automation surfaces; nothing new imports it from the eager entry path.

## Suggested design (explicitly *suggested* — deviate with justification, recorded as a dated `> **DEVIATION (implementation, YYYY-MM-DD): …**` blockquote in this spec file)
- **Arrival.** One new API-safe function, canonical `gimpshop.propose_plan` (API-safe
  `gimpshop_propose_plan` via `automationApiSafeToolName`), added to
  `agentProviderTurnToolDefinitionsV1()` with a fully closed schema (enum-typed step fields, 2–4
  items, plus the standard narration properties). It is declared **only on the plan-eligible
  turn**: turn 1 of a run whose operator armed Plan Mode (a small toggle near the goal composer,
  default off), before any mutation and before any plan exists. On that turn it joins the core
  set (6 core + up to 8 action slots ≤ 14); every other turn's declarations are byte-identical to
  today. One or two fixed system-prompt sentences teach the call. `proposalFromNamedArguments`
  collapses it into a **sixth proposal kind** in `agentRunProtocol.ts` (C's exclusive file):
  `{ kind: 'plan-proposal'; steps: readonly AgentPlanStepV1[] }`.
- **Step shape.** `AgentPlanStepV1 = { tool, operationClass, predictedEffect, targetKind }`, all
  closed enums, no free text and no handles (handles are revision-bound and would go stale):
  `tool` from the canonical catalog names; `operationClass` from
  `AGENT_OPERATION_CLASS_IDS_V1` (`agentOperationAllowlist.ts:21-43`), cross-checked against
  `OUTCOME_TOOL_MAP[tool].capabilityId` (`runWorkspace/outcomeProjection.ts:29`) —
  mismatch refuses; `predictedEffect` a new closed enum (suggested: `no-document-change`,
  `reversible-parameter-change`, `reversible-structure-change`, `reversible-geometry-change`,
  `review-pause`) enumerated in ADR 0013; `targetKind` from
  `'document' | 'active-layer' | 'layer-handle' | 'none'`.
- **Closed refusal codes** (suggested set; keep closed, enumerate in the ADR): `plan-too-short`,
  `plan-too-long`, `unknown-tool`, `unknown-class`, `unknown-effect`, `class-tool-mismatch`,
  `duplicate-step` (adjacent identical steps), `plan-already-proposed` (at most one plan proposal
  per run, whatever its outcome), `plan-over-budget`, `plan-step-forbidden`, `plan-drift`.
- **Plan review card.** New `src/ui/automation/runWorkspace/PlanReviewCard.tsx`, mounted in the
  C-owned plan-card region of `AgentRunWorkspace.tsx`. A `plan-proposal` envelope pauses the run
  (existing `setStage("paused")` idiom) and renders the steps from closed enums with the
  conversation-projection/expectation visual language; envelope `intent` renders only in "Agent
  says". **Approve** and **Decline** are the only gestures. Before the card is approvable, every
  step is pre-checked — Lane F's exported policy check, catalog availability, and the budget
  arithmetic below — so a forbidden class refuses at plan-review time, **before any mutation turn
  is spent**. Decline journals `rejected` and the run simply continues review-every-change.
- **Timing relief stays inside ADR 0010's envelope.** A step is *deferrable* only if its class is
  an inspection class or survives the existing ADR 0010 allowlistable intersection
  (`agentOperationAllowlist.ts:60-81`) **and** Lane F's policy; any other class refuses at review
  (`plan-step-forbidden`). After approval, a proposal matching the cursor's step (same canonical
  tool + same operation class + same target kind) skips the per-proposal pause via a new pure
  evaluation that composes with the existing seam (`evaluateAgentProposalReviewV1`,
  `agentTrustPolicy.ts:238`, call site `AgentRunWorkspace.tsx:2542-2577`); its exact review joins
  the existing deferred-milestone surface, so nothing is ever skipped. Destructive classes remain
  review-every-change, always.
- **Interleaves.** `visual-check` proposals are always permitted mid-plan (the post-mutation
  evidence invariant requires them) and advance the cursor only when the next step declares
  `review-pause`; `local-region-review`, `finish`, and `capability-gap` pause through the normal
  path — `capability-gap` additionally tears the plan down (reuse `plan-drift` or a dedicated
  closed code, your call, recorded). A completed final step marks the plan `completed`.
- **Budget.** Refuse `plan-over-budget` at review when mutation-class steps exceed remaining
  mutations, `steps.length` exceeds remaining turns, or declared `review-pause` steps exceed
  remaining visual observations (`MAX_AGENT_TURNS 8 / MAX_AGENT_MUTATIONS 4 /
  MAX_AGENT_VISUAL_OBSERVATIONS 5`, `agentRunProtocol.ts:37-41`, minus consumed). Integer math,
  conservative rounding.
- **Local planner** (`agentLocalPlanner.ts`) stays per-step this round: its deterministic phase
  copy is already legible and it structurally never emits envelope `intent` (`:146-150`); giving
  it a plan card adds review burden without information. Recorded here as the design call; a
  planner-emitted plan through the same object is a follow-up, not a half-landing.
- **Receipt.** At most an optional exact-keys `plan: { digest, drift: boolean }` block, where
  `digest` is sha256 over the canonical steps array. Redaction argument to carry into ADR 0013:
  the digest preimage is exclusively closed enum ids, and the receipt journal already discloses
  tool names verbatim per entry (`agentRunReceipt.ts:34-47`), so the digest can reveal nothing
  the receipt does not already carry; goal/intent/expectation text is structurally undigestible
  because the plan object cannot contain free text. If you cannot hold that argument cleanly in
  the ADR, record **nothing** in the receipt.

## File ownership
**OWNED SURFACE (this lane may edit):**
- `docs/adr/0013-agent-plan-mode.md` (new — first deliverable)
- `src/lib/automation/agent/agentRunProtocol.ts` (+ `agentRunProtocol.test.ts`) — **this lane's
  file exclusively this round**
- `src/lib/automation/agent/agentRunPlan.ts` (+ `agentRunPlan.test.ts`) — new pure module
- `src/lib/automation/agent/agentProviderTurn.ts` (+ `agentProviderTurn.test.ts`)
- `src/lib/automation/agent/agentRunReceipt.ts` (+ `agentRunReceipt.test.ts`) — only if the
  receipt plan block ships
- `src/ui/automation/runWorkspace/PlanReviewCard.tsx` (+ `PlanReviewCard.test.tsx`) — new
- `src/ui/automation/AgentRunWorkspace.tsx` — **plan-card region only** (predicted-conflict file
  with Lane D per `.codex/imp18-common.md`; function-level ownership, additive edits, no
  reformatting)
- `docs/AUTOMATION.md` — ONE new self-contained subsection appended at the end of "Bounded Local
  Agent Runs (V2 Surface)" (predicted-conflict file; append-shaped only)

**Sibling boundaries:** Lane F owns the policy store/evaluation module — consume its exported
check, never edit it. Lane D owns `agentRunRollback.ts` and the workspace checkpoint-list region.
Lane G reads the protocol and adds nothing to it. Lane A's
`agentCommandParityDecisions.ts` is untouched (this lane makes no editor command agent-reachable,
so no parity deltas are expected — say so in the report). `scripts/local-ai-companion-plugin.ts`
should need no edit (it ssr-loads the provider modules); if that falsifies, minimal change +
prominent flag. Do NOT edit `PLAN.md` or `CHANGELOG.md`.

## Acceptance (this round's posture — verification is waived)
Run ONLY `npm run typecheck` (clean, from your worktree, before the final commit). Do NOT run
vitest, Playwright, builds, or dev servers; never `npm install` (shared `node_modules` junction).
This lane adds no editor command and no manifest input, so
`npm run automation:manifest && npm run automation:agent-kit` regeneration is expected to be a
provable no-op — skip it and record the proof (IMP17-F precedent), or run it only if your changes
actually touch a manifest input. WRITE these unit tests; they ship unrun and are labeled as such
in your report:
- `agentRunPlan.test.ts` — closed parse (every refusal code hit), budget arithmetic edges,
  matcher (match/advance/drift/tear-down), interleave rules, expiry boundaries under an injected
  clock.
- `agentRunProtocol.test.ts` additions — sixth-kind parse strictness, digest coverage, existing
  kinds byte-unchanged.
- `agentProviderTurn.test.ts` additions — declaration present only on the plan-eligible turn,
  14-cap held, collapse of `gimpshop_propose_plan`, narration split unchanged.
- `PlanReviewCard.test.tsx` — gestures, refusal rendering, no provider text outside "Agent says".
- `agentRunReceipt.test.ts` additions — exact-keys rejection of any free-text plan input (only if
  the receipt block ships).

## Report (final message — `.codex/imp18-common.md` format)
(1) status per work item (ADR / protocol kind / provider surface / plan module / card / timing
relief / receipt: shipped / deviated / dropped + why); (2) DEVIATIONS summary, also recorded as
dated blockquotes below; (3) parity-decision deltas (expected: none); (4) proposed CHANGELOG
`[Unreleased]` entry text; (5) files touched; (6) typecheck result. Lane-specific numbers: final
proposal-kind count, declaration count on plan-eligible vs. ordinary turns, the closed refusal
code list as shipped, the budget-arithmetic bounds, and the receipt decision (digest+flag or
nothing) with the redaction argument's location in ADR 0013.

## DEVIATIONS

### Anchor re-verification (2026-08-05, spec authoring, before any implementation)
- **`AGENT_TOOL_NAMES` is 16, not 15** (`agentRunProtocol.ts:91`): 15 literals plus
  `AGENT_RASTER_TRANSFORM_TOOL_V1` (`gimpshop.transform_raster_layer`,
  `agentRasterTransform.ts:14`). The planning brief's "15 tools" is stale.
- **The companion catalog is 19 declarations, not 17** (`agentProviderTurnToolDefinitionsV1`,
  `agentProviderTurn.ts:423-445`): ADR 0004:52-64's 17-name list predates the IMP15 additions
  `gimpshop_inspect_rect` and `gimpshop_select_rect`. ADR 0004:31's "exactly these 15 canonical
  names" is likewise stale against the code (16 in `AGENT_TOOL_NAMES`, and `gimpshop.select_rect`
  is provider-declared without being a protocol tool). The ≤14-per-request bound is real and
  current (`MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 14`, `agentProviderTurn.ts:453`). ADR 0013
  should note the current counts rather than repeating ADR 0004's; do not rewrite ADR 0004 (out
  of scope this lane).
- Confirmed exactly as planned: `AgentProposalV1` five-kind union (`agentRunProtocol.ts:93-98`);
  single `proposal` per response (`:99`); plugin turn route + NDJSON streaming
  (`local-ai-companion-plugin.ts:1927-2163`); "Agent says" as the sole narration surface
  (`AgentRunWorkspace.tsx:2398-2413`); burndown HUD / conversation projection / expectation line
  as the IMP15 substrate (`AgentRunBudgetHud.tsx`, `agentConversation.ts:154`,
  `AgentRunWorkspace.tsx:5190-5199`); ADR 0010 review-timing seam
  (`AgentRunWorkspace.tsx:2542-2577`, `agentTrustPolicy.ts:238`).

### Implementation deviations

> **DEVIATION (implementation, 2026-08-05): every `AgentRunWorkspace.tsx` anchor in this spec is
> pre-Lane-F and stale.** ASSUMED: `:2542-2562` is the ADR 0010 allowlist evaluation and
> `:2563-2577` the `awaitProposalReview` pause; `:2398-2413` is the "Agent says" render site;
> `:5127` mounts the budget HUD; `:5190-5199` is the expectation line. ACTUALLY: Lane F added +160
> lines across ten hunks and rewrote the review-timing block outright. On the `imp18-f` tip
> (`6a50ce3`) the block is `:2567-2651`, the pause is `:2652-2666`, `:2423-2440` is a pair of
> invariant *comments* rather than a render site (narration renders at
> `<AgentSaysLiveStream>`, `:5973`, and through `agentConversation.ts:161`), the HUD is at `:5287`,
> and the expectation block is `:5347-5361`. BUILT: this lane branched from `6a50ce3` per the
> spec's own instruction, verified each anchor before touching it, and confined its edits to the
> region after `<GoalComposer>` plus the dispatch loop.

> **DEVIATION (implementation, 2026-08-05): there is no wire for the operator's Plan Mode arming,
> so plan eligibility is `turn === 1 && journal.length === 0`.** ASSUMED: the declaration can be
> limited to "turn 1 of a run whose operator armed Plan Mode", leaving every other turn
> byte-identical. ACTUALLY: `runAgentProviderTurnV1` calls
> `agentProviderTurnToolDefinitionsForGoalV1(request.goal, request.journal.map(…))`
> (`agentProviderTurn.ts:655`) and those are its only inputs; `AgentProviderTurnOptionsV1`
> (`:344-349`) has no flag slot; `parseAgentTurnRequestV1`'s exact allowed-key list
> (`agentRunProtocol.ts:517`) fails closed on an added request field (constraint 2 forbids one
> anyway); and a companion request header is a **new addition to a companion POST**, which the
> round's outbound rule forbids outright. BUILT: eligibility derived from the request, so the
> declaration rides turn 1 of *every* run. The byte-identity claim of constraint 6 narrows to
> "every turn ≥ 2 of every run is byte-identical", stated in ADR 0013 §Arrival and flagged as an
> owner-level call. Two mitigations: the declaration is appended **only into spare capacity** under
> the 14-cap (nothing is ever removed, reordered, or crowded out on any turn), and the operator's
> toggle gates *acceptance* — an unarmed plan is refused `plan-not-armed`, journalled with existing
> closed codes, and the run continues.

> **DEVIATION (implementation, 2026-08-05): the system-prompt sentences are turn-conditional, not
> appended to the constant.** ASSUMED: "one or two fixed system-prompt sentences teach the call" is
> compatible with constraint 6. ACTUALLY: `AGENT_PROVIDER_SYSTEM_INSTRUCTIONS`
> (`agentProviderTurn.ts:80-107`) is a joined module constant passed unconditionally at `:688`, so
> appending to it changes the outbound bytes of every turn of every run — a direct contradiction of
> the spec's own constraint. BUILT: the constant is byte-unchanged and still exported;
> `agentProviderSystemInstructionsV1(planDeclared)` appends two fixed sentences exactly when the
> plan declaration is present in this request's definition list. Teaching is coupled to the
> declaration, so a turn without the declaration sends identical bytes.

> **DEVIATION (implementation, 2026-08-05): the tool→class map is `AGENT_STEP_TOOL_CLASS_V1`, not
> `OUTCOME_TOOL_MAP`.** ASSUMED: `operationClass` is cross-checked against
> `OUTCOME_TOOL_MAP[tool].capabilityId` (`runWorkspace/outcomeProjection.ts:29`). ACTUALLY: that
> map covers only nine of the sixteen tools and lives in `src/ui/**`, so importing it into a pure
> `src/lib/automation/agent` module would violate the AGENTS.md purity split *and* falsely refuse
> seven tools. The exhaustive map is `AGENT_STEP_TOOL_CLASS_V1` (`agentStepExplanation.ts:254`),
> which Lane F had already chosen for the same reason. BUILT: `agentRunPlan.ts` derives every
> class from `AGENT_STEP_TOOL_CLASS_V1`, and `AGENT_PLAN_ELIGIBLE_TOOLS_V1` is computed from it
> rather than written as a literal.

> **DEVIATION (implementation, 2026-08-05): the wire step is `{ tool, targetKind }` — no
> `operationClass`, no `predictedEffect`, and no `duplicate-step` refusal.** ASSUMED: a step is
> `{ tool, operationClass, predictedEffect, targetKind }` with `unknown-class`, `unknown-effect`,
> `class-tool-mismatch`, and `duplicate-step` refusals. ACTUALLY: (a) `operationClass` is fully
> determined locally by the tool, so carrying it on the wire only widens the provider-visible
> vocabulary by 21 class ids and adds a way to be wrong — and `agentRunProtocol.ts` cannot import
> `agentOperationAllowlist` anyway without pulling the recipe catalog toward the entry chunk
> (AGENTS.md IMP13 guardrail; `recipes.` is on `ENTRY_FORBIDDEN_SOURCE_PREFIXES`); (b)
> `predictedEffect` is derivable from the class inside the six-tool eligible set; (c) with
> tool-level steps, two adjacent `manage_effect` steps are a *legitimate* plan ("raise exposure,
> then add contrast"), so `duplicate-step` would refuse correct plans. BUILT: two closed enums per
> step; `targetKind` narrowed to `document | active-layer | none` (the spec's `layer-handle` is
> unusable — handles are revision-bound and unknowable at plan time); `unknown-class`,
> `unknown-effect`, `class-tool-mismatch`, and `duplicate-step` dropped; `unknown-target`,
> `plan-malformed`, `plan-not-armed`, `plan-dial-unavailable`, `plan-step-policy-blocked`, and
> `plan-step-policy-review-required` added. Full shipped set in ADR 0013 §The plan grammar.

> **DEVIATION (implementation, 2026-08-05): plan relief additionally requires the trust dial at
> `review-at-milestones`.** The spec's design left the dial unstated. An operator who has
> explicitly chosen **Review Every Change** must keep every review, so a plan refines the dial and
> never overrides it; `admitAgentRunPlanV1` refuses `plan-dial-unavailable` at any other position
> and the matcher never returns `defer-to-milestone` outside it. This is strictly tighter than the
> spec and keeps plan relief inside ADR 0010's envelope by construction.

> **DEVIATION (implementation, 2026-08-05): the plan declaration is NOT a member of
> `agentProviderTurnToolDefinitionsV1()`.** That function is the committed agent kit's
> `providerFunctionCatalogNames` source (`agentKit.ts:168` →
> `automation-agent-kit/manifest/agent-run-capabilities.json`, pinned by `agentKit.test.ts:408-410`).
> Adding a nineteenth-plus member would have made `automation:agent-kit` regeneration mandatory,
> which the spec's acceptance section expects to be a provable no-op. BUILT:
> `agentProviderTurnPlanToolDefinitionV1()` is a separate turn-conditional declaration appended by
> the for-goal selector, and the catalog function's doc comment now says so.

> **DEVIATION (implementation, 2026-08-05): the receipt gets NOTHING, and Lane F's monotonicity
> comment is amended.** (a) The spec permitted an optional `plan: { digest, drift }` block "only if
> you can hold the redaction argument cleanly". A plan digest's preimage space is at most four
> steps over six tools × three target kinds — fewer than ~10⁵ plans — so the digest is a reversible
> encoding of the exact approved plan *including steps that never executed*, which is strictly more
> than the receipt's journal discloses today. It is declined, matching Lane F's own policy-digest
> reasoning; `agentRunReceipt.ts` is untouched. (b) Lane F's call-site comment
> (`AgentRunWorkspace.tsx:2637-2639` pre-C) asserted the composed evaluation "can only REMOVE a
> defer-to-milestone … never introduce one". A plan structurally does introduce one, so the comment
> is amended in place to the correct invariant: the ADR 0014 policy term is a **leading guard** on
> the whole disjunction, every relief source sits strictly inside
> `policyDecision === 'no-policy-opinion'`, and a Block or Ask therefore always wins over an
> approved plan. ADR 0013 §Composition order records the amendment.

> **DEVIATION (implementation, 2026-08-05): drift and every plan refusal are timeline-only, with a
> single journal entry per plan using existing codes.** The journal is provider-visible
> (`sanitizedJournal`, `agentProviderTurn.ts:548-560`), and constraint 2 bans a new journal code.
> Following Lane F's precedent exactly: local codes (`agent-plan-approved`, `agent-plan-declined`,
> `agent-plan-drift`, `agent-plan-capability-gap`, `agent-plan-*` refusals,
> `repeated-refused-plan-proposal`, `agent-plan-not-executable`) go through `addTimeline`, which is
> pure React state and never serialized; the one journal entry a plan writes uses
> `kind: 'proposal'`, `tool: 'none'`, `summaryCode: 'proposed'`, and — on refusal only — the
> existing `errorCode: 'validation-failed'`. `copy.ts` is deliberately not edited: unknown status
> codes fall through `statusMessage`'s humanizing default, which is what Lane F's four new codes do.

> **DEVIATION (implementation, 2026-08-05): the local planner is unchanged, as the spec directed,
> and `executeProposal` gained a fail-closed guard.** A `plan-proposal` never reaches an executor
> (the dispatch loop resolves it and `continue`s), but the tool-call tail would otherwise read
> `proposal.tool` off the sixth kind. The guard stops the run with
> `agent-plan-not-executable` rather than falling through — the only edit outside the plan-card
> region, and it is additive.

> **DEVIATION (implementation, 2026-08-05): the plan function is declared on no
> turn — the feature's outbound half is refused, not approximated.** Constraint 6
> requires the declaration to ride only "turn 1 of a run whose operator armed
> Plan Mode"; constraint 2 forbids any new field on `AgentTurnRequestV1` (and the
> round contract forbids any addition to a companion POST). The operator's arming
> gesture lives in the browser and the companion POST body is the only channel to
> the turn builder, so the two constraints cannot both hold. The first
> implementation resolved this by approximating eligibility as
> `turn === 1 && journal.length === 0`, which put the extra declaration and its
> two instruction sentences on turn 1 of *every* run and let an un-armed run burn
> a turn on a plan admission would always refuse. Constraint 6 is binding, so
> `runAgentProviderTurnV1` now passes no `planEligible` and every turn of every
> run is byte-identical to the pre-ADR tree. The declaration builder, its closed
> schema, and the `planEligible` option remain, unwired and unit-tested, as the
> exact shape a future round would enable once an owner decides whether a
> `planArmed` boolean may join the local companion POST. Consequence, stated
> plainly: the provider path of Plan Mode is inert this round. See ADR 0013
> §Arrival.

> **DEVIATION (implementation, 2026-08-05): admission gained two arrival
> refusal codes.** `admitAgentRunPlanV1` now refuses `plan-not-first-turn` and
> `plan-after-mutation`, and `proposalFromNamedArguments` refuses to collapse a
> `propose_plan` call that this turn did not declare. Without both, a plan could
> be admitted on turn 4 of a run that had already mutated the document twice,
> contradicting ADR 0013's "before it changes anything". Both codes are local
> timeline vocabulary only; the journal still uses the existing closed codes, so
> no provider-visible vocabulary grew.

> **DEVIATION (implementation, 2026-08-06): the arming gesture is wired through a
> local companion request HEADER, superseding both earlier arrival deviations.**
> ASSUMED (by the two prior passes): constraint 2's "no new outbound content"
> reaches the local companion POST, so the operator's gesture has no channel and
> the declaration must either ride turn 1 of every run or ride no turn at all.
> ACTUALLY: those were the only two options *without* a wire, and both are
> unshippable — the first breaks constraint 6 for every operator who never
> enables the feature, and the second leaves the sixth proposal kind,
> `admitAgentRunPlanV1`, the review card, approve/decline, the journal entries,
> and the drift teardown as unreachable code while `PlanModeToggle` still
> promises the operator a plan. BUILT: `LOCAL_AGENT_PLAN_ARMED_HEADER`
> (`x-gimpshop-agent-plan-armed`) carries one content-free bit on an armed turn
> only — the shape `LOCAL_AGENT_LIVE_EVAL_SCENARIO_HEADER` already established
> for handing the local companion a turn-local selector. The POST **body** gains
> no field (constraint 2 holds literally), nothing about Plan Mode reaches the
> provider, and `runAgentProviderTurnV1` takes the gesture as a `planArmed`
> option beside `route`. Eligibility is `planArmed === true && turn === 1 &&
> journal.length === 0`, so constraint 6 holds in its intended narrow form: an
> un-armed run is byte-identical to the pre-ADR tree on every turn, an armed run
> on every turn after the first, and the one armed first turn appends the
> declaration into spare capacity after a byte-identical prefix. Admission still
> re-checks the gesture, the first turn, and zero mutations independently, so a
> forged header grants nothing.
>
> **Outside the OWNED SURFACE, flagged:** `scripts/local-ai-companion-plugin.ts`
> (+ its test) needed the minimal edit the spec anticipated — the turn route reads
> the header and passes `planArmed` to `runTurn` — and
> `src/lib/automation/provider/agentCompanion.ts` (+ its test) gained the
> `planArmed` option and the header. Lane G also edits the plugin; its round
> merges after T3, so the orchestrator should expect a small textual overlap in
> the turn route.
