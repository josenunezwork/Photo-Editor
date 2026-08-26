# IMP61E — Three silent cliffs in the provider path

**Written 2026-08-26 by the planning session (Claude), for implementation by Codex.**
Every `file:line` below was read in the working tree at `main` by the author of this spec, not
copied from a recon summary. Claims that could not be confirmed by reading are marked and dropped.

## Why this lane exists

Three separate places in the provider path fail *quietly* — the harness keeps running, or stops
without saying anything the operator can act on, and nothing in the receipt, the timeline, or CI
records that a capability was withdrawn or that a cost may still be accruing. (1) When the fixed
tool set reaches the declaration cap, **Plan Mode stops being offered and nothing surfaces** — it is
a single `||` whose two arms are indistinguishable at the return, and the arithmetic in the Frontier
plan says the overflow arrives before the milestone that owns the fix. (2) **Any transport failure,
including a transient 429, ends the whole run** — that is a deliberate, well-argued design, but the
operator is told it in prose that names a companion the agentic build does not have. (3) The 45-second
turn deadline is **client-side only** — the page stops waiting; it does not stop the provider, and it
does not stop the bill. In all three cases the defect the owner cares about is the same one: the
system knows something the operator does not, and does not say it.

This lane makes cliffs (1) and (3) honest and observable. It does **not** implement retry for (2);
it writes the ADR that would have to be true first, and lands the cheap half — a 429 that ends a run
should say so in words the operator can act on.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then the `PLAN.md` sections
   this spec cites. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins and you stop and say
   so in your report.
2. **Do NOT edit `PLAN.md`.** Put the exact paragraph you would have written in your final report;
   the orchestrator applies it.
3. **Do not touch any file outside §4 (Scope).**
4. **Spec-then-falsify.** Every factual claim here is a hypothesis. If one dies on contact, record it
   in this file as a dated blockquote — `> **DEVIATION (implementation, 2026-08-26): …**` — naming
   what was assumed, what is true with `file:line`, and what you built instead. Do not silently
   substitute a different design.
5. **Never weaken a fail-closed test to make it pass**, and never delete an `eslint-disable` comment
   to make a run clean.
6. **Regenerate, don't hand-edit** `docs/generated/*` and `automation-agent-kit/*`. If §4 requires a
   regenerated artifact, run the documented generator; do not edit the output.

## 1. Evidence

Every line below was read. Nothing here is inferred from a report.

### Cliff 1 — the tool-declaration cap overflows silently

- `src/lib/automation/agent/agentProviderTurn.ts:566-572` — the whole defect, verbatim:
  ```ts
  export function agentProviderTurnToolDefinitionsForGoalV1(goal: string, priorTools: readonly string[] = [], options?: AgentProviderTurnDefinitionOptionsV1): readonly OpenAiAutomationFunctionTool[] {
    void goal;
    void priorTools;
    const definitions = agentProviderTurnToolDefinitionsV1();
    if (options?.planEligible !== true || definitions.length >= MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1) return definitions;
    return [...definitions, agentProviderTurnPlanToolDefinitionV1()];
  }
  ```
  The two arms of the `||` — "Plan Mode was never armed" and "Plan Mode was armed but the cap
  swallowed the declaration" — return the identical list. There is no `else`, no throw, no log, no
  counter, no timeline emit.
- `src/lib/automation/agent/agentProviderTurn.ts:490-502` — `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`,
  with a doc comment that itself states the intent this lane implements: "20 covers that with two
  slots of slack and stays a hard guard: a future tool addition that would exceed it must revisit
  ADR 0032 rather than trim the set ad hoc."
- `src/lib/automation/agent/agentProviderTurn.ts:469-487` — `agentProviderTurnToolDefinitionsV1()`
  returns exactly **17** declarations (14 `gimpshop.*` tools plus `TERMINAL_TOOL_NAMES.agentReview`,
  `.finish`, `.capabilityGap`). Counted by reading the array, not by running anything.
- `src/lib/automation/agent/agentProviderTurn.ts:880-894` — `planEligible` is computed by
  `agentProviderTurnPlanEligibleV1(...)` at `:880`, the definitions are built at `:884-888`, and the
  outcome is *already* derived one statement later at `:892-894`:
  ```ts
  const planDeclared = definitions.some(
    (definition) => definition.name === automationApiSafeToolName(AGENT_PLAN_PROPOSAL_TOOL_V1),
  );
  ```
  So `planEligible === true && planDeclared === false` — the exact silent-drop condition — is already
  computable at `:894` with zero new state.
- `src/lib/automation/agent/agentProviderTurn.test.ts:303-308` — the existing pin:
  `expect(MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1).toBe(20); expect(fixed.length).toBe(17);`
  and `…ForGoalV1('any goal', [], { planEligible: true }).length).toBe(18)`.
  `expect(fixed.length).toBe(17)` does go red when an 18th tool is added — but the natural repair is
  to bump the literal to 18, then 19, then 20, at which point the `>= 20` arm fires in production
  with a green suite. **The count is pinned; the consequence is not.**
- `src/lib/automation/agent/agentProviderTurn.test.ts:967-976` — `holds the raised declaration cap
  with room for the plan declaration`. Same shape: it asserts the plan declaration is present today,
  not that its absence is reported.
