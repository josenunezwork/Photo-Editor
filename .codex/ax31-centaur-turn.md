# AX31 — The centaur turn: the human as one tool call

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The agent has no hands. It cannot paint a mask, pick a colour, or draw a freehand selection, and the
capability matrix says so in three places. When it discovers that mid-run it calls
`report_agent_capability_gap`, and the workspace answers by **ending the run**
(`AgentRunWorkspace.tsx:2337-2338`). The copy that follows tells the operator to go do it themselves
(`runWorkspace/copy.ts:101-102`: *"Rephrase it as an edit it supports, or make the change yourself in
the editor."*). That sentence is the friction the owner named: the goal, the journal, the baseline
inspections, the consent, and the rollback offer are all thrown away because one step of a five-step
job needed a wrist.

The other half is the spatial route. A goal like "remove the logo" is recognised before any provider
turn and paused (`:3188-3196`), which is right — but the only way forward is
`addCurrentToProjectAndOpen` (`:5577-5605`), which **creates a Library project**, adds the current
document to it, and calls `openProjectAutomation`, navigating out of Agent Run into a 2,545-line
separate workspace. The run does not continue. It is a diversion, not a turn.

This lane builds the third option: the run **pauses**, hands the operator the brush inside a scoped,
explicitly-opened, single-use edit window, witnesses what they did as a human-authored journal row,
re-anchors its own document fence, takes a fresh consented observation, and continues. It grants the
agent nothing; it grants the *human* a slot inside the run's lifecycle. Because a human command lands
in native history under nobody's authority, it costs **zero** agent mutations — a claim proved below
against `agentRunProtocol.ts:686-731`. It also costs the operator something real, and the lane's
hardest requirement is saying so *before* the brush changes hands: after a centaur step this run can
no longer undo itself (`agentRunRollback.ts:415`, refused **at every index including partial ones**).

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `.codex/north-star-agent-experience.md` (§2 shipped table, §3 constraints, §4 ADR
   schedule, §5 lane map, §7 verification — all binding); `.codex/ax2-region-seam.md` §3.1/§3.4;
   `.codex/ax3-bundle-runway.md` §3.2/§3.5; `docs/agents/spec-authoring.md`; `AGENTS.md`.
2. **Do NOT edit `PLAN.md`** — the orchestrator writes every entry. Hand back the paragraph you would
   have written (§9).
3. **Do not touch any file outside §4.**
4. **Spec-then-falsify.** Every `file:line` here was read on 2026-08-27 and is still a hypothesis.
   When one dies on contact, record it *in this file* as
   `> **DEVIATION (implementation, 2026-08-27): …**` with the true `file:line` and what you built
   instead. Do not silently build the specced design anyway; do not silently substitute your own.
5. **Never weaken a fail-closed test to make it pass.** This lane's subject *is* a fail-closed fence.
6. **Never delete an `eslint-disable` comment** (`AgentRunWorkspace.tsx:5049`, `:5745`).
7. **No new provider tool declarations.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 used. This lane adds none; if you conclude it must, stop.
8. **Do not land code before the ADR number arrives** (§2) — the one blocking dependency.

---

## 1. Evidence

The file is `src/ui/automation/AgentRunWorkspace.tsx` (8,060 lines) — **not** `src/components/agent/`,
which does not exist. Read against `main` @ `102fb644`.

### 1.1 What the agent structurally cannot do

`docs/CAPABILITY_MATRIX.md:64` (Bounded local Agent Run, limits column): *"Crop, merge, masks,
brushes, other arbitrary destructive actions, files, exports, projects, **Jobs**, batches, scripting,
and spatial execution are not autonomous capabilities. Recognized spatial requests go to human Local
Region Treatment before provider/consent: no provider-selected coordinates, mask, treatment,
approval, or execution."* Two rows fence the same territory from other sides: `:67` — *"No RGB value,
pixel sample, sample count, coordinate, region, or provider-authored layer handle crosses the agent
boundary"* (no colour authoring; the agent may say `foreground`/`background`/`last-picked`, never a
colour); `:53` — the channel view *"never reaches the readback, so … agent inspection all keep the
true composite"*, alpha *"inspection only — never a paint target."*

So: **no pixel hands**, **no colour authoring**, **limited spatial authority**. Those three are the
classes AX31 serves; the lane does not close them, it makes them survivable inside one run.

### 1.2 What `report_agent_capability_gap` does today

Declared once in the fixed ADR 0032 set (`agentProviderTurn.ts:90`; taught at `:132`; wire schema
pinned in `__snapshots__/agentProviderTurn.test.ts.snap` with `reasonCode` ∈ `unsupported-command |
missing-observation | local-companion-unavailable`). Execution path, `AgentRunWorkspace.tsx:2327-2339`:

```ts
if (proposal.kind === 'capability-gap') {
  if (!agentJournalHasPostMutationVisualEvidenceV1(…)) return requireVisualReview('none');
  addTimeline('capability-gap-' + proposal.reasonCode, 'rejected', turn);
  setStage('finished');
  return 'finish';
}
```

**Confirmed: the ideation was right — the run goes to `finished`.** It is a sibling of the `finish`
branch at `:2306-2326` and shares its visual-evidence precondition. Operator text is
`CAPABILITY_GAP_COPY` (`copy.ts:100-107`) rendered via `agentConversation.ts:161`.

### 1.3 The spatial diversion, and whether it really needs a project

