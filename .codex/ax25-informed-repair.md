# AX25 — Informed repair: show the fix before asking, and pre-authorize the retry

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

When a measured expectation misses, the run stops and asks one question: *Undo & Try Again*, or
*Keep Reviewing*. The operator answers it holding a measurement of what went wrong and nothing at
all about what would happen next. That is the friction this lane attacks, and the owner's framing —
"show the fix before asking, and let the user consent to the retry in advance" — is exactly right
about the disease. It is wrong about one mechanical detail, and the correction is the most important
thing in this spec: **at the moment the question is asked, the fix does not exist yet.** The
corrective is authored by the *next* provider turn, which cannot run until the revert has happened.
So "render the corrective before asking" is not a rendering problem; it is a sequencing problem.

This lane solves the sequencing problem instead of pretending it away. Half A moves the rendered
evidence to the one point where a corrective genuinely exists — the retry's own proposal card — and
makes the harness render it automatically, on the existing disposable preview branch, so approving a
repair retry is a review of a picture rather than of a number. Half B is the pre-authorization: a
per-proposal, opt-in, pre-review checkbox letting the operator answer the Keep/Undo question *in
advance, for this one proposal, against a target they can see*. Half B is a genuine authority
movement fenced by a written architectural position in the source, quoted verbatim in §1D; ADR 0062
is the ADR that position asks for, and the argument §2 must win is that a pre-review, per-proposal,
one-use opt-in **narrows** the human decision point rather than deleting it.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in order: `AGENTS.md`; `docs/agents/spec-authoring.md`;
   `.codex/north-star-agent-experience.md` §§2, 3, 5, 7; `.codex/ax3-bundle-runway.md` §3.5 (the
   per-lane byte contract, landed into `docs/agents/bundle-audit.md`); `.codex/ax2-region-seam.md`
   §§3.1, 3.4; `.codex/imp36-repair-picked-value.md` (all 53 lines — it is why half of the obvious
   design is illegal); `docs/adr/0026-repair-attempts-refund-on-proven-revert.md`. Where this spec
   and `AGENTS.md` disagree, `AGENTS.md` wins and you stop and say so.