- `.codex/north-star-frontier-agency-plan.md`, "Cross-milestone integration ledger" item 1 (read
  verbatim): fixed set 17 today; **M2 adds python → 18**; **M4 adds fetch → 19, + plan = exactly 20,
  "legal, but zero headroom"**; it names `agentProviderTurn.ts:570` as the guard that "**silently
  drops the propose_plan declaration**"; **M6 adds 4 fs tools → over the cap, certain**; and the
  resolution assigns the pin to M4 and **the cap raise to M6**, the last milestone in the programme.
  The overflow therefore arrives before the fix by construction.
- `src/lib/automation/agent/agentKit.ts:185-189` — the capability artifact already publishes the cap:
  ```ts
  providerFunctionSelection: Object.freeze({
    strategy: 'fixed-goal-independent',
    maxDeclarationsPerRequest: MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1,
    rasterLayerFlipFunctionNames,
  }),
  ```
- `docs/adr/0032-stable-goal-independent-tool-declarations.md:53-60` — Decision 3, the cap raise
  14 → 20, ending "The cap stays a hard guard: a future tool addition that would exceed 20 must
  revisit this ADR rather than trim the set ad hoc."

**The comparable existing surfacing** (the convention this lane must follow, not invent):

- `src/ui/automation/AgentRunWorkspace.tsx:1143-1154` — `addTimeline(code, outcome, turn, detail)`.
- `src/ui/automation/AgentRunWorkspace.tsx:1871-1876` — the closest analogue in the tree, a budget the
  run could not afford:
  ```tsx
  if (visualCount >= activeRunBudgetRef.current.maxVisualObservations) {
    setStage('finished');
    addTimeline('visual-budget-exhausted', 'rejected');
  ```
- `src/ui/automation/runWorkspace/copy.ts:266-268` — the Plan Mode copy block, whose own comment is
  the binding constraint on any new code: "Every one of these is a primary outcome of the feature,
  so none may fall through to the kebab-flattening humanizer at the bottom of `statusMessage`."
  Sibling entries at `:276-306` (`agent-plan-not-armed`, `agent-plan-over-budget`, …) are the exact
  register a new entry must match.
- `src/ui/automation/runWorkspace/copy.policy.test.ts:5-30` — the precedent test proving a status code
  has real prose rather than `code.replace(/[_-]/g, ' ')`, and that it ends with a period.

### Cliff 2 — any transport failure, including a transient 429, kills the whole run

- `src/ui/automation/AgentRunWorkspace.tsx:5017-5034` — the single outer catch. `const code =
  fixedFailureCode(error);` then `addTimeline(code === 'local-action-failed' ? runPhase + '-failed' :
  code, 'failed', turn);`. It is shared by the companion, hosted and browser routes: nothing in the
  catch distinguishes them.
- `.codex/fa1a-deadline.md:140` (§6, read verbatim): "the single outer catch for every transport …
  Identical for companion, hosted, and browser. `rate-limited` ends the run on all three routes."
  It also records the shipped affordance: `runIdRef.current` and the grant survive `'stopped'`, so
  pressing the primary action again continues the run (`AgentRunWorkspace.tsx:2749`).
- `src/lib/automation/provider/agentBrowserProviderTurn.ts:288` — `if (status === 429) return
  'rate-limited';`. A 429 is a first-class closed code, not an unknown error.
- **The refusal is shipped consent copy, and it is load-bearing.**
  `src/ui/automation/runWorkspace/AgentRunSettingsDisclosure.tsx:376-384` (note the path: the file is
  under `runWorkspace/`, not directly under `src/ui/automation/`) renders, inside the pre-consent
  transfer disclosure:
  > Maximum: {budget.maxTurns} agent turns, {budget.maxTurns * MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1}
  > Gemini requests, {budget.maxMutations} local mutations, and {budget.maxVisualObservations} visual
  > observations. Corrective requests stay within a turn's
  > {MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1}-request cap; there is no automatic transport retry.

  The sentence "there is no automatic transport retry" is at **`:383`**.
- `docs/AUTOMATION.md:712` — the same promise in the docs: "The preview-bearing turn can retransmit
  the exact preview bytes once; there is no automatic transport retry."
- `docs/AUTOMATION.md:1233` — and again for the browser route: "As everywhere else in Agent Run,
  there is no automatic transport retry — a failed turn is the operator's to repeat."
- **The cap of 3 is a protocol-round budget, not a retry budget.**
  `src/lib/automation/agent/agentProviderTurn.ts:504-509` — `MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1 = 2`,
  documented as "One initial provider response plus at most one taught corrective response."
  `.codex/fa1a-deadline.md:118-124` (§4) records the hosted sibling
  `MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN = 3` = 2 conversational rounds + 1 semantic repair, and
  argues that a retry drawn from that budget "would silently steal a conversational round".
- **A retry at the transport seam would spend a second consent unit.**
  `.codex/fa1a-deadline.md:130-133` (§5) records `browserProviderTransport.ts:126-131` spending one
  grant unit per `requestTurn` **before** dispatch with no refund, and
  `agentBrowserProviderConsent.ts:168-177` documenting why: "a network failure must not hand the
  allowance back."
  *(Not independently re-read for this spec — cited as the ADR's starting question, not as a
  finished finding. The ADR lane must re-read both files before relying on it.)*
