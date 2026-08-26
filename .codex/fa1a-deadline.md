# FA1A — A dispatch deadline for the BYO-key browser provider turn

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

The BYO-key browser transport (Frontier M1, shipped 2026-08-20) is the one provider route with
**no dispatch deadline**. Its two siblings both pin 45 s — `TURN_TIMEOUT_MS`
(`agentCompanion.ts:44`) and `HOSTED_TURN_TIMEOUT_MS` (`hostedAgentTransport.ts:45`). On the browser
route, a provider that accepts a connection and then never answers hangs the run indefinitely, after
the operator's one-use consent grant has already been spent.

This is a resilience gap, not a fake: the route is real, wired into the live run loop at
`AgentRunWorkspace.tsx:3536`, and unit-proven at wire parity for both vendors.

## Goal

Give the browser provider turn a **whole-turn 45 s deadline** at parity with the companion and
hosted routes, mapping to the **existing** `'timeout'` failure code, with no change to the closed
taxonomy, the consent seam, or any downstream consumer.

**Escape hatch (binding):** this goal is stated as an intent, not a contract. If the graph honestly
does not allow it, get as close as it does allow and **report the number you actually reach** and
why. A goal stated as unconditional invites silent budget-tuning, which is worse than a shortfall.

## Constraints

1. **Change (A) only. Do NOT implement retry.** The scoping agent found that
   `AgentRunSettingsDisclosure.tsx:383` and `docs/AUTOMATION.md:709` both tell the operator, in the
   pre-consent transfer disclosure, that **"there is no automatic transport retry"**. Adding one
   would make a shipped consent disclosure untrue, which is a consent-model change requiring an ADR
   *first* under `AGENTS.md:346-348`. It is a different lane and a different decision. If you
   believe otherwise, stop and report — do not implement it.
2. **Use an existing failure code.** `'timeout'` already exists in both
   `HOSTED_AGENT_TURN_FAILURE_CODES` and `AGENT_COMPANION_FAILURE_CODES`. Do not invent one.
3. **Whole-turn, not per-dispatch.** One companion/hosted POST already covers that route's up-to-3
   provider requests; per-dispatch would hand the browser route up to 135 s where its siblings get
   45 s, and the parity argument that justifies this lane would collapse.
4. **The abort reason must remain a DOMException.** A non-DOMException reason makes
   `geminiNodeTransport.ts:338-340` `isCancellation` return false and silently rewrites the failure
   into `provider-request-failed` — on one vendor, in one timing window.
5. **Clean up after yourself.** Clear the timer and remove the listener on every exit path; the run
   controller is one `AbortController` for the whole run and every turn passes its signal.
6. **Do not "fix" the copy strings.** `copy.ts:152-153` and `:147-148` name Gemini and "the
   companion", which is wrong for an `openai-browser` run — but it is a **pre-existing** defect this
   lane does not create, and `PLAN.md:9476-9479` records that over-correcting this copy once broke
   61 unit tests. Flag it in your report; do not touch it.
## Ground truth (verified by the scoping agent — treat as hypothesis, per rule 4)

ALL LINE NUMBERS VERIFIED BY READING THE FILES AT HEAD 29b5ee3 (working tree clean). Baseline: `npx vitest run agentBrowserProviderTurn.test.ts browserProviderTransport.test.ts providerRecipientCopy.test.ts --no-file-parallelism` = 3 files / 43 passed.

## 1. The browser path has no deadline, and nothing upstream supplies one

`/Users/josenunez/Projects/Photo Editor/src/lib/automation/provider/agentBrowserProviderTurn.ts`
- `:308-363` `runAgentBrowserProviderTurnV1(options)` — the whole function. There is NO `setTimeout`, no `AbortController`, no `Promise.race`, no deadline of any kind in this file.
- `:288` `readonly signal?: AbortSignal;` on `AgentBrowserProviderTurnOptionsV1` — the caller's signal is the ONLY bound.
- `:333-338` it is threaded verbatim: `createAgentBrowserProviderResponderV1({ apiKey, fetcher: options.fetcher, provider: options.provider, signal: options.signal })`.
- `:233-248` `vendorResponder()` hands that same `transport.signal` to `geminiNodeResponder`/`openAiNodeResponder`.
- `:359-362` the only `finally` work is `handle.dispose()`.

Neither vendor transport adds a timer:
- `openaiNodeTransport.ts:29` `signal: options.signal,` on the fetch; 48-line file, no timer.
- `geminiNodeTransport.ts:766` and `:1074` `... method: 'POST', signal: options.signal,`. The only `setTimeout` in that file (`:51`, `:111`) is the replay vault's TTL expiry, unrelated.

The caller's signal is the run's Stop controller only:
- `AgentRunWorkspace.tsx:3026-3027` `const controller = new AbortController(); controllerRef.current = controller;`
- `AgentRunWorkspace.tsx:3552-3555` browser branch: `response = await browser.requestTurn(parsedOutgoingRequest, { planArmed: ..., signal: controller.signal });`
- `AgentRunWorkspace.tsx:5093` `controllerRef.current.abort();` — inside `stopOrClear()`. That is the ONLY abort path.
⇒ A provider socket that accepts the request and never answers hangs the Agent Run indefinitely, with the operator's grant unit already spent, until they press Stop.

## 2. The two 45 s siblings — exact constants and exact mechanisms

`agentCompanion.ts:44` — `const TURN_TIMEOUT_MS = 45_000;` (module-local, NOT exported). Applied at `:502` as `fetchLocalAgentCompanion(..., options.timeoutMs ?? TURN_TIMEOUT_MS, options.signal, ...)`. Mechanism `:196-259`: internal `AbortController` (`:207`), external-abort forwarding via `signal?.addEventListener('abort', cancel, { once: true })` (`:225`), `timer = setTimeout(() => { timedOut = true; controller.abort(); settle(() => reject(new AgentCompanionFailureError('timeout'))); }, Math.max(1, timeoutMs));` (`:236-240`), `signal: controller.signal` passed to the fetcher (`:242`), and `finally { clearTimeout(timer); ...; signal?.removeEventListener('abort', cancel); }` (`:255-259`). Its header comment `:192-195` states why it ALSO races explicitly: "Native fetch normally honors AbortSignal. The explicit race keeps the UI bounded with test/custom fetchers too."

