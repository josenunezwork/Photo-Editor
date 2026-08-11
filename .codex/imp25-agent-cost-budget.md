# IMP25 — Cost budgets are not authority budgets

## Read first

Before writing any code, read these in order. They are binding:

1. `AGENTS.md` — stack, architecture, directory layout, guardrails.
2. `CLAUDE.md` — working agreement.
3. `PLAN.md` — milestone/improvement-phase status.
4. `docs/adr/0020-agent-mutation-economics.md` — why `MAX_AGENT_MUTATIONS` was deliberately NOT raised.
5. `docs/adr/0022-plan-scoped-budgets.md` — how budgets were raised inside operator-approved plans only.

ADR 0020 and ADR 0022 are the authority context for this entire task. Do not contradict them.
This spec extends them along a new axis; it does not overturn them.

## The thesis

The Agent Run budget currently mixes two different kinds of number in one frozen object:

    // src/lib/automation/agent/agentRunProtocol.ts
    export const AGENT_RUN_DEFAULT_BUDGET_V1 = Object.freeze({
      maxTurns: 8,            // cost
      maxMutations: 4,        // authority
      maxVisualObservations: 5, // cost
    });

`maxTurns` and `maxVisualObservations` are **cost** budgets: they bound how much the run spends
at the provider. They do not widen how much the agent may change in the user's document.

`maxMutations` is an **authority** budget: it is exactly the "provider-directed editing possible in
one reviewed segment" that ADR 0020 refused to widen.

Because all three live together, they were tuned together and conservatively. The operator has
provider capacity (4,000 RPM on both platforms) and is explicitly not spend-limited, so the cost
budgets are now the binding constraint on capability while buying no safety.

**This task raises the cost budgets, leaves the authority budget exactly where ADR 0020 put it, and
makes the distinction structural so the two cannot be tuned together by accident again.**

---

## 1. New ADR (write this FIRST, before touching code)

Create `docs/adr/0025-cost-budgets-are-not-authority-budgets.md`.

Match the house style of the existing ADRs in `docs/adr/` — same section headings
(`# ADR 0025: …`, `## Status`, `## Context`, `## Decision`, `## Consequences`), same tone, same
habit of citing measured constants with `file.ts:line` and telling the reader to re-verify on the
lane tip.

It must state:

- **Status**: Accepted. An amendment to ADR 0020 and ADR 0022 along a new axis.
- **Context**: the measured constants as they exist at the start of this work —
  `MAX_AGENT_TURNS = 16`, `MAX_AGENT_MUTATIONS = 8`, `MAX_AGENT_VISUAL_OBSERVATIONS = 9`
  (`agentRunProtocol.ts:47-52`), live grant `8 / 4 / 5` (`agentRunProtocol.ts:64-68`),
  `AGENT_RUN_DISPATCH_MIN_INTERVAL_MS = 1_050` (`agentRunBudget.ts:10`), and the Gemini planning
  routes at `providerDefaults.ts:37`. Note that the live grant sits at roughly half the protocol
  ceiling, and that the dispatch interval permits ~57 requests/minute against a 4,000 RPM account
  limit.
- **Decision**: classify every operational limit as either *cost* or *authority*.
  - Cost: turns, visual observations, provider planning rounds, provider output tokens, dispatch
    interval. These may be tuned to operator capacity without an ADR amendment.
  - Authority: mutations, confirmation gates (`confirmed`), UI gates (`allowUi`), the operation
    allowlist. These remain ADR-governed and are unchanged by this ADR.
  - The test: *does raising this number increase what the agent can change in the user's document
    without review?* If yes it is authority. If it only increases what the run spends looking and
    thinking, it is cost.
- **Consequences**: a run may now iterate and observe far more, which is the precondition for a
  per-target repair loop; the blast radius per reviewed segment is unchanged; ADR 0020's refusal
  stands untouched; receipts still record the exact granted budget so history stays auditable.
- Explicitly note that `AgentRunBudgetV1` keeps its exact three-key wire shape, and why (see §4).

---

## 2. `src/lib/automation/agent/agentRunProtocol.ts`

**Raise the wire ceilings:**

- `MAX_AGENT_TURNS`: `16` → `32`
- `MAX_AGENT_VISUAL_OBSERVATIONS`: `9` → `24`
- `MAX_AGENT_MUTATIONS`: **leave at `8`. Do not touch.**