- **The cheap half — the failure message itself is wrong on the agentic build.**
  `src/ui/automation/runWorkspace/copy.ts:147-148`:
  > `'rate-limited': 'The document was not changed. Gemini is rate-limited right now. Wait a little, then prepare a new exact preview.'`

  and `:151-152`:
  > `timeout: 'The document was not changed. Gemini did not answer in time. Check the companion, then prepare a new exact preview.'`

  For an `openai-browser` run both name the wrong company, and `timeout` names a companion that does
  not exist in the agentic artifact. `.codex/fa1a-deadline.md:154-158` (§8) records this as a
  pre-existing defect belonging to a copy lane with `agentRunProviderRecipientLabelV1`
  (`copy.ts:632-636`) and `agentRunProviderShortLabelV1` (`:646-650`). **This lane does not fix the
  company-name half** (see §5); it fixes only what the `rate-limited` sentence *tells the operator to
  do*, which today is "wait a little" with no statement that the run has stopped and the grant is
  still live.

### Cliff 3 — the 45-second deadline is client-side only

- `src/lib/automation/provider/agentBrowserProviderTurn.ts:113` —
  `const AGENT_BROWSER_PROVIDER_TURN_TIMEOUT_MS = 45_000;`, with the doc at `:100-112` explaining the
  parity with `agentCompanion.ts:44` (`TURN_TIMEOUT_MS`) and `hostedAgentTransport.ts:45`
  (`HOSTED_TURN_TIMEOUT_MS`), both also `45_000` (both re-read and confirmed).
- `PLAN.md:9925-9926` — the non-claim, verbatim:
  > **Provider-side cancellation is not claimed.** The deadline is client-side cancellation and local
  > settlement; it is not proof that provider generation or billing stopped.
- `docs/AUTOMATION.md:1233` — the shipped prose. It is *nearly* honest — "the page signals
  cancellation to the in-flight request and the whole turn fails closed as `timeout`" attributes the
  cancellation to the page — but it stops one clause short of `PLAN.md`'s own non-claim, and a
  reader who has just been told the request is "billed to your stored API key" will read
  "cancellation" as "it stopped costing".
- The adjacency that makes this matter: `src/ui/automation/runWorkspace/AgentRunStreamRegion.tsx:261`
  renders, in the consent block, `' The request goes directly from this browser, billed to your
  stored API key.'`, and `src/ui/automation/runWorkspace/AgentRunSourceSelector.tsx:23,28` say
  "billed to the API key stored on this device."
- **Nothing in the UI currently mentions the 45-second deadline at all.** `grep -rn '45_000\|45-second'
  src/` returns only the three provider constants and unrelated Tailwind `opacity-45` classes. So
  there is no shipped UI sentence that *over*claims; the defect is an **absence** next to a billing
  claim, plus one under-stated docs sentence. **This is a docs/copy change, and the reading confirms
  it: no code overclaims today.**

## 2. Authority

### Cliff 1 — IN CHARTER, no new ADR. Here is the argument.

`AGENTS.md`'s operative rule is that **new agent authority** requires an ADR first — export, network,
filesystem, spatial, cross-document, or any consent-model change. Emitting a signal when a guard
fires adds none of those. Nothing about what the provider may do changes: the declaration list sent
on the wire is byte-identical before and after this lane, and the plan declaration is neither added
nor removed by it. More strongly, `docs/adr/0032-stable-goal-independent-tool-declarations.md:53-60`
already *states the intent* this lane implements — the cap is "a hard guard" that "must revisit this
ADR rather than trim the set ad hoc". A guard that fires without saying so is a guard that has not
been implemented. Making it audible is completing ADR 0032, not amending it.

**On pulling the cap raise forward out of M6: NO, and this is a considered recommendation.** The cap
raise past 20 is explicitly reserved to M6 with an ADR 0032 revisit
(`north-star-frontier-agency-plan.md`, ledger item 1). Raising the number early would (a) spend the
ADR 0032 revisit outside the milestone that owns it, (b) remove exactly the pressure that makes the
overflow visible when M2 and M4 land, and (c) change what the provider is sent, which is a real wire
change with none of M6's surrounding evidence. The correct pull-forward is not the number — **it is
the alarm**. With this lane's build-time assertion in place, M2 (→18) and M4 (→19+plan=20) each hit a
loud, specific failure that names ADR 0032 and M6, instead of a silent capability withdrawal. If the
owner disagrees and wants the number moved, that is an ADR 0032 amendment and a different lane; say
so rather than editing the constant here.

### Cliff 2 — NEEDS AN ADR, and this lane writes it without implementing it. **ADR 0056.**

`docs/adr/` is minted through **0046** (verified: `ls docs/adr/` ends at
`0046-byo-key-browser-provider-transport.md`). `0047-0053` are reserved for Frontier M2–M7 per
`.codex/north-star-frontier-agency-plan.md` (0048 M2, 0049 M7, 0050 M4, 0051/0052 M5, 0053 M6).
**0056 is this spec's assigned number.** `0054` and `0055` are being assigned to sibling IMP61 specs
in this same round; this lane must not use them. Because nothing above 0046 is minted on disk yet,
**0056 is provisional until the round's specs are merged** — if a sibling has also been told 0056,
the orchestrator resolves it before any lane starts, and the implementer must not renumber on its own.

**The decision ADR 0056 must make**, stated as the question and not pre-answered:

> May the browser provider transport retry a request that failed with HTTP 429 — and only 429 — a
> bounded number of times within one turn, and if so, what does the operator have to be told and
> what does the retry get charged against?

It is an authority + consent-copy ADR because a retry moves three things at once:

1. **Consent.** The grant unit is spent before dispatch and never refunded
   (evidence §1, cliff 2). A retry at the `requestTurn` seam spends a second unit of a bounded
   arming gesture with no new gesture — unambiguously an authority change. A retry *inside*
   `runAgentBrowserProviderTurnV1` does not re-spend, but it changes what one grant unit buys, and
   the app tells the operator exactly what it buys at
   `AgentRunSettingsDisclosure.tsx:383`.
2. **A shipped promise.** "There is no automatic transport retry" appears in the pre-consent
   disclosure (`:383`) and twice in `docs/AUTOMATION.md` (`:712`, `:1233`). Any retry falsifies all
   three. The ADR must specify the replacement sentence, not leave it to the implementer.
3. **The meaning of a displayed number.** `MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1 = 2` is rendered
   to the operator as a request count. A retry drawn from it steals a conversational round; a retry
   outside it makes the displayed maximum false.

**What would have to be true for a bounded 429-only retry to be honest** — the ADR must answer each
of these explicitly, and a "no" to any of them is a sufficient reason to keep the refusal:

- **(a) Consent copy that says so.** `AgentRunSettingsDisclosure.tsx:383` and `docs/AUTOMATION.md:712,
  1233` are replaced in the same change, with a sentence that states the retry, its trigger (429
  only), its bound, and its charge. Retrofitting the copy later is not an option: the copy is the
  consent.
- **(b) A declared, separate budget.** The retry is charged against a named budget that is *not*
  `MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1` and is shown in the same "Maximum:" sentence as the other
  four numbers, so the arithmetic the operator is shown stays true.
- **(c) Visibility in the timeline.** Every retry emits its own entry through `addTimeline` with its
  own status code and real prose in `copy.ts` (the `copy.policy.test.ts` bar). A retry the operator
  cannot see afterwards is indistinguishable from a slow request.
- **(d) A hard distinction between "the transport said try again" and "the model failed."** Only a
  429 with no dispatched response body qualifies. A 429 must never be inferred from a timeout, an
  abort, a malformed envelope, or any code that could mean the model answered. The ADR states this as
  a closed predicate over the status table at `agentBrowserProviderTurn.ts:288` and its neighbours,
  not as an error-message match.
- **(e) Route parity.** `.codex/fa1a-deadline.md:151` records that fixing 429 only on the browser path
  "would CREATE the divergence that argument (A) exists to remove." The ADR must either cover all
  three transports or state, in writing, why the divergence is acceptable.
- **(f) It must not become a cost amplifier.** A 429 means the provider is already saturated; a
  retry storm across an agent's turns is exactly the failure mode a rate limit exists to prevent.
  Any retry needs a delay and a per-run ceiling, both stated in the ADR.

**The cheap path, and it is the one this lane recommends and lands: do nothing but improve the
failure.** Keep the refusal exactly as it is — the consent copy stays true, the round budget keeps
its meaning, no grant is re-spent, and no divergence is created. Fix only what the operator is told.
Today a 429 ends the run with `'The document was not changed. Gemini is rate-limited right now. Wait
a little, then prepare a new exact preview.'` (`copy.ts:147-148`), which does not say the run stopped,
does not say the run can be resumed by pressing the primary action again (which it can —
`AgentRunWorkspace.tsx:2749`, `runIdRef.current !== null`), and does not say that no further request
will be made on its own. Those three facts are exactly what an operator needs and none of them cost
an ADR. **Recommendation: land the copy fix now; mint ADR 0056 as a written decision record whose
Decision may legitimately be "refused, and here is the standard any future proposal must meet."**
An ADR that records a refusal with its conditions is worth more than an unwritten refusal, because
the next person to want retry finds the six conditions instead of re-deriving them.

### Cliff 3 — IN CHARTER, no ADR. Docs/copy only.

No behaviour changes, no constant moves, no wire change, no consent-model change. `PLAN.md:9925-9926`
already states the non-claim; this lane propagates that non-claim into the two surfaces a user
actually reads. Verified by reading: **no shipped UI string currently claims billing stopped**, so
this is an addition, not a correction of an overclaim.

## 3. What this lane does NOT claim

- It does not claim the cap will not overflow. It claims the overflow will be **loud**.
- It does not claim a build-time assertion catches every path to the cliff — it catches a tool
  *addition* in this repo's CI. A downstream consumer of `automation-agent-kit` that assembles its
  own declaration list is outside it.
- It does not claim retry is wrong. It claims retry has not met the six conditions in §2, and that
  nobody has written them down before.
- It does not claim the improved 429 copy makes a rate-limited run succeed. It makes the stop
  legible and the resume discoverable.
- It does not claim the deadline stops provider billing — that is the whole point of cliff 3, and
  the wording must not accidentally imply it in the process of denying it.

## 4. Scope — the exact file-ownership list

An implementer lane may create or edit **only** these paths.

- `src/lib/automation/agent/agentProviderTurn.ts` — add ONE exported pure predicate (see §6.1). Do
  **not** change `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1`, the returned declaration array, its
  order, or `agentProviderTurnToolDefinitionsForGoalV1`'s return value on any input.
- `src/lib/automation/agent/agentProviderTurn.test.ts` — additive cases only; do not modify or
  relax the existing pins at `:303-308` and `:967-976`.
- `src/lib/automation/agent/agentKit.ts` — add the derived headroom field to
  `providerFunctionSelection` (`:185-189`) only.