`hostedAgentTransport.ts:45` — `const HOSTED_TURN_TIMEOUT_MS = 45_000;` (module-local, NOT exported), doc comment `:44`: "The turn deadline matches the local companion's `TURN_TIMEOUT_MS`." Mechanism `:230-269`, the simpler of the two: `const controller = new AbortController(); let timedOut = false; const onExternalAbort = () => controller.abort(); options.signal?.addEventListener('abort', onExternalAbort, { once: true }); const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1, options.timeoutMs ?? HOSTED_TURN_TIMEOUT_MS));` … `signal: controller.signal` on the fetch (`:253`) … `catch { ... throw new AgentCompanionFailureError(timedOut ? 'timeout' : 'companion-unavailable'); } finally { clearTimeout(timer); options.signal?.removeEventListener('abort', onExternalAbort); }` (`:263-269`). Test override surface: `:194` `readonly timeoutMs?: number;` (`:189-190` shows the house comment idiom for such an option: "Test-only override; production callers always use the shared constant").

Both bound ONE TURN, not one HTTP hop: a single companion/hosted POST already covers that route's up-to-three provider requests server-side. So the parity-correct browser bound is 45 s over the whole `runAgentBrowserProviderTurnV1` call, not 45 s per dispatch.

## 3. The failure code already exists — no taxonomy change, no wire-parity cost

- `agentCompanion.ts:69-82` `AGENT_COMPANION_FAILURE_CODES` — 11 codes, `'timeout'` at `:80`.
- `hostedAgentTurnCore.ts:61-68` `HOSTED_AGENT_TURN_FAILURE_CODES` — the closed six, `'timeout'` at `:67`. `AgentBrowserProviderTurnFailureCode` is a type alias of this (`agentBrowserProviderTurn.ts:108`).
- `agentBrowserProviderTurn.ts:186-191` `failureCodeForStatus()` already returns `'timeout'` for 408/504.
- `agentBrowserProviderTurn.ts:193-205` `browserProviderFailureCode()` already returns `'timeout'` when `probe.cancelled || isCancellationError(error)`.
- `agentBrowserProviderTurn.ts:156-159` `isCancellationError()` returns true for `error.name === 'AbortError' || 'TimeoutError'`.
⇒ Implementing the deadline as an abort makes it land on `'timeout'` through code that already exists. Answer to the scoping question: use **`'timeout'`**. It is present in BOTH closed sets. The taxonomy does NOT lack a code; nothing needs inventing and there is zero wire-parity cost.

Load-bearing detail for the abort reason: `boundedJsonResponse.ts:19-21` `abortReason()` returns `signal.reason ?? new DOMException(..., 'AbortError')`, and `geminiNodeTransport.ts:338-340` `isCancellation()` admits ONLY `error instanceof DOMException && (name === 'AbortError' || 'TimeoutError')`. If the deadline fires while the Gemini body is being read, a non-DOMException reason would be rewritten by `geminiNodeTransport.ts:786-788` into `terminalError(GeminiProviderTerminalClassification.UnsupportedPartShape)` and surface as `'provider-request-failed'`, not `'timeout'`. Aborting with `new DOMException(..., 'TimeoutError')` (the existing repo idiom at `projectTargetCriteriaCompanion.ts:83`) keeps that path honest.

## 4. The cap of 3 is a protocol-round budget, NOT a retry budget

- `hostedAgentTurnLimits.ts:30` `export const MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN = 3;` — its own doc `:23-29` says what the 3 counts: "One collapsed turn is at most `maxRounds: 2` ordinary rounds plus the single stateless corrective round `runAgentProviderTurnV1` allows (`maxRepairAttempts: 1` — one taught retry per closed registry family, D2)."
- `agentProviderTurn.ts:509` `export const MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1 = 2;` doc `:504-508`: "One initial provider response plus at most one taught corrective response."
- `agentProviderTurn.ts:933-934` `maxRepairAttempts: 1, maxRounds: MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1,`
- Enforced browser-side at `agentBrowserProviderTurn.ts:340-346` (`cappedResponder` → `BrowserProviderRequestCapError`, mapped to `'provider-request-failed'` at `:198`).
⇒ 3 = 2 conversational rounds + 1 semantic repair. A transport retry drawn from this budget would silently steal a conversational round: a 429 on round 1 would leave the turn one round to do the actual work, turning a recoverable turn into `invalid-plan`. It would also break the meaning of `providerRequestCount`, which is declared "Counts only — safe to log" (`:113-115`) and is the number the operator is shown.

## 5. A retry would touch consent — and would falsify shipped disclosure text

- `browserProviderTransport.ts:126-131` spends one grant unit per `requestTurn`, BEFORE dispatch, and never refunds.
- `agentBrowserProviderConsent.ts:168-177` documents why: "Deliberately decremented BEFORE the request is issued: a network failure must not hand the allowance back." `:164` seeds `remaining: descriptor.maxTurns`.
- A retry placed at the seam (`requestTurn`) MUST call `consumeAgentBrowserProviderGrantV1` again → it spends a second unit of the operator's bounded arming gesture without a new gesture, silently shortening the run. That is unambiguously an authority change.
- A retry placed inside `runAgentBrowserProviderTurnV1` does not re-spend the grant, but it changes what one grant unit buys — and the app tells the operator exactly what it buys:
  - `AgentRunSettingsDisclosure.tsx:382-384` (inside the pre-consent transfer disclosure): "Corrective requests stay within a turn's {MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1}-request cap; **there is no automatic transport retry.**"
  - `AgentRunSettingsDisclosure.tsx:378-379`: "Maximum: {budget.maxTurns} agent turns, {budget.maxTurns * MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1} Gemini requests, …"
  - `docs/AUTOMATION.md:709`: "The preview-bearing turn can retransmit the exact preview bytes once; **there is no automatic transport retry.**"

## 6. "A single 429 ends the run" is NOT a BYO-key defect