Two entries reach it — the pre-dispatch goal classifier (`:3188-3196`) and the provider's own
`local-region-review` proposal (`:2288-2305`). **Both already `setStage('paused')` and return
`'pause'`** — the strongest single argument that AX31's routing change is in charter. What is not in
charter is what happens next. `AgentRunDecisionRegion.tsx:404-439` renders
`<LocalRegionReviewCaptureControls onCreateAndCapture={() => void addCurrentToProjectAndOpen(null)}>`,
and `addCurrentToProjectAndOpen` (`:5577-5605`) calls
`library.createProject((currentDocument.name.trim() || 'Untitled') + ' Local Review')`, adds the
document to it, then `stageCurrentSnapshotForLocalRegionReview` ends with
`useLibraryStore.getState().openProjectAutomation(projectId)` (`:5573`). **Confirmed: it really does
require creating or picking a Library project, and it navigates away.** The handoff object
(`agentLocalRegionHandoff.ts`, 87 lines) is memory-only and `consumeAgentLocalRegionHandoffV1` is keyed
on `projectId`, so the project is not incidental — it is the address.

### 1.4 The fence this lane must invert — and where it actually is

> **The ideation's line numbers are wrong.** It cited "~:2646-2683" for the document-change fence and
> "~:1808" for `clearRunForDocumentChange`. `clearRunForDocumentChange` is at **`:1808-1871`** ✅. The
> fence is **not** at 2646-2683: there are *three* enforcement sites and the primary one is the
> identity watcher at **`:1877-1906`**. `:2615-2630` is the post-execution identity check inside the
> executor; `:2680-2684` is the `stale-document` timeline row. Design against all three.

**Site A — the identity watcher, `:1877-1906`** (the one a human brushstroke fires):

```ts
if (automationTransientBranchActive(useEditorStore.getState())) return;
const changed = documentIdentityRef.current !== currentDocument;
documentIdentityRef.current = currentDocument;
if (!changed) return;
if (runDocumentRef.current !== null && runDocumentRef.current !== currentDocument) {
  clearRunForDocumentChange();
  return;
}
```

`clearRunForDocumentChange` (`:1808-1871`) is not a soft reset: it aborts the controller, bumps
`providerExecutionGenerationRef`, nulls `runIdRef`/`runGoalRef`/`runDocumentRef`/`runBindingsRef`/
`interactiveCheckpointRef`, empties both journals, bumps `checkpointEpochRef`, resets repair state,
revokes preview consent, and lands on `setStage('stopped')` +
`setStatusCode('document-changed-during-action')`. **A human edit mid-run is exactly what it exists to
catch.** `automationTransientBranchActive` (`ui/canvas/transientDocumentLifecycle.ts:31-35`, rationale
`:23-30`) is the shape precedent and **must not be reused as the mechanism**: it suppresses the check
entirely and never re-anchors.

**Site B — the run-entry fence, `:3164-3181`.** Before the first dispatch of a continued run:
`if (runDocumentRef.current !== reviewedPreview.document || useEditorStore.getState().document !== reviewedPreview.document || !previewAuthorityMatches(…)) { … setStatusCode('document-changed-during-action'); setStage('stopped'); return; }`.
**This is why re-anchoring `runDocumentRef` is mandatory, not cosmetic** — suppressing Site A alone
produces a run that survives the brushstroke and then dies on Continue.

**Site C — post-execution, `:2615-2630`.** Guards the window *during* an executing action. AX31 never
opens a window while `stage === 'executing'`; leave Site C untouched.

> **DEVIATION (implementation, 2026-08-28):** the three-site correction still holds in substance,
> but every workspace citation moved on the live `f89c6e5c` tree. The capability-gap branch is now
> `AgentRunWorkspace.tsx:2526-2539`, `clearRunForDocumentChange` is `:1997-2061`, the identity
> watcher is `:2066-2095`, the continuing-run fence starts at `:3165`, and the post-execution
> identity checks are at `:2775-2828`. The original three-site map also omitted the transient-preview
> settle recheck at `:6901-6904`, which a future live wiring lane must preserve fail-closed. AX2's
> ten-field core seam and decision-region membership test are present on this branch. The
> implementation therefore treats the old lines as historical evidence, not edit coordinates.

### 1.5 What a human edit costs the run's undo promise

`agentRunRollback.ts:415` — *"The single most important refusal: anything committed after the run's
last proven mutation would be silently eaten by an undo of any depth."* —
`if (history.commandsAboveFirstRunMutation > runMutationCount - 1) return refuse('foreign-commands-after-run');`
Copy at `:111-112`; the docblock at `:64-66` makes the reach explicit: the whole offer is refused *"at
every index including partial ones"*, so step-level rewind (`RunCheckpointList`, IMP18 lane D) dies
with it, not just full rollback.

**A centaur step therefore ends this run's ability to undo itself, permanently, for the rest of the
run.** Native History still holds every command and the operator can undo them one at a time — that is
the honest and only promise the UI may make. Secondary: a step taken *between* two agent mutations
trips the same code, whose copy says "after this run's last proven change" — accurate as outcome,
slightly wrong as description. §3.6 handles it without inventing a refusal code.

### 1.6 The witness: can a human step be journaled honestly?

`agentCommitWitness.ts` (59 lines) proves an **agent** commit — `isExactAgentCommitWitnessV1` requires
the published document to be the exact *planned* model plus an exactly-labelled fresh command
(`:20-31`). Wrong instrument: a human step has no plan. `agentMutationCheckpoint.ts` (356) is the
reversibility capability in module-private WeakMaps behind an opaque token (`:10-17`, `:78-89`), and
`verifyAgentMutationCheckpointTransition` (`:101-110`) requires
`topUndoCommand(history) === proof.command` — so **a human command on top of the undo stack
invalidates the agent's outstanding checkpoint by construction**, a fact the design uses rather than
fights.

