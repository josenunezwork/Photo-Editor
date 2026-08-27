# AX8 — Run cost disclosure, and the authority to say a number at all

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

An operator who has pasted their own OpenAI or Gemini key into the `agentic` artifact is spending
their own money every time they tick the arming box. The question they are actually asking at that
moment is not "will this work" — it is **"is delegating this cheaper than doing it myself?"** The app
answers a different question. The arming card says the run will take "up to 8 turns"
(`AgentBrowserProviderControl.tsx:169-173`), which is a unit of the harness's own protocol and not a
unit of anything the operator is billed in.

**This lane is an authority fight, not a feature.** The absence of a figure is not an oversight; it
is a written position enforced by two fail-closed guard tests
(`agentRunBurndown.test.ts:496-516`, `AgentRunCompareDialog.test.tsx:345-351`) and a paragraph of
rationale committed alongside them. The north-star schedule pre-assigns ADR **0059** to this lane on
the assumption that shipping a figure means inverting those two guards. **The evidence in §1 says
that assumption is wrong, and that the honest answer is cheaper than the assumed one.** The bulk of
what the brief calls option (a) — request-count disclosure with no currency — is *already shipped*
in three surfaces. What is missing is one specific thing in one specific place: the BYO-key arming
card, at the moment of the decision, says less than the companion path already says.

The second half of the lane is smaller and sharper. A run that dies on turn 1 because the pasted key
has a typo currently tells the operator: *"The document was not changed. Gemini is temporarily
unavailable. Wait a moment, then prepare a new exact preview."* (`copy.ts:145-146`). Every clause of
that sentence is wrong for an OpenAI BYO-key run with a bad key — wrong company, wrong cause, and
advice that will never work. A setup error is reading as an agent failure, verbatim, in shipped copy.

---

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md`; then `docs/agents/spec-authoring.md`; then
   `.codex/north-star-agent-experience.md` §2, §3, §7; then `docs/adr/0025-cost-budgets-are-not-authority-budgets.md`
   and `docs/adr/0046-byo-key-browser-provider-transport.md` in full. Where this spec and `AGENTS.md`
   disagree, `AGENTS.md` wins and you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Put the
   paragraph you would have written into your final report.
3. **Do not touch any file outside §4 File ownership.** In particular: `AgentRunWorkspace.tsx` is
   **not** in scope and must not be edited. AX8 is a Round-1 lane running beside AX5/AX6/AX7; none of
   them owns the workspace, and §3.3 of the north star makes the workspace + its three regions +
   `AgentRunWorkspace.regions.test.ts` a single contention unit. §3 below is designed so that no
   workspace edit is needed. If you conclude one is unavoidable, **stop and report** rather than
   taking it.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. If a claim dies on contact, record it here as
   a dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line`
   and what you built instead. Do not silently substitute your own design.
5. **Never weaken a fail-closed test to make it pass.** This lane's entire premise is that the two
   cost guards are correct. `AGENTS.md:349-351` names this class of test as "the safety contract".
   You are permitted to **extend** a guard to cover a new surface. You are not permitted to relax
   one, to narrow its regex, or to add an exemption for a file you just wrote.
6. **Never delete an `eslint-disable` comment** (`AGENTS.md:307-311`). None of the files in §4
   currently carries one; if you find one, it stays with its justification intact.
