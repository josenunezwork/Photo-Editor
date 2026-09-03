# AX27 — The taste ledger: the verdicts you already give, kept as numbers

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The owner's complaint about the agentic experience is friction, and one of its quieter forms is that
**the app cannot be taught by using it**. Every reviewed result ends in a human verdict — Keep or
Undo — and every Compare Options click is a human choosing a strength the model did not choose. Those
are the cheapest, truest preference signals the product will ever get, and they are free: the person
is already clicking. Today the Undo click sets a status string and is gone, and the strength pick
becomes a swapped proposal object and is gone.

There *is* a memory, and this is the part that makes the lane worth doing rather than merely nice.
`recordInteractiveRunOutcome` stores a kept result as a local exemplar, and the proposal card reads
it back to say **"Kept before on this device"** (`outcomeProjection.ts:77-84`). But the store refuses
anything whose `humanReview` is not `'accepted'` (`database.test.ts:255`), so it is **structurally
incapable of ever recording a rejection**. The consequence is a real, demonstrable mis-advice: undo
this class of edit four times, keep it once, and the app still tells you, on the next proposal, that
you kept this before. The only piece of learned advice the product has is one-sided by construction.

This lane builds the missing half. It is a closed, bounded, integer-only local ledger of the verdicts
already being given, and it spends that ledger in exactly one production place: **withholding an
endorsement it can no longer honestly make, and replacing it with the symmetric one.** It reorders
nothing, pre-selects nothing, proposes nothing, and sends nothing anywhere. That restraint is not
timidity; §1D shows there is almost nothing in this app that is actually rankable, and §3.6 argues
that a wrong prior whose only power is to withhold a note costs one absent sentence, while a wrong
prior that reorders options costs a wrong edit.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md`; then `docs/agents/spec-authoring.md`; then
   `.codex/north-star-agent-experience.md` **§2, §3, §4, §5, §7**; then
   `.codex/ax3-bundle-runway.md` **§3.5 (the per-lane byte contract)**; then
   `.codex/ax2-region-seam.md` §3 (the seam you are rebasing onto); then
   `.codex/ax7-trust-track-record.md` **§3.3 in full** — it owns the run-history derivation and
   explicitly refuses a per-class kept/undone rate, and §1D below explains why this lane does not
   contradict it. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins and you stop and say so
   in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Hand
   back the paragraph you would have written, in your final report.
3. **Do not touch any file outside §4 File ownership.** If you believe one must change, stop and say
   so in the report rather than widening the diff.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main`
   @ `102fb644` on 2026-08-27 and is still a hypothesis — and **AX0, AX2 and AX3 all land before
   you**, so every `AgentRunWorkspace.tsx` line number here will have moved. Re-derive by `grep`,
   never by line number. When a claim dies on contact, record it in *this file* as a dated
   blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line` and
   what you built instead. Do not silently build the specced design anyway, and do not silently
   substitute your own.
5. **Never weaken a fail-closed test to make it pass.** In particular `outcomeProjection.test.ts`
   and `database.test.ts:255` pin the positive-only memory boundary; this lane adds a second,
   separate signal beside it and must leave every existing assertion passing unedited.
6. **Never delete an `eslint-disable` comment.** `AgentRunWorkspace.tsx` carries exactly two, at
   `:5303` and `:6001` on today's tree; both have hand-written justifications and neither is near
   this lane's edits. Re-locate with `grep -n "eslint-disable"` after the Round-0 rebase.
7. **No new provider tool declaration, for any reason.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 used, headroom 2, **Frontier M6 owns the raise**. This lane is
   local persistence plus local copy and has no reason to go near it. If you believe otherwise, stop
   and escalate.
8. **Nothing this lane computes may cross the wire.** See §1G. A taste profile is closed-vocabulary
   integers; it is also not sent. Both halves are load-bearing and both are mutation-tested (§7 M6).
9. **Do not re-spec shipped work.** Read `.codex/north-star-agent-experience.md` §2 before claiming
   anything is absent. §1B below is this lane's own version of that table.
10. **Add no new region mount.** `AgentRunWorkspace.regions.test.ts` pins an exact owner list over
    18 marker strings across `runWorkspace/**.tsx` plus the parent, and a module that merely *quotes*
    one of them **in a comment** turns it red. This lane's design (§3) deliberately mounts no new
    JSX in a region file for exactly this reason.

---

## 1. Evidence

### 1A — The two verdict handlers, and what each already holds

- `keepReviewedResult`, `AgentRunWorkspace.tsx:6264-6336` (`useCallback`, async). It reads
  `resultEligibilityRef.current`, maps it with `OUTCOME_TOOL_MAP[eligibility.tool]`, re-checks eight
  identity fences, and then **branches on the opt-in checkbox**, `:6286`:
  ```ts
  if (!rememberKeptResult) {
    …setCheckpointStatus(CHECKPOINT_STATUS_COPY['result-kept-memory-off']);
    …addTimeline('result-kept', 'ok');
    return;
  }
  ```
- `undoReviewedResult`, `AgentRunWorkspace.tsx:6338-6384` (sync). Same eligibility fences, then
  `live.undo()`, a post-condition check, `detachRunAuthority(…)`, and
  `addTimeline('result-undone', 'ok')` at `:6382`. **It records nothing anywhere.** That is the hole.
- Both handlers have the operation class in hand without any new plumbing:
  `resultEligibilityRef` is declared at `:1067-1079` and carries `readonly tool: string` at `:1077`;
  `OUTCOME_TOOL_MAP` (`runWorkspace/outcomeProjection.ts:31-68`) maps each of the ten mutation tools
  to a closed `AgentOperationClassV1` `capabilityId`.
- `addTimeline` sets the status code as a side effect (`:1226-1237`, `setStatusCode(code)` at
  `:1234`), so `'result-kept'` and `'result-undone'` both become the run's `terminalStatus` in run
  history (`:7210`); `AgentRunWorkspace.test.tsx:2609` pins `expect(entry.terminalStatus).toBe('result-kept')`.

### 1B — What is already shipped here — do NOT rebuild it

| assumed missing | reality | the real delta |
| --- | --- | --- |
| Nothing consumes the "remember kept result" checkbox in the single-document lane | **False.** `AgentRunDecisionRegion.tsx:377-382` renders `<AgentPlanningExampleOptIn checked={rememberKeptResult} …>`; `AgentRunWorkspace.tsx:6297-6320` writes an exemplar through `recordInteractiveRunOutcome`; `:1124-1143` reads exemplars back and sets `proposalOutcomeMemory` | The record is **accept-only** and **parameter-free** (`parameters: []` at `:6285`), so it holds no direction and no rejection |
| There is no local few-shot memory | **Ships.** `src/lib/automation/project/memory/` — `OutcomeExemplarV1` (`types.ts:154-163`), 90-day retention `OUTCOME_EXEMPLAR_RETENTION_MS` (`types.ts:19`), quotas `maxOutcomeExemplars: 512` / `maxOutcomeExemplarsPerSkillVersion: 32` (`database.ts:46-52`), deterministic ranking `rankOutcomeExemplarsV1` (`ranking.ts:41-63`) capped at `MAX_RANKED_OUTCOME_EXEMPLARS = 3` | It cannot store a rejection: `recordInteractiveRunOutcome` returns `ineligible` for `humanReview: 'not-accepted'` (`database.test.ts:255`) |
| Nothing derived from local memory ever reaches a provider | **False, in the project lane.** `providerOutcomeExemplarProjectionV1` (`ranking.ts:106-129`) is called from `FullProjectRequestWorkspace.tsx:1329-1333` and lands in `projectIntentCompanion.ts:37` as `outcomeExamples` | The **interactive** lane sends nothing; extending it is §2's ADR question |
| The proposal card already reports outcome history | **It reports one bit, deliberately data-free.** `outcomeProjection.ts:76-84`: heading `'Kept before on this device'`, and the interface comment says *"Presentation-only copy. It intentionally has no provenance or outcome data."* | It is one-sided, so it can endorse a class you have repeatedly rejected |
| A per-operation-class outcome derivation is missing | **AX7 lands one in Round 1** — `agentDelegationTrackRecord.ts`, per-class `mutationAttempts/applied/rejected/failed/skipped/repairReverted` over run history | AX7 §3.3 **explicitly refuses** a per-class `kept`/`undone` rate because the human verdict is not journalled per mutation. AX27 does not derive it either — it **records it at the moment it is given** (§3.3), which is a different mechanism, not a duplicate |

### 1C — The signals that evaporate today

- **Undo.** `undoReviewedResult` (`:6338-6384`) writes to no store. The only trace is
  `terminalStatus: 'result-undone'` on a run-history row, which AX7 counts at run level as
  `humanUndoneRuns` and which carries no class attribution.
- **The Compare-Options pick.** `selectStrengthVariant` (`AgentRunWorkspace.tsx:6734-6820`) receives
  a `ProposalStrengthVariantEntryV1` whose `scalePercent` is one of the closed
  `PROPOSAL_STRENGTH_VARIANT_SCALES_PERCENT = [50, 100, 150]`
  (`proposalPreviewCoordinator.ts:239-240`), rebuilds a frozen `PendingProposalReview` at `:6787-6805`
  — carrying `actionId: pending.actionId` and `resolve: pending.resolve` unchanged — and writes
  nothing durable. The tier labels are local: `optionTier` at `AgentCandidateContactSheet.tsx:121-125`
  maps 50 → `Subtle`, 100 → `Proposed`, otherwise `Strong`.
- **Keep with the checkbox off.** `:6286-6294` returns before the memory write. The Keep is real, the
  record is not.

### 1D — Four falsifications: most of what the brief asked to re-rank is not rankable

This section exists because the lane's stated goal is "re-rank what the agent proposes", and the
working tree does not offer the lists that would need.

1. **"Every Keep, Undo, Revise and Compare-Options pick already computes a parameter delta" — false
   twice over.** `proposalParameterDeltas` (`runWorkspace/proposalReview.ts:188-218`) is called from
   exactly one site, `AgentRunWorkspace.tsx:4721`, for the *approved* proposal's result-review diff.
   It never populates `beforeValue`: it only ever pushes `Object.freeze({ parameter, afterValue })`
   at `:192-199`. `AgentDiffViewerParameterDelta.beforeValue` is optional (`AgentDiffViewer.tsx:42`)
   and `grep -rn "beforeValue" src/` finds it set **only in tests**. The chips are an after-value
   list, not a delta.
2. **"Revise" is not a revise.** `view.actions.revise` renders a button labelled **`Start Over`**
   (`AgentConversationThread.tsx:79`), and `AgentRunWorkspace.test.tsx:1370` describes it as
   "revise preserves the editable goal draft but revokes its preview and proposal authority". It
   carries no parameter change and therefore no preference signal.
3. **Compare Options is not a rankable list.** It is a fixed, closed, *monotone* triple
   {`Subtle`, `Proposed`, `Strong`} rendered in scale order as a radio group with wrap-around arrow
   navigation (`AgentCandidateContactSheet.tsx:222`, `:265`), whose initial selection is pinned to
   the exact proposed option — `variants.find((variant) => variant.scalePercent === 100) ?? variants[0]`
   at `:157`, with a props comment at `:108-109`: *"Focus lands on the exact Proposed option when the
   comparison opens."* Reordering a monotone strength scale would be a legibility regression, and
   re-defaulting it silently substitutes the ledger's choice for the model's at the exact moment a
   hurried human presses Apply.
4. **"Preflight suggestions" are two items.** `DRAFT_STARTERS` is
   `AGENT_CAPABILITY_STARTERS_V1.filter((starter) => Boolean(starter.goal))`
   (`runWorkspace/GoalComposer.tsx:189-190`). Of the ten starters in
   `agentCapabilityStarters.ts:66-207`, exactly **two** carry a `goal`: `improve-tone-and-color`
   (`:75`) and `organize-layer-stack` (`:88`). Re-ranking a two-item list is not a feature.

**Conclusion: the value of this lane is not ordering. It is (i) capturing the negative verdict that
today evaporates, and (ii) spending it to stop the one wrong thing the app currently says.**

### 1E — Storage and erase, with an exact in-tree precedent

`agentOperationPolicyStore.ts:1-15` states the rule verbatim: `localStorage`, not IndexedDB, *"and
the reason is the local erase path: `isGimpshopKey` in `src/lib/hosted/localPrivacy.ts` matches every
key starting `gimpshop:` or `gimpshop.`, so Erase Local Data covers this policy with zero edits to a
file outside this lane. An IndexedDB store would instead require appending a name to the
hand-maintained `PRIVATE_DATABASES` list."* That list is `localPrivacy.ts:19-27`;
`isGimpshopKey` is `:29-31` and `clearGimpshopStorage` `:33-39`. The same module's guarded
`ambientStorage()` (`agentOperationPolicyStore.ts:37-45`) try/catches on **property access**, not
just `getItem`, because a browser that blocks storage throws on the former.

### 1F — Contention, and why this lane can share Round 6

`AgentRunWorkspace.tsx` is 8,060 lines and is one contention unit with its regions
(north-star §3.3). `AgentRunWorkspace.regions.test.ts:17-40` builds its universe from
`AgentRunWorkspace.tsx` **plus every non-test `.tsx` under `runWorkspace/`**, and
`REGION_MEMBERSHIP` at `:42-69` pins an exact owner for 18 marker strings. This lane adds **no JSX
mount to any region file** (§3), so it touches neither that matrix nor the three unexported region
props interfaces nor the parent's three call sites. `AgentRunHistoryPanel.tsx` (968 lines) lives at
`src/ui/automation/`, **outside** that universe, and already owns the local-data controls this
lane extends — `Clear All Stored Runs` at `:707-713`, behind the existing
`pendingConfirm`/`ConfirmDialog` pattern.

### 1G — The wire rule, stated exactly

`agentPolicyFeedback.ts:1-9` is ADR 0031's closed vocabulary: the hint id resolves to a fixed local
string harness-side and *"NO free text ever crosses the wire"*. `docs/AUTOMATION.md:1466` states the
companion rule for the operator's own words: *"A saved-selection name is user-authored text, and no
user-authored text travels provider-ward"*. `docs/AUTOMATION.md:812` says the run-history goal text
*"is never uploaded, never added to receipts or handoffs"*. The consent copy that names a recipient
is pinned by `runWorkspace/providerRecipientCopy.test.ts` — `:63-68` scans **every** non-test `.tsx`
under `src/` for inline company names in a consent or transfer sentence.

---

## 2. Authority

**Part (a) — the local ledger and the two-sided advisory: in charter, no ADR.**

It mints no tool, changes no policy code, grants nothing, executes nothing, and sends nothing. Its
one production effect is to **withhold** an endorsement and show a symmetric local note — movement
toward *more* human deliberation, which is the direction ADR 0014's tighten-only posture already
permits without ceremony. It persists integers under a `gimpshop:` key already swept by Erase Local
Data (§1E). North-star §4 assigns ADRs 0058-0065 and **assigns none to AX27**; this lane mints none.
If you find yourself wanting one, that is the signal that you have drifted into part (b).

**Part (b) — injecting a taste prior into the provider request: DO NOT SHIP IT. Recommend (a) only.**

The recommendation is explicit, and here is the argument the orchestrator should weigh.

1. **It is a new disclosure, not an extension of an old one.** The existing provider-ward projection
   (`ranking.ts:106-129` → `FullProjectRequestWorkspace.tsx:1329-1333`) sends *accepted exemplars* in
   the **project-request** lane only. Part (b) would send a *derived behavioural profile* — including
   what the operator has **rejected** — in the **interactive** lane, which today sends no memory at
   all. "A precedent exists in a different lane for a different signal" is not consent.
2. **It would require editing consent copy that is pinned.** ADR 0046's consent card names the exact
   recipient and the exact bytes; `providerRecipientCopy.test.ts` exists because an `openai-browser`
   run once asked the operator to approve sending a preview to Google Gemini. Adding a new byte class
   to that sentence is precisely the change that file guards.
3. **The benefit is unmeasured and the app cannot measure it.** North-star §9 states plainly that
   nothing in AX measures whether a frontier model produces good photo edits, and that FA7 remains
   the only instrument that could. Shipping a privacy-visible disclosure to buy an unmeasured
   improvement is a bad trade in that order.
4. **(a) is strictly cheaper and strictly reversible.** A local ledger can be deleted by the person
   who made it, in their browser, with no third party holding a copy.

**If the owner later wants (b), it needs its own ADR number assigned by the orchestrator** (the
north-star's 0058-0065 are spoken for and 0047-0053 are reserved for Frontier M2-M7), and that ADR
must decide: opt-in by default-off, the exact closed integer schema that crosses, whether *rejection*
counts may cross at all, the consent-sentence wording, and the inspect surface that shows the
operator the exact bytes before the first request. Do not draft it in this lane.

**Hard rule, restated because it is the one that cannot be argued around:** whatever ships, nothing
user-authored and free-text may cross the wire. A taste profile is closed-vocabulary integers keyed
by a closed operation-class enum, or it does not exist.

---

## 3. The decision

### 3.1 `agentTasteLedger.ts` — a closed, bounded, integer-only record

Pure module, no storage, no React, no `Date.now()` in the record. *Suggested* shape:

```ts
export const AGENT_TASTE_LEDGER_SCHEMA_V1 = 1 as const;
/** Saturating cap per counter; reaching it halves every counter in the row (§3.6). */
export const MAX_AGENT_TASTE_COUNT_V1 = 255;
/** No direction is reported below this many decisions in a row. */
export const AGENT_TASTE_MIN_SAMPLE_V1 = 5;