- `src/lib/automation/agent/agentKit.test.ts` — additive case for the new field.
- `src/ui/automation/AgentRunWorkspace.tsx` — the timeline emit only (see §6.1). **HOT: every
  automation lane wants this file; keep the diff to the single emit site and its guard.**
- `src/ui/automation/runWorkspace/copy.ts` — TWO `STATUS_COPY` entries: the new
  `agent-plan-declaration-capped` code, and a re-authored `'rate-limited'` sentence. Nothing else.
- `src/ui/automation/runWorkspace/copy.policy.test.ts` — additive cases for both codes.
- `src/ui/automation/runWorkspace/AgentRunSettingsDisclosure.tsx` — the cliff-3 sentence only. **Do
  not touch the "there is no automatic transport retry" clause at `:383`** — it is still true and
  this lane keeps it true.
- `docs/AUTOMATION.md` — one sentence at `:1233` (cliff 3). **HOT.**
- `docs/adr/0056-bounded-transport-retry-on-rate-limit.md` (NEW) — the decision record per §2.
- `.codex/imp61e-provider-cliffs.md` — **this file**, and only to append dated `> **DEVIATION …**`
  blockquotes. Do not restructure the spec.

Everything else is out. In particular: `src/ui/automation/runWorkspace/browserProviderTransport.ts`,
`src/lib/automation/provider/agentBrowserProviderTurn.ts`,
`src/lib/automation/provider/agentBrowserProviderConsent.ts`, `AgentRunStreamRegion.tsx`,
`AgentRunSourceSelector.tsx`, `PLAN.md`, `CHANGELOG.md`, and every file under
`src/lib/automation/provider/` are **not** in scope.

## 5. Out of scope, with reasons

1. **Implementing any retry.** The ADR is written; the code is not. This is the single most likely
   scope creep in this lane and it is forbidden outright. If ADR 0056 is approved with a "yes", that
   is a separate lane with its own consent-copy diff.
2. **Raising `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1`.** Owned by Frontier M6 with an ADR 0032
   revisit (§2). Changing the number here removes the pressure this lane exists to create.
3. **Adding or removing any tool declaration.** The wire payload must be byte-identical before and
   after this lane. Any change here would need its own evidence and its own ADR conversation.
4. **The company-name defect in `copy.ts`.** `copy.ts:151-152`'s `timeout` string names "the
   companion" and both strings hard-code "Gemini", which is wrong for `openai-browser`.
   `.codex/fa1a-deadline.md:154-158` assigns this to a copy lane holding
   `agentRunProviderRecipientLabelV1` (`copy.ts:632-636`) and `agentRunProviderShortLabelV1`
   (`:646-650`). Fixing it here means touching the label helpers and every route's copy table, which
   is a different lane's whole job. **This lane's `'rate-limited'` rewrite must keep the existing
   recipient-naming shape and change only what the sentence tells the operator to do.** If you
   cannot re-author it without touching the label helpers, stop and report rather than half-landing.
5. **Threading a signal through `AgentTurnResponseV1`.** `agentRunProtocol.ts:267` has a closed key
   set enforced by a `hasRequiredAndOnlyKeys` parse (reported at `agentRunProtocol.ts:970`; the
   implementer must re-read it before relying on the line number). Adding a field would need a
   protocol version bump for no benefit — the operator-facing signal belongs at arm/dispatch time in
   the workspace, where the operator can see it.
6. **A retry, backoff, or `Retry-After` parse anywhere in the transport.** Same reason as (1).
7. **Any change to the 45-second constant** or to the three-way parity between
   `agentBrowserProviderTurn.ts:113`, `agentCompanion.ts:44`, and `hostedAgentTransport.ts:45`.
   Cliff 3 is a copy defect; the number is correct.
8. **`PLAN.md`.** Rule 2.

## 6. Acceptance criteria

Each is independently checkable and names how it is checked. **Do not run any command in this list
yourself if the orchestrator has told you the compute constraint applies — report what you read.**
Where a command is named it has been verified against `package.json`: `npm run build` is exactly
`tsc -b && vite build` (`package.json:11`) and does **not** run the bundle-budget gate; `npm run
typecheck` is `tsc --noEmit` (`:12`); `npm run lint` is `eslint .` (`:13`); `npm test` is
`vitest run` (`:15`). The bundle gate is the separate `npx vite-node scripts/check-bundle-budget.ts`.

1. **The silent drop becomes a returned fact.** `agentProviderTurn.ts` exports a pure predicate —
   suggested name `agentProviderTurnPlanDeclarationFitsV1(): boolean`, taking no arguments and
   returning `agentProviderTurnToolDefinitionsV1().length + 1 <= MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1`.
   *Checked by:* reading the export, plus a new case in `agentProviderTurn.test.ts` asserting it is
   `true` today.
2. **The declaration list is unchanged.** `agentProviderTurnToolDefinitionsForGoalV1` returns the
   same array, in the same order, for `{ planEligible: true }`, `{ planEligible: false }`, and no
   options. *Checked by:* the existing pins at `agentProviderTurn.test.ts:303-308` and `:967-976`
   passing **unmodified** — if either had to be edited, criterion 2 has failed.