2. **Rebase.** AX0 (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and AX2
   (`.codex/ax2-region-seam.md`) merge before this lane starts; rebase onto post-AX2 `main` and
   design against AX2's seam. If `runWorkspace/agentRunCoreContext.ts` and the five
   `*.membership.test.ts` files are not on your tree, **stop and say so** — every §4 path below
   assumes them.
3. **`AgentRunWorkspace.tsx` is NOT yours.** Round 5's workspace lane is **AX23**
   (`.codex/ax23-segment-consent.md`, north star §5). Every seam this lane needs from the run loop is
   specified in §3 as a **named handoff** with the exact edit, and the lane lands without it. Do not
   open that file except to read.
4. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Hand
   back the paragraph you would have written, in your final report.
5. **Do not touch any file outside §4.** In particular: `agentRepairLoop.ts`, `agentRepairLedger.ts`,
   `agentExecutionPolicy.ts`, `agentProviderTurn.ts`, `proposalPreviewCoordinator.ts`,
   `runWorkspace/copy.ts`, `AgentConversationThread.tsx`, and every `docs/adr/*` except 0062.
6. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. When one dies, record it here as a dated
   blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line` and
   what you built instead. Do not silently substitute your own design.
7. **Never weaken a fail-closed test to make it pass.** Three in particular are load-bearing here and
   named in §1F: `copy.repair.policy.test.ts`, `AgentRunWorkspace.test.tsx:1821-1866`, and the
   membership matrix. If one of them goes red, the design is wrong, not the test.
8. **Never delete an `eslint-disable` comment.** `AgentRunWorkspace.tsx` carries exactly two
   (`:5049`, `:5745`), both hand-justified; you are not editing that file anyway.

---

## 1. Evidence

### 1A — The offer is committed at the failed turn; the corrective is authored a turn later

`AgentRunWorkspace.tsx:5144-5161` (default posture, "Review Every Change"). On a `fail` verdict with
a live `resultEligibilityRef`, `decideRepair('proven')` is asked the hypothetical question and, when
it answers `retry`, `commitRepairOffer(Object.freeze({ attemptsUsed, distanceBp, shortfall,
targetKey, turn }))` fires (`:5153-5160`; the type is `AgentRepairOfferV1`, `:477-483`).

Nothing in that object is a proposal. The corrective is produced by the **next** provider turn, fed
by `outcomeFeedbackForNextTurnRef.current = buildAgentOutcomeFeedbackV1(outcomeEvaluation,
repairShortfall)` (`AgentRunWorkspace.tsx:4818-4820`), which is consumed at `:3544-3545` when the
next request is built. That turn cannot run until the run resumes, and the run resumes only after
the revert (`acceptRepairOffer` ends at `setStage('paused')`, `:6518`).

> **Hypothesis:** that no code path could synthesize a corrective proposal at offer time. It was
> searched for and not found; confirm before building against it.

### 1B — A locally-derived corrective could be rendered, and could never execute

`deriveProposalStrengthVariants` (`src/app/proposalPreviewCoordinator.ts:605`) scales an already
admissible proposal to `PROPOSAL_STRENGTH_VARIANT_SCALES_PERCENT = [50, 100, 150]` (`:239`) and
previews each on the same disposable branch. It is the only local source of a "different number", and
`.codex/imp36-repair-picked-value.md` verified — and stopped on — why such a number cannot execute:
the execution policy admits numerics through exactly two proofs, goal-text binding
(`agentExecutionPolicy.ts:742-770`, `Object.is`-exact) and the ADR 0021 approved-plan-step channel
(`:357-369`), which **matches tool/operation/target and never values**. Its verdict on the naive
version of this lane:

> Wiring the repair card to the variant sheet while execution fail-closes the pick would ship a
> button that always dead-ends at `adjustment_goal_unproven` — worse than today's honest card.

It records a second, independent blocker: a swapped proposal **drops its expectation**
(`expectationForEvaluation` requires `!proposalWasSwapped`), so a picked re-attempt is invisible to
the ADR 0026 ledger — the hole IMP61F's `actionId` threading exists to keep visible.
**This lane never swaps a proposal.**

### 1C — The preview machinery is unreachable from the offer card, by construction

`runInPreviewBranch` (`AgentRunWorkspace.tsx:6602-6655`) opens with
`const pending = pendingProposalReviewRef.current; const request = pending?.previewRequest;` and
`if (!pending || !request || proposalPreviewOperationRef.current) return;` (`:6614-6618`).
At offer time the proposal has been approved, executed and consumed; `pendingProposalReviewRef` is
null, and `AgentRunDecisionRegion.tsx:392` mounts the offer card only when there is no pending review
in the branch above it. `ProposalPreviewControls` (`ProposalPreviewControls.tsx:28-108`) mounts at
`AgentRunDecisionRegion.tsx:311-322`, gated on `pendingProposalReview.previewRequest`. **Staging
works as follows** (`proposalPreviewCoordinator.ts:1-20`): the proposal is applied only inside a
disposable Canvas-owned document/history branch (`withRevertedDocumentState`) whose transient
revision never survives; no revision is published, no history entry remains, no checkpoint or witness
is minted, the executor receipt is discarded, and the success outcome carries a literal
`committed: false` (`:100-107`). Only `['manage-effect','add-adjustment','set-layer-properties']`
(`:56-60`) are previewable; nine families are refused before any branch work (`:67-77`). The card
says so itself: "Previews render locally in a disposable branch that is restored before anything else
happens. They apply nothing and consume no run budget." (`ProposalPreviewControls.tsx:68-72`).

**Consequence:** the preview branch is available exactly where a proposal is pending — which is the
retry card, not the offer card. That is where Half A goes.

### 1D — The written position this lane must overturn, verbatim

`AgentRunWorkspace.tsx:5135-5144`:

```
// ADR 0026 default posture (Review Every Change). Nothing is
// reverted here. An automatic revert would delete the Keep/Undo
// decision the operator currently holds, and deleting a human
// decision point is new agent authority that needs its own ADR.
// So the decision module's `retry` is deliberately REFUSED and
// rendered as an offer instead: the operator's click is what
// performs the revert, and therefore what makes it *proven*, which
// is the only thing a refund may rest on. The proof value below is
// the hypothetical "if they undo it, is another attempt warranted?"
// — it is a question, not a claim, and it refunds nothing.
```

The same position is restated in the card's docblock (`AgentRepairOfferCard.tsx:10-22`), which adds
the sentence the ADR must engage: "**The click is not merely consent — it is the *proof*.**"

### 1E — What already ships in the milestone posture (do NOT rebuild)

`AgentRunWorkspace.tsx:4850-4977` already performs the whole revert-and-retry cycle when
`deferredToMilestone`: a checkpoint revert fenced on `controllerRef.current === controller`,
`committedDocument.revision === mutation.revisionAfter`, and a live-store identity check
(`:4855-4866`); `recordProvenRepairRevert({ actionId: response.actionId, … })` (`:4904-4910`)
journalling and refunding *before* any later terminal decision; `restoreRepairPlanCursor` with exact
plan-object identity (`:4921-4926`); consent, checkpoint artifacts and preview authority all cleared
(`:4944-4966`); then `addTimeline('repair-attempt-reverted','ok',turn)` and `setStage('paused')`. The
operator-clicked twin is `acceptRepairOffer` (`:6401-6528`), `actionId: 'offer'` (`:6476`).
**Half B reuses this shape; it does not reinvent it, and the exact edit is AX23's.**

Caps this lane must not move: `MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET = 3` (`agentRepairLoop.ts:41`),
`MAX_AGENT_REFUNDED_ATTEMPTS = 8` (`:38`), `MAX_AGENT_REPAIR_LEDGER_TARGETS = 16`
(`agentRepairLedger.ts:40`), and the `retryEligible` gate `proposalConsumesMutationV1(approvedProposal)
&& isAllowlistableOperationClassV1(policyOperationClass)` (`AgentRunWorkspace.tsx:4821-4823`), which
excludes destructive pixel work, exports and cross-document copies.

### 1F — Three fail-closed tests that constrain the design

1. **`runWorkspace/copy.repair.policy.test.ts:44-58`** filters `Object.keys(STATUS_COPY)` by
   `code.startsWith('repair-') && code !== 'repair-attempt-reverted'` and asserts the remainder
   `toEqual` the six sorted `AGENT_REPAIR_TERMINAL_OUTCOMES`. **Minting a `repair-preauthorized-*`
   status code turns this red.** The design therefore mints no new `repair-*` status code (§3.3).
2. **`AgentRunWorkspace.test.tsx:1821-1866`** — *"the goal proof is never widened by a variant
   choice."* Untouched, and the reason §5.1 refuses the operator-picked value.
3. **The membership matrix.** Post-AX2 it is five co-located files; this lane edits only
   `AgentRunDecisionRegion.membership.test.ts` and adds its marker there. Pre-AX2 semantics
   (`AgentRunWorkspace.regions.test.ts:41-68` — exact-owner list over 18 markers, red on a marker
   quoted in a *comment*) are retired by AX2 §3.4's comment-blanking; **verify that on your tree
   before writing any comment that quotes a JSX marker.**

### 1G — What the offer card renders today, precisely

`AgentRepairOfferCard.tsx` takes five props (`:42-54`): `attemptsUsed`, `maxAttempts`,
`onKeepReviewing`, `onUndoAndRetry`, `shortfall`. It renders the headline (`:65`), the decision
paragraph (`:72-77`), "Attempt {attemptsUsed} of {maxAttempts} for this expectation." (`:82`),
per-metric humanized shortfall rows via `agentShortfallSummary` (`:96-112`), a collapsed raw
basis-point disclosure (`:113-134`), and the two buttons (`:137-153`). Beside it, the result-review
thread renders a real before/after + heatmap comparison through `AgentDiffViewer`
(`AgentConversationThread.tsx:75`, `milestoneDiff={resultDiff}` at `AgentRunDecisionRegion.tsx:364`).

> **The brief's "ZERO evidence" is overstated, and the spec says so rather than inheriting it.** The
> measured miss *is* on screen, with pictures. The genuine gaps are narrower and citable:
> `AgentRepairOfferV1.distanceBp` (`AgentRunWorkspace.tsx:479`) is carried into the offer and
> **never rendered by anything**; the convergence stop-rule (`agentRepairLoop.ts:214-220`, terminal
> `non-converging`) is never stated, so "will this loop forever?" is unanswered; and the shortfall is
> phrased only as a past-tense miss ("6% short of the expected change",
> `agentProposalHumanization.ts:79-84`), never as the correction the next turn will be given.

---

## 2. Authority

**ADR 0062 — "Pre-authorized repair in the default posture: a per-proposal opt-in that narrows,
rather than removes, the human Keep/Undo decision."** Assigned to AX25 by the north star's §4 table
(`.codex/north-star-agent-experience.md:165`) and AX4's register (`.codex/ax4-authority-round.md:427`
→ `docs/adr/0062-preauthorized-repair-default-posture.md`). `0047-0053` are RESERVED for Frontier
M2-M7. If AX4 landed a 0062 stub, **amend it in place**; if a sibling claims 0062, stop and ask
rather than renumbering. Restate the assignment in `## Status`, per `0056:5-7` / `0057:5-9`; there is
no `Proposed` status in this tree, so a provisional record says so in prose.

**Half A needs no ADR.** Auto-rendering a preview grants nothing: same coordinator, same disposable
branch, same `committed: false` (`proposalPreviewCoordinator.ts:100-107`), same one-at-a-time lock
(`AgentRunWorkspace.tsx:6618`), same closed previewable families, no run budget
(`ProposalPreviewControls.tsx:68-72`). It changes *when* a render the operator can already trigger
happens, and only after a gesture they already made. Argue that in the report; do not smuggle it into
the ADR. **Its non-grant is load-bearing:** the agent remains the sole author of the corrective value
— the operator reviews a rendered result and presses Approve, never typing a number the agent then
executes. That is the program invariant *"a value the operator never typed can never execute"*
(`docs/adr/0031-…:86-87`, `docs/adr/0034-…:20`, `docs/CAPABILITY_MATRIX.md:66`,
`.codex/north-star-agent-perception.md:72`), unsuperseded here; §5.1 keeps out the design that would.

**Engaging the position at `:5135-5144` directly.** The comment's claim is that an automatic revert
*deletes* the Keep/Undo decision. True of an *unconditional* automatic revert; false of the one this
lane specifies, on four counts the ADR must state:

1. **The decision is made, not skipped.** The operator ticks a box on the proposal card, before
   approving, next to the rendered expectation (`ProposalExpectationNotice`,
   `AgentRunDecisionPresentation.tsx:63-82` — "Agent predicts: …"). They answer "if this misses that
   target, undo it" while looking at the target. A decision made in advance is still the human's.
2. **It is per-proposal and one-use.** Bound to one `actionId`, one canonical expectation key, one
   document revision; consumed by the attempt it was granted for and **never inherited by the
   retry**, whose card shows its own unticked box. Not a mode, not a preference, not a posture.
3. **It moves no budget and mints no capability.** The three caps and the `retryEligible` gate in
   §1E are byte-unchanged, and the checkbox is not rendered for an ineligible step, so a destructive
   or external command cannot be pre-authorized even by mistake.
4. **The refund still rests on a proof.** The comment's real safety claim is that the click makes the
   revert *proven*. It does not — the checked revert receipt does
   (`revertAgentMutationCheckpoint`, used identically at `:4869-4885` where no click exists and the
   refund is nonetheless honest). Pre-authorization changes who scheduled the revert, not what
   proves it.

**ADR 0062 must decide, in this order:**
1. That a per-proposal, pre-review, opt-in pre-authorization is an authorized narrowing of the
   Keep/Undo decision, valid only with a **displayed expectation** at grant time — no expectation,
   no checkbox.
2. That the grant is one-use and non-transferable, invalidated by a different `actionId`, a different
   canonical expectation key, document/revision/generation drift, run identity change, `revise`,
   `stop`, a posture change, and the consumption itself.
3. That the retry **still requires its own ordinary review** — pre-authorization authorizes the
   *undo*, never the next edit; not standing autonomy, and it does not compose with ADR 0065.
4. That ADR 0026's arithmetic is unchanged (3 attempts/target, 8 refunds/run, refund only on a proven
   revert) and an ineligible class never sees the control.