The honest witness is the **journal** plus the **revision delta**, both already present.
`runJournal.ts:24-51` writes `AgentJournalEntryV1` (`agentRunProtocol.ts:174`), whose `sideEffect` is
closed at `:173` — `'none' | 'visual-observation' | 'mutation' | 'local-region-review'` — parsed on the
wire at `:648` and taught at `agentProviderTurn.ts:122`. **`local-region-review` is the precedent**: a
non-mutating, non-observing side effect recording only that a human lane was entered.

The zero-cost claim is decidable at `agentRunProtocol.ts:703-716`:
`const declaredMutation = entry.sideEffect === 'mutation'; … mutation: declaredMutation || exactSuccessfulToolMutation`,
where `operationMutates` (`:694-696`) needs a parsed `AGENT_TOOL_NAMES` member and `tool: 'none'`
yields `parsedTool === null` (`:691-693`). A row with `sideEffect: 'human-step'` and `tool: 'none'`
scores `mutation: false`. **Unit-testable, not asserted.** It is also why the row must *not* be
journaled as `sideEffect: 'mutation'`: that would charge the operator's own brushstroke against the
agent's 4-mutation authority budget, inverting the whole authority story.

### 1.7 Constraints this lane inherits

- **`AgentRunWorkspace.tsx` is a one-lane-per-round contention unit** (north star §3.3). §5 marks
  `[workspace lane]` on AX9/AX19/AX23 — **no Round 6 lane is marked**, and AX33 also reaches the
  workspace. AX31 claims the Round 6 slot; the orchestrator must confirm.
- **`REGION_MEMBERSHIP`** (`AgentRunWorkspace.regions.test.ts:41-68`) pins an **exact** owner list per
  marker via `toEqual` at `:100-102`. A new decision-region mount must be declared (post-AX2: in
  `runWorkspace/AgentRunDecisionRegion.membership.test.ts`) and its marker must not appear in any other
  production `.tsx` — **including in a comment**, unless AX2's comment-blanking has landed.
- **AX2's seam** exports `AgentRunCoreV1` (`runWorkspace/agentRunCoreContext.ts`) carrying the ten
  shared props, `stage` and `statusCode` among them. AX31's card reads them via `useAgentRunCore()`,
  **not** as new region props, and adds no eleventh core field (AX2 forbids it without the same
  all-three-regions evidence).
- **Auto-checkpointing at safe boundaries** (`:7111-7126`) includes `stage === 'paused'` (`:7120`) but
  is gated on `Boolean(preview) || <a failed mutation>`. Re-anchoring calls
  `invalidatePreviewAuthority()`, which does `setPreview(null)` (`:1565`), so ordinarily no checkpoint
  is written during an open window. *Hypothesis — verify (AC-9), do not assume.*
- **Shipped, do not rebuild** (north star §2): self-grading + repair offer (`:4749-4779`, `:5145-5161`),
  auto-revert-and-retry in the milestone posture (`:4850-4977`), allowlist-as-milestone trust
  (`agentTrustPolicy.ts:200-205`). AX31 touches none; `:4850-4977` must stay byte-identical.

---

## 2. Authority — **STOP AND ESCALATE: this lane needs an ADR and has no number**

**It needs one.** The lane grants the agent nothing new, but it moves two things this repo has
repeatedly treated as ADR-class:

1. **The consent surface.** A run's document fence is currently absolute. AX31 introduces a
   human-opened, single-use, scoped exception — the same shape as ADR 0023's plan-scoped grant and
   0061's proposed segment-scoped extension: a fence *narrowed* by an explicit gesture.
2. **Revertibility.** After a centaur step the run can no longer offer rollback or step rewind at any
   index (`agentRunRollback.ts:415`). `AgentRunWorkspace.tsx:5135-5144` says *"deleting a human
   decision point is new agent authority that needs its own ADR"*; read in the mirror, **removing a
   human recovery affordance needs one too.**

**But north-star §4 assigns 0058-0065 and none is AX31.** `0047-0053` are RESERVED for Frontier M2-M7;
`0057` is the highest in use. §4's rule is explicit — restate your assignment and *stop if a sibling
claims it*. AX31 has no assignment, so it **does not invent a number.** Suggested **0066**, contingent
on the orchestrator confirming no sibling holds it; natural home is AX4's authority round, beside 0061
and 0062, which it most resembles. The decision text, ready to paste:

> **ADR 0066 — The centaur turn: a scoped human edit window inside a live run.** Decides: (1) a
> capability gap with `reasonCode: 'unsupported-command'` **pauses** the run and offers exactly one
> human edit window; the other two codes are unchanged and still finish. (2) The window opens only by
> an explicit human gesture on a card that has already stated what the operator loses — never by the
> agent, a proposal, or any automatic path. (3) Inside it the document fence is **scoped, not
> disabled**: same document id, same checkpoint epoch, same run id, `stage === 'paused'`, strictly
> forward revision; every other change still voids the run through the unmodified
> `clearRunForDocumentChange`. (4) A human step is journaled as `sideEffect: 'human-step'`,
> `tool: 'none'`, and **charges zero agent mutations** — native history is not the agent's authority to
> spend. (5) The window closes on one explicit Done or Cancel, on Stop, or on any voiding condition,
> and is single-use per gap. (6) Continuing requires a fresh preview and fresh consent, obtained by
> invalidating preview authority rather than by new machinery. (7) A run that has taken a centaur step
> **cannot offer rollback or step rewind at any index**, and must say so *before* the window opens.
> **Consequences:** fail-closed remains the default on every path but one human-minted, single-use,
> same-document window; the run's undo promise is narrowed and disclosed. **Rollback:** delete the
> window module, restore `setStage('finished')`, drop the enum member. No persisted state is created.

**No new provider tool declaration.** `report_agent_capability_gap` is already one of the 18
(`agentProviderTurn.ts:90`, snapshot-pinned); AX31 adds no arguments and no new function.