7. **No new provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20` at
   `agentProviderTurn.ts:502`; the fixed set is 17 plus one conditional Plan declaration = 18;
   headroom is 2 and Frontier M6 owns the raise. Nothing in this lane needs a tool. If you think it
   does, **stop and escalate** — do not spend a slot.
8. **No network authority.** See §2.3. A live "test this key" request is egress with the operator's
   credential outside any run grant. `AGENTS.md:352-354` makes network authority ADR-first, and
   ADR 0059 is assigned to *cost disclosure*, not to network. Do not smuggle one under the other.

---

## 1. Evidence

### 1.1 The two guard tests, quoted

**Guard A — the burndown projection.** `src/lib/automation/agent/agentRunBurndown.test.ts:496-516`:

```ts
  it('carries no cost, price, token, or quota figure anywhere in the projection', () => {
    const burndown = projectAgentRunBurndown(
      liveView({ elapsedMs: 65_000, lastLatencyMs: 900, requestCount: 2, totalLatencyMs: 1_800, turnsUsed: 2 }),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    const serialized = JSON.stringify(burndown);
    expect(serialized).not.toMatch(/price|token|quota|usd|\$/i);
    // IMP30 lane R0-P3: "cost" now appears, but only ever as ADR 0025's budget
    // *kind* — a classification of an axis, never a figure. No key names a cost
    // and no numeric value is attached to the word.
    for (const match of serialized.match(/"[^"]*cost[^"]*"/giu) ?? []) {
      expect(match).toBe('"cost"');
    }
    expect(serialized).not.toMatch(/cost"\s*:\s*-?\d/iu);
  });
```

Read the rationale comment precisely. It does **not** say "never show a number to the operator". It
says the *serialized burndown projection* may carry the word `cost` only as an axis **classification**
and never with a numeric value attached. Its subject is one data structure, not the UI.

**Guard B — the compare dialog.** `src/ui/automation/AgentRunCompareDialog.test.tsx:345-351`:

```ts
  it('shows no currency figures, and says plainly that timings are not costs', () => {
    renderDialog(comparisonOf(entry({ id: 'run-left' }), entry({ id: 'run-right', turns: 5 })));
    expect(document.body.textContent).not.toMatch(/[$€£]|billing/i);
    expect(document.body.textContent).toContain('never a cost or a price');
  });
```

Note the second assertion. This test is **half positive**: it requires the dialog to *say* that its
numbers are not prices. The source it pins is `agentRunComparison.ts:231` and `:236`:

```ts
  'elapsed-ms': Object.freeze({ label: 'Elapsed time', meaning:
    'Wall-clock duration measured on this device. … It is a duration, never a cost or a price.' }),
  'provider-request-count': Object.freeze({ label: 'Provider requests', meaning:
    'Settled provider requests. … It is a request count, never a cost or a price.' }),
```

The guard therefore does not forbid disclosure. It forbids **unlabelled** disclosure. That is a much
narrower position than "no figure ever", and the difference is the whole lane.

### 1.2 ADR 0025 does not say what the north star says it says

`.codex/north-star-agent-experience.md:§3.5` attributes to ADR 0025 the phrase **"budget kind, never
a figure"**. That phrase does not appear in `docs/adr/0025-cost-budgets-are-not-authority-budgets.md`.
`grep -in "never a figure" docs/adr/0025-*.md` returns nothing. What the ADR actually decides:

> - **Cost budgets** are provider-capacity settings: turns, visual observations, planning rounds,
>   output tokens, and dispatch interval. They may be tuned to verified provider capacity without a
>   new authority ADR.
> - **Authority budgets** are document-control settings: mutations, the `confirmed` requirement,
>   `allowUi` gates, and the command allowlist.
>
> The review question for every budget change is: **does raising it increase what the agent can
> change without review?**

ADR 0025 is a **classification** decision about budget axes. It explicitly names *output tokens* as a
legitimate cost budget. It says nothing about display, currency, or estimation. The "never a figure"
gloss comes from the `IMP30 lane R0-P3` comment at `agentRunBurndown.test.ts:509-511`, which is a
comment about one serialization, not an ADR.

> This is the single most important thing to verify before writing code. If ADR 0025 really did
> forbid figures, option (b) below would be the only honest reading of the brief. It does not.

### 1.3 Request-count disclosure is already shipped — in three places

The brief's premise is that "there is NO dollar, token, or quota figure anywhere." Falsified for
counts, in production source:

| surface | site | what it already shows |
| --- | --- | --- |
| Run receipt tail (during and after the run) | `runWorkspace/RunReceiptTail.tsx:140-147` | `Provider requests {telemetry.provider.requestCount} · last … ms · max … ms` |
| Run history detail | `AgentRunHistoryPanel.tsx:800-808` | `LedgerFact label="Provider requests" value={…provider.requestCount}` |
| Compare dialog | `agentRunComparison.ts:234-237` + the dialog | a `provider-request-count` axis with its own "never a cost or a price" gloss |

And the count itself is already harness-measured, bounded, and validated:
`agentRunTelemetry.ts:52` declares `readonly requestCount: number`, `:182-183` clamps it against
`MAX_REQUEST_COUNT`, `:263-277` re-validates it on hydration, and `agentRunBurndown.ts:343,360`
projects it. **`requestCount` is already inside the string Guard A serializes, and Guard A passes** —
because "requestCount" is not "price", "token", "quota", "usd", or "$".

### 1.4 A pre-run projection is already shipped too — for the wrong path

`src/ui/automation/runWorkspace/AgentRunSettingsDisclosure.tsx:376-383`, inside the
"Google Gemini Transfer Details" block:

```tsx
                    dispatch. Maximum:{' '}
                    {budget.maxTurns} agent turns,{' '}
                    {budget.maxTurns * MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1} Gemini requests,{' '}
                    {budget.maxMutations} local mutations, and{' '}
                    {budget.maxVisualObservations}{' '}
                    visual observations. Corrective requests stay within a turn’s
                    {MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1}-request cap; there
                    is no automatic transport retry.
```

That is, verbatim, the "what this run will do" summary the brief calls option (c) — turns, requests,
mutations, observations — **already written, already shipped, already passing every gate.** It is
gated at `:313` on `providerVariant !== null && !spatialGoal`, where `providerVariant` is
`'companion' | 'hosted' | null`, computed at `AgentRunWorkspace.tsx:5680-5686`:

```ts
  const activeProviderVariant: 'companion' | 'hosted' | null =
    activeRunSource === 'local-planner'
      ? null
      : runIdRef.current !== null || controllerRef.current
        ? runProviderTransportKindRef.current
        : providerTransportKind ?? (localAiCompanionEnabled ? 'companion' : null);
```

**Unverified hypothesis (static reading only):** in the `agentic` artifact with a BYO-key source
selected and no companion enabled, `providerTransportKind` is `null` and `localAiCompanionEnabled` is
false, so `activeProviderVariant` is `null` and the block does not render — meaning the BYO-key
operator, the only operator spending their own money, is the one operator who never sees the request
projection. **The lane must confirm this at runtime** (build the agentic artifact, select
`openai-browser`, look) before building on it. Even where the block *does* render, its copy is
titled "Google Gemini Transfer Details" and says "Gemini requests", which is the wrong recipient for
an OpenAI run — the exact defect class `providerRecipientCopy.test.ts:11-23` was written to prevent.

> **DEVIATION (implementation, 2026-08-27):** two corrections and one confirmation. (1) The cited
> computation no longer lives at `AgentRunWorkspace.tsx:5680-5686` — IMP61D E4 extracted it verbatim
> into the pure `deriveAgentRunWorkspaceStateV1` at
> `src/ui/automation/runWorkspace/runDerivedState.ts:120-126`. (2) The hypothesis was **CONFIRMED at
> runtime**: the agentic artifact was built at `8314ae9e`, served on port 4296, a synthetic key
> stored, and `openai-browser` selected — the arming card rendered ("Send this run to OpenAI … for
> up to 20 turns"), no "Google Gemini Transfer Details" summary existed anywhere in the DOM, and the
> `providerVariant === null` branch of `AgentRunSettingsDisclosure.tsx` affirmatively rendered the
> "Local planner is deterministic and on-device. It makes no network request…" note — which is
> *stronger* than the hypothesis: the BYO-key operator is not merely denied the request projection,
> they are shown a no-network claim that is false for their run. That settings-disclosure defect is
> out of this lane's ownership (§5.5) and is reported as a follow-up for the Round-2 workspace lane.

### 1.5 What the arming card says instead

`src/ui/automation/runWorkspace/AgentBrowserProviderControl.tsx:156-175` — the whole of the consent
sentence at the moment of spend:

```tsx
            <span className="min-w-0">
              Send this run to {PROVIDER_LABELS[effectiveSource]} using my stored
              key, for up to {maxTurns} turns. Each turn sends the displayed goal
              and bounded observations; every edit still needs my review here.
            </span>
```

One number: `maxTurns`. Not requests, not images, not the per-turn request ceiling, and no statement
that a turn may cost more than one billable request. The grant meters the same single axis:
`agentBrowserProviderConsent.ts:42`

```ts
const DESCRIPTOR_KEYS = ['version', 'grantDigest', 'runId', 'documentId', 'provider', 'maxTurns'] as const;
```

and its remaining-budget readout at `:214` is a turn count:
`export function agentBrowserProviderGrantRemainingV1(grant: object | null | undefined): number`.

The HUD meters the same three protocol axes and nothing else —
`agentRunBurndown.ts:148-154` gives them the labels `Turn` / `Edits` / `Observations`, rendered by
`runWorkspace/AgentRunBudgetHud.tsx:78-92`. `AgentRunBudgetHud.tsx:192-195` states, in a committed
comment, that request count is deliberately *not* in the HUD because "the journal view is already
where request count, last, and max latency belong."

### 1.6 Turns ≠ requests, and the app knows it

- `agentProviderTurn.ts:522`: `export const MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1 = 2;` — "One
  initial provider response plus at most one taught corrective response."
- `hostedAgentTurnLimits.ts:30`: `MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN = 3` — the transport's
  outer ceiling, enforced for the browser route at `agentBrowserProviderTurn.ts:456-459`.
- `docs/AUTOMATION.md:712` already publishes the arithmetic: "Each UI turn has at most two provider
  requests: one proposal and one same-turn format repair, for a hard maximum of 40 provider requests
  across a full 20-turn run. Each request permits at most 4,096 output tokens."

So the doc already states a **token figure** (4,096 output tokens per request) and a **request
ceiling** (40). The consent surface the operator actually reads states neither.

### 1.7 Why an *estimate* would be dishonest here

Three independently sufficient reasons, each from source:

1. **The app cannot observe whether a request was billed.** `docs/AUTOMATION.md:1233` (BYO-key
   section): "That is client-side cancellation and local settlement only: **the app cannot tell
   whether provider generation or billing stopped.**" ADR 0056 restates it: "The deadline stops the
   page's wait and settles the local turn; it is not evidence that provider generation or billing
   stopped." A cancelled turn may be fully billed and will be counted as `requestCount` — or not
   counted at all, depending on where the abort landed.
2. **Input tokens are unbounded by anything the app measures.** The request carries the goal, an
   editor observation, up to 24 sanitized receipts, and up to four labeled image parts at 1024 px and
   1 MiB each (`AgentRunSettingsDisclosure.tsx:330-336`, `docs/AUTOMATION.md:712`). Image token cost
   is vendor- and model-specific and is not derivable client-side.
3. **The model is not fixed.** `AGENT_BROWSER_PROVIDER_MODELS_V1` selects per provider, and a shipped
   price table would be a table of numbers that go stale silently and without a red gate. There is no
   mechanism in this repo for expiring a stale constant, and `AiTreatmentWorkspace.tsx:480`
   ("Actual token and billing usage are unavailable.") is the standing, correct disclaimer that a
   price table would make false.

### 1.8 The key-health defect, quoted

A wrong key produces HTTP 401. `agentBrowserProviderTurn.ts:286-291`:

```ts
function failureCodeForStatus(status: number): AgentBrowserProviderTurnFailureCode {
  if (status === 408 || status === 504) return 'timeout';
  if (status === 429) return 'rate-limited';
  if (status === 401 || status === 403 || status === 404 || status >= 500) return 'provider-unavailable';
  return 'provider-request-failed';
}
```

401 collapses onto `provider-unavailable`, the same code as a 500, a 404, and an offline `fetch`
(`:302-303`). ADR 0046 §3 requires that collapse: "Failures collapse onto the **existing closed
hosted taxonomy — no code is added to it.**" The comment at `:282-285` says to keep the browser and
hosted tables identical.

What the operator then reads, `src/ui/automation/runWorkspace/copy.ts:145-146`:

```ts
  'provider-unavailable':
    'The document was not changed. Gemini is temporarily unavailable. Wait a moment, then prepare a new exact preview.',
```

For `openai-browser` with a mistyped key this names the wrong company, asserts a transient cause that
is permanent, and prescribes waiting, which cannot help. There is **no** unit or e2e coverage of a
401 on this path: `grep -n "401" tests/e2e/agent-run.agentic.browser.spec.ts` returns nothing, and the
suite's only `route.fulfill` is `status: 200` at `:310-315`.

The seam that fixes it already exists and does not touch the workspace. `copy.ts:527-533`:

```ts
export function statusMessage(
  code: string,
  options: Readonly<{ runSource?: AgentRunSourceV1 }> = {},
): string {
  const localCopy = LOCAL_PLANNER_STATUS_COPY[code];
  if (options.runSource === 'local-planner' && localCopy) return localCopy;
  if (STATUS_COPY[code]) return STATUS_COPY[code];
```

`LOCAL_PLANNER_STATUS_COPY` (`:502`) is the shipped precedent for a **source-scoped sibling table**,
and both live renderers already pass the source: `AgentRunStatusPanel.tsx:223`
(`statusMessage(statusCode, { runSource })`) and `RunReceiptTail.tsx:180`.

### 1.9 The traps this lane sits next to

- **`AgentRunWorkspace.regions.test.ts` scans every production `.tsx` under `runWorkspace/`.**
  `:20-29` walks `REGION_ROOT = join(AUTOMATION_ROOT, 'runWorkspace')` recursively;
  `:43-66` declares `REGION_MEMBERSHIP` over **18** literal JSX markers (5 intake / 3 stream /
  8 decision / 1 receipt / 1 history); `:82-103` asserts
  `expect(containing, …).toEqual(expectedOwners)` — an **exact** owner list. `AgentBrowserProviderControl.tsx`
  is inside that scanned root. A comment in it that merely quotes `<GoalComposer` or
  `<AgentRunSourceSelector` turns the suite red. *(The north star says 19 markers; the verified count
  is 18. Recount before relying on either number.)*

  > **DEVIATION (implementation, 2026-08-27):** superseded by AX2 before this lane started. The
  > monolithic matrix is gone: membership now lives per-region in
  > `runWorkspace/<Region>.membership.test.ts` files over the shared walker in
  > `src/test/agentRunRegionMembership.ts`, whose universe is `.ts` **and** `.tsx` (admitting
  > extracted hooks) and which **blanks comments before scanning** (`blankComments`,
  > `agentRunRegionMembership.ts:60-77`) — so a marker quoted in a comment no longer reddens the
  > suite; only code, string literals included, owns a mount. This lane's edits to
  > `AgentBrowserProviderControl.tsx` add no marker string in code and the five membership suites
  > stay green untouched.
- **`runWorkspace/providerRecipientCopy.test.ts:63-85`** scans all production `.tsx` under `src/ui/`
  for five inline-company-name patterns and requires `agentRunProviderRecipientLabelV1(` to appear in
  production source. Its header (`:11-23`) records the exact bug: "an `openai-browser` run asked the
  operator to approve sending their preview to *Google Gemini* while the bytes went to
  `api.openai.com`." Note that `AgentBrowserProviderControl.tsx:30-34` keeps its **own**
  `PROVIDER_LABELS` map, duplicating that shared label. New copy in this file must route through the
  shared label, not the local map.
- **`copy.policy.test.ts:20-30`** pins that a status code with no `STATUS_COPY` entry falls through
  to `code.replace(/[_-]/g, ' ')`, and requires real prose ending in a period. Any new code added to
  a sibling table must be tested the same way.
- **Bundle.** `scripts/check-bundle-budget.ts:186-197`:
  `BOOT_GZIP_BUDGET_BYTES = 522 * KB`, `PRECACHED_JS_GZIP_BUDGET_BYTES = 1118 * KB`,
  `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB`, `NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 220 * KB`.
  Measured at IMP61C: agent on-demand 280.40/300 (**19.6 kB gzip for the entire AX program**),
  install-precache 1117.30/1118 (**0.34 kB**), boot 521.09/522 (0.92 kB). Everything AX8 adds lands in
  `agent-lazy/` via `vite.config.ts:372`. **Raising a fence is the named anti-pattern; keeping bytes
  off the graph is the fix.**

---

## 2. Authority

### 2.1 The recommended design needs no ADR — and that is the finding

Per §3, AX8 ships **option (c)**: a pre-run "what this run will do" statement in counts the harness
already computes, with no currency, no price table, and no estimate. Against the three tests that
decide whether something is authority movement in this tree:

- **Does it increase what the agent can change without review?** No. It renders local constants and
  local telemetry. It grants nothing, spends nothing, and mints no grant. ADR 0025's own review
  question returns "no".
- **Does it move bytes to a new recipient, or add a network path?** No. Nothing new leaves the
  browser. Nothing is added to the closed failure taxonomy ADR 0046 §3 freezes.
- **Does it weaken a fail-closed test?** No — §3.4 **extends** Guard B's `/[$€£]|billing/i` pin to the
  new surface, so the arming card becomes *harder* to regress than it is today.

**Therefore ADR 0059 is not minted by this lane.** State that plainly in the report: the north-star
§4 table pre-assigned 0059 to AX8 on the assumption that disclosure required inverting two guards,
and the evidence in §1.1-§1.3 says it does not. **0059 stays free and unclaimed** for a future lane
if an owner later decides they want option (b). An unspent ADR number is a better outcome than a
spent one: it is one less authority movement in a program the north star (§10.3) already flags as
carrying too many.

### 2.2 If the owner overrides and demands option (b), here is the ADR it needs

Do **not** build this without an explicit owner instruction naming ADR 0059. If instructed, ADR 0059
(`docs/adr/0059-run-cost-disclosure.md`, IMP61-era template: `## Status` / Context / Decision /
Alternatives considered / Consequences / Verification boundary / Rollback / References; there is no
`Proposed` status in this tree) must decide, in this order:

1. That a displayed money figure is an **estimate**, harness-computed from request counts and a
   shipped per-model price table, and that it is labelled as an estimate at every site it appears.
2. Its **stated error bound**, and that the bound is displayed with the figure — including the three
   unmeasurables in §1.7 (unobservable billing on cancellation, unbounded image input tokens,
   model drift).
3. That the estimate is **never a budget axis**: it may not gate, throttle, or terminate a run, and
   it may not enter `AgentRunBudgetV1`, whose three-key wire shape ADR 0025 freezes.
4. That it **amends ADR 0025** by adding a display rule to a classification decision, without
   reclassifying any axis.
5. That it **names the two guard tests it inverts** — `agentRunBurndown.test.ts:496-516` and
   `AgentRunCompareDialog.test.tsx:345-351` — and that each assertion is **converted to the new
   behaviour, never deleted**. A converted Guard B still forbids a currency glyph in any surface that
   has not opted in; it does not become "currency allowed".
6. How the price table **expires**: what makes it go red when it is stale, given that this repo has
   no mechanism for that today.
7. That `AiTreatmentWorkspace.tsx:480`, `AutomationJobsDialog.tsx:2115-2120`, and
   `docs/AUTOMATION.md:967` — every one of which currently promises that billing is unavailable —
   change in the same commit or are proven still true.

Seven decisions is what option (b) actually costs. That is the argument against it, stated as a list.

### 2.3 The key-health half: local preflight is in charter; a live probe is not

A **local** preflight — "artifact is agentic / a key is stored for this source / the source is
selected / the run is armed", all facts the intake region already holds — performs no egress, mints
no grant, and adds no code to any taxonomy. In charter, no ADR.

A **live** "test this key" request is different, and the difference is the whole of ADR 0046 §4: "A
stored key only makes a source *selectable*. Each run needs its own arming gesture, which mints a
one-use, process-local grant bound to that run, document, and provider." A probe request is egress
with the operator's credential that is bound to **no run and no grant** — a third gesture the ADR
does not contemplate. `AGENTS.md:352-354` makes network authority ADR-first. **AX8 does not build
it.** If the owner wants it, it is an ADR 0046 amendment, not ADR 0059, and it must decide: what the
probe sends, that it spends quota, which grant (if any) it consumes, and how its result is expressed
without adding a failure code that ADR 0046 §3 forbids.

The retrospective framing in §3.3 gets most of the benefit with none of that: it does not need a new
network call because the run's *own first turn* is already the probe.

---

## 3. The decision

**Recommendation: option (c), scoped to the BYO-key arming card, plus the first-turn setup framing.**
Everything below is *suggested* where marked; the file-ownership list in §4 is not.

Option (a) is rejected because §1.3 shows it is substantially already shipped — building it again is
the "re-spec shipped work" failure the north star §2 calls the single most likely way to waste a lane.
Option (b) is rejected on §1.7 and §2.2: the app cannot observe billing, a wrong number is worse than
no number, and the price is seven ADR decisions plus a stale-constant hazard with no gate behind it.
Option (c) is what remains, and §1.4 shows the app already believes in it — it just shows it to the
wrong operator.

### 3.1 A pure projection module (*suggested*)

New: `src/lib/automation/agent/agentRunSpendDisclosure.ts`. One exported pure function, no React, no
I/O, no new constants of its own — every number derived from modules that already own it:

```ts
export interface AgentRunSpendDisclosureV1 {
  readonly maxTurns: number;
  /** `maxTurns * MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1` — the billable-request ceiling. */
  readonly maxProviderRequests: number;
  readonly maxProviderRequestsPerTurn: number;
  readonly maxVisualObservations: number;
  /** Local mutations. Authority, not capacity — labelled as such (ADR 0025). */
  readonly maxMutations: number;
}
export function projectAgentRunSpendDisclosureV1(budget: AgentRunBudgetV1): AgentRunSpendDisclosureV1;
```

`maxProviderRequests` must be computed from `MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1`
(`agentProviderTurn.ts:522`), never from a literal `2`, so a change to the protocol cannot leave the
consent copy quietly false. This mirrors what `AgentRunSettingsDisclosure.tsx:378` already does.

**Deliberately NOT in this shape:** no currency, no token count, no `estimate` field, no price table,
no `cost` key of any kind. If you find yourself wanting one, that is option (b) and §2.2 applies.

> **DEVIATION (implementation, 2026-08-27):** the shipped shape carries `maxTurns`,
> `maxProviderRequestsPerTurn`, and `maxProviderRequests` only — `maxVisualObservations` and
> `maxMutations` were dropped, and the function takes `Readonly<Pick<AgentRunBudgetV1, 'maxTurns'>>`
> rather than the full budget. Reason: the arming-card sentence (§3.2) uses only the three request
> numbers, and the control's mount at `AgentRunIntakeRegion.tsx:345-353` passes `maxTurns` alone —
> threading the full `AgentRunBudgetV1` would require a new prop through a region file this lane
> does not own. `Pick` keeps the call site at the existing prop with zero region edits.

**Byte budget:** the module plus its call site must add **≤ 0.5 kB gzip** to `agent-lazy/`. Measure
with `npx vite-node scripts/check-bundle-budget.ts` after `npm run build` and report the exact
before/after `agent-lazy` figure against 300 kB. If it does not fit, inline the derivation into
`AgentBrowserProviderControl.tsx` and drop the module — do not raise the fence, and do not reserve a
new `*-lazy/` root (that is AX3's job and it is already done).

### 3.2 The arming card states what the run will do (*suggested wording*)

In `AgentBrowserProviderControl.tsx`, beneath the existing arming label at `:156-175`, add a
non-interactive summary keyed off the same `effectiveSource` guard. Suggested copy:

> This run can send at most **{maxProviderRequests}** requests to {recipient} — up to
> **{maxTurns}** turns, and up to **{maxProviderRequestsPerTurn}** requests per turn when a reply has
> to be corrected. Each request can carry the goal, a bounded observation, and up to four images.
> These are request counts, never a cost or a price: GIMPshop Web cannot see your provider bill.

Three constraints on the exact wording, which is otherwise the implementer's:

1. **`{recipient}` must come from `agentRunProviderRecipientLabelV1(effectiveSource)`**, not from the
   file-local `PROVIDER_LABELS` map at `:30-34`. `providerRecipientCopy.test.ts:81-84` requires that
   symbol to appear in production source, and §1.9 explains the bug it exists for.
2. **The phrase "never a cost or a price" must appear literally**, matching
   `agentRunComparison.ts:231,236`. One vocabulary for one claim across the app.
3. **No `$`, `€`, `£`, or the word "billing"** — see §3.4, which pins that mechanically.

Add a `data-testid` (suggested: `agent-browser-provider-spend`) so both the unit test and the agentic
e2e can bind to it without matching prose.

### 3.3 The first-turn setup framing (*suggested*)

In `copy.ts`, add a **source-scoped sibling table** next to `LOCAL_PLANNER_STATUS_COPY` (`:502`),
selected inside `statusMessage` (`:527-533`) when `options.runSource` is a BYO-key source. This
requires **no edit to `AgentRunWorkspace.tsx`**: `AgentRunStatusPanel.tsx:223` and
`RunReceiptTail.tsx:180` already pass `{ runSource }`.

Entries needed, at minimum, for `provider-unavailable` and `provider-request-failed`. Suggested:

> **provider-unavailable (BYO-key):** Nothing was changed and nothing more will be sent. The request
> to {recipient} was refused or did not arrive. The most common cause is the stored key — check that
> it is the right key for {recipient} and that it is still active, then Forget it, paste it again,
> and arm a new run.

Constraints: it must not name Gemini for an OpenAI run; it must not say "temporarily"; it must not
tell the operator to wait; it must not claim the key *is* wrong (a 500 and an offline browser reach
the same code, and §1.8 shows the app genuinely cannot tell them apart) — it says "the most common
cause", which is honest. A standalone sentence ends with a period (`copy.policy.test.ts:26-28`).

Also add the purely local preflight to the arming card: when the operator has armed a run but no key
is stored for the selected source, say so *before* they start, rather than after a failed turn. All
inputs are already props (`storedSources`, `effectiveSource`, `armed`).

> **DEVIATION (implementation, 2026-08-27):** the "armed but no key stored" preflight was **not
> built, because the state is structurally unreachable**. The source picker offers a BYO-key source
> only while a key is stored for it (`agent-run.agentic.browser.spec.ts:389-425` pins that no BYO
> source is offered keyless), and forgetting the key withdraws both the source and the entire arming
> control (`agent-run.agentic.browser.spec.ts` 'forgets a stored key…' asserts
> `agent-browser-provider-arm` count 0 after Forget) — `effectiveSource` collapses to `null`, which
> unmounts the block the preflight would live in. The armed-vs-not gap is already covered: an
> un-armed BYO run is refused visibly with `#agent-run-prepare-reason` naming the stored key
> (same spec, 'treats a stored key as storage…'). Dead code for an unreachable state was not added.
> Separately, `timeout` was added to the BYO-key sibling table beyond the specced minimum two codes:
> it is the third code `failureCodeForStatus` can produce whose shipped sentence gives
> companion-specific advice ("Check the companion") that is wrong on a BYO-key run. The remaining
> wrong-company codes on the BYO path (`invalid-response`, `invalid-plan`, `stale-response`,
> `provider-turn-requested`, and the `STREAM_STAGE_COPY` stream lines, which all name Gemini
> inline) are the same defect class but are **not** setup errors; they are reported as a follow-up
> rather than silently widening this lane's copy surface.

**Deliberately NOT done:** no new entry in `AGENT_COMPANION_FAILURE_CODES`
(`agentCompanion.ts:69-80`), no change to `failureCodeForStatus`
(`agentBrowserProviderTurn.ts:286-291`), and no attempt to distinguish 401 from 500 on the wire. ADR
0046 §3 freezes that taxonomy; this is presentation keyed on a locally known source, which is exactly
what `LOCAL_PLANNER_STATUS_COPY` already is.

### 3.4 Extend Guard B rather than invert it

Add to the new `AgentBrowserProviderControl.test.tsx` the same shape as
`AgentRunCompareDialog.test.tsx:345-351`:

```ts
expect(document.body.textContent).not.toMatch(/[$€£]|billing/i);
expect(document.body.textContent).toContain('never a cost or a price');
```

This is the lane's central claim made mechanical: AX8 does not need to weaken a cost guard, so it
strengthens one instead. **Say so explicitly in the report** — it is the answer to the question the
lane was opened to fight about.

### 3.5 Documentation

Update `docs/AUTOMATION.md`'s BYO-key section (`:1230-1237`) with one bullet stating the request
ceiling the arming card now shows, and preserving the existing "the app cannot tell whether provider
generation or billing stopped" sentence at `:1233` verbatim. Add a `CHANGELOG.md` `[Unreleased]`
entry — this is user-visible copy.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these paths. Everything else in the repository —
including `PLAN.md`, `src/ui/automation/AgentRunWorkspace.tsx`, all three region modules,
`AgentRunWorkspace.regions.test.ts`, `agentRunBurndown.ts` and its test, `AgentRunCompareDialog.tsx`
and its test, `agentRunComparison.ts`, `agentBrowserProviderConsent.ts`,
`agentBrowserProviderTurn.ts`, `agentCompanion.ts`, `providerKeyStore.ts`,
`AgentRunSettingsDisclosure.tsx`, `scripts/check-bundle-budget.ts`, and every ADR — is **out of
bounds**. If you believe one must change, stop and say so in the report.

- `src/lib/automation/agent/agentRunSpendDisclosure.ts` *(new)*
- `src/lib/automation/agent/agentRunSpendDisclosure.test.ts` *(new)*
- `src/ui/automation/runWorkspace/AgentBrowserProviderControl.tsx`
- `src/ui/automation/runWorkspace/AgentBrowserProviderControl.test.tsx` *(new)*
- `src/ui/automation/runWorkspace/copy.ts`
- `src/ui/automation/runWorkspace/copy.byoKey.policy.test.ts` *(new)*
- `tests/e2e/agent-run.agentic.browser.spec.ts`
- `docs/AUTOMATION.md`
- `CHANGELOG.md`
- `.codex/ax8-cost-disclosure.md` *(deviation blockquotes only)*

## 5. Out of scope — with reasons

1. **Any currency figure, price table, or token estimate.** §1.7: billing is unobservable on
   cancellation, image input tokens are not derivable client-side, and a shipped price table goes
   stale with no red gate. A wrong number is worse than no number, and §2.2 prices the alternative at
   seven ADR decisions.
2. **Minting ADR 0059.** §2.1. The number stays free. Claiming it for a change that moves no
   authority would make the ADR record less useful, not more.
3. **A live "test this key" network probe.** §2.3 — egress bound to no run and no grant, outside
   ADR 0046 §4's two gestures. ADR-first, and the required ADR is a 0046 amendment, not 0059.
4. **Any change to `failureCodeForStatus` or the companion failure taxonomy.** ADR 0046 §3: "no code
   is added to it." Distinguishing 401 from 500 on the wire is a taxonomy change with hosted-parity
   consequences (`agentBrowserProviderTurn.ts:282-285` requires the two tables stay identical).
5. **`AgentRunSettingsDisclosure.tsx` and the `activeProviderVariant` computation.** Making the
   Transfer Details block render for BYO-key sources is the obviously tempting fix for §1.4, and it
   requires editing `AgentRunWorkspace.tsx:5680-5686`. That is the Round-1 contention rule (§3.3 of
   the north star) and it is lane rule 3. Report it as a follow-up.
6. **The HUD.** `AgentRunBudgetHud.tsx:192-195` carries a written rationale for excluding request
   count: the live view is recomputed only when the workspace's telemetry memo re-runs, so an
   in-flight figure would be stale. Adding it back would be arguing with a committed decision.
7. **The grant's `maxTurns` axis.** `agentBrowserProviderConsent.ts:42` freezes `DESCRIPTOR_KEYS` as
   a wire shape. Adding a request axis to the grant changes what consent *buys*, which is authority
   movement; disclosure is not.
8. **`AiTreatmentWorkspace.tsx:480` / `AutomationJobsDialog.tsx:2115-2120` / `docs/AUTOMATION.md:967`.**
   All three currently say billing and token usage are unavailable. They remain true under option (c)
   and must not be touched; they would all need rewriting under option (b), which is §2.2's point.
9. **Any new provider tool declaration.** Lane rule 7. Headroom is 2 and Frontier M6 owns the raise.
10. **`npm run test:e2e:agent-run:live`.** It is billed. Never run it and never prescribe it.

## 6. Acceptance criteria

Each is independently checkable, and each names how.

1. `agentRunSpendDisclosure.ts` exists, exports one pure function, and derives `maxProviderRequests`
   from `MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1` rather than a literal.
   *Check:* `grep -n "MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1" src/lib/automation/agent/agentRunSpendDisclosure.ts`
   returns a hit and `grep -nE "\* *2\b|= 2\b" src/lib/automation/agent/agentRunSpendDisclosure.ts`
   returns none.
2. The module names no money. *Check:*
   `grep -niE "price|usd|dollar|\\$|cost|billing|estimate" src/lib/automation/agent/agentRunSpendDisclosure.ts`
   returns nothing.
3. The arming card renders the request ceiling. *Check:*
   `grep -n "agent-browser-provider-spend" src/ui/automation/runWorkspace/AgentBrowserProviderControl.tsx`
   returns one hit, and the new unit test asserts the rendered text contains the computed
   `maxProviderRequests` for a known budget.
4. The new copy routes the recipient through the shared label. *Check:*
   `grep -n "agentRunProviderRecipientLabelV1" src/ui/automation/runWorkspace/AgentBrowserProviderControl.tsx`
   returns a hit; the file-local `PROVIDER_LABELS` map is not used in the new sentence.
5. Guard B is **extended, not inverted**. *Check:* `AgentRunCompareDialog.test.tsx` is byte-identical
   to `HEAD` (`git diff --stat HEAD -- src/ui/automation/AgentRunCompareDialog.test.tsx` is empty),
   `agentRunBurndown.test.ts` likewise, and `AgentBrowserProviderControl.test.tsx` contains both
   `not.toMatch(/[$€£]|billing/i)` and `toContain('never a cost or a price')`.
6. A BYO-key `provider-unavailable` no longer says "Gemini" or "Wait a moment". *Check:*
   `statusMessage('provider-unavailable', { runSource: 'openai-browser' })` matches neither
   `/Gemini/` nor `/Wait a moment/`, asserted in `copy.byoKey.policy.test.ts`; and
   `statusMessage('provider-unavailable', { runSource: 'gemini' })` is **unchanged**, byte-for-byte,
   from `STATUS_COPY['provider-unavailable']`.
7. Every new status entry has real prose, not the humanizer fallback. *Check:* the new test mirrors
   `copy.policy.test.ts:20-30` — `message !== code.replace(/[_-]/g, ' ')` and `message.endsWith('.')`.
8. An agentic e2e proves the 401 path end to end. *Check:* `tests/e2e/agent-run.agentic.browser.spec.ts`
   has a test that `route.fulfill`s `status: 401` on the provider origin and asserts the rendered
   status text carries the setup framing. `npm run test:e2e:agent-run:agentic` is green.
9. `AgentRunWorkspace.tsx` and the three region modules are untouched. *Check:*
   `git diff --name-only HEAD` lists nothing under `src/ui/automation/AgentRunWorkspace.tsx` or
   `src/ui/automation/runWorkspace/AgentRun*Region.tsx`.
10. `agent-lazy/` grew by ≤ 0.5 kB gzip and remains under 300 kB. *Check:*
    `npm run build && npx vite-node scripts/check-bundle-budget.ts` — report the exact figure. No
    constant in `scripts/check-bundle-budget.ts` changed.
11. The full battery is green: `npm run lint` (0 errors, ≤ 33 warnings — the count must not grow) ·
    `npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism` (baseline 871 files
    / ~11,158 tests / 1 skip; report the delta) · `npx vite-node scripts/check-bundle-budget.ts` ·
    `npm run docs:check` · `npm run automation:check` · `npm run automation:artifacts:check` ·
    `npm run agent:parity:check` · `npm run ui:contract:check` · `npm run test:e2e:agent-run` ·
    `npm run test:e2e:agent-run:agentic`.
12. No ADR file was created or edited. *Check:* `git diff --name-only HEAD -- docs/adr/` is empty.

## 7. Verification

**Produce the mutation script and run it.** A new assertion that has never been red is not trusted
here. For each: make the exact edit, run the named command, record the quoted failing assertion, then
**restore byte-identically** and confirm green before the next mutation. Report the sha256 of each
touched file before and after the mutation cycle.

- **M1 — the request ceiling becomes a literal.** In `agentRunSpendDisclosure.ts`, replace
  `MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1` with `3`.
  **Expected red:** the unit test in `agentRunSpendDisclosure.test.ts` asserting
  `maxProviderRequests === budget.maxTurns * MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1`.
  *(If your test restates `2` on the expected side, this mutation will not go red and the test is
  wrong — derive the expectation from the imported constant, exactly as
  `agentRunBurndown.test.ts:598-612` rebuilds its expectation from the budget modules.)*
- **M2 — the summary disappears.** Delete the `data-testid="agent-browser-provider-spend"` block from
  `AgentBrowserProviderControl.tsx`.
  **Expected red:** the unit assertion that the rendered card contains the computed request ceiling.
- **M3 — a currency glyph is introduced.** Prepend `$` to the number in that same block.
  **Expected red:** `expect(document.body.textContent).not.toMatch(/[$€£]|billing/i)` in
  `AgentBrowserProviderControl.test.tsx`. This is the proof that AX8 tightened the cost guard rather
  than relaxing it, and it is the single most important mutation in this list.
- **M4 — the shared recipient label is bypassed.** Swap
  `agentRunProviderRecipientLabelV1(effectiveSource)` for the file-local `PROVIDER_LABELS[effectiveSource]`.
  **Expected red:** your new assertion that an `openai-browser` card names OpenAI and never Gemini.
  **If nothing goes red, say so and do not paper over it** — it means the two maps happen to agree
  today and criterion 4 is proven by reading, not by test. That is a reportable gap, not a reason to
  invent coverage outside §4.
- **M5 — the BYO-key branch is removed from `statusMessage`.** Delete the source-scoped lookup so
  `provider-unavailable` falls back to `STATUS_COPY`.
  **Expected red:** the `copy.byoKey.policy.test.ts` assertion that the BYO-key message matches
  neither `/Gemini/` nor `/Wait a moment/`, **and** the agentic e2e 401 test.
- **M6 — the branch leaks into the companion path.** Make the new table win for *every* `runSource`.
  **Expected red:** the assertion that `statusMessage('provider-unavailable', { runSource: 'gemini' })`
  still equals `STATUS_COPY['provider-unavailable']` byte-for-byte. This is what stops a BYO-key fix
  from silently rewriting the companion operator's copy.
- **M7 — the 401 route returns 200.** In the new agentic e2e test only, change `status: 401` to
  `status: 200` with the canned body.
  **Expected red:** the setup-framing assertion. This proves the e2e is bound to the failure it
  claims to test rather than to whatever text happens to be on screen.

**What this proof does NOT establish — state each as a non-claim in the report:**

- It does not tell the operator what the run will cost. It tells them the maximum number of requests
  that can be sent. No claim is made, anywhere, about money.
- A request ceiling is an **upper bound on count**, not a predictor of spend. A single request with
  four 1024 px images costs far more than a text-only one, and nothing here measures that.
- It does not prove any operator now decides differently. There is no telemetry and no usability
  study in this repo, and none is in scope.
- It does not prove the key is the cause of any particular failure. §1.8: 401, 403, 404, 5xx, and an
  offline `fetch` all reach `provider-unavailable`, and the app cannot distinguish them. The new copy
  says "the most common cause" for exactly that reason.
- It does not prove that a *correct* key now produces a working run — the new e2e drives a mocked
  origin under `page.route`. No live provider was contacted.
- Guard A (`agentRunBurndown.test.ts:496-516`) is untouched and unretested by this lane beyond the
  existing suite. Nothing here says anything about the burndown projection's shape.
- The Transfer Details gap in §1.4 is a **static reading**. If the lane did not confirm it by
  building the agentic artifact and looking, say that the hypothesis is unconfirmed.
- `npm run test:e2e:agent-run:agentic` green says nothing about the `agent`, `shipped`, or `live`
  configs; they are separate configs and `live` is billed and must not be run.

## 8. Risks / known failure modes

1. **The lane reads its own brief as an instruction to ship a dollar figure.** The brief names option
   (b) and pre-assigns an ADR; the evidence says do less. Building (b) anyway is the single worst
   outcome available here, because it ships a wrong number *and* inverts two safety-contract tests.
   §2.1 is the finding; report it before writing code.
2. **Scope creep into `AgentRunWorkspace.tsx`.** §5.5 — making the existing Transfer Details block
   render for BYO-key sources is a better fix in the abstract and is forbidden here for a
   round-scheduling reason, not a technical one. It is a Round-2 workspace lane's work.
3. **The regions test goes red from a comment.** §1.9. `AgentBrowserProviderControl.tsx` is inside
   the scanned root and the owner list is exact. Do not quote any of the 18 markers, in code or in
   prose, in any file under `src/ui/automation/runWorkspace/`.
4. **The recipient-label scanner.** §1.9. The file keeps its own `PROVIDER_LABELS` map; reusing it in
   a *transfer* sentence re-creates the exact bug `providerRecipientCopy.test.ts` was written for.
5. **The BYO-key status branch leaks into the companion path.** `LOCAL_PLANNER_STATUS_COPY` wins only
   when `runSource === 'local-planner'` (`copy.ts:531`); a `runSource !== 'gemini'` inversion would
   catch `null`/undefined and rewrite copy for runs it knows nothing about. M6 exists for this.
6. **`statusMessage`'s humanizer fallback hides a typo.** `copy.ts:556` returns
   `code.replace(/[_-]/g, ' ')` for any unknown key, so a misspelled entry renders as a machine code
   instead of throwing. `copy.policy.test.ts:20-30` is the shape that catches it; copy it.
7. **Bundle.** 19.6 kB gzip is the runway for the *whole* AX program and install-precache has 0.34 kB.
   Measure, report the number, and inline the module if it does not fit. Never raise a fence.
8. **Snapshot churn.** North star §7.5 names `agentProviderTurn` snapshots, receipt parity, and the
   `AgentRunWorkspace` suites as where test churn concentrates. This lane should touch none of them;
   if one moves, that is a signal you edited outside §4, not a signal to regenerate.
9. **The e2e suite is a built-artifact suite.** `agent-run.agentic.browser.spec.ts:15-24`: it serves
   `dist-agentic/` through `vite preview`, so `/src/**` does not exist and its helpers are
   deliberately local copies. Do not import from `tests/e2e/helpers.ts`, and rebuild the agentic
   artifact before running it.

## 9. Report

Return, in this order:

1. **The authority finding, first and plainly:** whether ADR 0059 was minted, and if not, the
   evidence that it was not needed — including the ADR 0025 misquote in §1.2 and the three shipped
   request-count surfaces in §1.3. State explicitly that `0059` remains free and unclaimed.
2. The diff summary per file, and confirmation that `git diff --name-only HEAD` lists nothing outside
   §4.
3. The seven mutation results, each with the quoted failing assertion text — or, for M4, the explicit
   statement that nothing went red and why.
4. The exact bundle figures: `agent-lazy` before and after against 300 kB, plus install-precache and
   boot, and the statement that no budget constant changed.
5. The vitest delta against the 871-file / ~11,158-test / 1-skip baseline, and the lint warning count
   against the 33 ceiling.
6. Whether the §1.4 hypothesis (Transfer Details does not render for BYO-key sources) was confirmed
   at runtime or remains a static reading.
7. Every deviation you recorded as a blockquote in this file, restated.
8. Every non-claim from §7 restated in your own words — in particular that nothing shipped here tells
   any operator what a run costs.
9. The exact `PLAN.md` paragraph the orchestrator should apply, using the
   `## Agent-experience AX8 — Run cost disclosure (2026-08-27) <emoji>` heading form. Do not write it
   into `PLAN.md` yourself.
10. Any follow-up you deliberately did not do — at minimum §5.5 (the Transfer Details gap) and §2.3
    (the live key probe), each with the reason and the lane or ADR that would own it.
