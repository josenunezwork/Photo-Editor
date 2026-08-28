# AX19 — The segment train: budget cliffs become a relay

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

A long goal does not fit in one run, and is not supposed to: `AGENT_RUN_DEFAULT_BUDGET_V1` is four
mutations (`agentRunProtocol.ts:126-130`), an approved plan buys at most eight
(`agentRunPlan.ts:475`), and the wire ceiling above both is eight (`agentRunLimits.ts:18`). Those
numbers are the containment story and they are correct. What is wrong is what happens **at** the
cliff: the run ends `budget-exhausted`, the operator presses **Continue in a New Run**, and the
workspace throws away everything it learned about *how this person wanted the work done*, keeping
only the goal string and a digest of closed journal codes.

The most expensive loss is invisible. `runUnservedClauses` (`AgentRunWorkspace.tsx:869-871`) is the
ADR 0024 remainder — the literal list of goal clauses the previous segment did **not** serve, written
into the receipt so "partially done" never reads as "done" (`:5829-5832`). At the exact moment it
becomes actionable, the continuation clears it (`:5955`, inside `updateGoal`). The second loss is a
safety hole: a fresh run re-resolves its provider through `effectiveRunSource` (`:2891-2892`,
`:714-720`), which **silently falls back to `'local-planner'`** when the companion is not ready, so
segment 2 of one operator intent can run on a different planner than segment 1 with no gesture and no
notice.

So this lane does two things. It makes the continuation carry the **delegation posture** — the
remainder, the locked run source, the plan-mode gesture, the Assignment binding — while carrying
*neither* of the two per-run safety gestures. And it lets an approved assignment mint a **bounded,
revocable, counted standing grant** so the next segment starts itself: not more authority per
segment, just fewer clicks between segments the operator already said yes to. The north star's
ordering rule holds — containment precedes autonomy — because every segment still rides its own fresh
budget, checkpoint/rollback plan, policy gates, and milestone review.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md`; `.codex/north-star-agent-experience.md` (§2, §3, §4,
   §5, §7 are binding); `docs/agents/spec-authoring.md`; `docs/adr/0023-standing-preview-consent.md`
   in full; `docs/adr/0020-agent-mutation-economics.md`; the ADR **0058** and **0061** that AX4
   landed in Round 0; `.codex/ax2-region-seam.md` §3; `.codex/ax3-bundle-runway.md` §3.5;
   `.codex/ax6-assignment-record.md` §3.3. Where this spec and `AGENTS.md` disagree, `AGENTS.md`
   wins, you stop, and you say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry. Hand back the paragraph
   you would have written, in the `## Agent-experience AX19 — <title> (<date>) <emoji>` heading form.
3. **Do not touch any file outside §4 File ownership.** Four other lanes run in Round 4; the
   ownership list is the whole reason their branches merge.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and **is still a hypothesis**. When one dies on contact, record it *in
   this file* as a dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the
   true `file:line` and what you built instead. Do not silently build the specced design anyway and
   do not silently substitute your own.
5. **Never weaken a fail-closed test to make it pass.** This lane sits on top of consent pins
   (`RunContinuationCard.test.tsx:24`, `:29`), the exact-key continuation parser
   (`agentRunContinuation.ts:114`), and the ADR 0026 accounting in `agentRunLimits.ts:76-164`. Every
   one of them ends this lane stricter or identical.
6. **Never delete an `eslint-disable` comment.** `AgentRunWorkspace.tsx` carries exactly two
   (`:5049`, `:5745`), both with hand-written justifications.
7. **Change no budget number.** Not `MAX_AGENT_TURNS` (`agentRunLimits.ts:17`), not
   `MAX_AGENT_MUTATIONS` (`:18`), not `MAX_AGENT_VISUAL_OBSERVATIONS` (`:21`), not
   `MAX_AGENT_JOURNAL_ENTRIES` (`:22`), not `AGENT_RUN_DEFAULT_BUDGET_V1`
   (`agentRunProtocol.ts:126-130`), not `MAX_AGENT_PLAN_MUTATIONS_V1` (`agentRunPlan.ts:475`). §1E
   explains why this is semantically global.
8. **Add no provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 in use, headroom 2, Frontier M6 owns the raise. If you believe
   this lane needs one, **stop and escalate** — do not spend the headroom.
9. **Mint no ADR and edit no ADR.** ADR 0061 is AX4's, landed in Round 0. If ADR 0061 as landed does
   not authorize §3.3's counted half, **stop and escalate**; do not amend it from this lane.
10. **Rebase.** AX0 (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and AX2
    (`ax2-region-seam.md`) merge in Round 0; AX5/AX6/AX7 in Round 1; AX9/AX11 in Round 2.
    **Rebase onto post-Round-3 `main` and design against AX2's `AgentRunCoreContext` seam** — read
    `runWorkspace/agentRunCoreContext.ts` as landed before adding a prop to any region.

---

## 1. Evidence

### 1A — What the continuation carries today, and what it drops

`src/lib/automation/agent/agentRunContinuation.ts` is 179 lines and is exactly what its header says
(`:11`): "A deliberately local, code-only handoff into a fresh Agent Run." The record, `:36-48`:

```ts
export interface AgentRunContinuationSeedV1 {
  readonly version: typeof AGENT_RUN_CONTINUATION_VERSION;   // 'agent-run-continuation-v2'
  readonly goal: string;                 // prior user-authored goal, verbatim
  readonly outcomeCode: AgentRunContinuationOutcomeCodeV1;   // budget-exhausted | needs-user-input
  readonly summaryCodes: readonly AgentRunContinuationCodeCountV1[];
  readonly errorCodes: readonly AgentRunContinuationCodeCountV1[];
  readonly mutationCount: number;
  readonly finalRevision: number | null;
  readonly mutationDigest: readonly AgentRunContinuationMutationDigestEntryV1[];
}
```

Built at `:144-161` from the parsed journal only; parsed at `:112-124` against an **exact eight-key**
set (`:114`). Projected to the wire at `:163-172` as `AgentRunContinuationContextV1` — three fields
only, `version` / `finalRevision` / `mutations` (`agentRunProtocol.ts:176`), exact-key-parsed again at
`agentRunProtocol.ts:731-733`, attached only on `turn === 1` (`AgentRunWorkspace.tsx:3568-3570`), and
framed to the model as informational at `agentProviderTurn.ts:124`.

**Carried:** the goal string, closed code counts, the mutation digest, the final revision.
**Dropped, verified by reading `updateGoal` at `AgentRunWorkspace.tsx:5935-5983` and the fresh-run
block at `:3059-3082`:**

| dropped | site | correct to drop? |
| --- | --- | --- |
| `runUnservedClauses` — the ADR 0024 remainder | set `:3722-3724`, cleared `:3065` and `:5955` | **No.** §1B |
| The locked run source / provider route | re-resolved `:2891-2892` from `:714-720` | **No.** §1C |
| The prepared exact preview and its consent | `revokePlanPreviewConsent()` `:5937`, `invalidatePreviewAuthority()` `:5938` | **Yes — invariant.** §3.2 |
| Plan state, `activeRunBudget` | `:3081-3082` resets to `AGENT_RUN_OPERATIONAL_BUDGET` | **Yes.** Fresh budget per segment |
| Repair refund ledger, accepted-mutation ledger | `resetRepairState()` `:5970`, `:5966-5968` | **Yes.** ADR 0026 refunds are run-scoped |
| Journal, cumulative raw journal, checkpoint | `:5961-5963` | **Yes.** §1E — required by the accounting |

> Falsified while scoping, and stated here so the implementer does not build a fix for a
> non-problem: **`planModeArmed` (`:823`) and `runSourceChoice` (`:675`) are NOT cleared by
> `updateGoal`.** They are component state and the workspace does not unmount across a continuation,
> so today they survive by construction. The lane brief's "restarts the entire prepare/consent
> ritual" is therefore half true: the *goal* is re-drafted (correctly — `startContinuation` at
> `:6004-6010` calls `updateGoal(seed.goal)`), and the *preview + consent* are re-taken (correctly).
> What is genuinely lost is the remainder, the source lock, and — after AX6 — the Assignment
> binding. Build for those; do not "restore" two things that never left.