5. That every pre-authorized revert is recorded **distinctly** on the receipt by a distinct journal
   `actionId` (§3.3), with **no new `repair-*` `STATUS_COPY` code**, so
   `copy.repair.policy.test.ts:44-58` stands unedited.
6. What it does **not** decide: no operator-picked value (blocked on the unwritten ADR 0028); no
   change to the milestone-deferred posture; no widening of `agentOutcomeAssertion`'s metric set
   (`:90-93` excludes histogram bins and chroma percentiles deliberately).

**No provider tool declaration is added.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
(`agentProviderTurn.ts:502`), 18 in use, headroom 2, Frontier M6 owns the raise. Everything here is
harness-side computation plus UI. If you conclude otherwise, **stop and escalate**.

---

## 3. The decision

### 3.1 Half A — auto-render the corrective on the retry's own card

**Suggested** — a pure predicate plus a handoff, not a new preview path. The new module
`src/lib/automation/agent/agentPreauthorizedRepair.ts` also exports
`agentRepairRetryAutoPreviewAllowedV1(input)` over four booleans — `previewable`
(`pending.previewRequest !== null`), `repairOrigin` (`'offer-accepted' | 'preauthorized' | null`),
`alreadyAttempted` (one auto-render per pending-review identity), `previewBusy` (the coordinator
lock). It is a **conjunction and nothing else**: true only when the operator already asked for this
retry, by clicking Undo & Try Again or by pre-authorizing it. A spontaneous auto-preview is never
allowed — it would run a disposable document branch nobody asked for. The function is pure, holds no
authority, and the workspace stays free to refuse its answer.