---

## 3. The decision

### 3.1 Route only `unsupported-command` to `paused`

At `:2327-2339`, replace the unconditional terminal with a guarded pause. The visual-evidence
precondition at `:2328-2336` stays **byte-identical** and still runs first.

```ts
if (proposal.kind === 'capability-gap') {
  <existing visual-evidence guard, unchanged>
  if (centaurTurnEligibleV1({ reasonCode: proposal.reasonCode, turn, maxTurns: activeRunBudgetRef.current.maxTurns, runDocument: runDocumentRef.current, currentDocument: observedDocument })) {
    journalRef.current = appendJournal(journalRef.current, turn, actionId, 'validation', 'none', 'ok', 'none', revisionBefore, revisionBefore, 'review-required', null);
    addTimeline('centaur-turn-offered', 'ok', turn);
    setStatusCode('centaur-turn-offered');
    setStage('paused');
    return 'pause';
  }
  addTimeline('capability-gap-' + proposal.reasonCode, 'rejected', turn);
  setStage('finished');
  return 'finish';
}
```

`missing-observation` and `local-companion-unavailable` keep today's terminal: their shipped copy
(`copy.ts:103-107`) already names the right next action, and neither is a hands gap.

> **DEVIATION (implementation, 2026-08-28):** the §3.1 prototype passes `turn` and `maxTurns`, but
> Accepted ADR 0066 decision 1 unconditionally routes every `unsupported-command` gap to the human
> window, including a gap reported on the last available turn. The live loop cannot dispatch another
> turn once `turn === maxTurns` (`AgentRunWorkspace.tsx:3593-3598`), so the card's unconditional
> promise that the same run can continue would be false there. Adding a budget eligibility gate
> would contradict the Accepted ADR, so the dormant substrate does not choose either behavior. A
> future live wiring lane must obtain an ADR amendment or define an ADR-consistent, truthful terminal
> manual outcome before mounting the route.

### 3.2 `runWorkspace/centaurEditWindow.ts` (NEW, ~80 lines, no JSX)

The fence-scoping predicate as a pure module, testable without mounting 8,060 lines.

```ts
export interface CentaurEditWindowV1 {
  readonly runId: string;
  readonly documentId: string;
  readonly checkpointEpoch: number;
  readonly openedAtRevision: number;
  /** Object identity. Never serialized, never sent anywhere. */
  readonly openedAtDocument: EditorDocument;
  readonly humanSteps: number;
}
export type CentaurDocumentChangeVerdictV1 = 'not-in-window' | 'reanchor' | 'void-run';
export function centaurDocumentChangeVerdictV1(
  window: CentaurEditWindowV1 | null,
  next: EditorDocument | null,
  context: Readonly<{ stage: AgentRunStage; runId: string | null; checkpointEpoch: number }>,
): CentaurDocumentChangeVerdictV1;
```

`'reanchor'` requires **all** of: non-null window; `context.stage === 'paused'`;
`context.runId === window.runId`; `context.checkpointEpoch === window.checkpointEpoch`; non-null
`next`; `next.id === window.documentId`; `next !== window.openedAtDocument`;
`next.revision > window.openedAtRevision`. A null window is `'not-in-window'`. **Everything else is
`'void-run'`** — the default is the void, so a future context field cannot accidentally widen the
window. The module imports nothing from React and nothing from the workspace.

### 3.3 Inverting Site A into a scoped re-anchor

`:1889-1893` becomes:

```ts
if (runDocumentRef.current !== null && runDocumentRef.current !== currentDocument) {
  if (centaurWindowRef.current !== null) {
    const verdict = centaurDocumentChangeVerdictV1(centaurWindowRef.current, currentDocument, { stage, runId: runIdRef.current, checkpointEpoch: checkpointEpochRef.current });
    if (verdict === 'reanchor') { reanchorRunForCentaurStep(currentDocument); return; }
    centaurWindowRef.current = null;      // fail closed before the void
  }
  clearRunForDocumentChange();
  return;
}
```

`reanchorRunForCentaurStep(next)` does exactly seven things:

| does | because |
| --- | --- |
| `runDocumentRef.current = next` | Site B (`:3164-3167`) would otherwise stop Continue with `document-changed-during-action` |
| `mutationCheckpointRef.current = null` | `verifyAgentMutationCheckpointTransition` (`agentMutationCheckpoint.ts:101-110`) needs `topUndoCommand(history) === proof.command`; a human command is now on top |
| `resultEligibilityRef.current = null` | the pending Keep/Undo eligibility is bound to a document that is no longer current |
| `readResultsRef.current = Object.freeze([])`, `checkpointDiffResultsRef.current = Object.freeze([])`, `clearModelFeedbackState()` | every numeric baseline is stale — the same three lines the reentrant-commit path runs at `:2661-2668` |
| `invalidatePreviewAuthority()` | forces a fresh preview and fresh consent before the next turn — this is how §3.5's fresh consented observation is obtained, with **no new consent primitive** |
| `centaurWindowRef.current = { …prev, openedAtRevision: next.revision, openedAtDocument: next, humanSteps: prev.humanSteps + 1 }` | a real hand edit is several commands; the window must be **re-entrant** or the second stroke voids the run |
| **nothing to `mutationsRef` / `setMutations`** | the zero-cost claim, proved by M7 |

> **DEVIATION (implementation, 2026-08-28):** invalidating the current preview does not by itself
> force fresh human consent. `AgentRunWorkspace.tsx:2284-2304` automatically consents a newly
> prepared preview while an ADR 0023 plan grant or ADR 0061 segment grant remains live. A future
> live mount must also call `revokePreviewConsentGrants()` when the window opens or re-anchors; the
> dormant substrate grants no consent and therefore does not half-land this missing revocation.

