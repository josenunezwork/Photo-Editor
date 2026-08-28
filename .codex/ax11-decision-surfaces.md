# AX11 — Decision surfaces: partial acceptance, batch triage, and post-run refine

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The Decision region is where a handed-over job comes back, and it answers only in absolutes. When a
run ends you may undo the whole thing, rewind to a checkpoint, or — in the milestone posture — walk a
stack of cards pressing Keep or Undo one at a time. There is no gesture for "these four are fine,
that one isn't", none for "clear this list, I agree with the verdicts", and none for "close, now
warmer" that does not start from a cold goal box. Handing work over is cheap; **taking it back is the
expensive half**, and the expense is paid one card at a time by a person who already knows what they
want.

This lane also exists because the obvious version of the feature is unsound, and someone has to say
so in writing before a lane builds it. "Keep edit 1 and 3, reject edit 2" reads like a UI problem. It
is not: reverting means pressing native Undo, the undo stack is LIFO, and the run's entire road back
is proven by the fact that **nothing** sits above its last committed change. Middle-edit surgery
either eats the newer edits or destroys the rollback proof for all of them. §3 confronts that
directly and ships the part that is provable.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then
   `.codex/north-star-agent-experience.md` (§2, §3, §5, §7 are binding), then
   `src/ui/automation/runWorkspace/AgentRunDecisionRegion.tsx` in full and
   `src/lib/automation/agent/agentRunRollback.ts:9-69` (the module header, which is the design
   rationale you are working against). Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins and
   you stop and say so in your report.