`AgentRunWorkspace.tsx:5012-5031` — the single outer catch for every transport: `const code = fixedFailureCode(error); … addTimeline(code, 'failed', turn); setStage('stopped');`. Identical for companion, hosted, and browser. `rate-limited` ends the run on all three routes. The shipped operator affordance is a manual retry: `runIdRef.current` and the grant survive `'stopped'`, so pressing the primary action again continues the run (`AgentRunWorkspace.tsx:2749` `const continuingRun = runIdRef.current !== null;`), and `copy.ts:147-148` instructs exactly that: "Wait a little, then prepare a new exact preview." Fixing 429 only on the browser path would CREATE the divergence that argument (A) exists to remove.

## 7. Source-scanning guard tests that touch this territory (the traps)

a) `src/lib/automation/provider/agentBrowserProviderTurn.test.ts:434-491` — reads `agentBrowserProviderTurn.ts` AS TEXT (`readFileSync`), parses its `from '…'` specifiers, and walks the TRANSITIVE import graph; asserts nothing matching `/providerResponderFactory|anthropic/i` appears, directly or transitively. Any new import added to the module is inside this gate.

b) `src/lib/automation/provider/agentBrowserProviderTurn.test.ts` (the abort test, "hands the caller signal to the provider fetch and collapses an abort") asserts **`expect(seen).toEqual([controller.signal])`** with the comment "Identity, not merely presence: the signal handed to `fetch` is the caller's own". A composed deadline signal breaks this identity. THIS IS THE PRIMARY TRAP.

c) `src/ui/automation/runWorkspace/browserProviderTransport.test.ts:129-135` asserts the seam calls `runAgentBrowserProviderTurnV1` with an EXACT options object: `{ apiKey, planArmed, provider, request, signal }`. Adding any field to that call site breaks it.

d) `src/ui/automation/runWorkspace/providerRecipientCopy.test.ts:46-86` — reads EVERY production `.tsx` under `src/` as text and forbids five inline-company-name regexes; also requires `agentRunProviderRecipientLabelV1(` and `providerRecipientLabel` to appear. Scans `.tsx` only, so `copy.ts` is outside it — but this lane touches neither.

e) `scripts/check-docs.ts` (`npm run docs:check`) validates AGENTS.md's `## Directory layout` tree against real directories and pins blend modes / ops / presets / layer styles. Adding no directory and no op ⇒ unaffected by prose edits.

## 8. Pre-existing defect found while scoping (NOT this lane's)