### 1B — The remainder is the most actionable thing in the run, and it is thrown away

`AgentRunWorkspace.tsx:869-871`:

```ts
  const [runUnservedClauses, setRunUnservedClauses] = useState<
    readonly { text: string; reason: string }[] | null
  >(null);
```

It is set from `planUnservedClausesRef.current` when a partitioned local-planner turn arrives
(`:3722-3724`), and the comment there says exactly why it is sticky: "it describes the RUN — keep the
sticky copy the receipt carries so the durable record still states it at terminal time." It rides the
receipt at `:5829-5832` under `unservedClauses`. Then `startContinuation` → `updateGoal` → `:5955`
`setRunUnservedClauses(null)`.

**`text` is operator-derived free text** (ADR 0027 clause synthesis over the operator's own goal). It
is therefore display-safe locally and **wire-forbidden**: `AgentRunContinuationContextV1` is a closed
three-field record and `docs/AUTOMATION.md:720` pins that the continuation "contains no free text,
arguments, handles, coordinates, previews, provider narration, or identity." §3.2 makes that an
invariant with a mutation behind it.

### 1C — A segment train can silently change provider, and that is a consent hole

`AgentRunWorkspace.tsx:714-720`:

```ts
  const effectiveRunSource: AgentRunSourceV1 =
    isAgentBrowserProviderSourceV1(runSourceChoice) &&
    storedBrowserProviders.includes(runSourceChoice)
      ? runSourceChoice
      : providerSourceOffered
        ? resolveAgentRunSourceV1(runSourceChoice, companionState === 'ready')
        : 'local-planner';
```

and `run()` at `:2891-2892`:

```ts
    const sourceForRun =
      runIdRef.current !== null ? runSourceRef.current : effectiveRunSource;
```

A continuation is `runIdRef.current === null`, so segment N+1 takes `effectiveRunSource` — which
falls back to `'local-planner'` the moment `companionState !== 'ready'`. Today that is merely
surprising, because the operator still clicks Prepare and ticks Consent and can read the recipient
label. **Under a standing grant it becomes a real hole**: pixels would auto-consent to a recipient
the operator never chose. The existing machinery already knows how to refuse this —
`previewAuthorityMatches` (`:1400-1440`) compares `candidate.runSource` and
`candidate.providerTransportKind` against `currentPreviewSourceBinding()` at `:1412-1418`, and
`effectivePreviewBindingKey` (`:721-727`) is the composed identity. §3.3 binds the grant to it.

### 1D — The one click-free path that already ships, and the count it does not have

ADR 0023's Decision has five numbered items; two matter here. **(2)** consent "can be granted in
exactly one place: an explicit, **default-unchecked** checkbox … No other surface may create it; it
cannot be pre-checked, persisted, or defaulted on by any setting." **(3)** the grant dies at "plan
completion, drift teardown, revocation, **continuation seam**, or `AGENT_RUN_PLAN_MAX_AGE_MS`
expiry."

The implementation, `src/ui/automation/runWorkspace/agentPreviewConsent.ts`:

```ts
export type AgentPreviewConsentScopeV1 = 'generation' | 'plan';          // :3-4
export interface AgentPlanPreviewConsentGrantV1 {
  readonly scope: 'plan';
  readonly documentId: string;
  readonly runId: string;
  readonly approvedAtMs: number;                                          // :6-11
}
```

minted only from an explicit boolean (`:66-88`, header: "There is no exported implicit/default grant
path"), liveness at `:95-119` (plan status, `documentId`, `runId`, `approvedAtMs`, and
`AGENT_RUN_PLAN_MAX_AGE_MS` = 30 min, `agentRunPlan.ts:100`).

**Answering the brief's question directly: the shipped grant carries NO COUNT.** It auto-consents an
unbounded number of observations inside the plan's own `maxVisualObservations`. That gap is the
centre of this lane's design and of ADR 0061's counted half.

The auto-prepare / auto-consent / auto-continue wiring:

- Auto-consent at capture, `AgentRunWorkspace.tsx:2096-2107`:
  `const autoConsented = !localOnly && planPreviewConsentIsLive();` then
  `consentGenerationRef`, `consentProfileRef`, `planConsentGenerationRef` are stamped with the
  generation and `setConsented(autoConsented)`.
- Auto-continue, `:5910-5925`: fires only when `consented && !pendingProposalReview &&
  !pendingPlanReview && stage === 'paused' && canRun && planConsentGenerationRef.current !== null`.
- The revocable chip: `AgentRunIntakeRegion.tsx:286-291` renders `PlanPreviewConsentChip`
  (`AgentRunIntakePresentation.tsx:3-41`) when `planPreviewConsentLive` (`:5868-5869`), wired to
  `revokePlanPreviewConsent` (`:1354-1360`).
- The authority guard: `previewAuthorityMatches` `:1420-1423` fails the preview if a
  plan-consented generation's grant has since died.

### 1E — Why no budget number may move

The four ceilings live in a dependency-free leaf (`agentRunLimits.ts:17-22`) and are **re-exported
through the hub** (`agentRunProtocol.ts:109-115`). Measured on this tree:

- `agentRunProtocol` has **104** importing files under `src/`, `tests/`, `scripts/`.
- **31** source/test files reference one of the four ceilings by name, plus **6** docs
  (`docs/CAPABILITY_MATRIX.md`, ADRs 0013/0020/0022/0025/0026, the benchmark README).

> The lane brief's "~91 importers" is not what the tree says. The true numbers are the two above.
> Either way the conclusion holds and is the point: a ceiling is a **cross-lane semantic constant**,
> its value is asserted in sibling suites and quoted in five ADRs, and moving it from a UX lane
> would move other lanes' expectations underneath them.

Second reason, and the harder one. `deriveAgentRunMutationAccountingV1` (`agentRunLimits.ts:76-164`)
enforces **both** `mutationAuthorityCurrent` and the historical prefix peak
`mutationAuthorityPeak` (`:113-116`, `:149-152`), so a later revert cannot erase an earlier
violation, and pairing requires an exact adjacent revision step (`:98-99`) with a proven repair
marker. It is a **pure fold over one append-only journal**. A segment train that concatenated the
prior segment's journal into the new run's `journalRef` would hand it a longer prefix and change
both outputs. The journal reset at `:3061-3063` is therefore load-bearing; §3.2 forbids touching it
and M7 proves it.

### 1F — Contention, scanners, and the bundle

- `AgentRunWorkspace.tsx` is 8,060 lines. **AX19 is Round 4's single workspace lane**
  (north star §5). AX17, AX18, AX20 and AX21 must not touch it in this round.
- `AgentRunWorkspace.regions.test.ts:43-68` pins `REGION_MEMBERSHIP` with an **exact** owner list
  over 18 marker strings. `RunContinuationCard` and `PlanPreviewConsentChip` are **not** markers —
  the stream region's markers are `<AgentRunBudgetHud`, `id="agent-run-connection-status"`,
  `<AgentRunStatusPanel`; intake's are `<GoalComposer`, `<PlanModeToggle`,
  `data-agent-run-primary-action`, `<AgentRunSourceSelector`, `<GoalComposerHelpers`. This lane's
  mounts sit beside existing non-marker mounts (`AgentRunStreamRegion.tsx:168-173`,
  `AgentRunIntakeRegion.tsx:286-291`) and should need **no** membership edit. **Never quote a marker
  string in a comment** — a comment mention alone turns the suite red.
- Bundle: `src/ui/automation/runWorkspace/` is prefix-pinned to the `agent-run` chunk
  (`vite.config.ts:291`) → `agent-lazy/`. AX3 reserved `agent-project-lazy/` for this family
  (`.codex/ax3-bundle-runway.md:330`); both are charged to the same
  `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB` (`check-bundle-budget.ts:188`), measured at
  **280.40 kB** with **19.6 kB** headroom for the whole program. The reserved root buys attribution,
  not room.

---

## 2. Authority

**Part A (§3.2, the carry) is in charter and needs no ADR.** It carries local state a fresh run would
otherwise re-derive, adds nothing to the wire (the `AgentRunContinuationContextV1` projection is
byte-identical), and *tightens* one thing — the provider route can no longer change silently between
segments (§1C). Cite ADR 0020 as governing; state in the report that the closed context is unchanged.

**Part B (§3.3, the counted standing grant) rides ADR 0061, which AX4 minted in Round 0.** AX19 does
not write it. Per north star §4 it is *"Segment-scoped preview consent: extending ADR 0023's
plan-scoped grant to non-plan segments, with an explicit observation allowance on the grant."*

**Split with AX23 — state this verbatim in your report so the orchestrator can hold both lanes to
it.** ADR 0061 is implemented in two halves, in two rounds:

1. **AX19 (Round 4) — the SEGMENT-COUNT half.** A grant that spans a bounded number of *segments*
   with a **per-segment observation allowance of exactly one**: the segment's initial exact preview.
   Every later preview inside that segment falls back to the ordinary `'generation'` tempo. This
   half **does not touch `AgentPreviewConsentScopeV1`** (`agentPreviewConsent.ts:3-4`) and adds no
   member to it.
2. **AX23 (Round 5) — the TEMPO half.** One consent per *segment* for non-plan segments generally,
   which is where the enum widens and where a larger observation allowance is argued. AX23 inherits
   AX19's counted grant and widens the allowance; it does not re-mint the record.

The seam is deliberate and is why AX19 can land first: a count with an allowance of one is strictly
narrower than any tempo AX23 will argue, so AX23 widening later never has to retract AX19's shape.

**If ADR 0061 as landed does not carry a clause authorizing (i) a grant whose lifetime spans a
continuation seam and (ii) a decrementing segment count, STOP and escalate.** ADR 0023 Decision item
3 names the **continuation seam** as one of the deaths of the plan grant; AX19's grant is the
deliberate, bounded exception to exactly that clause and cannot be self-authorized from a lane. Note
also that ADR 0023's Options section rejected "Auto-consent only the initial preview" **as the sole
change** — for the *within-plan* question. AX19 adopts that shape for the *across-the-seam* question,
a different question; say so plainly rather than pretending the precedent is silent.

**Fold option.** On an explicit orchestrator instruction, ship §3.2 alone and hand §3.3 wholesale to
AX23. The carry stands on its own — it fixes the remainder loss and the provider switch with no
consent movement at all, and it is the half with no ADR dependency. Report which half you shipped.

---

## 3. The decision

Everything here is *suggested* unless marked binding. Deviate with a recorded blockquote.

### 3.1 One new module, and the seed record is NOT widened

Create `src/lib/automation/agent/agentSegmentTrain.ts` (+ `.test.ts`). **Binding: do not add fields
to `AgentRunContinuationSeedV1`.** Its parser is an exact eight-key check
(`agentRunContinuation.ts:114`), its wire projection is exact-key-parsed again at
`agentRunProtocol.ts:731-733`, and `agentRunContinuation.test.ts` and
`RunContinuationCard.test.tsx:9-18` both build eight-key literals. Widening it puts a UX field one
refactor away from the wire. The posture rides a **sibling** record that the wire projection cannot
see:

```ts
export const AGENT_SEGMENT_TRAIN_VERSION = 'agent-segment-train-v1' as const;
export const MAX_AGENT_SEGMENT_TRAIN_UNSERVED_CLAUSES = 8;
export const MAX_AGENT_SEGMENT_TRAIN_CLAUSE_CHARS = 280;   // === MAX_AGENT_INTENT_CHARS

/** Local-only. Never projected to a request; see agentRunContinuation.ts:163-172. */
export interface AgentSegmentHandoffV1 {
  readonly version: typeof AGENT_SEGMENT_TRAIN_VERSION;
  /** The route the PRIOR segment actually ran on, not what the selector would pick now. */
  readonly runSource: AgentRunSourceV1;
  /** Composed provider identity — effectivePreviewBindingKey (AgentRunWorkspace.tsx:721-727). */
  readonly previewBindingKey: string;
  readonly planModeArmed: boolean;
  /** ADR 0024 remainder, display-only, bounded. */
  readonly unservedClauses: readonly Readonly<{ text: string; reason: string }>[];
  /** AX6 chain link; null when no Assignment is bound. */
  readonly assignment: Readonly<{ assignmentId: string; priorSegmentId: string }> | null;
}
```

Follow the `readExactDataRecord` idiom (`src/lib/automation/core/exactData.ts:24-44`) and AX5 §3.2's
optional-field discipline: a present-but-unprovable field makes the **whole** record null, never
repaired by dropping the field. Clause text is clamped, not trusted. Exports:
`buildAgentSegmentHandoffV1(input)` and `parseAgentSegmentHandoffV1(value)`, both `… | null`.

**Bundle placement.** One `MANUAL_CHUNK_SOURCE_PINS` entry beside the `agent-run` pins at
`vite.config.ts:290-295`, plus one `manualChunks` dispatch line beside `:495`:

```ts
{ chunk: 'agent-project', match: 'prefix', path: 'src/lib/automation/agent/agentSegment' },
if (manualChunkForPinnedSource(id) === 'agent-project') return 'agent-project';
```

**AX17, AX20 and AX21 are also Round-4 `agent-project` lanes**; each appends one line to the same
array, so append at the end of the AX block and report that you touched `vite.config.ts`.
*Fallback, acceptable:* if the orchestrator denies the file, leave the module unpinned — it folds
into `agent-run`/`agent-lazy`, the same 300 kB fence with less attribution. Report which you did.

### 3.2 The carry — and the two gestures that never cross the seam

**Binding invariant, stated in the module header, in `docs/AUTOMATION.md`, and proven by M2 and M6:**

> A segment handoff carries delegation posture. It never carries the two per-run safety gestures: a
> **fresh exact preview** and a **fresh consent**. Every segment prepares its own preview from live
> pixels and obtains its own consent decision for it. A standing grant may pre-answer the consent
> *question*; nothing may skip the preview *preparation*, and nothing may reuse a prior segment's
> prepared preview, generation counter, sha256, or consent stamp.

Concretely, in `AgentRunWorkspace.tsx`:

1. **New state beside the seed** — do not replace it:
   `const [segmentHandoff, setSegmentHandoff] = useState<AgentSegmentHandoffV1 | null>(null);`
   next to `continuationSeed` (`:763-764`).
2. **`availableContinuationSeed`** (`:5926-5934`) gains a sibling `availableSegmentHandoff` memo,
   built by `buildAgentSegmentHandoffV1` from `runSourceLive`, `effectivePreviewBindingKey`,
   `planModeArmedRef.current`, `runUnservedClauses`, and the bound Assignment. Same
   `stage === 'finished' && outcomeCode` gate; a handoff without a seed is never offered.
3. **`startContinuation`** (`:6004-6010`) sets both, then calls `updateGoal(seed.goal)` **exactly as
   today** — that path is what revokes the prior consent (`:5937`) and invalidates preview authority
   (`:5938`), and it must stay the single entry. Then, after `updateGoal`, re-apply the posture:
   `setRunSourceChoice(handoff.runSource)` and `planModeArmedRef.current = handoff.planModeArmed;
   setPlanModeArmed(handoff.planModeArmed)`. Restoring **after** the teardown is binding — restoring
   before it would be silently undone.
4. **Leave `:5955` (`setRunUnservedClauses(null)`) alone.** The remainder now survives on
   `segmentHandoff` as *display* state and is never fed back into `setRunUnservedClauses` — the new
   run's receipt must state **its own** remainder, not inherit one. Likewise **do not touch**
   `:3061-3063` (journal reset), `:3081-3082` (budget reset), `resetRepairState()`, or the
   accepted-mutation ledger reset. §1E is why; M7 proves it.
5. **`setSegmentHandoff(null)`** on fresh-run start, on the same line as `setContinuationSeed(null)`
   (`:3069`), inside the `!resumingHydrated` branch. One consumption point, matching the seed.
6. **Source lock.** In `run()`, when `!continuingRun && segmentHandoff !== null`, refuse to start if
   `effectivePreviewBindingKey !== segmentHandoff.previewBindingKey`: set a coded status
   (*suggested* `'segment-source-changed'`), surface it, and clear the handoff. The operator can
   still start an ordinary new run; what they cannot do is continue a train onto a different
   recipient without noticing. **This guard applies whether or not §3.3's grant is live** — it is a
   carry-half invariant, not a consent-half one.

**Display.** `RunContinuationCard.tsx:62-72` gains an unserved-clause list under the existing
summary (*suggested* heading "Not done in the last segment", bounded to
`MAX_AGENT_SEGMENT_TRAIN_UNSERVED_CLAUSES`), and `GoalComposer.tsx:268-293`'s continuation panel
gains the same list. **Two copy pins are fail-closed and must stay green**:
`RunContinuationCard.test.tsx:24` requires `/new run with a fresh budget/i` to still render, and
`:29` requires `screen.queryByText(/resumes|remembers|picks up/i)` to be **null**. Your new copy must
not use the words *resumes*, *remembers*, or *picks up*, and must not claim the next segment knows
what the last one did beyond the digest it can see.

### 3.3 The counted standing grant — ADR 0061's segment-count half

A second, **separate** grant record in `agentSegmentTrain.ts`. It does not extend
`AgentPlanPreviewConsentGrantV1` and it does not add a member to `AgentPreviewConsentScopeV1`:

```ts
export const MAX_AGENT_SEGMENT_TRAIN_SEGMENTS = 3;

export interface AgentSegmentTrainGrantV1 {
  readonly scope: 'segment-train';
  readonly documentId: string;
  /** Binds the recipient: see §1C and previewAuthorityMatches (:1412-1418). */
  readonly previewBindingKey: string;
  /** AX6 assignment, when one is bound; null pins the grant to this document alone. */
  readonly assignmentId: string | null;
  /** Strictly decreasing, 1..MAX_AGENT_SEGMENT_TRAIN_SEGMENTS. */
  readonly segmentsRemaining: number;
  readonly grantedAtMs: number;
}

export function grantAgentSegmentTrainV1(
  checkboxChecked: boolean,
  segments: number,
  scope: { documentId: string; previewBindingKey: string; assignmentId: string | null; nowMs: number },
): AgentSegmentTrainGrantV1 | null;

export function agentSegmentTrainGrantIsLiveV1(
  grant: AgentSegmentTrainGrantV1 | null | undefined,
  scope: { documentId: string; previewBindingKey: string; assignmentId: string | null; nowMs: number },
): boolean;

/** One-way. Returns null at zero — a spent grant is gone, never reset. */
export function spendAgentSegmentTrainSegmentV1(
  grant: AgentSegmentTrainGrantV1,
): AgentSegmentTrainGrantV1 | null;
```

Binding behaviours, each mirroring a shipped ADR 0023 rule:

1. **One grant surface, default-unchecked.** The checkbox lives on `RunContinuationCard` **only** —
   nowhere else, never pre-checked, never persisted, never defaulted by a setting (ADR 0023 item 2).
   `checkboxChecked !== true` returns `null`, copying `grantAgentPlanPreviewConsentV1`'s explicit
   -argument shape (`agentPreviewConsent.ts:66-88`).
2. **In-memory only.** A `useRef`, exactly like `planPreviewConsentRef` (`:831`). Never
   `localStorage`, never IndexedDB, never the Assignment record.
   `agentOperationAllowlist.ts:99` — "Bounded in-session lifetime; an abandoned tab must not hold a
   live grant" — and `agentRunPlan.ts:98` say the same thing twice; a persisted preview-consent grant
   would be the first exception in the tree and this lane is not where that happens.
3. **Liveness dies on:** `segmentsRemaining < 1`; a different `documentId`; a different
   `previewBindingKey`; a different `assignmentId`; `nowMs - grantedAtMs >= AGENT_RUN_PLAN_MAX_AGE_MS`
   (reuse the constant, `agentRunPlan.ts:100`, 30 min); operator revoke. **Additionally, in the
   workspace:** it dies on any terminal outcome other than `budget-exhausted` (a `needs-user-input`
   cliff is asking a human a question — auto-continuing past it is exactly wrong), and it is inert
   whenever `milestoneReviewBlocking` is true (`:5874`).
4. **The allowance is one observation per segment.** Add `segmentConsentGenerationRef`, mirroring
   `planConsentGenerationRef` (`:833`). At `:2096-2107`, `autoConsented` becomes
   `!localOnly && (planPreviewConsentIsLive() || segmentTrainAutoConsentAvailable())`, where the
   second is true **only** for the segment's first preparation — `visuals === 0` and the ref unset.
   Stamp `segmentConsentGenerationRef.current = generation` and **immediately mark the allowance
   spent for this segment**. Extend `previewAuthorityMatches` with the mirror guard beside
   `:1420-1423`: a generation stamped by the segment grant fails authority once the grant is dead.
5. **The count is spent at segment START, not at grant time.** Call
   `spendAgentSegmentTrainSegmentV1` in the fresh-run branch beside `:3069`. Spending on start rather
   than on completion means a segment that dies unwitnessed still costs a unit — honest, and the same
   posture AX6 §3.3 takes with `segment-unwitnessed`.
6. **A visible, revocable chip.** A `SegmentTrainConsentChip` in `AgentRunIntakePresentation.tsx`,
   copying `PlanPreviewConsentChip`'s shape (`:3-41`) including the local-planner/remote copy split
   and the `min-h-11` target, mounted at `AgentRunIntakeRegion.tsx:286-291` beside the plan chip.
   **It must render the remaining count** — that is the whole difference from the plan chip, and it
   is what makes the operator's mental model match the grant. *Suggested:* "Sharing previews · 2
   segments left · Stop" / "Using previews on this device · 2 segments left · Stop".
7. **Auto-continue.** A second effect beside `:5910-5925`, with the same guard discipline: fire only
   when `stage === 'finished'`, `outcomeCode === 'budget-exhausted'`, the grant is live,
   `!milestoneReviewBlocking`, `availableContinuationSeed !== null`, no controller is live, and the
   binding key matches. It calls `startContinuation()` and nothing else — the existing auto-prepare
   and `canRun` gates carry it the rest of the way. **Every guard the click would meet still
   applies.**

### 3.4 What is deliberately NOT done

- **No budget growth of any kind.** Each segment resets to `AGENT_RUN_OPERATIONAL_BUDGET`
  (`:3081-3082`) and may still be raised only by an approved plan to at most
  `MAX_AGENT_PLAN_MUTATIONS_V1 = 8`. Three segments do not become 24 mutations of unreviewed
  authority: each rides its own checkpoint/rollback plan, its own milestone review, and its own
  policy pass. **The per-segment net mutation ceiling is untouched, which is why containment still
  precedes autonomy.** Say this sentence in the report.
- **No auto-approval of anything.** A segment that proposes a plan stops for the plan card;
  `pendingProposalReview` blocks `canRun` today and still does. The grant answers a preview-consent
  question and nothing else.
- **No journal concatenation across segments** (§1E); no new wire field, provider tool, or
  instruction text; no new persistence — the Assignment (AX6) is already durable and this lane
  writes one segment link through its exported API and stores nothing of its own.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/agent/agentSegmentTrain.ts` *(new)*
- `src/lib/automation/agent/agentSegmentTrain.test.ts` *(new)*
- `src/ui/automation/AgentRunWorkspace.tsx` *(Round 4's single workspace lane)*
- `src/ui/automation/AgentRunWorkspace.segmentTrain.test.tsx` *(new)*
- `src/ui/automation/AgentRunWorkspace.regions.test.ts` *(expected byte-unmodified — §1F; if you must edit it, say so loudly in the report)*
- `src/ui/automation/runWorkspace/RunContinuationCard.tsx`
- `src/ui/automation/runWorkspace/RunContinuationCard.test.tsx`
- `src/ui/automation/runWorkspace/AgentRunIntakePresentation.tsx`
- `src/ui/automation/runWorkspace/AgentRunIntakeRegion.tsx`
- `src/ui/automation/runWorkspace/AgentRunStreamRegion.tsx`
- `src/ui/automation/runWorkspace/GoalComposer.tsx`
- `src/ui/automation/runWorkspace/GoalComposer.test.tsx`
- `vite.config.ts` *(one `MANUAL_CHUNK_SOURCE_PINS` entry and one `manualChunks` line only)*
- `tests/e2e/agent-run.browser.spec.ts`
- `docs/AUTOMATION.md`
- `docs/manual/agent-run.md`
- `CHANGELOG.md` *(`[Unreleased]`; both parts are behaviour-altering)*
- `.codex/ax19-segment-train.md` *(deviation blockquotes only)*

Everything else is out of bounds — explicitly including `PLAN.md`, `AGENTS.md`, **all of
`docs/adr/**`**, `src/lib/automation/agent/agentRunLimits.ts`,
`src/lib/automation/agent/agentRunProtocol.ts`, `src/lib/automation/agent/agentRunContinuation.ts`
and its test, `src/lib/automation/agent/agentRunBudget.ts`,
`src/lib/automation/agent/agentRunPlan.ts`, `src/ui/automation/runWorkspace/agentPreviewConsent.ts`
and its test, `src/lib/automation/agent/agentProviderTurn.ts`,
`src/lib/automation/agent/agentExecutionPolicy.ts`, the AX6 assignment store,
`scripts/check-bundle-budget.ts`, `scripts/sw-build.ts`, and `scripts/chunk-policy.ts`. If you
believe one must change, **stop and say so in the report** rather than editing it.

## 5. Out of scope — with reasons

1. **Changing any budget ceiling or default** (§1E, lane rule 7). 31 source/test files and 6 docs
   read them; the accounting fold at `agentRunLimits.ts:76` depends on them; five ADRs quote them.
2. **Widening `AgentPreviewConsentScopeV1`** (`agentPreviewConsent.ts:3-4`). That is AX23's half of
   ADR 0061 (§2). Two lanes editing one two-member enum in adjacent rounds is how a consent model
   ends up with a member nobody argued for.
3. **Any new provider tool declaration.** Headroom is 2 and Frontier M6 owns the raise
   (`agentProviderTurn.ts:502`).
4. **Putting unserved-clause text on the wire.** `docs/AUTOMATION.md:720` pins that the continuation
   context carries no free text; `AgentRunContinuationContextV1` is exact-key-parsed
   (`agentRunProtocol.ts:731-733`). M2 makes the attempt deterministically red.
5. **Persisting the grant.** `agentOperationAllowlist.ts:99` and `agentRunPlan.ts:98` both state the
   abandoned-tab rule. A durable consent grant is ADR 0065 territory (AX24), not this lane's.
6. **Cross-document fan-out** (AX17, ADR 0060) and **the Review Inbox** (AX18). A segment train walks
   *time* on one document; it must not become a fan-out by accident, and the segment chip is a
   per-workspace indicator, not the cross-run inbox AX18 exists to own.
7. **Unattended/overnight scheduling** (AX20). AX20 consumes this grant and must not touch
   `AgentRunWorkspace.tsx` in Round 4. **Export `agentSegmentTrainGrantIsLiveV1` and
   `spendAgentSegmentTrainSegmentV1` as pure functions so AX20 can build on them without the
   workspace** — and say in your report that you did.
8. **Editing the Assignment's brief or scope.** Frozen after the first segment
   (`.codex/ax6-assignment-record.md` §3.3). A train appends segments; it never rewrites the brief.
9. **Auto-continuing a `needs-user-input` cliff.** That outcome means a human was asked something.
   `isAgentRunContinuationEligibleV1` (`agentRunContinuation.ts:107-109`) admits both codes for the
   *manual* card; the grant admits only `budget-exhausted`.
10. **A "run until done" control, and any state-machine redesign.** Unbounded delegation with a
    revocable chip is still unbounded — the count is the product. Moving workspace state into a store
    is deferred by IMP61D `:367-369` and does not fit a 30-minute job cap.

## 6. Acceptance criteria

1. `AgentRunContinuationSeedV1`, its exact-key parser, and the wire projection are **unchanged**.
   *Check:* `git diff --stat src/lib/automation/agent/agentRunContinuation.ts` is empty (the file is
   not in §4), and a new unit test asserts a request built with a live handoff carries a
   `continuation` field with exactly `['version','finalRevision','mutations']`.
2. `buildAgentSegmentHandoffV1` carries `runSource`, `previewBindingKey`, `planModeArmed`,
   `unservedClauses` (bounded), and `assignment`; a present-but-invalid field yields `null`.
   *Check:* `npx vitest run src/lib/automation/agent/agentSegmentTrain.test.ts`.
3. `startContinuation` restores `runSourceChoice` and `planModeArmed` **after** `updateGoal`, and a
   continuation onto a changed `effectivePreviewBindingKey` refuses with a coded status and clears
   the handoff. *Check:* two assertions in `AgentRunWorkspace.segmentTrain.test.tsx`; plus M4/M5.
4. `grantAgentSegmentTrainV1(false, …)` returns `null`, and so does a `segments` outside
   `1..MAX_AGENT_SEGMENT_TRAIN_SEGMENTS`. `spendAgentSegmentTrainSegmentV1` is one-way and returns
   `null` at zero. *Check:* `grep -n "segmentsRemaining" src/lib/automation/agent/agentSegmentTrain.ts`
   shows no increment anywhere; a unit test drives a 3-grant to exhaustion.
5. The grant auto-consents **at most one** preview per segment. *Check:* a workspace test preparing
   two previews in one segment asserts the second is `awaiting-consent` with `consented === false`.
6. The chip renders the remaining count and a one-click revoke. *Check:*
   `screen.getByTestId('agent-run-segment-train-consent-chip').textContent` contains the count; a
   click on Stop calls the revoker and the chip unmounts.
7. `RunContinuationCard.test.tsx:24` and `:29` still pass **unmodified in substance**: the
   fresh-budget sentence renders, and `/resumes|remembers|picks up/i` matches nothing. *Check:*
   `npx vitest run src/ui/automation/runWorkspace/RunContinuationCard.test.tsx`.
8. No budget constant moved and `REGION_MEMBERSHIP` is intact. *Check:*
   `git diff src/lib/automation/agent/agentRunLimits.ts src/lib/automation/agent/agentRunProtocol.ts
   src/lib/automation/agent/agentRunPlan.ts` is empty;
   `npx vitest run src/ui/automation/AgentRunWorkspace.regions.test.ts` passes.
9. Bundle measured before and after with `npm run build` then
   `npx vite-node scripts/check-bundle-budget.ts` (there is **no** npm alias for the gate; `npm run
   build` is exactly `tsc -b && vite build`). All five figures quoted verbatim, deltas reported.
   **A total delta > 2 kB gzip on the Agent family stops and escalates** (AX3 byte contract §2). No
   fence number changes.
10. Full sweep green: `npm run lint` (0 errors, **≤ 33 warnings**) · `npm run typecheck` ·
    `npm run build` · `npx vitest run --no-file-parallelism` (baseline 871 files / ~11,158 tests /
    1 skip) · `npm run docs:check` · `npm run automation:check` ·
    `npm run automation:artifacts:check` · `npm run agent:parity:check` · `npm run ui:contract:check`
    · `npm run test:e2e:agent-run`. **Never `test:e2e:agent-run:live` — it is billed.**
11. `docs/AUTOMATION.md:285` and `:720-722` and `docs/manual/agent-run.md:314-319` state the carry,
    §3.2's invariant, and the counted grant with its one-observation allowance. A `CHANGELOG.md`
    `[Unreleased]` entry exists for each shipped part.

## 7. Verification

**A new assertion that has never been red is not trusted.** Perform each mutation, record the exact
failing assertion text, then restore **byte-identically** (`git diff` empty afterwards) and record
the sha256 of each restored file.

- **M1 — remainder dropped.** In `buildAgentSegmentHandoffV1`, return `unservedClauses: []`
  unconditionally. **Expected red:** the `agentSegmentTrain.test.ts` case asserting a two-clause
  remainder survives, and the `RunContinuationCard.test.tsx` case asserting the clause list renders.
- **M2 — free text on the wire.** Add `unservedClauses` to the object returned by
  `agentRunContinuationContextFromSeedV1`'s caller in `AgentRunWorkspace.tsx:3568-3570` (do **not**
  edit `agentRunContinuation.ts` — it is out of §4; add the key at the request-assembly site).
  **Expected red:** `parseAgentTurnRequestV1`'s exact-key check at `agentRunProtocol.ts:731-733`
  rejects it, and criterion 2's new test fails on the key set. *If this does not go red, say so:* it
  would mean the request is not re-parsed on the path under test, and the invariant is proven only by
  reading.
- **M3 — infinite train.** Make `spendAgentSegmentTrainSegmentV1` return its argument unchanged.
  **Expected red:** the exhaustion test — a 3-segment grant is still live after three spends.
- **M4 — posture restored before teardown.** Move the `setRunSourceChoice` / `setPlanModeArmed`
  restore in `startContinuation` to **before** `updateGoal(...)`. **Expected red:** the
  `AgentRunWorkspace.segmentTrain.test.tsx` case asserting plan-mode and source survive a
  continuation. *If it does not go red,* `updateGoal` does not in fact clear them (§1A's
  falsification) — record that the ordering is defensive rather than load-bearing, keep it, and say
  so. Do not delete the assertion.
- **M5 — recipient unbound.** Delete `previewBindingKey` from
  `agentSegmentTrainGrantIsLiveV1`'s comparison. **Expected red:** the liveness test that flips the
  binding key from `gemini:hosted` to `local-planner` and expects `false`. This is the §1C hole; it
  must be provably closed.
- **M6 — allowance widened.** Remove the `visuals === 0` / ref-unset condition so the segment grant
  auto-consents every preparation. **Expected red:** criterion 8's second-preview assertion.
- **M7 — journals concatenated.** In the fresh-run block, seed `journalRef.current` with the prior
  segment's `cumulativeRawJournalRef` instead of `[]` (`:3061-3063`). **Expected red:** a new test
  asserting `deriveAgentRunMutationAccountingV1` over a new segment's journal returns
  `mutationAuthorityPeak === 0` before its first mutation. This is the IMP61C Half A guard; it is the
  single most important mutation in this lane.
- **M8 — milestone gate removed.** Delete `!milestoneReviewBlocking` from the auto-continue effect.
  **Expected red:** the workspace test that leaves one deferred result pending and asserts no
  continuation starts. **If nothing goes red, do not paper over it** — write the test, then re-run
  the mutation.
- **M9 — default-on checkbox.** Make `grantAgentSegmentTrainV1` accept `checkboxChecked` falsy.
  **Expected red:** the ADR 0023 item-2 mirror test. Restore byte-identically.

**What this proof does NOT establish — restate each as a non-claim in your report:**

- It does not establish that a segment train produces better edits. Nothing in AX measures provider
  edit quality; FA7 is the only instrument that could, and it was not run.
- Green unit and `agent-run` Playwright suites say nothing about the `shipped`, `live`, or `agentic`
  configs, which are separate and were not run.
- The one-observation allowance is proven for the paths the new tests drive. It is not a proof over
  every code path that can reach `prepare` — `local-recovery` and stop-requested captures take the
  `localOnly` branch (`:2094-2095`) and were reasoned about, not exhaustively enumerated.
- M5 proves the grant refuses a *changed* binding key. It does not prove the workspace always
  recomputes that key correctly under every transport transition; `effectivePreviewBindingKey`
  (`:721-727`) was read, not fuzzed.
- M7 proves the accounting fold sees a fresh journal per segment. It does not prove the fold is
  correct — that is IMP61C's proof, not this lane's, and this lane must not claim it.
- Nothing here proves an operator understands the count. There is no telemetry and no usability test
  in this tree, and none is in scope.
- The bundle delta is a measurement of this branch on this machine. It does not predict what Round 4's
  four other lanes will add to the same 300 kB fence.

## 8. Risks / known failure modes

1. **The grant becomes a "run until done" button.** The count is the only thing standing between this
   lane and unbounded delegation. Every temptation — a "3+" option, a re-arm on success, a remembered
   preference — reintroduces it. `MAX_AGENT_SEGMENT_TRAIN_SEGMENTS = 3` and the one-way spend are the
   product, not an implementation detail.
2. **Widening the seed record.** The obvious instinct is to add `unservedClauses` to
   `AgentRunContinuationSeedV1`. It is one refactor from the wire and it breaks three exact-key
   literals. §3.1 is binding; M2 is why.
3. **Restoring posture before the teardown.** `updateGoal` runs a 40-line reset. Anything restored
   before it is silently undone. M4 exists for exactly this ordering.
4. **The `needs-user-input` cliff.** It is continuation-*eligible* (`agentRunContinuation.ts:107-109`)
   and grant-*ineligible*. Reusing `isAgentRunContinuationEligibleV1` as the grant's gate is the
   likely wrong shortcut and it would auto-continue past a question asked of a human.
5. **`REGION_MEMBERSHIP` going red from a comment.** `AgentRunWorkspace.regions.test.ts:43-68` pins
   an exact owner list; a new module that merely *quotes* `<GoalComposer` or `<AgentRunBudgetHud` in
   a comment turns it red. Write no marker string anywhere in this lane's new files.
6. **Round-4 `vite.config.ts` contention and the 19.6 kB fence.** AX17/AX20/AX21 share the
   `agent-project` family: one appended line each merges, a reordering does not. A chip, a clause
   list, a codec and a grant module is small, but this lane is one of five spending one fence.
   Measure; > 2 kB total is an escalation, never a fence raise (`AGENTS.md:435-443`).
7. **Auto-continue racing the checkpoint autosave.** The safe-boundary autosave at `:7111-7131`
   fires at terminal stages. The auto-continue effect must be idempotent under double-fire — guard it
   with a ref, not a stage read alone, exactly as `:5910-5925` guards on `planConsentGenerationRef`.
8. **AX2's context.** If AX2 landed the run-core context, some props this lane would drill are
   already available via `useAgentRunCore()`. Read the landed module first; adding an eleventh field
   to that interface has its own evidence bar (`ax2-region-seam.md` §3.1) and is **not** this lane's
   to make casually.
9. **Claiming the chain closes.** If AX6's Assignment binding is absent or not exported as specced,
   carry `assignment: null` and say so — do not invent a store write.

## 9. Report

Return, in this order: (1) which halves you shipped — carry only, or carry + grant — and the ADR 0061
clause numbers as landed that authorize the counted half, quoted; (2) the diff summary per file;
(3) the nine mutation results, each with the quoted failing assertion text, or an explicit statement
that nothing went red and why; (4) the before/after bundle figures for all five budgets, quoted from
the gate's own output, with the per-root breakdown and the total Agent-family delta; (5) every
deviation you recorded as a blockquote in §1; (6) every non-claim from §7 restated in your own words;
(7) the exact `PLAN.md` paragraph the orchestrator should apply, in the
`## Agent-experience AX19 — <title> (<date>) <emoji>` heading form; (8) the AX20 handoff note —
which pure functions you exported for it and what it still needs from a future workspace lane;
(9) the AX23 handoff note — the exact shape of the grant you landed, so AX23 widens rather than
re-mints; and (10) the sentence "the per-segment net mutation ceiling is unchanged", with the
`file:line` you verified it at.

---

## Deviations recorded at implementation (2026-08-27)

> **DEVIATION (implementation, 2026-08-27): §3.3 was not built — ADR 0061 as landed forbids it, and
> the orchestrator confirmed the fold option.** ADR 0061 Decision 3
> (`docs/adr/0061-segment-scoped-preview-consent.md:60-63`) makes the grant "dead at segment end,
> budget cliff, **continuation seam (a new run id)**, Stop, drift teardown, and an age bound", and
> Decision 4's count is an allowance of *observations within one segment*, "a consent counter,
> never a budget". §2's stop clause fired exactly as written: no ADR clause authorizes (i) a grant
> spanning a continuation seam or (ii) a decrementing segment count. Escalated before any code;
> the orchestrator's explicit instruction: ship §3.2 alone. Consequences: no
> `AgentSegmentTrainGrantV1`, no `grantAgentSegmentTrainV1` / `agentSegmentTrainGrantIsLiveV1` /
> `spendAgentSegmentTrainSegmentV1`, no `SegmentTrainConsentChip`, no auto-continue effect, no
> `segmentConsentGenerationRef`; §4's `AgentRunIntakePresentation.tsx` entry became unnecessary and
> the file is untouched. Mutations M3, M6, M8, M9 are therefore not applicable (their subject was
> never built); the fresh-consent invariant is proven instead by a capture-site mutation (see the
> report). AX20's planned pure-function imports and AX23's inherit-the-counted-grant plan need
> re-briefing; the cross-seam segment train now has **no ADR path** until 0061 is amended or a new
> record is minted — an owner-level decision, not a lane's.

> **DEVIATION (implementation, 2026-08-27): the handoff's `previewBindingKey` is built from a
> run-locked ref, not the live `effectivePreviewBindingKey` §3.2.2 named.** The record's own doc
> comment ("the route the PRIOR segment actually ran on, not what the selector would pick now") is
> the binding intent; reading the live selector key at terminal time would re-open §1C for the
> window between terminal and click (a companion dropping in that window would stamp the handoff
> with `local-planner` and the guard would then pass a silent reroute). A new
> `runPreviewBindingKeyRef` is frozen beside the IMP15 source lock in `run()`
> (`AgentRunWorkspace.tsx`, fresh-run branch) and the memo reads it. The run() *guard* still
> compares the live `effectivePreviewBindingKey` against the handoff, per spec.

> **DEVIATION (implementation, 2026-08-27): §3.1's `manualChunks` dispatch line already existed.**
> The orchestrator pre-landed the `agent-project`/`agent-review` dispatch arms
> (`vite.config.ts:513-514` at `777a2d84`); this lane added only the one
> `MANUAL_CHUNK_SOURCE_PINS` entry (prefix `src/lib/automation/agent/agentSegment`), appended at
> the end of the AX pin block. The Agent on-demand fence was also repriced 300 → 355 kB by the
> orchestrator before this lane ran; §1F's and §6.9's 300 kB / 19.6 kB figures are stale, and the
> lane's own stop-above-2 kB clause still applied.

> **DEVIATION (implementation, 2026-08-27): M4 did not go red, exactly as §1A's falsification
> predicted.** `updateGoal` clears neither `runSourceChoice` nor `planModeArmed` (component state
> that survives the seam by construction), so restoring posture before the teardown changes
> nothing observable today. The after-teardown ordering is kept as specced and is defensive, not
> load-bearing; the assertion is kept.

> **DEVIATION (implementation, 2026-08-27): M7 is protected by THREE layered journal resets, not
> the one §7 named.** Neutralising only `run()`'s fresh-run reset (`journalRef`/`cumulativeRawJournalRef`)
> survives; so does also neutralising `prepareFromButton`'s start-new-run reset. Only after
> additionally neutralising `updateGoal`'s goal-unlocked reset does the suite redden — and it
> reddens *earlier* than the accounting assertion: a segment-2 dispatch with a concatenated journal
> is refused outright (`requestTurn` never reaches call 3). All three layers restored
> byte-identically; the fresh-journal invariant is enforced at every entrance to a new segment.

> **DEVIATION (implementation, 2026-08-27): the spec's cheap cliff paths were re-derived.** A
> terminal `finish` proposal is itself operator-reviewed (Approve in the Decide region) before the
> run may end, so the workspace suite drives: mutation → Applied-review → fresh preview/consent →
> finish(`needs-user-input`) → Approve → continuation card. `needs-user-input` cliffs are valid for
> the *manual* card (`agentRunContinuationOutcomeFromStatusV1` admits both codes) and only the
> unbuilt grant would have restricted to `budget-exhausted`. Anchors in §1 shifted with the tree
> (`AgentRunWorkspace.tsx` is 8,027 lines at `777a2d84`; e.g. `runUnservedClauses` `:859`,
> `updateGoal` `:5891`, the fresh-run reset `:3098-3109`, the wire attach `:3616-3618`, the
> pre-send re-parse `:3640`).

> **DEVIATION (implementation, 2026-08-27, bundle): §3.1's pin was measured and then withdrawn; the
> module ships UNPINNED — the spec's own sanctioned fallback.** Two findings, both measured at
> `777a2d84` with `npm run build` + the gate. (1) With the pin and the module importing
> `agentLocalPlanner` values, the second chunk family sharing the planner hoisted it into a shared
> precached `assets/agentLocalPlanner-*.js`: install-precache 1117.77 → 1146.68 kB (**+28.68, gate
> red**) — the catalogued precache failure mode. Fixed by stating the run-source vocabulary locally
> (type-only planner import; the unit suite pins the vocabulary to
> `AGENT_LOCAL_PLANNER_SOURCE`/`AGENT_BROWSER_PROVIDER_SOURCES_V1`, so drift reddens a test).
> (2) With the dependency-free module still pinned, the gate was green but the extra chunk's
> preload-edge strings cost install-precache +0.11 kB (1117.88) and the Agent family +1.07 kB —
> against a stated 0.13 kB precache headroom shared with three more Round-4 lanes. Unpinned, the
> module folds into its importers' `agent-run` chunk: install-precache 1117.80 (+0.03), Agent
> family +0.88 kB total. The lane brief's "do not touch install-precache" outweighs attribution, so
> unpinned shipped; `vite.config.ts` ends byte-identical to `main`, and the reserved
> `agent-project` root and its pre-landed dispatch arm stay inert for AX17/AX20/AX21.