export interface AgentTasteClassRowV1 {
  readonly operationClass: AgentOperationClassV1;   // agentOperationAllowlist.ts:21-45, 24 ids
  readonly kept: number; readonly undone: number;
  readonly picks50: number; readonly picks100: number; readonly picks150: number;
}
export interface AgentTasteLedgerV1 {
  readonly schemaVersion: typeof AGENT_TASTE_LEDGER_SCHEMA_V1;
  readonly kind: 'agent-taste-ledger-v1';
  /** Ordered by AGENT_OPERATION_CLASS_IDS_V1 so the output carries no implied ranking. */
  readonly rows: readonly AgentTasteClassRowV1[];
}

export type AgentTasteDirectionV1 = 'net-kept' | 'net-undone' | 'unknown';
export function agentTasteDirectionV1(l: AgentTasteLedgerV1 | null, c: string): AgentTasteDirectionV1;

export type AgentTasteStrengthLeanV1 = 'prefers-subtle' | 'prefers-proposed' | 'prefers-stronger' | 'unknown';
export function agentTasteStrengthLeanV1(l: AgentTasteLedgerV1 | null, c: string): AgentTasteStrengthLeanV1;

export function recordAgentTasteVerdictV1(l, operationClass, verdict: 'kept' | 'undone'): AgentTasteLedgerV1;
export function recordAgentTasteStrengthPickV1(l, operationClass, scalePercent: 50 | 100 | 150): AgentTasteLedgerV1;
export function parseAgentTasteLedgerTextV1(text: unknown): AgentTasteLedgerV1 | null;
export function serializeAgentTasteLedgerV1(l: AgentTasteLedgerV1): string;
```

Binding properties, whatever the final names:

- **Integers only, no floats anywhere in the output**, matching `agentRunInsights.ts`'s basis-point
  convention and `ranking.ts`'s band discipline. No timestamps, no ids, no digests, no free text, no
  document/layer/run identity. The whole document is ≤ 24 rows × 5 small integers.
- **Closed keys.** `operationClass` is re-validated with `parseAgentOperationClassV1`
  (`agentOperationAllowlist.ts:51-55`); an unknown class is dropped, never coerced.
- **Direction fences.** `agentTasteDirectionV1` returns `'unknown'` unless `kept + undone >=
  AGENT_TASTE_MIN_SAMPLE_V1`; it returns `'net-undone'` iff `undone > kept`, `'net-kept'` iff
  `kept > undone`, and **`'unknown'` on a tie**. `agentTasteStrengthLeanV1` returns `'unknown'`
  unless the three picks sum to ≥ the same minimum **and** one tier is a strict plurality.
- **Pure and deterministic.** Same inputs in any order produce a deeply equal, deep-frozen result.
- **Reading never writes.** A malformed stored document parses to `null` and stays on disk, exactly
  as `agentOperationPolicyStore.ts:12-14` requires, so the operator can still inspect or clear it.

### 3.2 `agentTasteLedgerStore.ts` — the only storage-touching module

A near-transliteration of `agentOperationPolicyStore.ts`, and deliberately so: key
`gimpshop:agentTasteLedger` (`gimpshop:camelCase`), `localStorage` not IndexedDB for the erase-path
reason quoted in §1E, `ambientStorage()` guarded on property access, and a coded refusal
(`taste-storage-unavailable` | `taste-storage-write-failed`) on every uncertain state whose
documented fallback is **the empty ledger**, i.e. today's behaviour. Storage failure must never
affect a run: every write is best-effort and every read resolves to `null`.

### 3.3 The three write points — three one-line calls, no new mounts

All three are `void`-returning, fire-and-forget, and wrapped so a throw can never reach a decision
path. All three reach the ledger through `await import()` (§3.7 explains why).

| site | today | add |
| --- | --- | --- |
| `keepReviewedResult`, `AgentRunWorkspace.tsx:6264` | maps `OUTCOME_TOOL_MAP[eligibility.tool]` at `:6266` | record `kept` for `map.capabilityId`, **before** the `rememberKeptResult` branch at `:6286`, so a Keep counts even with the planning-example checkbox off |
| `undoReviewedResult`, `:6338` | `addTimeline('result-undone', 'ok')` at `:6382` | record `undone` for `OUTCOME_TOOL_MAP[eligibility.tool]`, **only inside the proven-revert branch** (`:6380-6382`) — an unverified revert (`:6378`) is not a verdict |
| `selectStrengthVariant`, `:6734` | builds the swapped review at `:6787-6805` | record `selectedVariant.scalePercent` for the class of `pending.proposal.tool`, only on the `selection.code === 'selected'` path |

**The Keep write is deliberately independent of the opt-in checkbox.** That checkbox
(`AgentPlanningExampleOptIn`, `AgentRunDecisionRegion.tsx:377-382`) governs whether a *few-shot
exemplar* is stored for the planner — a different artifact with different consequences. The taste
counter is a local UI preference tally that never leaves the device and is not a planning input.
State this in the report; if the orchestrator or `AGENTS.md` disagrees, gate it and say so.

### 3.4 The one production read: the advisory stops being one-sided

`runWorkspace/outcomeProjection.ts:108-115` currently returns the "Kept before on this device" note
whenever the newest exemplar matches the proposal's class. Add a **third argument** carrying the
direction, and a second, symmetric presentation:

- `'net-undone'` → **suppress** the kept note; return the new `'Undone before on this device'` note
  instead. Copy is the implementer's, subject to: local, single sentence, symmetric in tone with the
  existing body string, and it must repeat that the note *"does not approve, alter, or run the
  current proposal."*
- `'net-kept'` and `'unknown'` → **today's behaviour, byte for byte.** The existing pins in
  `outcomeProjection.test.ts:29-34` must pass unedited.

The parameter's type is the literal union `'net-kept' | 'net-undone' | 'unknown'` **declared inline
in `outcomeProjection.ts`**, with a comment naming `agentTasteLedger.ts` as its source of truth, so
there is **no runtime import edge** from the workspace's eager graph into the learning chunk. A test
pins the two unions equal by exhaustive switch (§6.7); test imports do not affect the chunk graph.

The caller is the existing async advisory effect at `AgentRunWorkspace.tsx:1124-1143`, which already
does `listInteractiveOutcomeExemplars(query.capabilityId).then(…)` with a live-identity guard
(`pendingProposalReviewRef.current !== pending` → bail). Load the ledger in the same promise chain.
Its comment at `:1122-1123` — *"The advisory read is tied to one exact review object"* — is the
contract you inherit; a late ledger read must not survive a swap, resolution, document change, or
unmount. Note `selectStrengthVariant` already calls `setProposalOutcomeMemory(null)` at `:6803`.

### 3.5 Inspect and reset — an acceptance criterion, not a nicety

In `AgentRunHistoryPanel.tsx`, beside `Clear All Stored Runs` (`:707-713`), add a counted disclosure
listing **only the rows with a nonzero counter**: the class id, `kept`, `undone`, the three pick
counts, and the derived direction/lean words. Plus one destructive control — *suggested* label
**"Forget Learned Preferences"** — routed through the existing `pendingConfirm` / `ConfirmDialog`
pattern the panel already uses. The empty state must say so calmly and must not imply a failure.

The panel is the right home because it is already the operator's local-data surface, and because it
sits outside the region-membership universe (§1F). Everything rendered is a local integer or a local
enum word; no model-authored string, no goal text.

### 3.6 The honest failure mode, and the design that answers it

**A taste prior that is wrong is worse than none, and it degrades silently.** Five answers, in
descending order of how much work they do:

1. **The only production power the prior has is to withhold an endorsement.** It never changes what
   the agent proposes, never reorders a list, never pre-selects an option, never touches authority,
   budget, or the trust dial. A wrong prior therefore costs you one absent sentence. A prior that
   reordered options would cost you a wrong edit. This is the whole safety argument and it is why
   §3.7 refuses the ordering work the brief asked for.
2. **Minimum sample, and ties are `unknown`.** Nothing is reported below five decisions in a class,
   and an even split reports nothing.
3. **Bounded with implicit decay.** When any counter in a row reaches `MAX_AGENT_TASTE_COUNT_V1`,
   halve every counter in that row (integer division, floor). The ledger stays small, and a person
   whose taste changes is not outvoted forever by a year-old opinion.
4. **Inspect and reset (§3.5), plus the free Erase Local Data path** (§1E).
5. **It is visible where it acts.** The note the ledger suppresses and the note it substitutes are
   both on the proposal card, in plain words, at the moment of decision.

### 3.7 Deliberately NOT done, each with its reason

- **No reordering, re-defaulting, or annotating of the Compare Options sheet.** §1D.3: a monotone
  three-tier scale with a pinned `Proposed` initial selection and wrap-around arrow navigation. The
  strength lean is captured and is readable in the inspect panel; wiring it to the sheet is a
  follow-up for a lane that owns `AgentCandidateContactSheet.tsx`.
- **No reordering of the starter chips.** §1D.4: two items.
- **No provider request change of any kind.** §2 part (b).
- **No new IndexedDB store, and no edit to `AutomationMemoryDatabase`.** §1E; and touching
  `project/memory/database.ts` would put this lane on the same file as the shipped exemplar path
  whose accept-only boundary is pinned.
- **No change to the exemplar memory's accept-only rule.** `database.test.ts:255` stays exactly as
  it is. This lane sits *beside* that store, not inside it.
- **No timestamps, no per-run identity, no digests.** They buy nothing here and every one of them is
  a fingerprinting surface in a file the operator is invited to inspect.
- **No threshold that graduates trust.** That is ADR 0065 and AX24. This ledger reports; it judges
  nothing about authority.

### 3.8 Bundle — the byte contract this lane signs

Per `.codex/ax3-bundle-runway.md` §3.5: measure before the first edit and after the last with
`npm run build` then `npx vite-node scripts/check-bundle-budget.ts`, and quote **all five numbers and
the delta on each**. The program's arithmetic is ~0.65 kB gzip per lane; **this lane's target is
≤ 1.5 kB gzip total, and > 2 kB stops and escalates to the orchestrator.** Do not raise a fence.

Root choice by who fetches (AX3 rule 3): `agentTasteLedger.ts` and `agentTasteLedgerStore.ts` are
reached **only** through `await import()` from the workspace's async advisory effect, the three
verdict handlers, and the history panel's disclosure — so they belong in the reserved
**`agent-learn-lazy/`** root, pinned by **exact** path in `MANUAL_CHUNK_SOURCE_PINS`
(`vite.config.ts:204`), added at the moment those files exist (a dead pin fails the gate). The copy
added to `outcomeProjection.ts` and `AgentRunHistoryPanel.tsx` stays in `agent-lazy/`; both roots are
charged to the same 300 kB `ON_DEMAND_JS_GZIP_BUDGET_BYTES` fence (`check-bundle-budget.ts:188`)
after AX3, so placement is about attribution, not relief. **Nothing this lane adds may be statically
imported by a precached chunk** (`check-bundle-budget.ts:842-876`).

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/agent/agentTasteLedger.ts` *(new)*
- `src/lib/automation/agent/agentTasteLedger.test.ts` *(new)*
- `src/lib/automation/agent/agentTasteLedgerStore.ts` *(new)*
- `src/lib/automation/agent/agentTasteLedgerStore.test.ts` *(new)*
- `src/ui/automation/runWorkspace/outcomeProjection.ts`
- `src/ui/automation/runWorkspace/outcomeProjection.test.ts`
- `src/ui/automation/AgentRunWorkspace.tsx` *(the four call sites in §3.3/§3.4 and their imports **only** — no new JSX, no region props change)*
- `src/ui/automation/AgentRunHistoryPanel.tsx`
- `src/ui/automation/AgentRunHistoryPanel.test.tsx`
- `vite.config.ts` *(**add-only**: exact `MANUAL_CHUNK_SOURCE_PINS` entries for the two new modules under `agent-learn-lazy`; change nothing else in the file)*
- `docs/AUTOMATION.md` *(one paragraph: what is stored, that it never leaves the device, and the two ways to erase it)*
- `CHANGELOG.md` *(`[Unreleased]`)*
- `.codex/ax27-taste-ledger.md` *(this file — deviation blockquotes only)*