**Handoff H1 → AX23** (`AgentRunWorkspace.tsx`, three edits): (a) a `repairOriginRef` set to
`'offer-accepted'` in `acceptRepairOffer` before `setStage('paused')` (`:6518`) and to
`'preauthorized'` in the new Half-B branch, cleared whenever `resetRepairState` runs (`:1343-1347`);
(b) one effect that, when a pending proposal review appears and the predicate returns true, calls the
existing `previewPendingProposal()` (`:6657-6675`) exactly once for that review identity; (c) clearing
the origin after that call. **No new preview code** — the lock, the late-outcome guard (`:6639-6644`)
and the `settleTransientPreviewBranch()` restore (`:6647`) are reused unchanged. **At AX25 landing
the auto-preview does not happen in the running app**, because `repairOriginRef` lives in AX23's
file. Ship the predicate, hand over the three edits, and **do not describe auto-preview as shipped.**

### 3.2 Half A' — the retry outlook on the offer card (this one lands)

New pure module `src/ui/automation/runWorkspace/repairOutlook.ts`:

```ts
export type RepairTrendV1 = 'first-attempt' | 'closer' | 'no-closer' | 'unmeasured';
export interface RepairOutlookV1 {
  readonly trend: RepairTrendV1;
  readonly distanceBp: number | null;   // rendered only when a number; never defaulted to 0
  readonly attemptsRemaining: number;
  readonly corrections: readonly Readonly<{ metric: AgentOutcomeMetricV1; direction: 'raise' | 'lower' }>[];
}
export function repairOutlookV1(input: {
  readonly attemptsUsed: number; readonly maxAttempts: number; readonly distanceBp: number | null;
  /** AX23 handoff H2. `null` until supplied; never guessed, never read as 0. */
  readonly previousDistanceBp: number | null;
  readonly shortfall: readonly AgentRepairFailureContextEntryV1[];
}): RepairOutlookV1;
```

Rules, each a test in §6: `previousDistanceBp === null` ⇒ `'first-attempt'` — **never `0`**, since
reading a null as zero renders every first miss as "no closer"; `distanceBp === null` (any assertion
unmeasurable — `agentRepairLoop.ts:141-152` nulls the whole aggregate) ⇒ `'unmeasured'` with
`distanceBp: null`, and the card renders no figure at all, not "0 bp"; `direction` is
`shortfallBp > 0 ? 'raise' : 'lower'` from the existing signed field (`agentRepairLoop.ts:156-164`,
"positive means the governing value must rise"), and since zero shortfalls never enter the context
(`:180`) a third direction is unreachable — assert that rather than invent one.