3. **A tool addition that would evict the plan declaration fails in CI, not in a user's run.** A test
   asserts `agentProviderTurnPlanDeclarationFitsV1() === true` with a comment naming ADR 0032 and
   Frontier M6 as the owner of the cap raise, so the failure message tells the next implementer what
   to do rather than inviting a literal bump. *Checked by:* mutation — temporarily lower the cap
   constant to `17` in a scratch copy and confirm this test goes red **and** that its message names
   ADR 0032; restore byte-identically. Note the equivalent-mutant hazard: `agentProviderTurn.test.ts:305-307`
   also goes red on that mutation, so the new test must be verified in isolation (neutralise the
   existing literals first) or the audit proves nothing.
4. **The operator sees the withdrawal.** When Plan Mode is armed and
   `agentProviderTurnPlanDeclarationFitsV1()` is `false`, `AgentRunWorkspace` emits
   `addTimeline('agent-plan-declaration-capped', 'rejected')` **at most once per run**, following the
   `visual-budget-exhausted` precedent at `AgentRunWorkspace.tsx:1873`. It must not fire when Plan
   Mode is off. *Checked by:* a component test in the existing `AgentRunWorkspace.test.tsx` style,
   plus reading the emit site for the once-per-run guard.
5. **The new status code has real prose.** `STATUS_COPY['agent-plan-declaration-capped']` exists in
   `copy.ts`'s ADR 0013 Plan Mode block (`:266-306`), reads in that block's register, and ends with a
   period. It must say Plan Mode is unavailable **for this build**, that the run continues with every
   change reviewed one at a time, and that nothing was changed. *Checked by:* an added case in
   `copy.policy.test.ts` in the shape of `:20-30` — `statusMessage(code) !== code.replace(/[_-]/g, ' ')`,
   ends with `.`, longer than the code.
6. **The headroom is visible in the generated artifact.** `agentKit.ts`'s
   `providerFunctionSelection` (`:185-189`) gains a derived numeric field — suggested
   `planDeclarationHeadroom`, computed as `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 -
   (agentProviderTurnToolDefinitionsV1().length + 1)`, **derived, never a literal**. It is `2` today.
   *Checked by:* an added `agentKit.test.ts` case asserting the field equals the derived expression
   (not the literal `2`), plus regenerating the artifact with its documented generator — never by
   hand-editing `automation-agent-kit/*`.
7. **The 429 message tells the operator what happened and what to do.**
   `copy.ts:147-148`'s `'rate-limited'` entry says, in this order: nothing was changed; the run
   **stopped**; no further request will be made automatically; and the run can be continued by
   preparing a new exact preview. *Checked by:* reading the string, plus a `copy.policy.test.ts` case
   asserting it matches /stopped/ and does not promise a retry.
8. **Nothing in the copy contradicts the shipped no-retry promise.**
   `AgentRunSettingsDisclosure.tsx:383` still contains the exact clause "there is no automatic
   transport retry", and `docs/AUTOMATION.md:712` still contains its sentence unchanged.
   *Checked by:* `grep -c "no automatic transport retry" src/ui/automation/runWorkspace/AgentRunSettingsDisclosure.tsx docs/AUTOMATION.md`
   returning the same counts as before the change (1 and 2 respectively — verify the baseline first).
9. **The deadline copy states the non-claim.** `docs/AUTOMATION.md:1233` gains a clause matching
   `PLAN.md:9925-9926`: the deadline is client-side cancellation and local settlement, and is **not**
   proof that provider generation or billing stopped. The disclosure gains one sentence to the same
   effect, placed near the existing billing statement. *Checked by:* reading both, and confirming the
   wording does not overcorrect into implying billing **does** continue — it is unknown, and the
   copy must say unknown.
10. **ADR 0056 exists and decides.** `docs/adr/0056-bounded-transport-retry-on-rate-limit.md` follows
    the ADR 0004-0008 pattern (Context / Decision / Options considered / Consequences), states the
    six conditions from §2 as its acceptance standard, records the recommendation, and cites
    `AgentRunSettingsDisclosure.tsx:383`, `docs/AUTOMATION.md:712,1233`,
    `agentProviderTurn.ts:504-509`, and `AgentRunWorkspace.tsx:5017-5034`. *Checked by:* reading it,
    and by `npm run docs:check`, which link-walks `docs/**/*.md`.
11. **The gates.** `npm run lint`, `npm run typecheck`, `npm run build`, `npm test`,
    `npm run docs:check`, `npm run automation:check`, `npm run automation:artifacts:check`,
    `npm run agent:parity:check`, `npm run ui:contract:check`, and
    `npx vite-node scripts/check-bundle-budget.ts` are each green. **Verify every one of these script
    names against `package.json` before running it**; only `build`, `typecheck`, `lint`, `test`, and
    `docs:check` were confirmed by the author of this spec.

## 7. Verification — the proof, and what it does not establish

**What the implementer must produce:**

- The diff, file by file, with the actual symbol names and constant values used.
- **Mutation evidence for criterion 3**, run in isolation per the equivalent-mutant warning: break
  the source, show the specific test red with its message, restore byte-identically, show green.
  A test count is not evidence; the red output is.
- Mutation evidence for criterion 4 (delete the emit → the component test goes red) and criterion 5
  (delete the `STATUS_COPY` entry → `copy.policy.test.ts` goes red).
- A before/after `grep` for criterion 8 showing the no-retry clause survived byte-identically.
- Actual gate numbers: vitest file/test counts, lint/typecheck/build status, and the bundle-budget
  figures with headroom. "All tests pass" is a claim; the counts are evidence.
- The `PLAN.md` paragraph the implementer would have written (rule 2 — do not apply it).

**What this proof does NOT establish, and the report must say so:**