Everything else is out of bounds, and these in particular: `PLAN.md`, `AGENTS.md`, `docs/adr/**`,
`src/lib/automation/project/memory/**`, `src/lib/automation/provider/**`,
`src/lib/automation/agent/agentPolicyFeedback.ts`, `agentProviderTurn.ts`, `agentRunHistoryStore.ts`,
`agentDelegationTrackRecord.ts` (AX7), `src/lib/hosted/localPrivacy.ts`,
`AgentCandidateContactSheet.tsx`, `runWorkspace/GoalComposer.tsx`, every
`runWorkspace/AgentRun*Region.tsx`, `AgentRunWorkspace.regions.test.ts`,
`runWorkspace/providerRecipientCopy.test.ts`, `FullProjectRequestWorkspace.tsx`, and
`scripts/check-bundle-budget.ts`. If you believe one must change, **stop and say so in the report**.

## 5. Out of scope — with reasons

1. **Any provider request change.** §2 part (b). It is a consent change, it needs an ADR number this
   lane was not given, and its benefit is unmeasured by an instrument this repo does not have.
2. **Re-ranking Compare Options, or changing its default selection.** §1D.3 — monotone scale, pinned
   `Proposed` default and focus contract at `AgentCandidateContactSheet.tsx:108-109`, `:157`.