> **DEVIATION (implementation, 2026-08-28):** the proposed window shape overwrites
> `openedAtRevision` on every re-anchor, but Done later needs the original opening revision for its
> one honest journal row. The isolated substrate therefore keeps an immutable
> `startedAtRevision` beside the moving `openedAtRevision`; its transition helper advances only the
> moving anchor.

### 3.4 The card (NEW `runWorkspace/CentaurTurnCard.tsx`, ~170 lines)

In the decision region beside the existing local-region section
(`AgentRunDecisionRegion.tsx:404-439`), keyed on `statusCode`. Four states: **`centaur-turn-offered`** —
the agent's existing display-only `intent` as the one-line request, the loss sentence (§3.6), and
*"I'll Make This Change"* / *"End The Run"*; **`centaur-turn-open`** — *"You have the brush. Make the
change in the editor, then come back and choose Done."* with *"Done — I Made The Change"* / *"Cancel —
Nothing Changed"*; **`centaur-turn-recorded`** / **`centaur-turn-no-change`** — a one-line receipt, then
the ordinary paused chrome (*"Review & Continue"*, `:6052-6053`). The window never closes on a timer,
on focus loss, or on a revision count. Membership marker: `<CentaurTurnCard`.

> **DEVIATION (implementation, 2026-08-28):** the suggested open-state action “Cancel — Nothing
> Changed” can become false after the first forward revision because Cancel closes the window but
> has no authority to undo the operator's edit. The dormant card instead says “Cancel Manual Step”
> and states that cancelling does not undo changes already made. Its future close handler must
> never emit the no-change receipt after a forward revision.

> **DEVIATION (implementation, 2026-08-28):** the display-only intent is nullable on the live
> provider path. An offered card without it would tell the operator to make “that change” while
> withholding what the change is. The dormant card therefore fails closed when intent is null,
> empty, or whitespace-only: it explains that the request is unavailable, omits Start Manual Edit,
> and leaves only End the Run. No fallback invents or paraphrases provider intent.

### 3.5 Done: the witness, and the continue

On **Done**, in one synchronous read of `useEditorStore.getState()`: if `humanSteps === 0` and the
revision has not moved, journal `outcome: 'skipped'`, `summaryCode: 'no-safe-action'`, status
`centaur-turn-no-change`, close the window — nothing is claimed that did not happen. Otherwise journal
exactly one row,
`appendJournal(journal, turn, 'centaur-step-' + n, 'execution', 'none', 'ok', 'human-step', revisionAtWindowOpen, currentRevision, 'executed', null)`,
and set `centaur-turn-recorded`. The row carries **no** description of what the operator did — no
coordinates, colours, or layer names, only that a human step happened and by how much the revision
moved. That is the whole honest content and the maximum that may cross the wire.

Then close the window, leaving `stage` at `'paused'`. The primary action is already *"Review &
Continue"* (`:6052-6053`); pressing it runs the existing prepare-preview → consent → dispatch path,
which now passes Site B because of the re-anchor. **The fresh consented observation is not new
machinery — it is the existing machinery, unblocked.**

`AgentSideEffectV1` gains `'human-step'` in exactly three places and nowhere else:
`agentRunProtocol.ts:173` (union), `:648` (wire `enumValue` list), `agentProviderTurn.ts:122` (the
taught journal-fields sentence). The three `toContain` assertions on that sentence
(`agentProviderTurn.test.ts:368-372`) survive an append.

> **DEVIATION (implementation, 2026-08-28):** the claim that `AgentSideEffectV1` gains
> `'human-step'` in exactly three places is false on the live tree. Additional closed readers sit
> outside this lane's ownership: `agentRunReceipt.ts:111-119,504-528`,
> `interactiveRunCheckpoint.ts:43-50,138-140,230-247`, `agentRunReplay.ts:87-91,283-289`,
> `agentRunComparison.ts:111-116`, `agentRunInsights.ts:203-208`, and
> `agentDelegationTrackRecord.ts:170-175`. The receipt and checkpoint semantics also reject a
> successful non-mutation row whose revision advances, and the workspace projects every raw row
> into the checkpoint grammar at `AgentRunWorkspace.tsx:7236-7254`. The Accepted ADR's additive
> parseability, journal, receipt, and checkpoint consequences cannot be met by widening only the
> owned sites; doing so would make receipts and replays unreadable and fail the first post-Done
> checkpoint. Per the orchestrator's scope fallback, this lane ships only unmounted pure window and
> card substrate and leaves live routing, journaling, protocol, mounting, and provider teaching
> byte-unchanged until an owning lane can change every closed consumer atomically.

> **DEVIATION (implementation, 2026-08-28):** the ordinary “Review & Continue” action does not
> prepare, consent, and dispatch as one operation on the live tree. `canRun` already requires an
> exact prepared preview and consent (`AgentRunWorkspace.tsx:6198-6211`), while preparation is a
> separate Intake action. The dormant recorded/no-change copy therefore tells the operator to
> prepare a fresh exact preview, review it, and approve the next turn; it does not promise an
> automatic continuation path that does not exist.

### 3.6 What the operator loses, said before the brush changes hands

Binding in substance; wording is the implementer's, subject to `AGENTS.md` copy conventions and AC-6:

> Making this change yourself ends this run's ability to undo itself. Your change and the run's
> changes will all be in History, and you can undo them there one at a time.

*Suggested:* pass a `humanStepCount` to the existing rollback surface so the
`foreign-commands-after-run` message (`agentRunRollback.ts:111-112`) is preceded by one sentence
naming the human step. **Do not add a refusal code to `agentRunRollback.ts`** — that module is
deliberately workspace-blind (docblock `:55-70`), and teaching it about the window is coupling this
lane does not need.