`copy.ts:152-153` `timeout: 'The document was not changed. Gemini did not answer in time. Check the companion, then prepare a new exact preview.'` — for an `openai-browser` run this names the wrong company AND a companion that does not exist in the agentic artifact. Same class as FA1 review findings 2 and 3 (PLAN.md:9448-9455). It is already reachable today via a 408/504 provider status (pinned in `agentBrowserProviderTurn.test.ts`'s status table), so this lane does not create it — but the deadline makes it materially more reachable. `copy.ts:147-148` (`rate-limited`) has the same flaw. Belongs to a copy lane with `agentRunProviderRecipientLabelV1` (`copy.ts:632-636`) and `agentRunProviderShortLabelV1` (`:646-650`).

## Suggested design

*Labeled **suggested**. Deviate with justification, recorded in this file per rule 4.*

RANKED: do (A) only. (B) is refused — see `openDecisions` and `risks`.

=== (A) A 45 s whole-turn dispatch deadline on the BYO-key browser path ===

Exactly two source files change. `browserProviderTransport.ts` and `AgentRunWorkspace.tsx` are NOT touched — the default lives inside the turn module so the seam's call site stays byte-identical and guard test (c) stays green.

--- STEP 1. Add the constant. File: src/lib/automation/provider/agentBrowserProviderTurn.ts, immediately after line 92 (`const AGENT_BROWSER_GEMINI_THINKING_LEVEL = 'medium' as const;`).

```ts
/**
 * The dispatch deadline for one collapsed browser turn, matching the local
 * companion's `TURN_TIMEOUT_MS` and the hosted transport's
 * `HOSTED_TURN_TIMEOUT_MS` — both 45_000, both module-local, both bounding a
 * whole TURN rather than one hop. That is the parity that matters: a single
 * companion or hosted POST already covers the same up-to-three provider
 * requests on the far side, so a per-dispatch bound here would quietly buy
 * this route three times the wall clock the other two get.
 *
 * Before this existed the browser route's only bound was the operator's Stop
 * button: a provider that accepted the request and never answered held the run
 * open forever, with the run's grant unit already spent.
 */
const AGENT_BROWSER_PROVIDER_TURN_TIMEOUT_MS = 45_000;
```

--- STEP 2. Add the composition helper. Same file, immediately after `isCancellationError` (ends line 159), before `probedFetcher`.

```ts
/**
 * One signal for the whole turn: the caller's cancellation OR this module's
 * deadline, whichever arrives first. A fresh controller per turn, disposed in
 * the turn's `finally`, so a 20-turn run leaves neither a pending timer nor a
 * growing pile of listeners on the workspace's long-lived run controller.
 *
 * The deadline aborts with a `TimeoutError` `DOMException` rather than a bare
 * `abort()` on purpose. `geminiNodeTransport`'s `isCancellation` admits only a
 * `DOMException` named `AbortError`/`TimeoutError`; a body read aborted
 * mid-stream carries `signal.reason` verbatim, and anything else would be
 * rewritten into a terminal parse classification and reach the operator as
 * `provider-request-failed` instead of `timeout`.
 */
function turnDeadlineSignal(
  signal: AbortSignal | undefined,
  timeoutMs: number,
): { readonly dispose: () => void; readonly signal: AbortSignal } {
  const controller = new AbortController();
  const forwardCallerAbort = () => { controller.abort(signal?.reason); };
  if (signal?.aborted) controller.abort(signal.reason);
  else signal?.addEventListener('abort', forwardCallerAbort, { once: true });
  const timer = setTimeout(() => {
    controller.abort(new DOMException(
      'The browser provider turn exceeded its dispatch deadline.',
      'TimeoutError',
    ));
  }, Math.max(1, timeoutMs));
  return Object.freeze({
    dispose: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forwardCallerAbort);
    },
    signal: controller.signal,
  });
}
```
`Math.max(1, timeoutMs)` mirrors `hostedAgentTransport.ts:237` and `agentCompanion.ts:239` exactly.

--- STEP 3. Add the test-only override. Same file, in `AgentBrowserProviderTurnOptionsV1` (lines 280-289), immediately after `readonly signal?: AbortSignal;` (line 288 — this keeps the interface's alphabetical field order):

```ts
  /**
   * Test-only override; production callers always take the module deadline.
   * Mirrors `HostedAgentTurnRequestOptions.timeoutMs`.
   */
  readonly timeoutMs?: number;
```

--- STEP 4. Wire it. Same file, in `runAgentBrowserProviderTurnV1`. Replace lines 332-338 with:

```ts
  let providerRequestCount = 0;
  const deadline = turnDeadlineSignal(
    options.signal,
    options.timeoutMs ?? AGENT_BROWSER_PROVIDER_TURN_TIMEOUT_MS,
  );
  const handle = createAgentBrowserProviderResponderV1({
    apiKey,
    fetcher: options.fetcher,
    provider: options.provider,
    signal: deadline.signal,
  });
```
and replace the `finally` block (lines 359-362) with:

```ts
  } finally {
    deadline.dispose();
    // A page outlives a turn; the vault must not.
    handle.dispose();
  }
```
Everything between (`cappedResponder`, `runAgentProviderTurnV1`, the success return, the `catch` returning `handle.failureCode(error)`) is UNCHANGED. No new imports. No change to `createAgentBrowserProviderResponderV1`, `probedFetcher`, `failureCodeForStatus`, or `browserProviderFailureCode`.

--- STEP 5. Extend the module docblock (lines 1-35). Add one paragraph before the closing `*/`:

```
 * Bound: one turn gets `AGENT_BROWSER_PROVIDER_TURN_TIMEOUT_MS`, at parity with
 * the companion and hosted transports. On expiry the in-flight fetch is
 * aborted — bytes actually stop, the operator's quota stops being spent — and
 * the turn collapses onto the existing closed `timeout` code. No code is added
 * to the taxonomy and nothing downstream changes.
```

--- STEP 6. Tests (details in `tests`).

--- STEP 7. Docs. `docs/AUTOMATION.md`, section `#### BYO-Key Browser Providers (agentic artifact)` (starts line 1223). Add one bullet after the "Authority is unchanged." bullet:

`- **Bounded in time, and it still never retries.** One turn gets a 45-second dispatch deadline, the same bound the local-companion and hosted transports apply to a turn; on expiry the in-flight request is aborted and the turn fails closed as \`timeout\`. As everywhere else in Agent Run, there is no automatic transport retry — a failed turn is the operator's to repeat.`

--- STEP 8. PLAN.md. APPEND (do not edit any existing section) a new `## ` section at the very end of the file:

`## Frontier-agency M1a — the BYO-key dispatch deadline (2026-08-21) ✅`

Body must record: the gap (browser route bounded only by Stop while `TURN_TIMEOUT_MS`/`HOSTED_TURN_TIMEOUT_MS` both pin 45 s); why the bound is whole-turn rather than per-dispatch; why no ADR was needed (the change only narrows what a turn may do and reuses an existing closed code); the identity-assertion trade in the abort test and why the replacement is strictly stronger; and — explicitly — that automatic 429 retry was CONSIDERED AND REFUSED, with the two reasons: the cap of 3 counts protocol rounds (2 + 1 repair), and `AgentRunSettingsDisclosure.tsx:383` plus `docs/AUTOMATION.md:709` both promise the operator there is none. Recording the refusal is the point; an unrecorded "we thought about it" gets re-proposed.

=== (B) Retry on 429 — RECOMMENDED AGAINST, DO NOT IMPLEMENT ===

Answers to the three questions, from the code:
1. Does the per-turn cap of 3 already act as a retry budget? **No.** `hostedAgentTurnLimits.ts:23-29` documents it as 2 conversational rounds (`MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1 = 2`, `agentProviderTurn.ts:509/934`) plus 1 stateless corrective round (`maxRepairAttempts: 1`, `:933`). It counts protocol progress. Spending it on transport retries silently converts a recoverable turn into `invalid-plan` and makes `providerRequestCount` — a value declared safe-to-log and shown to the operator — stop meaning what its name says.
2. Would a retry re-spend a consent grant? **At the seam, yes, literally**: `browserProviderTransport.ts:126` consumes per `requestTurn`, so a seam-level retry takes a second unit of a bounded arming gesture with no new gesture. Inside the turn module it does not re-spend a unit, but it changes what a unit buys.
3. Does AGENTS.md require an ADR? **Yes**, on the literal text of `AGENTS.md:346-348`: "New agent authority requires an ADR first (export, network, filesystem, spatial, cross-document, **or any consent-model change**)". This is both — network reach per grant unit, and a consent-model change, because the pre-consent transfer disclosure the operator reads before approving states "there is no automatic transport retry" (`AgentRunSettingsDisclosure.tsx:383`, echoed at `docs/AUTOMATION.md:709`). Automatic retry makes a shipped consent disclosure false. That is the strongest possible form of "consent-model change".

And it is aimed at the wrong layer regardless: `AgentRunWorkspace.tsx:5012-5031` stops the run on any closed code for ALL THREE transports, so "one 429 ends the run" is a workspace property, not a BYO-key gap. If the owner wants resilience, the tractable shape is an operator-visible resume at the workspace (the run id and grant already survive `'stopped'`, and `copy.ts:147-148` already tells the operator to do exactly that by hand) — a separate, ADR-first piece of work with its own lane, its own disclosure edit, and its own copy review. Not this lane, and not inside a transport.

## Tests

All new/changed tests go in ONE file: `/Users/josenunez/Projects/Photo Editor/src/lib/automation/provider/agentBrowserProviderTurn.test.ts`. Follow that file's existing idiom: `it.each(['gemini','openai'] as const)` or a `for (const provider of AGENT_BROWSER_PROVIDERS_V1)` loop, the `failure(result)` helper (`:141-147` — it re-asserts membership in the closed six for free), `capturingFetcher`/`jsonResponse`/`finishResponse` helpers, and the assembled-at-runtime `API_KEY` (`:50`; never write a key-shaped literal — a build rule fails on one).

### T0 — MUST-UPDATE existing test (the trap)
Test: "hands the caller signal to the provider fetch and collapses an abort" (`~:346-378`). Its `expect(seen).toEqual([controller.signal]);` and the comment above it ("Identity, not merely presence") must be replaced. This is NOT weakening a fail-closed test: the property it was buying — an external cancel reaches the socket — is proven behaviourally by the test body already (the injected fetcher rejects ONLY when the signal it was handed fires, and it is `controller.abort()` that fires it). Keep the fetcher mechanics byte-identical; change only the assertion block to:

```ts
      // The signal handed to `fetch` is now a per-turn composition of the
      // caller's signal and this module's dispatch deadline. The property the
      // old identity assertion bought is proven here instead, behaviourally
      // and in both directions: the fetcher rejects only when the signal it was
      // handed fires, and the only thing that fired it was the caller's abort.
      expect(seen).toHaveLength(1);
      expect(seen[0]).toBeInstanceOf(AbortSignal);
      expect(seen[0]).not.toBe(controller.signal);
      expect(seen[0]?.aborted).toBe(true);
      expect(failure(result)).toEqual({ code: 'timeout', providerRequestCount: 1 });
```
Do NOT delete the test and do NOT relax `providerRequestCount: 1`.

### T1 — NEW: the default deadline is 45 s and it bounds a stalled turn
The one test that must NOT pass `timeoutMs`, so the DEFAULT is pinned (mutating 45_000 → any other value turns it red). Precedent for hard-coding the number rather than exporting the constant: `agentCompanion.test.ts:534,546` does exactly this.

```ts
  it('bounds a stalled provider at its 45-second dispatch deadline', async () => {
    vi.useFakeTimers();
    try {
      for (const provider of AGENT_BROWSER_PROVIDERS_V1) {
        const seen: AbortSignal[] = [];
        // A provider that accepts the request and then never answers. It
        // settles only when the signal it was handed is aborted.
        const pending = runAgentBrowserProviderTurnV1({
          apiKey: API_KEY,
          fetcher: ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal;
            if (!signal) { reject(new Error('Expected the browser transport to pass a signal.')); return; }
            seen.push(signal);
            signal.addEventListener('abort', () => { reject(signal.reason as unknown); }, { once: true });
          })) as typeof fetch,
          provider,
          request: turnRequest(),
        });
        await vi.advanceTimersByTimeAsync(44_999);
        expect(seen[0]?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(failure(await pending)).toEqual({ code: 'timeout', providerRequestCount: 1 });
        // A `TimeoutError` DOMException, not a bare abort: the Gemini transport
        // rewrites anything else raised during a body read into a terminal
        // parse classification, which would surface as provider-request-failed.
        expect((seen[0]?.reason as DOMException).name).toBe('TimeoutError');
      }
    } finally {
      vi.useRealTimers();
    }
  });
```
Note the `44_999` half: it pins that the deadline is not a hair-trigger, and it is what makes a "abort immediately" mutant fail.

> **DEVIATION (implementation, 2026-08-21):** The mutation-audit claim that changing the default
> from `45_000` to `120_000` would make the proposed T1 fail was incomplete: with fake timers, T1
> instead waited indefinitely at `await pending` because the mutated deadline had not fired. The
> implemented test adds an explicit post-45,000 ms aborted assertion at
> `src/lib/automation/provider/agentBrowserProviderTurn.test.ts:414` before awaiting settlement, so
> the default-value mutant now fails immediately while retaining the original settlement and
> `TimeoutError` assertions.

### T2 — NEW: a settled turn leaves no pending timer
```ts
  it('clears its deadline when a turn settles', async () => {
    vi.useFakeTimers();
    try {
      const result = await runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: (async () => finishResponse('openai')) as typeof fetch,
        provider: 'openai',
        request: turnRequest(),
        timeoutMs: 45_000,
      });
      expect(result.ok).toBe(true);
      // A 45-second timer per turn, uncleared, is 20 live timers in a default
      // run and a page that cannot be garbage collected.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
```
Mutation target: deleting `clearTimeout(timer)`.

### T3 — NEW: no listener accumulates on the caller's long-lived run signal
```ts
  it('leaves no abort listener on the caller signal once a turn settles', async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const added: unknown[] = [];
    const removed: unknown[] = [];
    const realAdd = signal.addEventListener.bind(signal);
    const realRemove = signal.removeEventListener.bind(signal);
    vi.spyOn(signal, 'addEventListener').mockImplementation(((...args: Parameters<typeof realAdd>) => {
      added.push(args[1]);
      return realAdd(...args);
    }) as typeof realAdd);
    vi.spyOn(signal, 'removeEventListener').mockImplementation(((...args: Parameters<typeof realRemove>) => {
      removed.push(args[1]);
      return realRemove(...args);
    }) as typeof realRemove);

    // The workspace holds ONE controller for a whole run, so a turn that does
    // not clean up after itself leaves one listener per turn behind.
    for (let turn = 0; turn < 3; turn += 1) {
      await runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: (async () => finishResponse('openai')) as typeof fetch,
        provider: 'openai',
        request: turnRequest(),
        signal,
        timeoutMs: 45_000,
      });
    }
    expect(added).toHaveLength(3);
    expect(removed).toEqual(added);
  });
```
The file's `afterEach` already calls `vi.restoreAllMocks()` (`:149-152`), so the spies are cleaned up. Mutation target: deleting `signal?.removeEventListener(...)` from `dispose`.

### T4 — NEW: the deadline does not fire early on an ordinary turn
Cheapest possible regression pin against an inverted comparison:
```ts
  it('does not disturb a turn that answers inside its deadline', async () => {
    vi.useFakeTimers();
    try {
      const pending = runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: (async () => finishResponse('gemini')) as typeof fetch,
        provider: 'gemini',
        request: turnRequest(),
        timeoutMs: 45_000,
      });
      await vi.advanceTimersByTimeAsync(0);
      const result = await pending;
      expect(result.ok).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
```

### Existing tests that must stay UNCHANGED and green (do not edit them)
- `agentBrowserProviderTurn.test.ts` wire-parity test ("puts byte-identical %s bytes on the wire as the Node responder") — it builds the handle directly with no `signal`, so it is untouched. If it goes red, the implementer wired a timer into `createAgentBrowserProviderResponderV1`, which is forbidden.
- The status-mapping table (`401/403/404/408/418/429/500/504`), the network-`TypeError` test, the invalid-request tests, the absent-key test, the cap test, the key-containment test, both dispose tests, and the import-graph guard (`:472-491`).
- **`src/ui/automation/runWorkspace/browserProviderTransport.test.ts` — ALL 11 tests, unchanged and untouched.** Especially `:129-135`, which asserts the exact five-field options object the seam passes. If it goes red, the implementer threaded `timeoutMs` from the seam; revert that.
- `src/ui/automation/runWorkspace/providerRecipientCopy.test.ts` — 6 tests, unaffected (this lane edits no `.tsx`).

### Commands
```
npx vitest run src/lib/automation/provider/agentBrowserProviderTurn.test.ts src/ui/automation/runWorkspace/browserProviderTransport.test.ts src/ui/automation/runWorkspace/providerRecipientCopy.test.ts --no-file-parallelism
npm run lint      # zero errors
npm run typecheck
npm run build
npm run docs:check
npx vitest run --no-file-parallelism    # full suite before handing back
```
Baseline for the three-file command is 43 passed; expect 47-48 after.

### Mutation audit the verifier must run (break source, require red, restore byte-identically)
1. `45_000` → `120_000` ⇒ T1 red.
2. delete `clearTimeout(timer)` ⇒ T2 red.
3. delete `signal?.removeEventListener(...)` ⇒ T3 red.
4. `new DOMException(..., 'TimeoutError')` → bare `controller.abort()` ⇒ T1's reason assertion red. (Deliberately tight: this mutant is behaviourally equivalent for the failure CODE on the fetch path and only diverges on the Gemini body-read path, which is why the reason is pinned directly.)
5. `Math.max(1, timeoutMs)` → `timeoutMs` ⇒ no test covers it; that is acceptable, it is a defensive mirror of the two siblings.
6. Pass `options.signal` instead of `deadline.signal` to `createAgentBrowserProviderResponderV1` ⇒ T1 red (the turn never settles → test times out).

## ADR and doc obligations

## Does AGENTS.md require an ADR for (A)? NO.

The binding rule is `AGENTS.md:346-348`: "**New agent authority requires an ADR first** (export, network, filesystem, spatial, cross-document, or any consent-model change) — follow the ADR 0004–0008 pattern: closed grammar, invariant proof, receipt."

Change (A) is the opposite of new authority on every clause:
- Not export / filesystem / spatial / cross-document — nothing in those surfaces is touched.
- Not network: it strictly NARROWS network reach. It adds no origin, no endpoint, no request; it aborts an in-flight one sooner. `CspBuildMode`'s `agentic` `connect-src` is unchanged.
- Not a consent-model change: the grant is minted, spent, and revoked by exactly the same code (`agentBrowserProviderConsent.ts` untouched); one grant unit still buys one turn and one turn still buys at most `MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN` = 3 dispatches. A deadline can only make a unit buy LESS.
- No taxonomy change: `'timeout'` already exists in `HOSTED_AGENT_TURN_FAILURE_CODES` (`hostedAgentTurnCore.ts:67`) and `AGENT_COMPANION_FAILURE_CODES` (`agentCompanion.ts:80`), and `browserProviderFailureCode` already returns it. Nothing downstream — budget, review, consent, witness, receipt, history — sees a value it has not always been able to see.

ADR 0046 says nothing about deadlines or retries (verified: zero hits for retry/timeout/deadline/429/rate in `docs/adr/0046-byo-key-browser-provider-transport.md`), so there is nothing to contradict and no amendment note is required. ADR 0029 likewise. **Write no ADR for (A); do not edit `docs/adr/`.**

## Does AGENTS.md require an ADR for (B)? YES — which is one reason to refuse it.

Same rule, `AGENTS.md:346-348`, on the "or any consent-model change" clause. Automatic transport retry:
- re-spends a bounded consent unit if placed at the seam (`browserProviderTransport.ts:126`), and
- falsifies the pre-consent transfer disclosure the operator reads before approving: `src/ui/automation/runWorkspace/AgentRunSettingsDisclosure.tsx:383` "there is no automatic transport retry", echoed at `docs/AUTOMATION.md:709`.
A change that makes a shipped consent disclosure untrue is squarely a consent-model change. It would need an ADR written BEFORE any code, plus edits to that disclosure copy, plus the arithmetic at `AgentRunSettingsDisclosure.tsx:378-379`. That is a different lane and a different decision, and it should not ride along inside a robustness fix.

## PLAN.md

Required by CLAUDE.md ("Then update the relevant milestone or improvement-phase entry in PLAN.md"). The relevant milestone is `## Frontier-agency M1 — BYO-key browser provider transport (2026-08-20) ✅` at `PLAN.md:9375-9482`. **Do NOT edit that section** — it is a shipped, verified record and other lanes may be reading it. **APPEND a new `## Frontier-agency M1a — the BYO-key dispatch deadline (2026-08-21) ✅` section at the very end of the file** (after `## IMP59 …`, currently ending at line 9809). Append-only keeps the parallel-worktree merge trivial.

## docs/

- `docs/AUTOMATION.md` — one bullet in `#### BYO-Key Browser Providers (agentic artifact)` (section starts line 1223). This is the only doc that describes the BYO-key route's runtime contract.
- `docs/ARCHITECTURE.md` — NOT required. It maps modules, not timeouts (its only timeout mention, `:242`, is IndexedDB's).
- `docs/USER_GUIDE.md` — NOT required. It has no BYO-key section at all (verified: zero hits for "agentic artifact" / "provider key" / "paste your own"). Do not open it.
- `docs/CAPABILITY_MATRIX.md`, `docs/DEPLOYMENT.md` — NOT required; they describe the artifact, not turn mechanics.
- `AGENTS.md` — NOT required; no guardrail, directory, or rule changes.
- `GIMP_ALGORITHMS.md` — irrelevant.

## .codex spec

CLAUDE.md requires the plan-first habit: `.codex/<id>-<slug>.md`. Recommended id/slug: `.codex/fa1a-browser-dispatch-deadline.md`, written by the ORCHESTRATOR before the lane starts (this scoping output is its content). **It is deliberately excluded from the lane's file-ownership list** — the lane must not author its own spec, and lane briefs live in a scratchpad outside the repo so nothing extra lands in the lane's commit.

## Regenerated artifacts

None. `npm run automation:manifest` / `automation:agent-kit` are NOT needed — no command, tool, registry, or capability surface changes. `automation:artifacts:check` should still pass untouched.

## File ownership

This lane owns exactly these paths and nothing else. `PLAN.md` is **excluded** by rule 2 even where
the scoping text below names it.

- /Users/josenunez/Projects/Photo Editor/src/lib/automation/provider/agentBrowserProviderTurn.ts
- /Users/josenunez/Projects/Photo Editor/src/lib/automation/provider/agentBrowserProviderTurn.test.ts
- /Users/josenunez/Projects/Photo Editor/docs/AUTOMATION.md
- /Users/josenunez/Projects/Photo Editor/PLAN.md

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

1. **THE identity assertion (highest risk).** `agentBrowserProviderTurn.test.ts` "hands the caller signal to the provider fetch and collapses an abort" asserts `expect(seen).toEqual([controller.signal])`. Vitest's `toEqual` does structural comparison, and at assertion time BOTH signals are aborted with the same reason — so this test could **pass structurally while the identity property it documents is gone**, i.e. a false green. The implementer must replace it deliberately (T0), not discover it via a red run. Reviewer: confirm the assertion block was actually rewritten and the comment updated.

2. **False timeouts on genuinely slow real turns — the one honest regression.** 45 s now covers up to three provider round-trips FROM THE PAGE, including uploading a consented preview data URL of up to ~1.4 MB (`MAX_HOSTED_AGENT_TURN_REQUEST_BYTES` = 2.5 MiB budget) over the operator's own connection to a reasoning model. Turns that used to finish slowly will now fail with `timeout` and, per `AgentRunWorkspace.tsx:5012-5031`, STOP the run — after the grant unit was already spent. This is the price of parity, and it is exactly the bound the hosted route already imposes on the same model doing the same work. See `openDecisions` — the owner may want a larger number.

3. **Gemini mid-body-read timeouts mis-coding.** If the implementer uses a bare `controller.abort()`, a deadline that fires while `parseBoundedGeminiJson` is reading gives `signal.reason` = an `AbortError` DOMException, which is still fine — but if they invent any non-DOMException reason (a plain `Error`, a string), `geminiNodeTransport.ts:338-340` `isCancellation` returns false and `:786-788` rewrites it into `terminalError(UnsupportedPartShape)`, surfacing as `provider-request-failed`. Silent, and only on one vendor, only on one timing window. T1's reason assertion is the guard.

4. **Listener accumulation on the run controller.** `AgentRunWorkspace.tsx:3026` creates ONE `AbortController` per RUN and every turn passes its signal. Forgetting `removeEventListener` in `dispose` adds one listener per turn — 20 per default run, each pinning a closure. Not fatal, but it is real and invisible. T3 guards it.

5. **Uncleared 45 s timers.** Forgetting `clearTimeout` leaves a live timer per turn; in the browser that keeps the page's timer queue and the closure alive, and in the test suite it can hold vitest workers open. T2 guards it.

6. **Coverage floor.** `vitest.config.ts` gates `{src/lib/**,src/state/**,src/model/**,...}` at statements 78 / branches 85 / functions 80 / lines 78. The new helper has three branches (`signal?.aborted`, the `??` default, `Math.max`). T1–T4 cover them; if the implementer skips tests the branch floor can move against them.

## What the implementer must NOT do

- **MUST NOT** pass `timeoutMs` (or any new field) from `browserProviderTransport.ts` into `runAgentBrowserProviderTurnV1`. `browserProviderTransport.test.ts:129-135` asserts the exact five-field options object. The default belongs inside the turn module.
- **MUST NOT** touch `src/ui/automation/runWorkspace/browserProviderTransport.ts`, `src/ui/automation/AgentRunWorkspace.tsx`, `src/ui/automation/runWorkspace/copy.ts`, `src/ui/automation/runWorkspace/AgentRunSettingsDisclosure.tsx`, `src/lib/automation/agent/agentBrowserProviderConsent.ts`, `hostedAgentTurnLimits.ts`, `hostedAgentTransport.ts`, or `agentCompanion.ts`.
- **MUST NOT** add a timer, deadline, or `AbortController` inside `createAgentBrowserProviderResponderV1` (lines 261-278). That function is the wire-parity seam compared byte-for-byte against the Node responders; the Node responders have no timer, and a timer there would make the parity claim false even if the assertion still passed.
- **MUST NOT** add any import to `agentBrowserProviderTurn.ts`. The transitive import-graph guard at `agentBrowserProviderTurn.test.ts:472-491` reads the file as text and walks every `from '…'`; anything reaching `providerResponderFactory` or matching `/anthropic/i` fails. The change needs zero new imports — `AbortController`, `setTimeout`, and `DOMException` are all globals.
- **MUST NOT** add an early `if (options.signal?.aborted) return { code: 'timeout', ..., providerRequestCount: 0 }`. It looks like an improvement and it silently changes the existing abort test's `providerRequestCount` from 1 to 0. Current behaviour is: the fetch is still entered and rejects immediately. Keep it.
- **MUST NOT** export `AGENT_BROWSER_PROVIDER_TURN_TIMEOUT_MS`. Both siblings keep theirs module-local (`agentCompanion.ts:44`, `hostedAgentTransport.ts:45`); the `timeoutMs` option is how tests reach it, exactly as `HostedAgentTurnRequestOptions.timeoutMs` does.
- **MUST NOT** add a per-dispatch deadline, or a retry, or a backoff, or a `Retry-After` header read, in any form. Any of those turns this into change (B) and needs an ADR first.
- **MUST NOT** delete or weaken any existing fail-closed test to make the run green (`AGENTS.md:343-345`). The only permitted edit to an existing test is T0, and it must end up strictly stronger (three assertions replacing one, all of the original mechanics kept).
- **MUST NOT** log the abort reason or the timeout. `eslint.config.js` sets `no-console: 'error'` across `src/**` (non-test), and `agentBrowserProviderTurn.ts:30-34` binds this module to "It appears in no return value, no thrown error, and no log."

## Cross-lane contention

- `PLAN.md` and `docs/AUTOMATION.md` are hot files any concurrent lane will also want. Mitigations, in order of preference: (1) let the orchestrator apply both edits after the lane merges, and shrink the lane to the two source files; (2) if the lane keeps them, PLAN.md must be **append-only at EOF** and the AUTOMATION.md edit must be a **single added bullet** — both then resolve trivially.
- `src/ui/automation/runWorkspace/copy.ts` will be wanted by the copy lane described in `groundTruth` §8 (`timeout` and `rate-limited` strings name "Gemini" and "the companion" on a route where both are wrong). Explicitly NOT in this lane's ownership; the two lanes are then conflict-free.
- `AgentRunWorkspace.tsx` is the repo's most contended file and any frontier-agency M2+ lane may hold it. This lane touching zero UI files is the main reason it parallelises cleanly.

## Open decisions (resolved by the orchestrator unless noted)

- THE NUMBER. 45_000 is recommended for exact parity with `TURN_TIMEOUT_MS` (agentCompanion.ts:44) and `HOSTED_TURN_TIMEOUT_MS` (hostedAgentTransport.ts:45), and it is defensible because the hosted route already imposes precisely this bound on the same model doing the same work with the same image. But those 45 s cover a loopback hop or a Supabase hop; the browser's 45 s covers the operator's own connection to api.openai.com, TLS setup included, for up to three round-trips, one of which may carry a ~1.4 MB preview. If the owner judges that too tight, the alternative is a browser-specific larger default (e.g. 90_000) with the parity claim explicitly downgraded to 'bounded, at a stated multiple of the hosted bound' in the module comment, the PLAN.md entry, and the AUTOMATION.md bullet. Changing the number later is a one-constant edit plus T1's two literals. I recommend shipping 45_000 and letting field evidence move it.
- WHOLE-TURN vs PER-DISPATCH. Recommended: whole-turn, because one companion/hosted POST already covers that route's up-to-three provider requests, so per-dispatch would give the browser route up to 135 s where the siblings get 45 s. The cost of whole-turn is that a slow first round eats the budget of the repair round. If the owner prefers per-dispatch, the parity argument that justifies this lane at all no longer holds, and the change needs its own rationale.
- SETTLEMENT GUARANTEE FOR NON-COOPERATIVE FETCHERS. The recommended implementation mirrors `hostedAgentTransport.ts` (abort only) and relies on the fetcher honouring the signal — true for the page's own `fetch`, and both vendor transports thread the signal into the fetch AND the bounded body read. `agentCompanion.ts:192-195` deliberately goes further with an explicit race, documenting 'a custom/injected fetch may never observe AbortSignal'. Adding that race here would guarantee settlement even against a hostile injected fetcher, at the cost of a second settle path and dispose-ordering hazards (`runAgentProviderTurnV1` keeps running after the race is lost). I recommend AGAINST it for this lane: it is not needed for parity, injected fetchers exist only in tests and cassette replay, and it doubles the surface a Codex lane can get wrong. Flagging it so the owner can overrule.

> **DEVIATION (implementation, 2026-08-21):** The abort-only design was not a whole-turn deadline.
> After the final provider response, `runAgentProviderTurnV1` awaits an AbortSignal-unaware WebCrypto
> response fingerprint at `src/lib/automation/agent/agentProviderTurn.ts:985`; a stalled digest could
> therefore hang indefinitely, and a slow digest could return success after 45 seconds. The browser
> boundary now races the normalized complete turn against a resolved abort outcome at
> `src/lib/automation/provider/agentBrowserProviderTurn.ts:470-477`, contains late rejection, prevents
> a post-deadline corrective dispatch at `:451-460`, and protects responder construction with the same
> cleanup `try`/`finally` at `:442-487`. Tests stall both an abort-ignoring fetcher and the final digest
> at `src/lib/automation/provider/agentBrowserProviderTurn.test.ts:427-495`, exercise a stalled Gemini
> body at `:531-563`, and pin constructor cleanup at `:616-650`. This is the explicit race the spec
> recommended against, built because current code falsified the premise that transport abort alone
> bounded the whole turn.

> **DEVIATION (implementation, 2026-08-21):** The suggested comment's claim that abort means provider
> bytes and quota "stop being spent" was stronger than a browser can prove: cancelling client fetch
> cannot retract bytes already received or guarantee provider-side generation/billing stops. The
> implemented contract states only the enforceable client-side guarantees at
> `src/lib/automation/provider/agentBrowserProviderTurn.ts:36-40`: the page signals cancellation and
> settles the whole local turn as `timeout`; the normalized race and repair gate quarantine late work
> at `:451-476`. The deadline reason tests also assert `instanceof DOMException` at
> `src/lib/automation/provider/agentBrowserProviderTurn.test.ts:419-420` rather than accepting any
> plain Error with a matching name.
- WHETHER TO BUNDLE THE COPY FIX. `copy.ts:152-153` (`timeout`) and `:147-148` (`rate-limited`) name Gemini and 'the companion' — wrong on both counts for an `openai-browser` run, and the deadline makes the `timeout` string materially more reachable. It is a PRE-EXISTING defect (both codes are already reachable via 408/504/429 provider statuses, pinned in the status-mapping test), so this lane does not create it. I recommend a SEPARATE copy lane routing both strings through `agentRunProviderRecipientLabelV1` (copy.ts:632-636) — PLAN.md:9476-9479 records the lesson from FA1 that over-correcting copy broke 61 unit tests, which is exactly why it should not ride inside a transport fix.

## A trap the scoping agent flagged specifically

`agentBrowserProviderTurn.test.ts`'s assertion `expect(seen).toEqual([controller.signal])` compares
signals **structurally**. Once your deadline wraps the caller signal, both signals are aborted with
the same reason at assertion time, so this test **can stay green while the identity property it
documents is gone** — a false green. Rewrite that assertion deliberately; do not discover it via a
red run, because you will not get one.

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