3. **Re-ranking the starter chips.** §1D.4 — `DRAFT_STARTERS` has two entries.
4. **Widening `recordInteractiveRunOutcome` to accept rejections.** `database.test.ts:255` pins the
   refusal; the exemplar store feeds a provider projection in the project lane
   (`FullProjectRequestWorkspace.tsx:1329-1333`), so admitting rejections there would change what
   crosses the wire as a side effect. That is precisely the accident this lane must not have.
5. **Per-class kept/undone derived from run history.** AX7 §3.3 examined it and refused it with a
   reason (the verdict is not journalled per mutation). AX27 records at event time instead; do not
   also derive, and do not import `agentDelegationTrackRecord.ts`.
6. **A parameter-level taste model** (e.g. "you prefer opacity around 60%"). `proposalParameterDeltas`
   emits after-values with no `beforeValue` (§1D.1), so there is no delta to learn from without new
   capture. Real, noted, and a separate lane.
7. **Populating `beforeValue` on the diff chips.** Worth doing and visible in
   `AgentDiffViewer.tsx:101-102`, which already renders `before → after`. It is a diff-viewer lane.
8. **Any trust, autonomy or review-deferral effect.** ADR 0065 / AX24 own that.
9. **Correcting the ideation's claim that nothing consumes the "remember kept result" checkbox.**
   It is false (§1B row 1); the orchestrator owns the record. Put it in your report.