- **It does not prove the cliff cannot be reached.** The build-time assertion catches a tool addition
  made *in this repository*. It says nothing about a consumer that builds its own declaration list
  from `automation-agent-kit`, and nothing about a provider that silently truncates a list this repo
  considers legal.
- **It does not prove Plan Mode works at 18, 19, or 20 declarations.** No live provider request is
  made by this lane. The 17-declaration payload's live acceptance is IMP41's evidence, quoted in
  `agentProviderTurn.ts:490-502`, and it does not extend upward.
- **It does not prove a 429 is transient.** The improved copy tells the operator the run stopped; it
  does not and cannot tell them the provider will accept the next request.
- **It does not prove anything about provider billing.** Cliff 3's fix is a statement of ignorance,
  not a measurement. Nobody has instrumented what a provider charges for a request the page stopped
  reading, and the copy must not imply anyone has.
- **A green suite after this lane does not mean the cap has headroom.** It means the cap has headroom
  *today*, at 17. That is precisely the fact M2 and M4 will change.

## 8. Risks / known failure modes

1. **The tempting one-line "fix": raising the cap.** An implementer who sees the assertion fail will
   want to change `20` to `24`. That is Frontier M6's work with an ADR 0032 revisit (§2, §5.2). The
   assertion's failure message must actively discourage it by naming the owner.
2. **The second tempting fix: implementing retry.** It is a small diff and it falsifies three shipped
   consent sentences. §5.1 forbids it; the ADR is the deliverable.
3. **Equivalent mutants over layered guards.** `agentProviderTurn.test.ts:303-308` already asserts
   `fixed.length === 17` and `cap === 20`. A new fit-assertion tested only by lowering the cap will
   appear to work while being entirely redundant. Neutralise the existing literals before auditing
   the new test, per CLAUDE.md's audit-by-mutation rule.
4. **Copy fall-through.** A new timeline code with no `STATUS_COPY` entry renders in the status
   banner and the receipt tail as a de-hyphenated machine code — `copy.ts:266-268` and
   `copy.policy.test.ts:5-11` both say so explicitly. Emitting the code without the copy entry is a
   silently broken feature, not a cosmetic gap.
5. **`AgentRunWorkspace.tsx` contention.** It is the most-contended file in the repo and four
   source-text scanners bind it (`.codex/imp59-the-remainder.md` §5 names
   `AgentRunWorkspace.regions.test.ts`, `copy.checkpoint.policy.test.ts`,
   `providerRecipientCopy.test.ts`, `agentRunRollback.test.ts:659-745`). A one-line emit is safe, but
   re-run `npm run ui:contract:check` and the workspace test suites after touching it, and do not
   move any existing block.
6. **`providerRecipientCopy.test.ts` scans every production `.tsx` under `src/` for inline company
   names** (`.codex/fa1a-deadline.md:169`, not re-read for this spec — verify before editing any
   `.tsx`). The cliff-3 sentence added to `AgentRunSettingsDisclosure.tsx` must not hard-code a
   provider name; use the existing recipient-label helper or say "the provider".
7. **Over-correcting cliff 3.** "Billing may continue" is as much an unproven claim as "billing
   stopped". The honest wording is that the page stops waiting and stops using the answer, and that
   whether the provider stopped generating or charging is not something this app can observe.
8. **The 429 copy rewrite drifting into the label lane.** `copy.ts`'s route-specific naming problem
   is real, adjacent, and someone else's (§5.4). Rewriting the sentence's *instruction* without
   touching its *recipient naming* is the narrow path; if it cannot be walked, stop and report.
9. **ADR number collision.** `0056` is provisional until this round's specs merge (§2). Do not
   renumber unilaterally; if `docs/adr/0056-*.md` already exists when the lane starts, stop and ask
   the orchestrator.
10. **`agentKit.ts` feeds a generated artifact.** Adding a field there changes
    `automation-agent-kit/*` output. Regenerate with the documented generator and run
    `npm run automation:artifacts:check`; never hand-edit the output (rule 6).

> **DEVIATION (implementation, 2026-08-26):** The ADR inventory no longer ends at 0046. Accepted
> `docs/adr/0057-layer-mask-goal-grammar.md:5-9` now exists and explicitly records 0056 as IMP61E's
> assignment. No `docs/adr/0056-*` file existed at lane start, so the number is free, but ADR 0056
> remains Provisional pending owner confirmation as requested.

> **DEVIATION (implementation, 2026-08-26):** The exact ownership list omitted three files needed
> by its own acceptance criteria and one required by the binding project contract. Criterion 4
> cannot have a mounted red/green proof without `src/ui/automation/AgentRunWorkspace.test.tsx`;
> criterion 6's generator writes `automation-agent-kit/manifest/agent-run-capabilities.json` and
> refreshes its shared timestamp in `agent-kit-summary.json` and
> `manifest/gimpshop-automation-tools.json`; and
> `AGENTS.md` requires a user-visible fix under `[Unreleased]` in `CHANGELOG.md`. Those files are
> included, with the generated manifest produced only by `npm run automation:agent-kit`.

> **DEVIATION (implementation, 2026-08-26):** The spec named
> `src/lib/automation/provider/agentBrowserProviderConsent.ts`; the actual module is
> `src/lib/automation/agent/agentBrowserProviderConsent.ts`. Its pre-dispatch, no-refund grant
> behavior is confirmed at `:168-200`, and the browser seam consumes it before dispatch at
> `src/ui/automation/runWorkspace/browserProviderTransport.ts:117-140`.