**Raise the default live grant** in `AGENT_RUN_DEFAULT_BUDGET_V1`:

- `maxTurns`: `8` → `20`
- `maxVisualObservations`: `5` → `12`
- `maxMutations`: **leave at `4`. Do not touch.**

**Fix the stale comment.** The comment above `MAX_AGENT_VISUAL_OBSERVATIONS` currently reads "One
initial preview plus one fresh exact review after each of the four permitted local mutations,"
which describes the value `5`, not the constant's actual value `9`. Replace it with a comment that
explains the new ceiling honestly: visual observations are a cost bound, sized to let a run inspect
its own work repeatedly across a multi-target goal, and deliberately decoupled from the mutation
count.

**Do NOT change** `AgentRunBudgetV1`'s interface. It must remain exactly:

    export interface AgentRunBudgetV1 { maxTurns: number; maxMutations: number; maxVisualObservations: number; }

Reason in §4.

Update the `ADR 0022:` doc-comment above `AGENT_RUN_DEFAULT_BUDGET_V1` to also cite ADR 0025.

---

## 3. `src/lib/automation/agent/agentRunBudget.ts`

This file "owns how the client applies" the protocol limits. Make the cost/authority split
structural here.

Add two exported frozen records and compose the existing export from them:

    /**
     * Cost budgets bound what a run spends at the provider. Raising them does not
     * widen what the agent may change in the user's document. ADR 0025.
     */
    export const AGENT_RUN_COST_BUDGET: Readonly<Pick<AgentRunBudgetV1, 'maxTurns' | 'maxVisualObservations'>> = Object.freeze({
      maxTurns: AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns,
      maxVisualObservations: AGENT_RUN_DEFAULT_BUDGET_V1.maxVisualObservations,
    });

    /**
     * Authority budgets bound provider-directed editing inside one reviewed
     * segment. ADR 0020 refused to widen this; ADR 0025 does not revisit it.
     */
    export const AGENT_RUN_AUTHORITY_BUDGET: Readonly<Pick<AgentRunBudgetV1, 'maxMutations'>> = Object.freeze({
      maxMutations: AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations,
    });

    export const AGENT_RUN_OPERATIONAL_BUDGET: Readonly<AgentRunBudgetV1> = Object.freeze({
      ...AGENT_RUN_COST_BUDGET,
      ...AGENT_RUN_AUTHORITY_BUDGET,
    });

`AGENT_RUN_OPERATIONAL_BUDGET` must remain a value-identical, three-key frozen object so every
existing consumer keeps working unchanged.

**Lower the dispatch throttle:**

- `AGENT_RUN_DISPATCH_MIN_INTERVAL_MS`: `1_050` → `30`

30 ms is exactly 2,000 requests/minute, half of the operator's 4,000 RPM account ceiling, with the
remaining half deliberately reserved as headroom for future concurrent batch targets. Add a comment
saying precisely that, including the arithmetic, so the next reader knows the number was chosen
against a capacity figure rather than guessed.

**Do NOT delete `waitForAgentRunDispatchSlot` or make the interval zero.** The throttle point must
survive as a single place to re-tighten if a provider starts 429ing.

---

## 4. Receipt schema — a hard guardrail

`src/lib/automation/agent/agentRunReceipt.ts` parses the persisted budget with `exact()`
(`agentRunReceipt.ts:139`), which returns `null` if the record has **any** key count or key name
other than the exact list. Receipts are persisted in run history
(`src/lib/automation/agent/agentRunHistoryStore.ts`).

Therefore:

- **Do NOT add a field to `AgentRunBudgetV1`.**
- **Do NOT change `AGENT_RUN_RECEIPT_VERSION`** (`"agent-run-receipt-v1"`).
- **Do NOT change the key list** passed to `exact()` in the `budget()` parser.

The cost/authority split is a composition-layer concept only. It must not reach the wire.

Confirm (and add a test if one does not already cover it) that receipts written before this change
still parse: the parser bounds are `integer(record.maxTurns, 1, MAX_AGENT_TURNS)` and
`integer(record.maxVisualObservations, 0, MAX_AGENT_VISUAL_OBSERVATIONS)`. Because both ceilings
only rise, old receipts holding `8` and `5` remain in range. Prove this rather than assume it.