`AgentRepairOfferCard.tsx` gains two optional props, `distanceBp?: number | null` and
`previousDistanceBp?: number | null` (both default `null`), and renders one new block under the
attempt line and **above** the button group: the trend sentence, the distance figure when present,
the per-metric *instruction* phrasing ("the planner will be asked to **raise** mid-tone brightness"),
and the honesty line the convergence guard earns — *"If the next attempt does not get closer, the run
stops rather than trying again."* Existing copy, DOM order and focus order stay intact: `:33-40` is
explicit that this card may make a destructive click easier to *recognize*, never easier to *reach*.
`distanceBp` needs no handoff — `AgentRunDecisionRegion.tsx:392-399` already holds the whole
`repairOffer`, so `distanceBp={repairOffer.distanceBp}` is a line this lane owns. **Handoff H2 →
AX23:** add `previousDistanceBp: repairLedger.previousDistanceBp(repairTargetKey)` to
`AgentRepairOfferV1` (`:477-483`) and to the `commitRepairOffer` call at `:5153-5160`. Until then the
prop is `null` and the card says `first-attempt`.

### 3.3 Half B — the pre-authorization grant

`src/lib/automation/agent/agentPreauthorizedRepair.ts` — pure, no I/O, no DOM, no authority,
modelled on `agentRepairLoop.ts`'s docblock discipline:

```ts
export const AGENT_PREAUTHORIZED_REPAIR_REVERT_ACTION_ID = 'preauthorized';
export const AGENT_PREAUTHORIZED_REPAIR_REFUSALS = Object.freeze([
  'action-mismatch', 'expectation-mismatch', 'revision-drift', 'generation-drift',
  'run-identity-changed', 'already-consumed', 'not-retry-eligible', 'posture-mismatch',
] as const);
export interface AgentPreauthorizedRepairGrantV1 {   // expectationKey = agentRepairTargetKeyV1(…)
  readonly actionId: string; readonly expectationKey: string; readonly documentId: string;
  readonly revision: number; readonly generation: number; readonly runId: string;
}
/** Whether the control may be offered at all. Conjunction; no defaults. */
export function agentPreauthorizedRepairOfferableV1(input: {
  readonly deferredToMilestone: boolean;   // must be false — default posture only
  readonly expectationPresent: boolean;    // the displayed prediction
  readonly retryEligible: boolean;         // §1E's gate, recomputed pre-approval
}): boolean;
/** One-use consumption. Returns 'auto-revert' or a closed refusal code. */
export function agentPreauthorizedRepairConsumeV1(
  grant: AgentPreauthorizedRepairGrantV1 | null,
  context: { /* the same six identity fields, observed at outcome time */ },
): 'auto-revert' | AgentPreauthorizedRepairRefusalV1;
```

The **UI** goes into the existing `AgentRunDecisionPresentation.tsx` as
`AgentRepairPreauthorizationOptIn`, copying `AgentPlanningExampleOptIn`'s shape (`:84-118`) — a
checkbox with `checked` / `onCheckedChange`. **No new `.tsx` file:** every new `.tsx` under
`runWorkspace/` enters the source-text scanners' universe for no gain (AX11 §4's rule; inherit it).
It mounts in `AgentRunDecisionRegion.tsx` immediately after `ProposalExpectationNotice` (`:293`) and
renders **only** when an optional `onPreauthorizeRepairChange` prop is supplied **and**
`agentPreauthorizedRepairOfferableV1` is true; absent the prop, nothing renders. Copy is the
implementer's, subject to three binding clauses: the undo is conditional on the *displayed*
prediction missing; a new attempt still waits for review; nothing implies a standing permission.
Suggested: *"If this misses the prediction above, undo it and let the planner try once more. The new
attempt still comes back to you for review."*

**Handoff H3 → AX23** (`AgentRunWorkspace.tsx`, four edits): (a) hold the grant in a ref, minted from
the checkbox callback at approve time, cleared by `resetRepairState` (`:1343-1347`) and
`detachRunAuthority`; (b) in the default-posture branch at `:5144-5161`, when
`agentPreauthorizedRepairConsumeV1` returns `'auto-revert'`, take the milestone branch's revert path
(`:4855-4977`) instead of `commitRepairOffer(…)`, passing
`actionId: AGENT_PREAUTHORIZED_REPAIR_REVERT_ACTION_ID` to `recordProvenRepairRevert` (`:1291-1320`);
(c) on any refusal code, fall through to today's `commitRepairOffer` — **a refused pre-authorization
degrades to the existing offer, never to silence**; (d) set `repairOriginRef` for H1. **At AX25
landing, no pre-authorized revert occurs**; ship the module, control, ADR and handoff, and do not
describe Half B as shipped.