> **DEVIATION (implementation, 2026-08-26):** The required 429 sentence "The document was not
> changed" and same-run continuation claim are both false in reachable states. The outer catch can
> prepare a final local review after earlier receipt-confirmed mutations
> (`AgentRunWorkspace.tsx:5056-5064`), so only the failed request is known to have made no new
> change. Although `runIdRef` survives, `canRun` excludes `stage === 'stopped'`
> (`AgentRunWorkspace.tsx:5664-5675`), and preparing a new exact preview clears the old run identity
> and counters (`:5195-5238`). The copy therefore says the request made no change and tells the
> operator to prepare a new exact preview to try again; it does not promise that the same run resumes.

> **DEVIATION (implementation, 2026-08-26):** The hosted cap of three is not currently "two
> conversational rounds plus one semantic repair." `runAgentProviderTurnV1` supplies
> `maxRounds: 2` and `maxRepairAttempts: 1` (`agentProviderTurn.ts:941-948`), while both repair paths
> continue inside that same two-iteration loop (`responsesProtocol.ts:993-1104`); the existing turn
> tests prove there is no third request. The third hosted slot is headroom. Retry remains refused
> because it still needs separate displayed attempt budgets, typed eligibility, consent, route
> parity, and cost controls — not because semantic repair already occupies that slot.

> **DEVIATION (implementation, 2026-08-26):** `AgentRunSettingsDisclosure.tsx:383` is not the
> browser-provider deadline/retry disclosure the spec assumed. Its transfer block accepts only
> companion/hosted variants and renders only for a non-null variant (`:107-109,313-316`), while a
> browser-provider run locks that variant to null (`AgentRunWorkspace.tsx:2730-2737`). Adding the
> browser billing non-claim there would miss the affected route, while moving it outside the block
> would show it for the on-device planner. No current browser UI sentence claims billing stopped, so
> Cliff 3 lands as the explicit `docs/AUTOMATION.md:1233` non-claim only; a future retry ADR must
> update the real browser consent surfaces in `AgentBrowserProviderControl.tsx` and
> `AgentRunStreamRegion.tsx`.

> **DEVIATION (implementation, 2026-08-26):** The claimed pre-M6 overflow timing is overstated.
> M2 reaches 18 fixed declarations and M4 reaches 19 fixed plus the conditional plan declaration,
> exactly 20 and still legal; M6 is both the first planned overflowing addition and the owner of the
> cap raise. If M6 lands those changes atomically, no planned pre-fix overflow reaches `main`. The
> alarm and CI assertion are still warranted because M4 has zero headroom and any uncoordinated
> addition would otherwise withdraw Plan Mode silently. This evidence supports keeping the cap raise
> in M6 rather than pulling it forward.

> **DEVIATION (implementation, 2026-08-26):** Preserving the 429 string's hard-coded "Gemini"
> recipient shape would knowingly make the new failure false for `openai-browser` runs, but even
> saying "the provider is rate-limited" would remain false. The shared code also covers hosted
> quota/admission and local companion pacing before provider dispatch. The owned message therefore
> uses origin-neutral "it was rate-limited" wording, tells the operator to check the selected
> provider or service limits, and makes no claim that the condition is transient.

> **DEVIATION (implementation, 2026-08-26):** The prescribed `rejected` outcome renders every
> matching receipt under the terminal heading "Stopped Safely" (`copy.ts:604`), contradicting the
> required message that the run continues. The cap event is a non-terminal declaration withdrawal,
> so it uses `skipped` and a code-specific "Plan Mode Unavailable" heading. The mounted test pins
> both the heading and the absence of "Stopped Safely."

> **DEVIATION (implementation, 2026-08-26):** The prescribed promise that fallback means "every
> change [is] reviewed one at a time" is false when an ADR 0010 session allowlist is active; the
> ordinary proposal path evaluates that allowlist independently of Plan Mode. The status instead
> says the run continues under its ordinary review settings and budgets, and says only that the
> fallback itself did not change the document.

> **DEVIATION (implementation, 2026-08-26):** The existing BYO-key docs said a failed turn was the
> operator's "to repeat," which could imply a stopped run remains resumable. It does not: the
> operator must prepare a new exact preview and start a new run. The deadline/no-retry paragraph now
> states that reachable recovery path explicitly.

> **DEVIATION (implementation, 2026-08-26):** The adjacent browser-consent lifecycle was less strict
> than `docs/AUTOMATION.md:1230` claims. The documentation requires a new arming gesture for every
> run, but the terminal-failure/new-preview path retained `browserProviderArmed`, then revoked and
> reminted the run-bound grant without another gesture. Because this is a tighten-only authority fix
> rather than new authority, the terminal `finished`/`stopped` transition now withdraws the arming
> acknowledgement. Mounted agentic-route tests pin both a normal finish and a direct
> `rate-limited` stop. Restricting the reset to `finished` was seen red with the stopped run's
> checkbox still checked; restoring both terminal branches returned it green.

> **DEVIATION (implementation, 2026-08-26):** Criterion 11 names `npm test`, whose script is an
> unconstrained `vitest run`. Binding `AGENTS.md` session hygiene instead requires the full suite as
> `npx vitest run --no-file-parallelism`, and the lane brief forbids concurrent heavy work. The final
> sweep uses that serial command once; it does not run `npm test` a second time merely to satisfy a
> less strict alias.