---

## 5. `src/lib/automation/provider/providerDefaults.ts`

Raise both planning routes in `GEMINI_PLANNING_PROFILE_ROUTES`:

- `fast`: `maxRounds` `2` → `3`, `maxOutputTokens` `1024` → `2048`. Model and `thinkingLevel`
  unchanged.
- `reasoning`: `maxRounds` `3` → `6`, `maxOutputTokens` `4096` → `8192`. Model and `thinkingLevel`
  unchanged.

**Preserve the existing principle in the comment**: these remain explicit product budgets, never a
response-driven escalation. The agent still cannot talk its way into more rounds. Update the
"Fast gets one correction after its initial proposal; reasoning gets two" comment so it describes
the new counts accurately (fast gets two corrections; reasoning gets five).

---

## 6. Prompt caching — `src/lib/automation/provider/geminiNodeTransport.ts`

There is currently **no** prompt caching anywhere in the repo (`grep` for `cache_control`,
`cachedContent`, `promptCache` returns nothing). The largest stable prefix in the system — the
command catalog, the observation contract, and the authority profile, all carried in
`systemInstruction` — is resent uncached on every turn.

Do this in two phases and **treat Phase B as conditional**.

### Phase A — prefix stability (required, deterministic)

Gemini implicit caching only hits on an exact prefix match. Any per-turn value that leaks into the
cached prefix defeats it silently — there is no error, just a permanent 0% hit rate.

1. Audit `geminiRequest()` (`geminiNodeTransport.ts:473`) and everything feeding
   `request.instructions` into `systemInstruction: { parts: [{ text: request.instructions }] }`.
   Identify any per-turn or per-run varying content in that string: timestamps, turn counters,
   revision numbers, document ids, digests, nonces, observation summaries.
2. Move all such varying content out of `systemInstruction` and into the first `user` content part,
   leaving `systemInstruction` byte-identical for every turn of a run — and, where the catalog
   generation is unchanged, identical *across* runs too.
3. Order the assembled prefix from most-stable to least-stable.
4. **Add a test** in `src/lib/automation/provider/geminiNodeTransport.test.ts` (or a new colocated
   test file) that builds requests for several successive turns of one simulated run and asserts
   the serialized `systemInstruction` is byte-identical across all of them. This test is the
   deliverable — it is what stops the property from silently regressing later.

Phase A must not change what information the model receives, only where in the request it sits.
Verify the relocated content still reaches the model.

### Phase B — explicit `cachedContent` (conditional)

**Before writing any Phase B code, verify the current Google Gemini API contract from live
documentation**: the exact request field name for explicit context caching, how a cached content
resource is created and given a TTL, and the current **minimum cacheable token count** for the two
models in use (`gemini-3.5-flash-lite`, `gemini-3.6-flash`).

- If the API matches the expectation above, implement explicit caching as an **opt-in option** on
  the existing transport options object (alongside `apiKey`, `endpoint`, `fetcher`, `signal`,
  `thinkingLevel`) — default off, with resource creation, TTL, and disposal handled on the same
  lifecycle as the existing `replayVault` dispose path (`geminiNodeTransport.ts:693`).
- If the stable prefix measures **below** the model's minimum cacheable token count, explicit
  caching cannot apply. Say so in your final report with the measured token count and skip it.
- If the API shape differs materially from the above, **stop at Phase A and report the discrepancy.**
  Do not invent an API surface, do not guess field names, and do not ship code you could not verify
  against documentation.

Phase A alone is a complete, shippable outcome. Phase B is a bonus. A partial delivery that is
honest about what it did not do is strongly preferred over a plausible-looking unverified
integration.

Leave `openaiNodeTransport.ts` (48 lines) alone unless Phase A's prefix-stability audit reveals the
same defect there; if it does, apply the same fix and say so.

---

## 7. Tests

Roughly twenty test files pin these constants. Expect substantial churn. Find them with:

    grep -rln "maxTurns\|maxVisualObservations\|AGENT_RUN_DISPATCH_MIN_INTERVAL_MS\|maxRounds\|MAX_AGENT_TURNS\|MAX_AGENT_VISUAL_OBSERVATIONS" src scripts