## 6. Acceptance criteria

1. The ledger document is closed and numeric. *Check:* `serializeAgentTasteLedgerV1` output for a
   fully-populated ledger matches `/^[-0-9a-zA-Z_":,{}\[\] ]+$/` and contains none of the substrings
   `goal`, `prompt`, `layer`, `document`, `run-`, `action-`, `sha256`; a test asserts it.
2. `parseAgentTasteLedgerTextV1` rejects an unknown operation class, a negative count, a
   non-integer, a count above `MAX_AGENT_TASTE_COUNT_V1`, a duplicated class row, and a wrong
   `schemaVersion` — returning `null` for each. *Check:* six assertions in
   `agentTasteLedger.test.ts`.
3. Direction fences hold. *Check:* `agentTasteDirectionV1` returns `'unknown'` at 4 decisions,
   `'unknown'` at 3–3, `'net-undone'` at 2 kept / 4 undone, `'net-kept'` at 4 kept / 2 undone.
4. Saturation halves rather than clamps. *Check:* recording `kept` at `MAX_AGENT_TASTE_COUNT_V1`
   yields a row whose every counter is the floor-half of its previous value, and the direction is
   preserved across the halving.
5. Reading never writes. *Check:* a recording `Storage` double proves `load()` on a malformed value
   performs zero `setItem`/`removeItem` calls and the stored string is unchanged.