**Why the receipt stays honest with no new status code.** `recordProvenRepairRevert` builds the
journal `actionId` as `'repair-revert-' + turn + '-' + input.actionId` (`:1300-1303`), so the three
paths already read apart on the receipt: `-<response.actionId>` (milestone), `-offer` (operator
click, `:6476`), `-preauthorized` (this lane). The `summaryCode` stays `'repair-attempt-reverted'`,
so `docs/AUTOMATION.md:780`'s derivation holds byte-for-byte and `copy.repair.policy.test.ts` never
sees a new key. Export the literal as a constant so the distinctness is testable without reaching
into AX23's file.

### 3.4 Deliberately NOT done

No proposal object is minted, swapped or scaled by this lane (§1B's expectation-drop hole reopens the
moment one is). No `repair-*` status code, no `AgentRepairTerminalOutcomeV1` member, no ADR 0026
arithmetic change. No auto-preview without an upstream operator gesture — the predicate is a
conjunction for exactly that reason. No persistence: the grant dies with the run, and a remembered
"always pre-authorize" is AX24 / ADR 0065 territory and would be standing autonomy.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/agent/agentPreauthorizedRepair.ts` *(new)*
- `src/lib/automation/agent/agentPreauthorizedRepair.test.ts` *(new)*
- `src/ui/automation/runWorkspace/repairOutlook.ts` *(new)*
- `src/ui/automation/runWorkspace/repairOutlook.test.ts` *(new)*
- `src/ui/automation/runWorkspace/AgentRepairOfferCard.tsx`
- `src/ui/automation/runWorkspace/AgentRepairOfferCard.test.tsx`
- `src/ui/automation/runWorkspace/AgentRunDecisionPresentation.tsx`
- `src/ui/automation/runWorkspace/AgentRunDecisionPresentation.test.tsx`
- `src/ui/automation/runWorkspace/AgentRunDecisionRegion.tsx`
- `src/ui/automation/runWorkspace/AgentRunDecisionRegion.membership.test.ts`
- `docs/adr/0062-preauthorized-repair-default-posture.md` *(new)*
- `docs/AUTOMATION.md` *(the ADR 0026 section at `:768-780` only — one added paragraph)*
- `CHANGELOG.md` *(`[Unreleased]`)*
- `.codex/ax25-informed-repair.md` *(this file — dated deviation blockquotes only)*

Anything else is out of bounds — in particular `AgentRunWorkspace.tsx`,
`AgentRunWorkspace.regions.test.ts`, `AgentRunWorkspace.repair.test.tsx`, `agentRepairLoop.ts`,
`agentRepairLedger.ts`, `agentOutcomeAssertion.ts`, `agentExecutionPolicy.ts`, `agentProviderTurn.ts`,
`proposalPreviewCoordinator.ts`, `ProposalPreviewControls.tsx`, `runWorkspace/copy.ts`,
`runWorkspace/types.ts`, `AgentConversationThread.tsx`, `vite.config.ts`, `scripts/**`,
`tests/e2e/**`, `PLAN.md`, `AGENTS.md`, and every other `docs/adr/*`. If you believe one must change,
**stop and say so in the report**.

**Contention note.** AX23 is Round 5's workspace lane. If the orchestrator has also assigned
`AgentRunDecisionRegion.tsx` or its membership test to AX23, **stop and escalate**: keep both new
surfaces inside the two presentation files you own and hand AX23 the two mount lines.

**Bundle.** No new `.tsx` and no new lazy root, so no `MANUAL_CHUNK_SOURCE_PINS` entry and no
`vite.config.ts` edit; the two new `.ts` modules follow their importers into the existing Agent
on-demand family. AX3's contract gives ~0.65 kB gzip per lane; **budget ≤ 1.0 kB on the Agent
on-demand axis, 0.00 kB on install-precache**. Measure with `npm run build` then
`npx vite-node scripts/check-bundle-budget.ts` before your first edit and after your last, quote all
five numbers verbatim, and report each delta. **> 2 kB ⇒ stop and escalate. Never raise a fence.**

## 5. Out of scope — with reasons

1. **An operator-picked repair value.** Blocked on the unwritten ADR 0028
   (`.codex/imp36-repair-picked-value.md`), which must supersede "a value the operator never typed
   can never execute" by name. Wiring the card to the variant sheet while execution fail-closes the
   pick ships a button that always dead-ends.
2. **A locally-derived "forecast" preview on the offer card.** Renderable (§1B) and dishonest: the
   agent's actual corrective will differ from a 150%-scaled illustration, and a picture the operator
   reasons from that does not predict the next proposal is worse than no picture. Post-ADR-0028 only.
3. **Widening `agentOutcomeAssertion`'s metric set** — histogram bins and chroma percentiles are
   excluded with a written rationale at `:90-93` ("diagnosis surfaces, not outcome targets"); that is
   an ADR amendment, not a lane.
4. **Grading unasserted steps.** North star §2 row 1 belongs to **AX22**; this lane improves the
   decision *after* a grade exists and adds no grading.
5. **Persisted or graduated pre-authorization.** AX24 / ADR 0065 — a grant surviving the run is a
   different authority object.
6. **Any change to the milestone-deferred posture** (`:4850-4977`) — it already works; touching it
   risks the one path that does.
7. **Cost or token figures.** ADR 0025, enforced by `agentRunBurndown.test.ts:508,515` and
   `AgentRunCompareDialog.test.tsx:349`. AX8 owns any move.
8. **A new provider tool declaration or protocol field.** §2; Frontier M6 owns the cap.
9. **e2e coverage.** `tests/e2e/agent-run.browser.spec.ts` has no `agent-run-repair-offer` locator
   (`repair` appears only in comments at `:4981-4999`); the behaviour lives in
   `AgentRunWorkspace.repair.test.tsx`, AX23's this round. Report that a repair e2e is owed.
10. **`PLAN.md`.** Lane rule 4.

## 6. Acceptance criteria

1. `agentPreauthorizedRepairOfferableV1` returns false when `deferredToMilestone`, when no
   expectation is present, or when `retryEligible` is false. *Check:* three table-driven cases plus
   an all-true ⇒ true case in `agentPreauthorizedRepair.test.ts`.
2. `agentPreauthorizedRepairConsumeV1` returns `'auto-revert'` only on an exact six-field identity
   match, and a distinct closed refusal for each of the eight mismatch kinds. *Check:* one test per
   member of `AGENT_PREAUTHORIZED_REPAIR_REFUSALS`, plus an exhaustiveness test over the frozen array.
3. A consumed grant never returns `'auto-revert'` twice. *Check:* the `already-consumed` test.
4. `AGENT_PREAUTHORIZED_REPAIR_REVERT_ACTION_ID === 'preauthorized'`, and `!== 'offer'`. *Check:* a
   pinned equality plus that inequality, so the two receipt paths cannot collapse silently.
5. `repairOutlookV1` gives `'first-attempt'` for `previousDistanceBp: null` (never treated as `0`),
   `'unmeasured'` with `distanceBp: null` when the aggregate is null, and `'closer'` iff
   `distanceBp < previousDistanceBp`. *Check:* four cases in `repairOutlook.test.ts`.
6. The offer card renders a distance figure **only** when `distanceBp` is a number, renders the
   convergence stop sentence, and renders one sign-correct instruction line per shortfall entry.
   *Check:* in `AgentRepairOfferCard.test.tsx`, a null-distance render asserts `queryByText(/bp/)` is
   null; the fixtured overshoot (`shortfallBp: -500`, `:9-16`) asserts "lower" and the undershoot
   (`shortfallBp: 150`, `:18-25`) asserts "raise".
7. The card's existing copy pins, DOM order and focus order are unchanged. *Check:* every existing
   assertion in that file passes unedited; the two buttons remain the last two focusable elements.
8. `AgentRepairPreauthorizationOptIn` renders neither when `onPreauthorizeRepairChange` is absent nor
   when `agentPreauthorizedRepairOfferableV1` is false. *Check:* two negative assertions in
   `AgentRunDecisionPresentation.test.tsx`.
9. `copy.repair.policy.test.ts` and `copy.ts` are **unmodified and green**; no `repair-`-prefixed
   `STATUS_COPY` key was added. *Check:* `git diff --stat` names neither file.
10. `AgentRunWorkspace.tsx` is byte-unmodified. *Check:* `git diff --stat` names it nowhere, and
    `npm run typecheck` is zero-error with it untouched — which is what proves every new prop optional.
11. `docs/adr/0062-preauthorized-repair-default-posture.md` exists, uses the IMP61-era section set
    (`Status` / `Context` / `Decision` / `Alternatives considered` / `Consequences` /
    `Verification boundary` / `Rollback` / `References`), decides §2's six numbered points, and quotes
    `AgentRunWorkspace.tsx:5135-5144` verbatim in `Context`. *Check:* `npm run docs:check` (every
    `docs/**/*.md` is link-walked, `scripts/check-docs.ts:154-171`) plus a read.
12. Bundle deltas are reported on all five axes; the Agent on-demand delta is ≤ 1.0 kB. *Check:* the
    two gate outputs quoted verbatim.
13. Every §7 mutation was performed and produced the named red. *Check:* the report quotes each
    failing assertion, and `git diff` is empty after each restore.

## 7. Verification

Run, in order: `npm run lint` (0 errors; **33 warnings is the ceiling and must not grow**) ·
`npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism` ·
`npx vite-node scripts/check-bundle-budget.ts` · `npm run docs:check` · `npm run automation:check` ·
`npm run automation:artifacts:check` · `npm run agent:parity:check` · `npm run ui:contract:check` ·
`npm run test:e2e:agent-run`. Baseline: **871 files / ~11,158 tests / 1 skip.** **Never run
`test:e2e:agent-run:live` — it is billed.** This lane adds, removes and re-keys no editor command, so
`agent:parity:check` needs no decisions-table row — say so explicitly rather than leaving it blank
(`docs/agents/spec-authoring.md:63-66`).

**The mutation script. A new assertion that has never been red is not trusted here.** For each: make
the exact edit, run the named file, quote the failing assertion, restore byte-identically, confirm
`git diff` is empty.

- **M1 — the grant becomes reusable.** Delete the `already-consumed` branch (or the consumption flag
  it reads) in `agentPreauthorizedRepairConsumeV1`. **Red:** criterion 3 — a second consume returns
  `'auto-revert'`.
- **M2 — identity unbinding.** Remove the `actionId` comparison from that function. **Red:** the
  `action-mismatch` case. If it does *not* go red, the identity fields are compared as one object
  rather than field-wise and the other seven refusals are equivalent mutants — report that.
- **M3 — expectation gate removed.** Make `agentPreauthorizedRepairOfferableV1` ignore
  `expectationPresent`. **Red:** criterion 1's case *and* criterion 8's negative render assertion.
  Two files must go red; one means the UI duplicates the predicate instead of calling it.
- **M4 — eligibility gate removed.** Same function, ignore `retryEligible`. **Red:** criterion 1's
  destructive-class case — the mutation proving a destructive step can never be pre-authorized.
- **M5 — null read as zero.** In `repairOutlookV1`, replace `previousDistanceBp === null` with
  `(previousDistanceBp ?? 0)` in the trend comparison. **Red:** the `'first-attempt'` case.
- **M6 — a fabricated distance.** In the card, render `distanceBp ?? 0` instead of gating on
  `typeof distanceBp === 'number'`. **Red:** criterion 6's null-distance assertion.
- **M7 — receipt paths collapse.** Set `AGENT_PREAUTHORIZED_REPAIR_REVERT_ACTION_ID = 'offer'`.
  **Red:** criterion 4's inequality — the only guard keeping a pre-authorized revert distinguishable
  from an operator-clicked one while AX23's wiring is pending.
- **M8 — sign inversion.** Flip `shortfallBp > 0` to `< 0` in `repairOutlookV1`. **Red:** both
  direction assertions in criterion 6. If only one goes red the fixtures miss a sign — fix the
  fixtures, not the assertion.

**What this proof does NOT establish — state these as non-claims in the report:**

- **Nothing about pre-authorized repair actually running.** With AX23's H1/H3 handoffs unlanded, no
  grant is minted, no auto-revert fires, no auto-preview renders; every criterion tests a pure
  function or an isolated component. **Do not claim Half B ships.**
- It does not prove the corrective preview helps anyone decide: no telemetry, no usability test.
- It does not prove auto-preview is safe in the running app. The disposable-branch machinery is
  reused unchanged, but a render nobody clicked has never executed in this codebase; the first
  browser exercise belongs to AX23's landing and is the thing most worth watching.
- It says nothing about the milestone-deferred posture, untouched and unretested here beyond the
  existing `AgentRunWorkspace.repair.test.tsx` pins; and green vitest does not mean the `shipped` /
  `live` / `agentic` Playwright configs are green.
- The bundle numbers describe this tree only. AX3 created attribution, not room.

## 8. Risks / known failure modes

1. **Rebuilding the milestone path.** `:4850-4977` already does the revert-refund-restore cycle; the
   temptation is a second one for the default posture. Don't — H3 reuses the existing branch.
2. **Minting a `repair-preauthorized-*` status code.** The most likely red here;
   `copy.repair.policy.test.ts:44-58` catches it. The fix is the journal `actionId`, never editing
   that test.
3. **Swapping the proposal to carry a corrective.** Reopens the expectation-drop hole IMP61F closed
   (§1B). Nothing in this lane may construct a `PendingProposalReview`.
4. **Making a new prop required.** Every added prop must be optional with a `null` default, or
   `AgentRunWorkspace.tsx` stops compiling — and it is not yours to fix.
5. **Reading a handoff `null` as `0`** (M5). `previousDistanceBp: null` is "no previous attempt";
   `distanceBp: null` is "unmeasurable". Both render as absence, never as zero.
6. **Auto-preview fighting the operator.** An effect-kicked render can land while the operator types
   feedback or after Stop. `previewBusy` and `alreadyAttempted` are the fences; H1 must also respect
   the existing late-outcome guard at `:6639-6644` rather than adding its own.
7. **Region contention with AX23** (§4's note) — escalate, do not race. And **scope creep into
   `agentRepairLoop.ts`**: `repairOutlookV1` is a presentation projection belonging in
   `runWorkspace/`; the loop's caps stay byte-identical.
8. **Copy that over-promises.** "Undo it and try again" must never read as "the agent will fix it" —
   the retry may fail and the convergence guard may stop the run. The card now says both; the
   checkbox copy must not contradict it.

## 9. Report

Return: the per-file diff summary; the eight mutation results with quoted failing assertion text
(and for M2, whether the seven sibling refusals proved equivalent mutants); the five bundle numbers
before and after, quoted from the gate, with each delta; the exact `PLAN.md` paragraph to apply,
using the `## Agent-experience AX25 — <title> (2026-08-27) <emoji>` heading form; **H1, H2 and H3
restated as exact edits with file and line, ready to paste into AX23's brief**; every deviation
blockquote you added to §1; and every §7 non-claim in your own words — first and plainly, that
pre-authorized repair does not run and auto-preview does not render at this lane's landing. Also
report that a repair-offer e2e locator does not exist and is owed (§5.9), that `agent:parity:check`
needed no row (§7), and whether AX2's comment-blanking (§1F.3) was on your tree.