> **DEVIATION (implementation, 2026-08-28):** clearing `mutationCheckpointRef` cannot establish
> AC-8 or remove the run rollback/rewind affordances. Those surfaces are independently derived from
> `rollbackWitnessedRef` / `rollbackContext` / the rewind ledger at
> `AgentRunWorkspace.tsx:7790-7938` and mounted at `AgentRunDecisionRegion.tsx:480-500`. A future
> live mount needs an explicit run-scoped centaur-taken gate, stale-ledger cleanup, render-time
> suppression, and press-time refusal. M9 as written is therefore an equivalent mutant, not proof.

### 3.7 Bundle placement — measured, and one open choice

`CentaurTurnCard.tsx` is fetched only after an `unsupported-command` gap, which is rare. Land it in the
reserved **`agent-review-lazy/`** root (AX3 §3.2, decision family) behind `React.lazy` + `Suspense`
from the workspace, adding **exactly one** `MANUAL_CHUNK_SOURCE_PINS` entry (`vite.config.ts:204-297`,
exact path) and nothing else in that file. `centaurEditWindow.ts` is imported eagerly by the run loop
and stays in `agent-lazy/`.

**Recorded alternative, per AX3 byte-contract rule 3** (*"choose your root by who fetches the module,
never by which lane you are"*): the card is reached only after the workspace is open and is internal to
the run loop, which by that rule's own first bullet points at `agent-lazy/` and needs **no**
`vite.config.ts` edit — removing this lane from Round 6's shared-file contention entirely. The
orchestrator picks; report both measurements either way. Expectation: `agent-lazy` delta ≤ **+0.4 kB
gzip**, `agent-review-lazy` first emission ~**1.0-1.5 kB**. AX3 point 2: **> 2 kB stops and
escalates.** Do not raise a fence.

> **DEVIATION (implementation, 2026-08-28):** `vite.config.ts:299-300` already prefix-pins every
> `src/ui/automation/runWorkspace/` module into `agent-run`, so `React.lazy` alone cannot place the
> card in `agent-review-lazy`; doing that would require the new exact pinned-root edit the current
> orchestrator mandate expressly forbids. The card and predicate therefore remain unimported and
> tree-shaken from production. They incur no live bundle delta now; the later wiring lane must keep
> them in the existing `agent-lazy` family and pay the measured standalone gzip bill.

### 3.8 Deliberately NOT done

The spatial diversion is untouched — `agentLocalRegionHandoff.ts`, `LocalRegionCleanupWorkspace.tsx`,
the `local-region-review` branch (`:2288-2305`), and the classifier (`:3188-3196`) are all out of §4. No
agent-authored rect, coordinates, or colour. No multi-document or cross-run window. No timer,
auto-close, or auto-continue — every transition is a click. No reopening: the next gap mints a new
window. No durability: a reload during an open window loses it.

---

## 4. Scope — file ownership

Create or edit **only** these. Everything else is out of bounds, including `PLAN.md`, `AGENTS.md`,
`CHANGELOG.md`, and `vitest.config.ts`.

- `src/ui/automation/AgentRunWorkspace.tsx`
- `src/ui/automation/runWorkspace/centaurEditWindow.ts` *(new)*
- `src/ui/automation/runWorkspace/centaurEditWindow.test.ts` *(new)*
- `src/ui/automation/runWorkspace/CentaurTurnCard.tsx` *(new)*
- `src/ui/automation/runWorkspace/CentaurTurnCard.test.tsx` *(new)*
- `src/ui/automation/runWorkspace/AgentRunDecisionRegion.tsx`
- `src/ui/automation/runWorkspace/copy.ts`
- `src/ui/automation/runWorkspace/copy.centaur.policy.test.ts` *(new)*
- `src/ui/automation/AgentRunWorkspace.centaur.test.tsx` *(new)*
- `src/ui/automation/AgentRunWorkspace.regions.test.ts` **or**, post-AX2,
  `src/ui/automation/runWorkspace/AgentRunDecisionRegion.membership.test.ts` — the membership
  declaration only, never the shared scanner
- `src/lib/automation/agent/agentRunProtocol.ts` — **only** `AgentSideEffectV1` (`:173`) and the wire
  `enumValue` list (`:648`)
- `src/lib/automation/agent/agentRunProtocol.test.ts`
- `src/lib/automation/agent/agentProviderTurn.ts` — **only** the journal-fields sentence (`:122`)
- `src/lib/automation/agent/agentProviderTurn.test.ts`
- `vite.config.ts` — **only** if §3.7 chooses `agent-review-lazy/`; one pin entry, nothing else
- `tests/e2e/agent-run.browser.spec.ts`
- `docs/AUTOMATION.md`, `docs/CAPABILITY_MATRIX.md` — additive sentences in the Agent Run rows only
- `docs/adr/00NN-centaur-turn.md` — **only after the orchestrator supplies the number** (§2)
- `.codex/ax31-centaur-turn.md` — deviation blockquotes only

---

## 5. Out of scope — with reasons

| not doing | reason |
| --- | --- |
| Replacing the Local Region Treatment diversion | 2,545 lines plus its own authority model; AX14 owns region work (north star §5) |
| A new provider tool, or a new argument on `report_agent_capability_gap` | headroom is 2, Frontier M6 owns the raise (§3.2); the schema is snapshot-pinned |
| A new refusal code in `agentRunRollback.ts` | the module is deliberately workspace-blind (`:55-70`); `foreign-commands-after-run` is already correct as an outcome |
| Reusing `automationTransientBranchActive` as the window flag | it suppresses the check and never re-anchors — the opposite of what is needed, and it is the canvas layer's flag |
| Persisting the window across reload | interactive checkpoints are metadata-only by written design (`:7108-7110`); mid-run rehydration is AX9 |
| Sending what the human painted back to the provider | no pixels, coordinates, or colours may cross (`CAPABILITY_MATRIX.md:67`); the next observation already carries the result |
| Extending the window to the other two reason codes | neither is a hands gap; their shipped copy already names the right action |
| Any change to `:4850-4977` or `:4749-4779` | shipped (north star §2); must remain byte-identical |
| `test:e2e:agent-run:live` | billed; never prescribed |

---

## 6. Acceptance criteria

1. **An `unsupported-command` gap pauses** — `setStage('paused')`, returns `'pause'`, status
   `centaur-turn-offered`. *Check:* `npx vitest run src/ui/automation/AgentRunWorkspace.centaur.test.tsx -t "pauses instead of ending"`
2. **The other two codes still finish**, unchanged.
   *Check:* `npx vitest run src/ui/automation/AgentRunWorkspace.centaur.test.tsx -t "still ends the run"`
3. **The window is scoped, not disabled** — `'void-run'` for each of: different document id,
   non-forward revision, `stage !== 'paused'`, mismatched runId/epoch, null next. *Check:* `npx vitest run src/ui/automation/runWorkspace/centaurEditWindow.test.ts`
4. **A same-document forward edit re-anchors**, and Continue passes Site B rather than stopping.
   *Check:* `npx vitest run src/ui/automation/AgentRunWorkspace.centaur.test.tsx -t "continues the same run"`
5. **A human step costs zero agent mutations** — accounting over a journal with the row equals the
   accounting without it. *Check:* `npx vitest run src/lib/automation/agent/agentRunProtocol.test.ts -t "human step charges no mutation"`
6. **The loss is disclosed before the window opens** — the offered card names History and says the run
   can no longer undo itself. *Check:* `npx vitest run src/ui/automation/runWorkspace/copy.centaur.policy.test.ts`
7. **Continuing requires a fresh consented observation** — after Done, `preview` is null and
   `consented` is false. *Check:* `npx vitest run src/ui/automation/AgentRunWorkspace.centaur.test.tsx -t "requires a fresh consented observation"`
8. **The agent's revert capability is gone**, surfaced as the *absence of the affordance*, not a
   failed revert attempt (see M9). *Check:* `npx vitest run src/ui/automation/AgentRunWorkspace.centaur.test.tsx -t "revert is not offered"`
9. **No interactive checkpoint is written while a window is open.**
   *Check:* `npx vitest run src/ui/automation/AgentRunWorkspace.centaur.test.tsx -t "writes no checkpoint"`
10. **Membership is declared and unique** — `<CentaurTurnCard` in exactly one production `.tsx`.
    *Check:* `npx vitest run src/ui/automation/AgentRunWorkspace.regions.test.ts` (post-AX2: the
    decision-region membership file)
11. **Budgets hold** — all five numbers before and after, agent on-demand delta ≤ 2 kB. *Check:* `npm run build && npx vite-node scripts/check-bundle-budget.ts`
12. **The full gate is green** at the north-star §7 baseline (871 files / ~11,158 tests / 1 skip; lint
    0 errors / ≤ 33 warnings). *Check:* `npm run lint && npm run typecheck && npm run build && npx vitest run --no-file-parallelism && npx vite-node scripts/check-bundle-budget.ts && npm run docs:check && npm run automation:check && npm run automation:artifacts:check && npm run agent:parity:check && npm run ui:contract:check && npm run test:e2e:agent-run`
13. **An in-browser exercise** of offer → open → Done → Continue, console clean.
    *Check:* `npm run dev`, drive the paused run, screenshot each state.

---

## 7. Verification — the mutation script

Apply, run the named command, require the named red, restore **byte-identically**, record the sha256.
A mutation that does not go red is a finding, not a pass.

- **M1 — routing.** In the centaur branch, `setStage('paused')` → `setStage('finished')` and
  `return 'pause'` → `return 'finish'`. → red: AC-1, on the observed stage.
- **M2 — eligibility.** Make `centaurTurnEligibleV1` return `true` for every reason code. → red: AC-2,
  on `missing-observation`.
- **M3 — document identity.** Drop `next.id === window.documentId`. → red:
  `centaurEditWindow.test.ts > "a different document id voids the run"`.
- **M4 — stage scoping.** Drop `context.stage === 'paused'`. → red:
  `centaurEditWindow.test.ts > "a change while executing voids the run"`.
- **M5 — forward-only.** `next.revision > window.openedAtRevision` → `>=`. → red:
  `centaurEditWindow.test.ts > "a non-forward revision voids the run"`.
- **M6 — the re-anchor.** Delete `runDocumentRef.current = next`. → red: AC-4, with
  `statusCode === 'document-changed-during-action'`. **This proves Site B is load-bearing** and must go
  red even though Site A was satisfied.
- **M7 — zero cost.** Done row's `sideEffect` `'human-step'` → `'mutation'`. → red: AC-5
  (`declaredMutation` becomes true at `agentRunProtocol.ts:703`).
- **M8 — consent.** Delete `invalidatePreviewAuthority()` from the re-anchor. → red: AC-7.
  **Layered-guard warning:** Site B also re-checks `previewAuthorityMatches`, so the *run* may fail to
  continue anyway; assert `preview === null` / `consented === false` directly or M8 is an equivalent
  mutant.
- **M9 — the checkpoint kill.** Delete `mutationCheckpointRef.current = null`. → red: AC-8. **The most
  likely equivalent mutant in the lane:** `verifyAgentMutationCheckpointTransition` would refuse a
  revert regardless, so a test asserting "the revert failed" survives M9 and proves nothing. Assert the
  **absence of the affordance**, which only the ref null-out produces.
- **M10 — re-entrancy.** Remove the `openedAtRevision`/`openedAtDocument` update, keeping the original
  anchor. → red: a two-command human-edit test; the second command voids the run under the mutant.

> **DEVIATION (implementation, 2026-08-28):** M10's ordinary two-forward-command mutant is
> equivalent under the specified `next.revision > openedAtRevision` predicate: both revisions stay
> above the original anchor. The load-bearing case is a second publication that moves backward from
> the latest accepted revision while remaining above the original one. The pure substrate test uses
> that `1 → 3 → 2` sequence, proving that re-anchoring preserves strict monotonic direction.
- **M11 — the disclosure.** Delete the History sentence from the offered card. → red: AC-6.
- **M12 — membership.** Move `<CentaurTurnCard` into `AgentRunStreamRegion.tsx`. → red: AC-10, on the
  exact-owner `toEqual`.
- **M13 — the wire.** Remove `'human-step'` from `agentRunProtocol.ts:648` while leaving it in the TS
  union. → red: a `parseAgentTurnRequestV1` round-trip on a journal carrying the row — proving the
  parser, not just the type, admits it.

### What this proof does NOT establish

- **Nothing about whether a real provider emits `unsupported-command` at the right moment.** The lane
  is downstream of a model's judgment; every proof injects that proposal. `test:e2e:agent-run:live` is
  billed and never prescribed.
- **Nothing about paint.** jsdom has no WebGL2; the "brushstroke" in every unit test is a synthetic
  history command with a new document object. The proof is over the **fence, the journal, and the
  accounting** — never over pixels. AC-13 is the only pixel evidence, one run on one machine.
- **Nothing about whether the human's edit was good**, or whether the next turn uses it sensibly.
  AX30's critics and FA7's scoreboard are the only instruments that could speak to that.
- **Nothing about durability.** A reload during an open window is unproven and unsupported.
- **Nothing about a second concurrent window** — the design forbids it rather than testing it.
- **Nothing about `agentRunRollback.ts`'s internals.** AX31 asserts what a human step *produces*; it
  does not re-verify that module's own suite.

---

## 8. Risks / known failure modes

1. **Inverting a fail-closed fence is the riskiest edit in the AX program.** Mitigation: the window is
   nulled on every non-`reanchor` verdict **before** `clearRunForDocumentChange()`, the predicate
   defaults to `'void-run'`, and it lives in its own module with its own suite. If any of that is
   compromised, stop.
2. **Multi-command hand edits.** "Paint a mask" is often three or four commands; a non-re-entrant
   re-anchor (M10) voids the run on the second stroke — worse than today's honest ending.
3. **Transient-branch interleaving.** `automationTransientBranchActive` early-returns the watcher
   (`:1883`). If a proposal-preview branch publishes while a window is open, the watcher skips and the
   settle path re-checks fail-closed. Exercise the ordering; it is the likeliest flaky red.
4. **`sideEffect` widening is a wire change.** Adding a member is backward-compatible for the parser,
   but a row carrying `'human-step'` would be rejected by any parser predating it. There is none
   in-tree; check recorded cassettes and `tests/e2e/agent-run-live-fixtures.ts` rather than assuming.
5. **The schema snapshot must not move.** `agentProviderTurn.test.ts:368-372` uses `toContain`, so the
   `:122` append is safe — but if `__snapshots__/agentProviderTurn.test.ts.snap` changes, something
   touched a declaration and rule 7 was violated.
6. **Round 6 `vite.config.ts` contention.** AX27/28/29/30/32 pin into `agent-learn-lazy` and AX33 into
   `agent-review-lazy`; §3.7's first option shares that file with AX33 in the same round, and the
   `agent-lazy` alternative removes it. Say which you took and why.
7. **The Round 6 workspace slot is unassigned.** §5 marks `[workspace lane]` on AX9/AX19/AX23 only, and
   AX33 also reaches the workspace. Confirm ownership before starting.
8. **`REGION_MEMBERSHIP`'s comment trap.** Pre-AX2, a module that merely *quotes* `<CentaurTurnCard` in
   a comment turns the suite red. Grep the literal across all production `.tsx` before committing.
9. **The disclosure could become a lie.** If a later lane makes rollback survive a human step, §3.6's
   copy must move with it; AC-6 makes that a red build rather than a silent regression.
10. **Scope creep toward the spatial route.** The centaur turn will feel like the right answer for
    "remove the logo" too. It is not; §3.8 and §4 are the fence — hold them.

---

## 9. Report

1. **The ADR escalation** (§2) restated with the number the orchestrator assigned — or a clear
   statement that the lane stopped and landed no code because none arrived.
2. **Every `> **DEVIATION (implementation, 2026-08-27): …**` you recorded**, including whether §1.4's
   three-site correction held.
3. **All five bundle numbers before and after**, the per-axis delta, and which root §3.7's open choice
   landed in, with the reason.
4. **The mutation table** M1-M13 — the exact test that went red and the restored sha256 for each,
   naming which mutants you judged equivalent and how you strengthened the test rather than accepting
   the survival.
5. **The full §7 gate output**, with test-file and test counts against 871 / ~11,158 / 1 and the lint
   warning count against the 33 ceiling.
6. **The exact UI copy as landed** for all four card states, so the loss disclosure can be audited
   without reading the diff.
7. **The `PLAN.md` paragraph you would have written**, in the
   `## Agent-experience AX31 — The centaur turn (2026-08-27) ✅` heading form — handed back, not
   committed.
8. **Anything you deliberately did not do** — especially if §3.6's `humanStepCount` rollback note was
   left as a follow-up: say so rather than half-landing it.