6. Storage failure is inert. *Check:* a `Storage` double whose `setItem` throws leaves
   `keepReviewedResult` and `undoReviewedResult` behaving identically to today (same status copy,
   same timeline code) in `AgentRunWorkspace` tests.
7. The advisory is two-sided and otherwise unchanged. *Check:* `outcomeProjection.test.ts` asserts
   (a) `'net-kept'` and `'unknown'` reproduce the existing `OUTCOME_MEMORY_PRESENTATION` object
   exactly, (b) `'net-undone'` returns the new note, and (c) an exhaustive `switch` over the inline
   union imported from `agentTasteLedger.ts` compiles — which is what pins the two unions equal.
8. The Undo verdict is recorded only on a proven revert. *Check:* a test that forces the
   `revert-unverified` branch (`AgentRunWorkspace.tsx:6378`) asserts the ledger is unchanged.
9. Inspect and reset exist and work. *Check:* an `AgentRunHistoryPanel.test.tsx` case renders a
   populated ledger, asserts the counts are on screen, clicks the reset control, confirms in the
   dialog, and asserts the stored key is gone and the empty state is shown.
10. No region mount was added. *Check:* `git diff --stat` shows no change under
    `src/ui/automation/runWorkspace/AgentRun*Region.tsx`, and
    `npx vitest run src/ui/automation/AgentRunWorkspace.regions.test.ts` passes untouched.
11. Nothing new crosses the wire. *Check:* `grep -rn "agentTasteLedger" src/lib/automation/provider src/lib/automation/agent/agentProviderTurn.ts src/ui/automation/FullProjectRequestWorkspace.tsx`
    returns nothing, and `npm run agent:parity:check` plus
    `npx vitest run src/ui/automation/runWorkspace/providerRecipientCopy.test.ts` are green.
12. The byte contract is honoured. *Check:* the report quotes the five budget numbers before and
    after, names `dist/agent-learn-lazy/<file>` and its gzip size, and states the total delta;
    > 2 kB was escalated rather than landed.