Known files include `agentRunProtocol.test.ts`, `agentRunReceipt.test.ts`, `agentRunPlan.test.ts`,
`agentRunBurndown.test.ts`, `agentRunReplay.test.ts`, `agentRunComparison.test.ts`,
`agentRunTelemetry.test.ts`, `agentAuthorityProfile.test.ts`, `agentKit.test.ts`,
`agentProviderTurn.test.ts`, `providerModelSelection.test.ts`, `aiTreatmentCompanion.test.ts`,
`agentCompanion.test.ts`, and `src/ui/automation/AgentRunWorkspace.test.tsx`.

**Rules for updating them:**

- Update expected *values*. Do **not** weaken an assertion to make it pass — never replace an exact
  equality with a range, a `toBeGreaterThan`, an `expect.any`, or a skip.
- Where a test derives an expectation from the exported constant, leave it deriving. Prefer making
  more tests read from the constant over hard-coding the new integer.
- Any test that asserts `maxMutations` behaviour must come out of this change **completely
  unmodified**. If one needs editing to pass, that is a signal you changed authority semantics by
  accident — stop and report it.
- Add a new test asserting `AGENT_RUN_OPERATIONAL_BUDGET` deep-equals the merge of
  `AGENT_RUN_COST_BUDGET` and `AGENT_RUN_AUTHORITY_BUDGET`, and that it has exactly three keys.

---

## 8. Docs

- `docs/CAPABILITY_MATRIX.md` — update the "Local companion planning profiles" row (currently
  "Fast Plan is `gemini-3.5-flash-lite`/minimal/2 rounds/1,024 output tokens; explicit Detailed Plan
  is `gemini-3.6-flash`/medium/3 rounds/4,096 output tokens") to the new round and token counts.
  Check the whole file for any other stated budget integer and update those too.
- `docs/AUTOMATION.md` — if any budget integer is stated, update it. Add a short paragraph
  describing the cost/authority distinction and citing ADR 0025.
- `PLAN.md` — add an IMP25 entry with acceptance criteria and the resulting status
  (⬜ todo · 🔵 in progress · ✅ done · ⚠️ needs rework).
- Any UI copy quoting a budget number must read from the exported constant, not a literal. The
  existing components (`AgentRunSettingsDisclosure.tsx`, `AgentRunWorkspace.tsx`) already do this —
  keep it that way, and fix any literal you find.

---

## Do NOT touch

- `MAX_AGENT_MUTATIONS` (8) or `maxMutations` (4). Both stay exactly as they are.
- `AGENT_RUN_RECEIPT_VERSION`, the `AgentRunBudgetV1` interface shape, or the `exact()` key list.
- The `confirmed` / `allowUi` gates, the refusal-code union, or the operation allowlist.
- The canary `--max-provider-requests=N` flag sets in `scripts/` (e.g.
  `agent-run-gemini-replay-canary.ts:26`, `gemini-workflow-canary.test.ts:4`). Those tests assert an
  *exact* argument list — they are determinism fences for the canaries, not product limits. Changing
  them buys nothing and breaks the fences.
- The bundle budget constants and the WASM allowlist gate.

---

## Verification

Run all of these and report actual output:

    npm run build        # tsc -b && vite build — must be zero errors
    npm run typecheck
    npx vitest run        # full suite

Acceptance criteria:

1. `npm run build` and `npm run typecheck` are clean.
2. The full Vitest suite is green. Report the file/test counts before and after.
3. No test assertion was weakened to achieve green — only expected values updated.
4. No test covering `maxMutations` was modified.
5. A test proves `systemInstruction` is byte-identical across successive turns of one run.
6. A test proves `AGENT_RUN_OPERATIONAL_BUDGET` still has exactly three keys and equals the merge of
   the cost and authority budgets.
7. A test (or a demonstrated existing one) proves a receipt persisted with the old `8 / 4 / 5`
   budget still parses.
8. ADR 0025 exists and is referenced from the code comments it governs.

## Final report

State plainly:
- Every file changed and why.
- Whether Phase B shipped, and if not, the specific documented reason (minimum token count not met,
  API shape differs, etc.) with what you verified.
- The measured size of the stable prefix, in tokens if you can determine it.
- Anything you found that contradicts this spec — including any place where the cost/authority
  distinction turned out not to hold cleanly in the existing code.