2. **Rebase relationship.** **AX0** (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and
   **AX2** (`ax2-region-seam.md`) merge before this lane starts — **rebase onto post-AX2 `main`.**
   Design against the seam AX2 provides (an exported `AgentRunDecisionRegionProps` and the run-state
   context). Do **not** re-derive prop-drilling, and do not re-export the props interface yourself if
   AX2 already did.
3. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Put the
   paragraph you would have written into your final report.
4. **Do not touch any file outside §4 File ownership.** In particular `AgentRunWorkspace.tsx` belongs
   to **AX9** this round. Every seam this lane needs from the workspace is specified in §3 as a
   named handoff, and the lane lands without it.
5. **Every new region prop is optional.** A required prop forces an edit at the call site
   (`AgentRunWorkspace.tsx:7945`), which is AX9's file. Optional props compile with no call-site
   change. This is a contention rule, not a typing preference — say so in the code comment.
6. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. If a claim dies on contact, record it here as
   a dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line`
   and what you built instead. Do not silently substitute your own design.
7. **Never weaken a fail-closed test to make it pass.** The three fences in `undoDeferredResult`
   (`AgentRunWorkspace.tsx:6840-6849`) and every refusal in `agentRunRollback.ts` are the safety
   model this lane renders. Nothing here may relax one.
8. **Never delete an `eslint-disable` comment.**
9. **No new provider tool declarations** (north-star §3.2; cap 20 at `agentProviderTurn.ts:502`, 18
   in use). Every signal this lane shows is harness-computed from data the region already holds. If
   you conclude otherwise, **stop and escalate** rather than spending the headroom.

---

## 1. Evidence

### 1A — What terminal review offers today

- **Two whole-shape answers.** `AgentRunDecisionRegion.tsx:441-461` mounts `RunRollbackControl`
  ("Undo This Entire Run…", `RunRollbackControl.tsx:224`) and `RunCheckpointList`
  ("Rewind to Checkpoint N…", `RunCheckpointList.tsx:225`), both gated on
  `hasRunReceipt || rollbackContext !== null`.
- **Rewind is prefix-only.** `agentRunRollback.ts:328-336` plans a rewind to `targetCheckpointIndex`,
  where checkpoint `i` is "the document after the first `i` proven mutations" (`:16-21`), pressing
  native Undo `N - i` times. There is no index *set*, only an index.
  `AgentRunWorkspace.tsx:7543-7555` builds the offers as
  `for (let index = count - 1; index >= 1; index -= 1)`.
- **The real bound is seven partial rows, not three.** `RunCheckpointList.tsx:28-33` says a run has
  "at most five" checkpoints and the list renders "at most three rows". True when IMP18 lane D landed
  — `git show 0c57a38c:…/agentRunProtocol.ts` has `MAX_AGENT_MUTATIONS = 4`. **Stale now:**
  `agentRunLimits.ts:18` is `MAX_AGENT_MUTATIONS = 8`, so checkpoints run `0…8` and the strictly
  partial rows are `1…7`. A batch gesture designed for "at most three" is designed for the wrong list.

### 1B — The per-edit Keep/Undo card list already exists, for Plan Mode's milestone posture

- `DeferredMilestoneReview.tsx:30-139`, mounted at `AgentRunDecisionRegion.tsx:383-391` behind
  `deferredResults.length > 0 && !controllerRef.current`.
- **What it renders, per card:** `Turn {card.turn} · {card.title}` (`:59-61`); an `AgentDiffViewer`
  when both data URLs exist, otherwise the before/after pair (`:62-95`); an `OutcomeVerdictBadge`
  when `card.verdict` is non-null (`:96-98`); a fixed advice line for `verdict === 'fail'`
  (`:109-114`, `data-testid="agent-run-milestone-fail-advice"`); and exactly two buttons, **Keep
  Edit** (accent primary) and **Undo Edit** (destructive border, secondary weight) at `:116-133`.
  Cards render **newest first** — `[...results].reverse()` at `:54` — "because undo is only provable
  newest first" (`:24-25`).
- **What decides each card:** nothing in the component. It is presentation only (`:22-23`); the
  decision "stays with the workspace, which re-verifies the exact document + history fences before it
  acts" (`:11-13`). Those fences are `AgentRunWorkspace.tsx:6836-6849` — a live-store read followed by
  `live.document !== card.document || live.document.revision !== card.revisionAfter || latest !== card.command`,
  where `latest` is `live.history.undoStack[live.history.undoStack.length - 1]`, falling to
  `CHECKPOINT_STATUS_COPY['deferred-undo-unavailable-history-moved']`. **`latest !== card.command` is
  the LIFO fence: only the newest card can be undone.** The copy already says so
  (`copy.ts:436-437`): "This deferred edit is no longer the most recent step in History, so it cannot
  be undone on its own. Undo the later deferred edits first…".
- **Keep is free; Undo is a run boundary.** `keepDeferredResult` (`:6831-6834`) removes the card and
  appends one timeline row. `undoDeferredResult` presses `live.undo()`, then calls
  `detachRunAuthority({ runDocument: null, resetInteractionFlags: true })` (`:6859`) and
  `setStage('stopped')` (`:6864`); its copy says so (`copy.ts:438-439`): "The run it came from is now
  closed…".
- **Every deferred card is already non-destructive.** The card is only built in the
  `deferredToMilestone` branch (`AgentRunWorkspace.tsx:5052-5083`) for allowlisted edits, and the
  allowlist grant is ADR 0010/0021's closed list at `agentOperationAllowlist.ts:63-69`:
  `non-destructive-effects`, `layer-properties`, `selection-algebra`, `layer-mask-authoring`,
  `text-creation`. The section copy says it too (`DeferredMilestoneReview.tsx:48-52`).
- **The card carries no operation class.** `DeferredMilestoneResult` (`types.ts:114-126`) is
  `key, turn, title, beforeDataUrl, afterDataUrl, diff, verdict, document, revisionAfter, command`.
  `title` is humanized prose; `command` is `object`. Nothing on the card identifies its tool or its
  ADR 0010 class. Any classifier that needs the class needs a new field, populated in
  `AgentRunWorkspace.tsx` — which is AX9's file this round.

### 1C — The refusal that partial acceptance runs into

`agentRunRollback.ts:64-67`, in the module's "Deliberately out of scope (refuse rather than
approximate)" list:

> - **rewind that would eat a foreign command** — anything committed after the run's last proven
>   mutation still refuses the whole offer with `foreign-commands-after-run`, at every index
>   including partial ones;

The check at `:412-415` is labelled "The single most important refusal" —
`if (history.commandsAboveFirstRunMutation > runMutationCount - 1) return refuse('foreign-commands-after-run');`
— with operator copy at `:111-112`: "Edits were committed after this run's last proven change.
Rolling back would also undo them, so rollback is unavailable; use History instead."

**Why partial acceptance of a middle edit runs straight into it.** There are exactly two ways to
remove an already-committed edit: press Undo (LIFO — takes every newer edit with it), or push a
*forward inverse* command that cancels it (spares the newer edits, but places a command above the
run's last proven mutation). The second is what "keep 1 and 3, reject 2" actually requires, and the
moment it lands `commandsAboveFirstRunMutation` exceeds `runMutationCount - 1`, so
`planAgentRunRewindV1` refuses **every** offer at every index — whole-run rollback and all seven
checkpoints — for the rest of the session.

### 1D — Accounting

`deriveAgentRunMutationAccountingV1` (`agentRunLimits.ts:76-164`) grants relief only at `:126-142`: a
`provenSuccessfulMutation && revert` row earns the two-unit relief (the revert's own unit, plus one
refund from ADR 0026's cap of 8 at `:30`/`:136`) **only when** `entry.repairMarker &&
candidateRevisionAfter === entry.revisionBefore && candidateTurn === entry.turn` — i.e. only a
*system-proven repair revert* that exactly cancels the immediately prior standing attempt in the same
turn. Anything else marked as repair without a pair books as `unpairedRepairReverts` (`:140-142`),
and a malformed marker returns `null` outright (`:91-102`) so trust-boundary callers reject the whole
journal.

**Consequence, to be stated in the UI's own terms:** an operator-requested revert earns **no refund**.
It is not a repair, carries no `repairMarker`, and — for the gestures §3 ships — is not journaled at
all, because it is a human Undo press, exactly like today's `undoDeferredResult`.
`mutationAuthorityPeak` never decreases. Rejecting an edit does not buy back budget, and the lane
must not imply that it does.

### 1E — Undecided cards block the next run

`const milestoneReviewBlocking = deferredResults.length > 0 && terminalStage;`
(`AgentRunWorkspace.tsx:5874`, under the doc comment at `:5870-5873`: "ADR 0010 milestone gate: every
deferred mutation still needs its exact Keep/Undo review before this run can finish into a new one")
is consumed by `canPrepare` at `:5877` and surfaced as `prepareReason` at `:6011-6012`: *"Keep or undo
each deferred edit in the milestone review before starting a new run."* That sentence renders in the
**intake** region at the top of the column; the cards are in the **decision** region at the bottom.
The person is told why they are blocked in the place they are not looking.

### 1F — What the region can already see (the confidence chip's raw material)

All of these are existing `AgentRunDecisionRegionProps` members, no new plumbing:
`deferredResults` (`:99`), `repairShortfall` (`:143`), `proposalOutcomeMemory` (`:130`),
`resultVerdict` (`:151`), `acceptedMutationLedger` (`:90`), and `pendingProposalReview` (`:124`) —
whose `planRelation` (`types.ts:65`: `'none' | 'matched' | 'departed'`) and `expectation`
(`types.ts:74`) are the two strongest local signals a proposal carries.

**Two of the three signals the brief names are NOT reachable from this region** — an explicit
falsification. *Preflight rank*: `AgentGoalPreflightV1` (`agentGoalPreflight.ts:120-138`,
`matches[].score` at `:117`) is intake-side, rendered by the preflight badge
(`GoalComposer.tsx:42-45`), and is not a Decision-region prop. *Policy strike count*:
`rejectedProposalRef.current.count` (`AgentRunWorkspace.tsx:2462-2467`, with the 2-vs-3 strike fence
at `:2476`) is a workspace ref with no prop and no context. Both become **named handoffs to AX9**
(§3.5), not props this lane adds.

### 1G — The accepted-mutation ledger, and when it dies

`acceptedMutationLedger` is recorded at commit time, once per proven mutation, in commit order
(`AgentRunWorkspace.tsx:2728-2738`); each entry is `{ tool, args, target, revisionBefore,
revisionAfter }` (`agentRunProcedureRecorder.ts:99-107`) where `args` is a "verbatim copy of the
accepted proposal's arguments, detached and frozen" (`:101`). That is exactly the "kept parameter
deltas" a Refine seed needs, and it is already a prop.

**But it is destroyed by the first Undo.** `detachRunAuthority` clears it at
`AgentRunWorkspace.tsx:1655-1658` ("run identity cleared — drop the accepted-mutation ledger"), and
`undoDeferredResult` calls `detachRunAuthority` at `:6859`. Refine must therefore be gated on
`acceptedMutationLedger.entries.length > 0` and must not attempt to survive an undo.

> *Hypothesis, unverified:* no test appears to assert the ledger is cleared by a deferred undo.
> Confirm by test before relying on it.

### 1H — The scanners

`AgentRunWorkspace.regions.test.ts:42-68` pins `REGION_MEMBERSHIP`; the decision region's owned
markers are `'{pendingPlanReview ? ('`, `'{pendingProposalReview ? ('`, `'<AgentConversationThread'`,
`'<DeferredMilestoneReview'`, `'<AgentRepairOfferCard'`, `'<RunRollbackControl'`,
`'<RunCheckpointList'`, `'<SaveRunAsProcedure'`. `expectOwnedMounts` (`:81-102`) asserts
`containing` **equals** `[expectedPath]`, over every production `.tsx` under `runWorkspace/` plus the
workspace itself (`:21-41`). A new `.tsx` that merely *quotes* one of those strings in a comment
turns the suite red. `providerRecipientCopy.test.ts:49-56` and `copy.checkpoint.policy.test.ts:31-34`
likewise walk `.tsx` only — logic in a `.ts` file is unguarded by all three.

---

## 2. Authority

**No ADR. This lane is in charter, and it must stay that way by design.** The north-star §4 table
assigns `0058…0065` to eight named lanes; **AX11 is not one of them**, and `0047-0053` are reserved
for Frontier M2-M7. There is no free number for this lane and none should be minted: if AX11 finds
itself needing one, **stop and escalate** rather than taking `0066`.

§3 stays in charter because every element is one of: (1) **a repetition of an existing human
gesture** — "Keep all passed" is N calls to the same `onKeep`, "Undo the rest" N calls to the same
`onUndo` in the only order the fence at `AgentRunWorkspace.tsx:6840-6849` permits; no new revert
mechanism, no new port, no relaxed fence, and ADR 0010's gate still requires an explicit human
decision per edit; (2) **presentation of facts the region already holds** — the chip and the
block-reason line grant nothing and send nothing, following the preflight badge's written contract
(`GoalComposer.tsx:42-45`): the verdict "cannot block a run, alter consent, or change what is sent",
and a positive verdict "is worded as a guess, never a promise"; (3) **a new goal *draft*, never a new
run** — Refine carries the prior goal **verbatim** plus structured local values, on the
continuation-seed precedent ("This is a new run with a fresh budget… you will review a new exact
preview and consent again", `GoalComposer.tsx:277-279`).

**What would need an ADR and is therefore refused in §3:** any forward-inverse revert (§3.1) — new
authority in the sense ADR 0014 cares about, *and* destroyer of the rollback proof — and any
figure-bearing confidence number, ADR 0025's fight and **AX8's** under ADR 0059. **No provider tool
declaration is added; nothing here crosses a wire.**

---

## 3. The decision

### 3.1 Partial acceptance: what is provable, and what this lane refuses to build

**The brief's framing is falsified by source, and the correction is the heart of this lane.** What
decides independent revertibility is *not* "non-destructive GEGL-style adjustment node vs.
raster/transform". Every deferred card is **already** a non-destructive allowlisted class
(`agentOperationAllowlist.ts:63-69`), and the middle one still cannot be independently reverted —
because the revert mechanism is the single native undo stack (`live.undo()`,
`AgentRunWorkspace.tsx:6857`), not the node graph. The fence is positional (`latest !== card.command`,
`:6846`), not class-based.

The class split only becomes real for the *other* mechanism — a **forward inverse**, a new command
pushed on top that cancels an older one. There it is genuine:

| class | exact forward inverse? | why |
|---|---|---|
| `non-destructive-effects` | **yes, in principle** | `agentEffect.ts:4` types `'add' \| 'update' \| 'remove' \| 'toggle'`; removing an added node restores the prior topology |
| `layer-properties` | **yes, in principle** | the prior scalar is in `acceptedMutationLedger` |
| `selection-algebra`, `text-creation`, `layer-mask-authoring` | partial | per-operation, not uniform |
| `layer-transform`, `raster-layer-flip`, `crop-and-pixel-transform`, `masks-and-merge` | **no** | resampling and merging are lossy; the "inverse" would be an approximation presented as a revert |

**AX11 does not build the forward inverse**, and the reason is not effort but §1C: any forward
inverse puts a command above the run's last proven mutation, so `planAgentRunRewindV1` refuses
whole-run rollback *and* all seven checkpoints with `foreign-commands-after-run` for the rest of the
session (`agentRunRollback.ts:412-415`). The trade is *one middle edit* against *the run's entire road
back*, and it is not this lane's to make. **AX21 (`ax21-library-restore-point.md`) buys a road back
that survives it**; a forward-inverse revert becomes affordable only after AX21 lands. Record this as
the lane's central non-claim.

**What ships instead, and it is not nothing.** Partial acceptance becomes *reject a newest-first
suffix, then re-ask for what you wanted to keep*: the batch bar (§3.2) makes the provable suffix one
gesture; the refusal reason already at `copy.ts:436-437` moves onto the card **before** the press
instead of after it; and the exact bounded arguments of every kept edit survive in
`acceptedMutationLedger` (`agentRunProcedureRecorder.ts:99-107`), so the newer edits an operator had
to undo on the way down can be re-asked in one Refine brief (§3.4) rather than retyped.

### 3.2 Batch triage on the deferred list

A new pure module `runWorkspace/deferredTriagePlan.ts` (a `.ts` leaf — DOM-free, React-free,
store-free, deterministic over its arguments, in the house style of `runRollback.ts:11-16`):

```ts
export type DeferredTriageCardRoleV1 = 'keepable' | 'undoable-in-suffix' | 'blocked-below-keep';

export interface DeferredTriagePlanV1 {
  /** Cards whose verdict is `pass`. Keeping is never destructive, so order is irrelevant. */
  readonly keepAll: readonly DeferredMilestoneResult[];
  /** The longest newest-first run of non-passing cards, from the newest. Provably undoable. */
  readonly undoSuffix: readonly DeferredMilestoneResult[];
  /** Non-passing cards below a passing card; unreachable without eating the keeps. */
  readonly blocked: readonly DeferredMilestoneResult[];
  readonly roleByKey: Readonly<Record<string, DeferredTriageCardRoleV1>>;
}
/** `results` arrives in commit order, oldest first, exactly as stored. */
export function planDeferredTriageV1(results: readonly DeferredMilestoneResult[]): DeferredTriagePlanV1;
```

`keepAll` = every card with `verdict?.verdict === 'pass'`; `undoSuffix` = walk backwards from the
newest while the card is not in `keepAll`; `blocked` = every remaining non-passing card. They
partition the input exactly, and that partition is a test. Rendered as a bar **above the `<ol>`**
inside `DeferredMilestoneReview.tsx` (not a new component — §4 explains why):

- **"Keep all passed (N)"** — one press, no confirmation. Keeping changes nothing (the file argues
  this at `:22-25`), and a confirmation on the safe answer trains people to click through the unsafe
  one. Calls `onKeep(card)` for each of `plan.keepAll`, oldest-first.
- **"Undo the newest N…"** — **two presses**, reveal then confirm, inheriting `RunRollbackControl`'s
  destructive grammar verbatim (`RunRollbackControl.tsx:22-27`, `:176-213`): a sentence naming
  exactly what will happen, a `--danger`-filled confirming button with the danger focus ring, a plain
  panel Cancel, and the confirmation withdrawn the moment the plan changes. Calls `onUndo(card)` over
  `plan.undoSuffix`, **newest-first**, **stopping at the first card that does not disappear from
  `results` on the next render** — a refusal leaves the card in place
  (`AgentRunWorkspace.tsx:6844-6848`), and continuing past it presses Undo blind.
  *Sequencing (suggested):* one `onUndo` per commit off the shrinking `results` prop, not a
  synchronous `for` loop. `commitDeferredResults` (`:1253-1259`) writes the ref synchronously so a
  loop *would* work today — but that is an implementation detail of a file this lane does not own.
  Deviate with justification; say which you built.
- **The blocked set gets words, not a button.** When `plan.blocked` is non-empty the bar renders one
  fixed line naming the count and the only sound route: the whole-run rollback directly below. Do
  **not** synthesize a "keep these too" gesture; that is §3.1's refusal.
- **Each card's `Undo Edit` gains its position fact *before* the press.** For a non-newest card,
  render the reason already written at `copy.ts:436-437` as a quiet line beside the button. Copy is
  the implementer's, subject to: one sentence, it names the "later deferred edits first" rule, and it
  does **not** disable the button (a disabled mystery button is the anti-pattern
  `RunRollbackControl.tsx:26-27` names).
- **The block, made legible (§1E).** One line stating how many decisions the next run is waiting on.
  New local copy in `DeferredMilestoneReview.tsx`, **not** a re-use of `prepareReason` — that string
  lives in `AgentRunWorkspace.tsx:6012`, which this lane cannot touch. Report the duplication to AX9.

### 3.3 Sorting

**The list keeps rendering newest-first and is not re-sorted by verdict.**
`DeferredMilestoneReview.tsx:24-25` gives the order as newest-first "because undo is only provable
newest first", which is the same order the batch gesture executes in. A verdict sort would put the
visual order at odds with the only order the machine can act in — precisely how a person ends up
pressing Undo on a card that refuses. The *plan* is grouped by verdict; the *list* is not. Say so in
the code comment so a later round does not "fix" it.

### 3.4 Post-run Refine

A new pure builder `runWorkspace/runRefineSeed.ts`:

```ts
export interface RunRefineKeptValueV1 {
  readonly tool: string;   // closed AGENT_TOOL_NAMES member
  readonly label: string;  // humanized, local
  readonly values: readonly Readonly<{ label: string; value: string }>[]; // bounded scalars only
}
export interface RunRefineSeedV1 {
  readonly version: 'run-refine-seed-v1';
  /** The operator's prior goal, verbatim. Never rewritten, never truncated. */
  readonly goal: string;
  readonly kept: readonly RunRefineKeptValueV1[];
  /** Structural reminder: seeding a draft is not consent and not a run. */
  readonly advisoryOnly: true;
}
/** `null` when the ledger is empty or `overflowed`. */
export function buildRunRefineSeedV1(goal: string, ledger: AgentAcceptedMutationLedgerV1): RunRefineSeedV1 | null;
```

Rendered by a `RunRefineCard` **added to `AgentRunDecisionPresentation.tsx`**, mounted under the same
gate as `SaveRunAsProcedure` (`AgentRunDecisionRegion.tsx:473`:
`terminalStage && hasRunReceipt && deferredResults.length === 0`) **plus**
`acceptedMutationLedger.entries.length > 0` (§1G) and `!acceptedMutationLedger.overflowed` (the
existing refusal discipline at `agentRunProcedureRecorder.ts:112-113`).

**Three hard constraints, all cited:** (1) **No text synthesis** — the seed carries the prior goal
verbatim plus a *structured* list of kept bounded values, and composes no sentence like "the second
edit went too far"; `GoalComposer.tsx:52-53` says the composer "never rewrites or truncates what the
user typed", and goal composition is **ADR 0064 / AX10's**. (2) **It seeds a draft, never a run** —
the copy must say a fresh preview and consent still follow, in the continuation seed's own terms
(`GoalComposer.tsx:277-279`). (3) **AX5 owns the brief; this lane emits a payload** through a new
**optional** prop `onRefine?: (seed: RunRefineSeedV1) => void`; absent the prop, the card does not
render. If AX5's brief module is on the rebased tree, `buildRunRefineSeedV1`'s output must be
expressible as one of its terms without loss — **check, and record a deviation if not**; do not
invent a second brief type.

**Landing honesty.** Because `AgentRunWorkspace.tsx` is AX9's, **at AX11 landing the Refine button
does not appear in the running app** — `onRefine` is unsupplied. The lane ships the builder, the card
(fully tested in isolation), and the mount, and hands AX9 one line at `:7945` (`onRefine={…}`) plus a
workspace handler that sets the goal draft. **Say this plainly; do not describe Refine as shipped.**

### 3.5 The confidence chip

A new pure scorer `runWorkspace/proposalConfidence.ts`:

```ts
export type ProposalConfidenceBandV1 = 'well-supported' | 'mixed' | 'thin';
export const PROPOSAL_CONFIDENCE_REASONS_V1 = [
  'plan-proven', 'plan-departed', 'no-plan',
  'outcome-asserted', 'outcome-unasserted',
  'run-shortfall-observed', 'run-verdict-failed', 'run-verdicts-passed',
  'kept-this-kind-before',
  // Reserved for AX9's handoff; never inferred locally.
  'preflight-strong', 'preflight-weak', 'policy-rejections-repeated',
] as const;

export interface ProposalConfidenceInputV1 {
  readonly planRelation: ProposalPlanRelation;
  readonly expectationOk: boolean;
  readonly shortfallEntries: number;
  readonly deferredVerdicts: readonly ('pass' | 'fail' | 'unverifiable')[];
  readonly keptThisKindBefore: boolean;
  /** AX9 handoffs (§1F). `null` until supplied; never guessed, never read as 0. */
  readonly preflightScore: number | null;
  readonly repeatedPolicyRejections: number | null;
}
export interface ProposalConfidenceV1 {
  readonly band: ProposalConfidenceBandV1;
  readonly reasons: readonly ProposalConfidenceReasonV1[];
  readonly advisoryOnly: true;
}
```

Built inside the region from props that already exist (§1F) — `pendingProposalReview.planRelation`,
`pendingProposalReview.expectation?.ok === true`, `repairShortfall.length`, the `deferredResults`
verdicts, and `proposalOutcomeMemory !== null` — and rendered by a `ProposalConfidenceChip` in
`AgentRunDecisionPresentation.tsx`, mounted in the `pendingProposalReview` block above
`<StepExplanationCard>` (`AgentRunDecisionRegion.tsx:323`).

**Binding properties, each with its precedent:**
- **No number, ever.** Band + fixed reason copy only. `agentRunBurndown.test.ts:508,516` and
  `AgentRunCompareDialog.test.tsx:349` pin that no `price|token|quota|usd|$` figure appears in this
  surface family; a percentage is the same category error, and figures are **AX8's** under ADR 0059.
- **Advisory, structurally.** `advisoryOnly: true` on the record, mirroring
  `AgentGoalPreflightV1.advisoryOnly` (`agentGoalPreflight.ts:137`). It disables nothing and changes
  no default. The salience rule at `DeferredMilestoneReview.tsx:100-108` applies: an advisory verdict
  may not be promoted through visual hierarchy into de facto authority. A `thin` chip does **not**
  make Approve secondary.
- **Worded as a guess** (`GoalComposer.tsx:42-45`) and **local only** — no transcript exists and
  nothing here is provider narration. Say both in the header comment.
- **No fabricated weights over the missing signals.** With both handoff inputs `null` the scorer
  bands from the five live signals alone and must not read `null` as zero.

### 3.6 What is deliberately NOT done

Forward-inverse reverts (§3.1); re-sorting the card list (§3.3); any change to
`undoDeferredResult`'s fences or to `agentRunRollback.ts`; any figure on the chip; any goal-text
composition; any batch gesture over the *checkpoint* list (rewind already expresses one press per
prefix, and prefixes are the only sets it can prove); and any persistence.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these (all `src/` paths under
`src/ui/automation/runWorkspace/`):

- `AgentRunDecisionRegion.tsx`
- `AgentRunDecisionPresentation.tsx` · `AgentRunDecisionPresentation.test.tsx` *(new)*
- `DeferredMilestoneReview.tsx` · `DeferredMilestoneReview.test.tsx`
- `deferredTriagePlan.ts` · `deferredTriagePlan.test.ts` *(both new)*
- `proposalConfidence.ts` · `proposalConfidence.test.ts` *(both new)*
- `runRefineSeed.ts` · `runRefineSeed.test.ts` *(both new)*
- `types.ts`
- `CHANGELOG.md` *(`[Unreleased]`; the batch bar and the chip are behaviour-altering)*
- `.codex/ax11-decision-surfaces.md` *(deviation blockquotes only)*

**No new `.tsx` files.** The chip and the Refine card go into the already-owned
`AgentRunDecisionPresentation.tsx`; the batch bar goes into `DeferredMilestoneReview.tsx`. Every new
`.tsx` under `runWorkspace/` enters the universe of three source-text scanners (§1H) for no gain.

Anything else is out of bounds — in particular `AgentRunWorkspace.tsx`,
`AgentRunWorkspace.regions.test.ts`, `agentRunRollback.ts`, `runRollback.ts`,
`RunRollbackControl.tsx`, `RunCheckpointList.tsx`, `agentRunLimits.ts`, `copy.ts`, `PLAN.md`, and
every `docs/adr/*`. If you believe one must change, stop and say so in the report.

## 5. Out of scope — with reasons

1. **Forward-inverse ("remove just this edit") reverts.** §3.1: they destroy whole-run rollback and
   every checkpoint via `foreign-commands-after-run` (`agentRunRollback.ts:412-415`). AX21 first.
2. **Any change to `undoDeferredResult`'s three fences** (`AgentRunWorkspace.tsx:6840-6849`) — the
   proof that an undo hits the edit it claims to. Lane rule 7.
3. **Adding the operation class to `DeferredMilestoneResult`.** Genuinely useful (§1B) and it forces
   an `AgentRunWorkspace.tsx` edit at the construction site (`:5063-5083`), which is AX9's. Hand it
   over; do not add an optional field nothing populates.
4. **A cost, token, or percentage figure on the chip.** ADR 0025, two guard tests, **AX8** / ADR 0059.
5. **Goal-text composition or rewriting for Refine.** `GoalComposer.tsx:52-53`; ADR 0064 / **AX10**.
6. **The brief object and the inbox.** **AX5** owns them; this lane emits a payload, nothing more.
7. **Persisting triage decisions, taste, or Keep/Undo history.** **AX27** (`ax27-taste-ledger.md`).
8. **Batch gestures on the checkpoint list.** Rewind already expresses exactly the prefixes it can
   prove, one press each; a "batch" over prefixes is a second name for the same set.
9. **Fixing `RunCheckpointList.tsx:28-33`'s stale "at most five / at most three rows"** (§1A) and
   **the duplicated block-reason sentence** at `AgentRunWorkspace.tsx:6012`. Both real; neither file
   is in §4. Put both corrections in your report.
10. **e2e coverage of the deferred milestone card list.** None exists —
    `grep -rn "Keep Edit\|Milestone Review" tests/e2e/` returns nothing. The first one is a Playwright
    fixture round, not this lane; §7 says what that costs the proof.

## 6. Acceptance criteria

1. `planDeferredTriageV1` partitions its input exactly — `keepAll`, `undoSuffix`, `blocked` pairwise
   disjoint, union equal to the input — for every verdict ordering. *Check:* a table test in
   `deferredTriagePlan.test.ts` over the eight verdict patterns of a 3-card list, asserting the
   partition and `roleByKey` agreement.
2. `undoSuffix` is empty when the newest card passes and is the whole list when none passes.
   *Check:* two named assertions in the same file.
3. "Keep all passed" calls `onKeep` exactly `plan.keepAll.length` times and `onUndo` zero times.
   *Check:* `DeferredMilestoneReview.test.tsx` with spy props.
4. "Undo the newest N" takes two presses and its confirmation names the count. *Check:* `onUndo` not
   called after the first press, called after the confirming press.
5. A non-newest card renders its position reason next to `Undo Edit` and the button is **not**
   disabled. *Check:* the text plus `expect(undo).toBeEnabled()`.
6. `buildRunRefineSeedV1` returns `null` for an empty or `overflowed` ledger and otherwise carries
   the goal **byte-identically**. *Check:* `runRefineSeed.test.ts`, with a goal carrying
   leading/trailing whitespace and a newline.
7. The Refine card does not render when `onRefine` is absent, the ledger is empty, or the ledger
   overflowed. *Check:* three assertions in `AgentRunDecisionPresentation.test.tsx`.
8. The chip renders no digit in any band (*check:* `expect(chip.textContent).not.toMatch(/[0-9]/)`),
   and `proposalConfidence.ts` bands correctly with both handoff inputs `null` while treating `null`
   differently from `0` (*check:* `{preflightScore: null}` vs `{preflightScore: 0}` reason sets).
9. `types.ts` gains no **required** field, so `tsc` needs no call-site edit. *Check:*
   `npm run typecheck` is zero-error with `AgentRunWorkspace.tsx` unmodified (`git status`).
10. No new file quotes an owned region marker. *Check:*
    `grep -rn "<DeferredMilestoneReview\|<RunRollbackControl\|<RunCheckpointList\|<SaveRunAsProcedure\|<AgentConversationThread\|<AgentRepairOfferCard" src/ui/automation/runWorkspace/`
    hits only `AgentRunDecisionRegion.tsx`.
11. **Bundle.** `npm run build` then `npx vite-node scripts/check-bundle-budget.ts` green, with the
    measured `agent-lazy` gzip number reported against the 280.40/300 kB baseline (**no npm alias
    exists for this script**). **Expected cost ~2–3.5 kB gzip.** If the delta exceeds **4 kB**, move
    `RunRefineCard` behind `lazy()` inside an `AgentRunDeferredSurface` like its neighbours
    (`AgentRunDecisionRegion.tsx:63-86`). Raising a fence is the named anti-pattern.
12. Full gate sweep green, warnings not grown: `npm run lint` (0 errors, ≤33 warnings) · `typecheck`
    · `build` · `npx vitest run --no-file-parallelism` (baseline 871 files / ~11,158 tests / 1 skip)
    · the budget script · `docs:check` · `automation:check` · `automation:artifacts:check` ·
    `agent:parity:check` · `ui:contract:check` · `npm run test:e2e:agent-run`. **Never run
    `test:e2e:agent-run:live` — it is billed.** Plus a live in-browser exercise of the batch bar with
    a screenshot: synthetic input is untrustworthy for this surface class, so drive it through the
    `gimpshopAutomation` bridge or by hand.

## 7. Verification

Produce the mutation script AND run it. A new assertion that has never been red is not trusted here.
For each: make the exact edit, record the exact failing assertion text, restore **byte-identically**,
and re-run to green.

- **M1 — suffix walk becomes a filter.** In `planDeferredTriageV1`, replace the newest-first walk
  building `undoSuffix` with `results.filter((c) => c.verdict?.verdict !== 'pass')`. **Expected red:**
  criteria 1 and 2. A filter is exactly the wrong design a later round will reach for, so this is what
  proves the suffix rule is load-bearing rather than decorative.
- **M2 — batch undo runs oldest-first.** Reverse the "Undo the newest N" iteration order.
  **Expected red:** a test asserting the *first* `onUndo` argument is the newest card's `key`.
  **If it does not go red, the ordering is unasserted and criterion 4 is proven only by reading — say
  so; do not invent a passing test around it.**
- **M3 — the confirmations swap.** Make "Keep all passed" two-press and "Undo the newest N"
  one-press. **Expected red:** criteria 3 and 4. This pins the asymmetry, which is the whole safety
  argument for a one-press keep.
- **M4 — the Refine gate drops the ledger check.** Render `RunRefineCard` on
  `terminalStage && hasRunReceipt` alone. **Expected red:** criterion 7's empty-ledger assertion —
  the §1G finding under test.
- **M5 — the chip gets a number.** Append the shortfall count to the chip's label. **Expected red:**
  criterion 8, for all three bands.
- **M6 — a module quotes an owned marker.** Add `// see <DeferredMilestoneReview` to
  `proposalConfidence.ts`, then to a `.tsx` you own. **Expected:** the `.ts` stays **green**, the
  `.tsx` turns `AgentRunWorkspace.regions.test.ts` red at
  `"<DeferredMilestoneReview has unexpected production owners"`. Record both — the green half is the
  `.tsx`-only scanner gap north-star §3.4 warns about, and observing it is the point.

**What this proof does NOT establish — state these as non-claims in the report:**

- **Partial acceptance of a middle edit is not shipped.** Keeping 1 and 3 while rejecting 2 remains
  impossible; the lane makes the provable suffix cheap and says why the rest refuses. Nothing here
  shows a forward inverse would be safe — §3.1 argues it would not.
- **Refine does not appear in the running app at this landing** (`onRefine` unsupplied); the builder
  and card are proven in isolation only.
- **Two of the three named confidence signals are not wired**, so the band comes from five, not
  seven, and **the chip is not calibrated** — nothing in this repo relates a band to whether an edit
  was actually kept. It orders local evidence; it is not a probability, and FA7 is the only
  instrument that could ever answer the calibration question.
- **No e2e covers the deferred card list** (§5.10): the batch gestures are proven at the unit level
  plus one manual browser exercise. **Vitest green says nothing about the `shipped`, `live`, or
  `agentic` Playwright configs**; they were not run.
- **The accounting claim is by reading, not execution.** §1D rests on `agentRunLimits.ts:126-142`
  requiring `repairMarker` plus this lane appending no journal row at all; no test here exercises
  `deriveAgentRunMutationAccountingV1`.

## 8. Risks / known failure modes

1. **The marker trap.** Any new or edited `.tsx` under `runWorkspace/` that quotes
   `<DeferredMilestoneReview`, `<RunRollbackControl`, `<RunCheckpointList`, `<SaveRunAsProcedure`,
   `<AgentConversationThread`, `<AgentRepairOfferCard`, `{pendingPlanReview ? (` or
   `{pendingProposalReview ? (` — *even in a comment* — turns
   `AgentRunWorkspace.regions.test.ts:81-102` red with a confusing message. M6 makes you meet it once
   deliberately.
2. **Batch undo as a synchronous loop against a moving list.** `undoDeferredResult` mutates a ref and
   React state, calls `detachRunAuthority`, and sets stage `stopped` on the *first* call. A loop
   reading a stale `results` prop presses Undo against cards no longer top-of-stack, each silently
   refusing with `deferred-undo-unavailable-history-moved`. Drive it off the shrinking prop; stop at
   the first non-removal.
3. **Assuming Keep removes the command from the undo stack.** It does not — `keepDeferredResult`
   (`:6831-6834`) removes only the *card*. Keeping a middle card and then undoing an older one
   refuses. `plan.blocked` names that case rather than attempting it.
4. **A `thin` chip promoted into authority.** Making Approve secondary on low confidence is exactly
   the salience flip **rejected by owner decision** for the fail-verdict card
   (`DeferredMilestoneReview.tsx:99-108`: "promoting the advisory badge through visual hierarchy
   would grant it de facto authority"). Do not.
5. **Refine reading the ledger too late.** After any deferred undo the ledger is empty
   (`AgentRunWorkspace.tsx:1655-1658` via `:6859`). Gate on `entries.length > 0`; do not snapshot it
   into region state to "preserve" it — that shows values for a document state that no longer exists.
6. **Sorting the list by verdict.** Looks like an obvious improvement; puts the visual order at odds
   with the only executable order (§3.3).
7. **Bundle creep.** 19.6 kB gzip is the *whole program's* runway. Measure, report the number, take
   criterion 11's `lazy()` escape rather than the fence.
8. **AX5's brief type not matching `RunRefineSeedV1`.** If the payload is not expressible as one of
   its terms without loss, **record a deviation and emit the seed as-is** through `onRefine`; do not
   fork a second brief type and do not edit AX5's module.
9. **Claiming Refine shipped.** It is not (§3.4); a report that says otherwise is the failure this
   risk exists to prevent.

## 9. Report

Return: the diff summary per file; the M1–M6 results with the quoted failing assertion text for each
(and, for M2, an explicit statement if nothing went red); the measured `agent-lazy` gzip number
against 280.40/300 kB and the lint warning count against 33; the exact `PLAN.md` paragraph the
orchestrator should apply, under the heading form
`## Agent-experience AX11 — Decision surfaces (2026-08-27) <emoji>`; the two corrections this lane
owes other files but did not make (`RunCheckpointList.tsx:28-33`'s stale checkpoint bound, and the
duplicated block-reason sentence at `AgentRunWorkspace.tsx:6012`); the exact one-line handoff AX9
needs for `onRefine` and the two-field handoff for the chip's `preflightScore` /
`repeatedPolicyRejections`; every deviation you recorded as a blockquote in §1; and every non-claim
from §7 restated in your own words. Do not claim any suite is green that you did not run, and do not
describe Refine as a shipped user-visible feature.

---

## Implementation deviations (2026-08-27)

> **DEVIATION (implementation, 2026-08-27): anchor drift — the lane built on post-round-1 `main`
> (`f0a9c694`), not the spec's `102fb644`.** The claims held; the lines moved. `milestoneReviewBlocking`
> is `AgentRunWorkspace.tsx:5766` (spec said `:5874`); the duplicated block-reason sentence is
> `:5903-5904` (spec `:6011-6012`); `keepDeferredResult`/`undoDeferredResult` and their three fences are
> `:6671-6705` (spec `:6831-6864`, fences at `:6679-6689`, `detachRunAuthority` at `:6699`); the region
> call site is `:7733`/`:7776`. The deferred-undo refusal copy is `copy.ts:439-441` (spec `:436-437`),
> byte-identical in content. The Decision membership matrix now lives in the lane-owned
> `runWorkspace/AgentRunDecisionRegion.membership.test.ts` over the AX2 shared scanner
> (`src/test/agentRunRegionMembership.ts`), not in `AgentRunWorkspace.regions.test.ts:42-68` alone.
> Measured baseline at `f0a9c694` was agent on-demand 284.38/300 (agent-lazy 282.07 + agent-brief-lazy
> 2.31), not the spec's pre-round 280.40.

> **DEVIATION (implementation, 2026-08-27): §7 M6's expected red is stale — the AX2 scanner blanks
> comments before scanning.** `src/test/agentRunRegionMembership.ts:71-81` blanks block-comment
> interiors and whole-line `//` comments, so `// see <DeferredMilestoneReview` stays GREEN in an owned
> `.ts` (observed) *and* in an owned `.tsx` (observed — the spec expected this half to redden; it was
> written against the pre-AX2 comment-sensitive scanner). The `.tsx`-only gap the spec cited from
> north-star §3.4 is also closed: the IMP61D walker admits `.ts` files
> (`agentRunRegionMembership.ts:28-39`), and a marker placed in CODE — a string literal in
> `proposalConfidence.ts` — turned the membership suite red with
> "`<DeferredMilestoneReview` has unexpected production owners" (observed). Ownership is now asserted
> over code including string literals, never over prose, in both extensions.

> **DEVIATION (implementation, 2026-08-27): the region cannot see the operator's goal, so Refine
> takes a second optional prop.** §3.4's builder needs the verbatim prior goal, but no
> `AgentRunDecisionRegionProps` member carries goal text and neither does `AgentRunCoreV1`
> (`agentRunCoreContext.ts:34-45`) — and an eleventh core field is a workspace-lane change by AX2's
> own membership rule (`:16-19`). Built instead: optional `refineGoalText?: string` beside
> `onRefine`, so the AX9 handoff is two wiring lines, not one, and the card renders only when both
> are supplied.

> **DEVIATION (implementation, 2026-08-27): the Refine seed is only PARTLY expressible in AX5's brief
> terms, and is emitted as-is.** `RunRefineSeedV1.goal` maps losslessly onto `AgentBriefV1.goalText`
> (same verbatim-draft contract, same 2,000-char domain). The structured `kept` list has no brief
> term — `attachments`/`regions`/`scope` are reserved for AX13/AX14/AX16 — and folding it into
> `goalText` would be the goal-text synthesis §3.4 forbids. Per §8 risk 8, the seed is emitted
> unchanged through `onRefine`; the kept values render on the card itself so nothing is silently
> dropped; no second brief type was invented and AX5's modules are untouched (also for chunk physics:
> `agentBrief.ts` is pinned to `agent-brief`, and a static import from the decision graph would
> re-create AX5's measured +15 kB precache hoist).

> **DEVIATION (implementation, 2026-08-27): batch-undo sequencing built as suggested (per-commit off
> the shrinking prop), plus one hardening the spec did not name.** An armed batch is cancelled by any
> manual per-card Keep/Undo press, and by any list change that is not exactly "the pressed card left
> the list" — otherwise a batch halted by a mid-run refusal could silently resume presses when the
> operator later removed the refusing card by hand.

> **DEVIATION (implementation, 2026-08-27): `RunCheckpointList.tsx:28-33` was corrected in-tree,
> expanding §4's file list by one comment-only edit.** §5.9 kept the correction report-only; the
> orchestrator's lane brief instructed "verify and correct it". Verified — `MAX_AGENT_MUTATIONS = 8`
> (`agentRunLimits.ts:18`; it went 4→8 in `4aaa81d0 feat: derive approved plan budgets`, the
> plan-derived budget round) — and committed as `45372f78`, comment only, no behavior change. The
> other §5.9 correction (the duplicated block-reason sentence at `AgentRunWorkspace.tsx:5903-5904`)
> remains a handoff to AX9 as specced.

> **DEVIATION (implementation, 2026-08-27, second pass): the Refine card MOUNT was removed before
> landing, by orchestrator decision on the byte escalation.** The lane's measured cost was +2.41 kB
> gzip in `agent-lazy` (284.38 → 286.79/300 all-in), above the program's 2 kB stop-and-escalate line
> though inside this spec's own 2–3.5 kB expectation; the orchestrator took the option that removes
> the one surface that could not execute — the `RunRefineCard` mount rendered `null` unconditionally
> at this landing because both of its optional props were unsupplied. What remains shipped:
> `runRefineSeed.ts`, the `RunRefineCard` component in `AgentRunDecisionPresentation.tsx`, and all
> their tests — the component is an unreferenced pure export until the workspace lane mounts it, so
> it tree-shakes out of the emitted chunk (verified by the post-change budget measurement). The §3.4
> optional props (`onRefine`, `refineGoalText`) were removed with the mount; the AX9 handoff in the
> lane report carries the exact region mount block and call-site line to re-add together. Splitting
> into `agent-review-lazy` was considered and correctly refused: all five agent roots sum against the
> one 300 kB fence, so a family root buys attribution, never headroom (AX3's own non-claim).