13. The full gate sweep is green and the baselines held: `npm run lint` (**0 errors, ≤ 33
    warnings**) · `npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism`
    (**871 files / ~11,158 tests / 1 skip**, plus this lane's additions) ·
    `npx vite-node scripts/check-bundle-budget.ts` · `npm run docs:check` ·
    `npm run automation:check` · `npm run automation:artifacts:check` · `npm run agent:parity:check` ·
    `npm run ui:contract:check` · `npm run test:e2e:agent-run`. **Never run
    `test:e2e:agent-run:live` — it is billed.**

## 7. Verification

Produce the mutation script and run it. A new assertion that has never been red is not trusted here.
Break the source, confirm the exact named red, restore **byte-identically**, and record the sha256 of
the restored file.

- **M1 — the minimum-sample fence is removed.** Delete the `kept + undone >= AGENT_TASTE_MIN_SAMPLE_V1`
  guard in `agentTasteDirectionV1`. **Expected red:** criterion 3's "returns `'unknown'` at 4
  decisions" assertion in `agentTasteLedger.test.ts`.
- **M2 — a tie becomes a verdict.** Change `undone > kept` to `undone >= kept`. **Expected red:**
  criterion 3's 3–3 tie assertion. This is the mutation that proves ties are load-bearing rather
  than incidentally correct.
- **M3 — the advisory ignores the direction.** In `outcomeProjection.ts`, drop the new argument from
  the branch so the kept note returns unconditionally. **Expected red:** criterion 7(b).
- **M4 — the suppression over-fires.** Invert it so `'unknown'` also suppresses. **Expected red:**
  criterion 7(a) — the existing pinned `OUTCOME_MEMORY_PRESENTATION` case. This proves the change is
  conservative on no evidence, which is the property §3.6 rests on.
- **M5 — an unproven revert counts as a verdict.** Move the `undone` write in `undoReviewedResult`
  out of the proven branch (`AgentRunWorkspace.tsx:6380-6382`) to just after `eligibility.used = true`
  at `:6360`. **Expected red:** criterion 8.
- **M6 — the wire fence.** Add `import { agentTasteDirectionV1 } from '@/lib/automation/agent/agentTasteLedger';`
  to `src/lib/automation/provider/projectIntentCompanion.ts` and reference it. **Expected red:**
  criterion 11's `grep`, and — **report which, because it matters** — whether any *test* also goes
  red. If only the `grep` fails, say so plainly: the fence is a review-time check, not a build-time
  one, and that is a reportable gap, not something to paper over.
- **M7 — reading writes.** In the store's load path, write a normalized document back after a
  successful parse. **Expected red:** criterion 5's zero-`setItem` assertion.
- **M8 — storage failure escapes.** Remove the try/catch around the ledger write in
  `keepReviewedResult`. **Expected red:** criterion 6's throwing-`Storage` case in the workspace
  suite. **If it does NOT go red, say so and do not invent a test to cover it** — it means the
  workspace suite never exercises a throwing storage double, and criterion 6 is then proven by
  reading only.
- **M9 — the chunk pin.** Delete this lane's `MANUAL_CHUNK_SOURCE_PINS` entries, rebuild, and report
  where the ledger bytes land and what the five budget numbers become. Restore. This is
  measurement, not a pass/fail gate; report the numbers either way.

**What this proof does NOT establish — restate each as a non-claim in your report:**

- It does not prove the ledger's direction is *correct about the person*. It proves the arithmetic is
  deterministic, bounded, and fenced. Whether five Undos in a class mean "stop suggesting this" or
  "the model was unlucky five times" is unmeasured, and this repo has no instrument that could
  measure it (north-star §9).
- It does not prove the suppression improves any outcome. It proves the app stops asserting something
  its own data contradicts. No telemetry and no usability test exists here, and none is in scope.
- It says nothing about the strength lean in production: `picks50/100/150` are captured and read
  **only** in the inspect panel. Until a lane wires them to a surface, they are an inspectable
  record, not a behaviour — and §8.4 is the risk that follows.
- It does not prove Erase Local Data clears the key. `localPrivacy.ts` is out of §4 and untouched;
  the claim rests on `isGimpshopKey` (`:29-31`) matching the `gimpshop:` prefix. **Add a test in
  this lane's own store file asserting the key literal starts with `gimpshop:`**, and say plainly
  that the sweep itself was proven by reading, not by running.
- Green `test:e2e:agent-run` does not mean the `shipped`/`live`/`agentic` Playwright configs are
  green; they are separate configs and were not run.
- The bundle numbers are one machine's build. They are attribution and a delta, not a guarantee that
  the remaining AX lanes fit in what is left.

## 8. Risks / known failure modes

1. **The Round-6 workspace slot.** North-star §5 marks AX9, AX19 and AX23 as `[workspace lane]` and
   marks **no lane in Round 6**. This lane edits `AgentRunWorkspace.tsx` at four call sites and adds
   no region mount (§1F), which is the narrowest possible workspace touch — but if a sibling Round-6
   lane also edits that file, **stop and ask the orchestrator to serialize**, do not merge blind.
2. **`REGION_MEMBERSHIP` goes red from a comment.** Its owner list is exact over 18 marker strings.
   Do not write `<AgentConversationThread` or `{pendingProposalReview ? (` in a comment in any new
   or edited `runWorkspace/**.tsx` file. `outcomeProjection.ts` is `.ts` and outside the universe;
   keep it that way.
3. **The advisory read outliving its review object.** `AgentRunWorkspace.tsx:1122-1143` guards on
   `pendingProposalReviewRef.current !== pending`; a ledger read added to that chain must sit
   *inside* the same guard. A stale ledger applied to a swapped proposal is the exact
   transient-publish identity bug catalogued at `docs/agents/e2e-discipline.md:110`.
4. **Captured-but-unread counters read like evidence.** AX7 §3.3 names this failure ("a field keyed
   on it would be a constant zero that reads like evidence"). The strength picks are read in the
   inspect panel, which is the minimum honest bar; if you cannot land that panel, **drop the strength
   capture entirely rather than shipping a write with no reader.**
5. **Scope creep into the exemplar store.** Once the ledger exists, widening
   `recordInteractiveRunOutcome` to take rejections looks like the obvious consolidation. It is §5.4,
   and it would silently change what the project lane sends to a provider.
6. **The bundle.** Two new modules, a new chunk root pin, and a panel section, against ~0.65 kB per
   lane. Measure first, measure last, escalate above 2 kB. Raising a fence is the named
   anti-pattern in `AGENTS.md`.
7. **Copy drift.** The new "Undone before on this device" note must not imply the agent will stop
   proposing this — it will not. Keep it a statement about the past and about this device.
8. **The Keep-without-checkbox decision** (§3.3). It is deliberate and it is the kind of call an
   owner may reverse. Gate it behind the checkbox if challenged, and say in the report which way you
   shipped it.

## 9. Report

Return: the diff summary per file; the nine mutation results with the quoted failing assertion text
(and, for M6 and M8, the explicit statement if nothing went red and why); the five bundle numbers
before and after with the per-budget delta and the named `dist/agent-learn-lazy/` chunk; every
deviation you recorded as a blockquote in §1; every non-claim from §7 restated in your own words;
your explicit recommendation on §2 part (b) and whether anything you found while implementing
changes it; which way you shipped the §3.3 Keep-without-checkbox decision; the correction that the
ideation's "nothing in the single-document lane consumes the remember-kept checkbox" claim is false
(§1B row 1, with the three sites); and the exact `PLAN.md` paragraph the orchestrator should apply,
using the `## Agent-experience AX27 — <title> (2026-08-27) <emoji>` heading form.

---

## Implementation deviations (recorded 2026-08-27)

> **DEVIATION (implementation, 2026-08-27): the lane shipped lib-only, by orchestrator instruction —
> §3.3, §3.4, §3.5, the §3.8 chunk pin, and the `docs/AUTOMATION.md` paragraph are deferred, not
> built.** The resume brief bound this lane to "ship the pure ledger and its store; mount nothing;
> target delta 0.00 kB" while an owner repricing decision on the 293.10/300 kB Agent on-demand
> runway and ~0.1 kB install-precache headroom is pending. What shipped: `agentTasteLedger.ts` +
> `agentTasteLedgerStore.ts` and their tests, unreferenced by any production import, so they occupy
> zero bundle bytes. The three §3.3 write points in `AgentRunWorkspace.tsx`, the §3.4 two-sided
> advisory in `outcomeProjection.ts`, the §3.5 history-panel disclosure, the `vite.config.ts`
> `agent-learn-lazy` pins (a pin binds nothing until an importer exists, and
> `evaluateSourcePathPinExistence` only checks the file is on disk), and the docs paragraph all
> belong to the wiring lane. Inspect-and-reset shipped as lib capabilities instead of UI:
> `inspectAgentTasteLedgerV1` / `clearAgentTasteLedgerV1` in `agentTasteLedgerStore.ts`.

> **DEVIATION (implementation, 2026-08-27): acceptance criterion 1's forbidden-substring list is
> unsatisfiable as written — the closed vocabulary itself contains the forbidden words.**
> `AGENT_OPERATION_CLASS_IDS_V1` (`agentOperationAllowlist.ts:21-45`) includes `inspect-document`
> and six `layer-*` ids, so any serialization keyed by operation class necessarily contains the
> substrings `document` and `layer`. The shipped test (`agentTasteLedger.test.ts`, "serializes a
> fully-populated ledger to closed-vocabulary integers only") preserves the criterion's intent: it
> asserts the full-charset regex, then strips every closed class id from the serialization and
> asserts the remainder contains none of `goal`, `prompt`, `layer`, `document`, `run-`, `action-`,
> `sha256`.

> **DEVIATION (implementation, 2026-08-27): §3.1's "24 ids" is 23.** The closed class list has 23
> members (`agentOperationAllowlist.ts:21-45`); `agentOperationPolicyStore.ts:10` describes the same
> vocabulary as "23 enum values". The ledger document is therefore at most 23 rows of 5 counters.

> **DEVIATION (implementation, 2026-08-27): the store carries two refusal codes beyond §3.2's
> suggested pair.** A malformed stored document is neither `taste-storage-unavailable` nor
> `taste-storage-write-failed`, and folding it into either would hide from the inspect surface the
> one state whose only remedy is an explicit human reset; it surfaces as `taste-ledger-malformed`,
> and the record-through helpers refuse to overwrite it (reading never writes; the malformed
> original stays on disk byte for byte). An out-of-vocabulary class or scale refuses as
> `taste-verdict-ignored` rather than silently succeeding — fail-closed-and-visible applies to the
> drop path too.

## Amendment — consolidated §1D.3 narrowing for the Canvas Reply program (2026-09-03, orchestrator-owned)

> **What §1D.3 said:** the taste ledger may only *withhold* an endorsement it can no longer honestly make; it never reorders, pre-selects, re-defaults, or annotates Compare Options, because a wrong prior that reorders options costs a wrong edit.
>
> **What is narrowed, and why once:** under the canvas-reply (`.codex/north-star-canvas-reply.md` §5 last row, §11.9) the cost of a wrong prior is one *visible, undoable position* the operator sees before releasing, so the ledger may now set a **starting position** and record two new closed row kinds. Three lanes exercise this and none drafts its own text; this blockquote is the single authority for all three:
>
> 1. **cr3 (per-mille strength).** The ledger may record an integer per-mille strength aggregate per operation class (`strength: { samples, sumPermille }`, versioned as ledger V2) and, after **five** valid samples, set the strength rail's visible starting position. It may never choose, approve, execute, reorder, hide, or persist authority; the base proposal is unchanged; the release gesture is never suppressed or simulated; malformed storage falls back to 100% and surfaces as `taste-ledger-malformed`.
> 2. **cr4 (kept / undone verdicts).** The ledger records `kept` only on an explicit Keep or the next unrelated commit, and `undone` only on an observed undo of the agent's own history entry — never by timer or silence — written through a serialized adapter against the V2 row type. These verdicts inform the endorsement note and starting positions only.
> 3. **cr5 (pairwise counter).** A separate, exact, versioned row of **closed attribute counters** (for example `cooler 5/7`) may seed the Fan's starting cursor and nowhere else. It never alters eligibility, chooses a winner, commits, or produces free text about a person (ADR 0042 stands).
>
> **Counted and revocable:** every row is an integer tally with the existing halve-at-255 decay; a class reset clears it; **both** storage keys — `gimpshop:agentTasteLedger` and `gimpshop:agentFanTaste:v1` — are covered by the existing reset path and by Erase Local Data, so neither can outlive the other. **Unchanged:** the ledger never selects a commit, never sends anything to a provider, and the AX7 refusal of a per-class kept/undone *rate* as a trust signal stands.
