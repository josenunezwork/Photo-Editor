# AX29 — Ghost run: speculate the whole task before the first click

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The keyless local planner is the only part of this app that can answer "what would the agent do about
my goal?" without a key, without a network, and without the operator spending anything. It is pure,
deterministic, and on-device (`agentLocalPlanner.ts:875-879`). Yet an operator learns nothing from it
until they type a goal, press Start, wait for a turn, and read a plan card — and even then the card
shows `tool · operation · target` rows, never a picture. Four sequential proposals are four
sequential surprises.

The ask is to collapse that: while the goal is being composed, show what the whole task would look
like, so the decision is one review of one finished thumbnail. **The premise survives contact with
source; the headline does not.** The mechanism that stages a non-destructive preview —
`withRevertedDocumentState` — acquires document isolation, and document isolation makes `AppShell`
set `inert` on the entire app chrome and mount an "Editing is temporarily unavailable" modal layer
(`AppShell.tsx:576-583`, `:961-997`). The Agent Run workspace, goal textarea included, is *inside*
that chrome (`AppShell.tsx:639`, `:720-756`, closing `</div>` at `:800`). A ghost that rendered
pixels on a keystroke debounce would repeatedly steal focus out of the field being typed into and
flash a modal lock over the app. That is not a tuning problem; it is what the primitive is for.

So this lane ships the ghost in **two honest halves**: a free half that really does run while you
type (pure arithmetic plus one SHA-256 — no GPU, no branch, no isolation, no network), and an
expensive half behind one explicit gesture that stages **every step of the plan in a single
disposable branch** and captures **one** composite at the end. §1C proves the branch primitive
already supports the second without new canvas authority. The first is where most of the value is.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md` (bundle guardrails at `:426-443`), then
   `.codex/north-star-agent-experience.md` §2 / §3 / §7, then `.codex/ax3-bundle-runway.md` §3.5 (the
   per-lane byte contract — it is binding on this lane), then `.codex/ax2-region-seam.md` §3.1 and
   §3.4, then `docs/agents/spec-authoring.md`, then `docs/agents/e2e-discipline.md` §3, then ADR
   0013, 0021, 0023, 0027, 0034. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins, you
   stop, and you say so in your report.
2. **Do NOT edit `PLAN.md`** — the orchestrator writes every entry. Hand back the paragraph you would
   have written, in the `## Agent-experience AX29 — <title> (<date>) <emoji>` heading form.
3. **Do not touch any file outside §4.** In particular: not `AgentRunWorkspace.tsx`, not any
   `AgentRun*Region.tsx`, not `AgentRunWorkspace.regions.test.ts`, not `agentLocalPlanner*.ts`, not
   `proposalPreviewCoordinator.ts`. Round 6 runs parallel lanes and the workspace has one owner per
   round, which is not you.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and **is still a hypothesis**. When one dies on contact, record it *in
   this file* as a dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the
   true `file:line` and what you built instead. Do not silently build the specced design anyway.
5. **Never weaken a fail-closed test to make it pass.** This lane sits beside consent and isolation
   guards; every one of them must end this lane stricter or identical.
6. **Never delete an `eslint-disable` comment.** Several in this tree carry hand-written
   justifications, including two in `AgentRunWorkspace.tsx` you must not reach anyway.
7. **Add no provider tool declaration** (north star §3.2, `agentProviderTurn.ts:502`, headroom 2).
   Nothing in this lane goes near `agentProviderTurn.ts`. If you think it does, you have misread the
   scope — the entire point of the ghost is that it is keyless.
8. **Quote no `REGION_MEMBERSHIP` marker string** — not in code, not in a comment. The nineteen
   markers at `AgentRunWorkspace.regions.test.ts:43-67` are an exact-owner matrix; a new module that
   merely mentions one turns that suite red. `<GoalComposer` is one of them.
9. **Rebase.** This lane assumes post-AX0 / post-AX2 / post-AX3 `main`. AX3's reserved
   `agent-learn-lazy/` root is a hard prerequisite (§3.6); if it is absent from
   `check-bundle-budget.ts` when you start, **stop and report** rather than reserving one yourself —
   root reservation is a five-file transaction that is AX3's ownership.

---

## 1. Evidence

### 1A — The keyless planner: pure, deterministic, on-device, one turn at a time

`src/lib/automation/agent/agentLocalPlanner.ts` is 1,069 lines; its lexicon
`agentLocalPlannerLexicon.ts` is 1,134. The header contract, `:1-20`, states the invariants this
lane depends on and must not disturb:

> 1. **Nothing outbound.** The input type has no `allowRemoteContent` field and this module never
>    constructs an `AgentTurnRequestV1`; there is no payload to send and no code path that could send
>    one.

**Determinism is asserted in source**, `agentLocalPlanner.ts:875-878`: "Pure and deterministic:
identical inputs produce identical outputs (the only await is WebCrypto SHA-256 over canonical JSON,
which is itself deterministic)." A grep for `Date.now`, `Math.random`, or `crypto.randomUUID` in that
module returns **nothing**; the only awaited primitive is `fingerprintAgentResponseCorrelationV2`
(`:363`), and `actionId` is derived, not minted:
`` `local-planner-t${input.turn}-${fingerprint.actionDigest.slice(0, 16)}` `` (`:367`).

**Cost:** one canonical-JSON serialization plus one WebCrypto SHA-256 per emitted turn. No GPU work,
no store write, no isolation acquisition, no fetch. *(Hypothesis to measure, not assume — AC-7.)*

**Shape: one proposal per turn, but the turn-1 proposal can be the WHOLE plan.**
`planLocalTurn(input)` (`:879`) is a state machine over `input.turn` and `input.journal`. Two
branches emit a multi-step `plan-proposal` on turn 1:

- **Composite recipes and ADR 0027 synthesized plans** — `planSteppedLocalTurn` at `:670-716`. On
  `input.turn === 1 && journal.length === 0` it returns a `{ kind: 'plan-proposal', steps }` carrying
  an optional baseline `gimpshop.inspect_image` row plus every recipe step, and — index-aligned —
  `planPredictions`, the IMP52 closed directional templates (`:711-715`). The offer is **not** gated
  on `planArmed`; the comment at `:678-684` records the 2026-08-12 ADR 0013 amendment that removed
  that gate because "the protocol declares a plan-proposal inert".
- **Single-intent descriptive plans** — `:960-1015`, which *is* gated on `input.planArmed === true`.

Everything else is one bounded call per turn: observe (`:1043-1054`), act (`:1057-1070`), verify /
complete (`:1024-1031`).

**The lexicon's mutation vocabulary is exactly three tools.**
`buildAgentLocalPlannerProposalV1` (`agentLocalPlannerLexicon.ts:920-939`) returns only
`gimpshop.add_adjustment`, `gimpshop.manage_effect`, or `gimpshop.set_layer_properties`. Five
composite recipes exist — `warm-vintage` (`:443`), `isolate-and-adjust-background` (`:470`),
`punchy-contrast` (`:506`), `black-white-toned` (`:536`), `portrait-warm-soft` (`:559`) — and their
steps carry **concrete `args` inline** (e.g. `{ amount: -0.3, feather: 0.6 }` at `:461`). **Four of
the five are entirely `gimpshop.manage_effect`.** The exception is `isolate-and-adjust-background`,
whose steps at `:475`, `:481`, `:492` are `gimpshop.manage_selection` and
`gimpshop.manage_layer_mask`. That single recipe is the reason §3.4 exists.

> **DEVIATION (implementation, 2026-08-28):** The live lexicon contains 15 single-intent rows,
> not 14 (`agentLocalPlannerLexicon.ts:237-406`), plus the five composite recipes at `:441-583`.
> AC-7 therefore measures all 20 shipped example goals. The implementation and report do not
> preserve the stale fourteen-intent count as a quality claim.

**Refusal behaviour.** `agentLocalPlannerRefusalCopy.ts` is **8 lines** and exports exactly one
constant, `AGENT_LOCAL_PLANNER_NEGATED_CONSTRAINT_COPY_V1` — the shared sentence for a
negated-constraint goal, deliberately dependency-free "so the lightweight preflight surface [does not
import] the planner state machine". The refusal *union* lives in `agentLocalPlanner.ts` as
`AgentLocalPlannerRefusalCodeV1` with `refusal(code)` returning `{ kind: 'refusal', reasonCode, copy,
detail? }` (`:296-308`); observed codes include `observation-unavailable`, `budget-exhausted`,
`goal-unmatched`, `goal-ambiguous`, `goal-too-many-steps`, `no-safe-action`, `capability-unavailable`.
`detail` "only ever carries a substring the operator typed" (`:301-306`).

> Falsified: the brief's implication that `agentLocalPlannerRefusalCopy.ts` holds the refusal
> behaviour. It holds **one sentence**. The behaviour is the closed union in the planner itself.

### 1B — The throwaway preview branch: what is staged today, and by what primitive

`src/ui/automation/runWorkspace/ProposalPreviewControls.tsx` is **145 lines** of pure presentation.
Its header states the guarantee (`:16-22`): "every render happens in a disposable branch the
coordinator restores, so nothing here applies an edit, consumes run budget, or grants approval", and
`:96-97` closes with "Approving above is still the only way to apply this edit." **It contains no
staging logic at all.** The staging lives in `src/app/proposalPreviewCoordinator.ts` (1,067 lines).

- Closed previewable families, `:56-60`: `'manage-effect'`, `'add-adjustment'`,
  `'set-layer-properties'` — **the same three the local planner's lexicon builds.** The rejected list
  at `:67-77` includes `'selection'` and `'spatial-region'`.
- **One proposal per branch today.** `renderProposalPreviewOnce` (`:766`) opens the branch at `:797`,
  calls `executeProposalOnBranch` **once** (`:801`), snapshots, returns. `executeProposalOnBranch`
  (`:682-698`) is a three-arm switch over those same families.
- **Multiple branches per job already exist.** `requestStrengthVariantPreviews` (`:937-1010`) renders
  up to three variants, each in its **own** branch, all pinned to one `PreviewSourceWitness` captured
  before the loop (`:946`, `:963`), refusing the whole comparison if the source moves (`:981-987`).
- After every branch the coordinator proves exact restoration — same document object, same history
  object, same host generation — or returns `restore-mismatch` (`:875-886`).

**The proposal → preview-request mapping is a pure function outside the coordinator.**
`proposalPreviewableRequest(proposal, document)` at
`src/ui/automation/runWorkspace/proposalReview.ts:228-259` maps a `tool-call` proposal to
`{ family, documentBinding, layerBinding, proposal: proposal.args }`, binding
`{ documentId: document.id, revision }`, and returns `null` for anything else. This lane reuses it
verbatim.

### 1C — **The central feasibility answer: plan-scope staging IS possible, and it needs no new canvas authority**

`withRevertedDocumentState` is **not** a one-command primitive. `editorStore.ts:2215-2320`:

- `:2247` installs a fresh **unbounded** disposable history —
  `createHistoryState(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)` — with the comment at
  `:2243-2246` stating why: "An unbounded, disposable branch isolates those effects and is cleared
  after undo."
- `:2249` runs the caller's `work()`. Arbitrary. N commands.
- `:2271` rolls the branch back with `while (!inverseRollbackFailed && branch.undoStack.length > 0)`
  — **every** command, newest first, each inverse proven before the next.

So the "one proposal" limit is a **coordinator** choice (`:801`), not a primitive limit. Staging a
whole plan means calling the same checked family executors N times inside one `work()`.

**The per-step rebinding requirement is real and is the mechanism's only sharp edge.** Each executor
fences its binding against the *live* revision: `agentEffectExecution.ts:38-40` returns
`'revision-changed'` unless `source.revision === document.revision`, and `:76` returns
`'document-changed'` unless `observed === options.expectedDocument`. A committed step publishes a new
document object at `revision + 1` (`:83`, receipt `revisionAfter: before.revision + 1`). Therefore
step *k+1* must be bound against `useEditorStore.getState().document` **as it stands after step k**,
not against the source. A naive loop over the source binding fails closed on step 2 — which is the
correct failure, and §7 M3 pins it.

### 1D — **The finding that kills "while you type": staging inerts the composer**

`withRevertedDocumentState` acquires document isolation at `editorStore.ts:2234`
(`acquireDocumentIsolation(source.document.id, { mode: 'permissive' })`), which publishes
`automationDocumentIsolationActive: true` (`:2121`, `:2202`). `AppShell` reacts, `:576-583`:

```tsx
    if (
      automationDocumentIsolationActive || creativeStudioOpen ||
      chrome.dataset.documentTabsBusy === 'true'
    ) {
      chrome.setAttribute('inert', '');
```

and mounts `AutomationIsolationGuard` (`:961-997`), a full-viewport status layer reading "Automation
is running an isolated variant. Editing is temporarily unavailable.", which also installs a capturing
`keydown` blocker (`:967-978`).

The key blocker exempts the automation workspace — `shouldBlockAutomationIsolationKey` at `:161-165`
is `event.key !== 'Tab' && !isAutomationWorkspaceTarget(event.target)` (`keymap.ts:378-383`). **But
`inert` does not exempt it.** `AgentWorkspaceShell` mounts at `AppShell.tsx:720-756`, *inside* the
`app-chrome` div opened at `:631-639` and closed at `:800`; `AutomationIsolationGuard` at `:801-806`
is the sibling that follows it. `inert` on an ancestor blanks focus and blocks interaction for every
descendant, the goal textarea included.

> **Consequence, stated plainly for §3: any design that stages pixels on a keystroke debounce would,
> several times per sentence, blur the field the operator is typing into and flash a modal lock over
> the app.** The brief's "silently plans and renders the whole task while the user types" is
> achievable for *planning* and is not achievable for *rendering*. This is the lane's re-scope, and
> it is recorded here rather than discovered during implementation.

### 1E — The preflight hook that debounces it

The ideation's `~:132-176` is **wrong**. `src/ui/automation/runWorkspace/GoalComposer.tsx` is 713
lines; `:110-207` is verdict tone/icon/label tables. The debounce is at `:220-231` — a
`settledGoal` state plus a `window.setTimeout(() => setSettledGoal(value), Math.max(0,
preflightDebounceMs))` effect keyed on `[preflightDebounceMs, value]` — with
`const DEFAULT_PREFLIGHT_DEBOUNCE_MS = 250;` at `:109` and the prop declared at `:81`. The verdict is
derived synchronously at `:233-237` from `inspectAgentGoalPreflightV1(settledGoal, …)`.

`src/lib/automation/agent/agentGoalPreflight.ts` (702 lines) **already reads the planner's lexicon**:
it imports `matchAgentLocalPlannerCompositeGoalV1`, `matchAgentLocalPlannerGoalV1`, and
`matchAgentLocalPlannerNegatedCompositeGoalV1` (`:42-44`), and when the run source is the local
planner (`:596`) it branches to composite (`:601-612`), negated (`:613-619`), and single-intent
(`:620+`) matches, emitting reasons `local-planner-plan-match`, `local-planner-negated-plan`,
`local-planner-match`, `local-planner-ambiguous`, `local-planner-no-match` (`:98-102`). The verdict is
advisory by written position (`GoalComposer.tsx:250-255`: "Deliberately no `aria-invalid`. The
preflight is advisory").

**So the preflight already knows a composite matched. It just never says which steps.** That is the
gap Half A fills, and it fills it at zero additional matching cost.

> **DEVIATION (implementation, 2026-08-28):** The branch point is now `f89c6e5c`, and
> `GoalComposer.tsx` is 1,102 lines rather than 713. Its settled-goal debounce moved to
> `GoalComposer.tsx:409-421`, the preflight memo to `:423-427`, and the submit chord to
> `:573-583`. The implementation mounts at those live seams; none of the old numeric positions is
> used as an integration contract.

### 1F — How an approved plan mints its allowance (the channel the ghost must not bypass)

The whole channel is in `AgentRunWorkspace.tsx`, and the ghost must route through it unchanged:
`planLocalTurn` at `:3661-3671` → `plan-proposal` detected `:3870` → **ADR 0034 preset admission
first**, `:3881-3884` (`admitAgentPresetPlanStepsV1(steps, runGoal)`; the comment at `:3876-3879`
says resolutions "feed the plan card so the operator approves exactly what would execute"; table
`AGENT_PLAN_PRESETS_V1` at `agentPlanPresets.ts:140`, `Object.is`-stable resolver at `:414-418`) →
**ADR 0021/0022 admission** `:3902-3925` (`admitAgentRunPlanV1`; note `:3915-3918` forces
`armed: true` for `local-planner`) → the human decides on the plan card → `:4002-4007`
`approveAgentRunPlanV1` / `declineAgentRunPlanV1`, where approval **replaces the run budget** and
resets `turn = 0` (ADR 0022 segment) → ADR 0023 plan-scoped *preview* consent minted separately at
`:4019+`, on approval only.

**`presetPlanAdmission.ts` does not exist** — the module is `agentPlanPresets.ts`, exporting
`admitAgentPresetPlanStepsV1`. Falsified.

### 1G — Bundle position

`.codex/ax3-bundle-runway.md:331` assigns AX29 to the reserved **`agent-learn-lazy/`** root
("learning: AX27 taste ledger, AX28 demonstration compiler, **AX29 ghost run**, AX30 critic bench,
AX32 provenance"). AX3 §3.5 point 3 is binding: choose the root by who fetches the module. AX3 §3.5
point 5 requires an **exact** `MANUAL_CHUNK_SOURCE_PINS` row per file, added at the moment the file
exists (`vite.config.ts:204-297`; the array opens at `:204`). AX3 §3.5 point 2 sets the per-lane
ceiling: **> 2 kB gzip on the Agent on-demand fence and you stop and escalate.** Because the ghost's
modules live in `agent-learn-lazy/`, the number that matters for that ceiling is the *residual* left
in `agent-lazy` — the dynamic-import call site and its small state — plus the whole-repo aggregate.

> **DEVIATION (verification, 2026-08-28):** AC-11's 871-file / roughly 11,158-test baseline predates
> this branch by several lanes. The binding orchestrator baseline at `f89c6e5c` is 941 files / 12,090
> tests (12,089 passed, one skipped). Final `npx vitest run --no-file-parallelism` reports 945 files /
> 12,119 tests (12,118 passed, one skipped), so the lane reports the live +4-file / +29-test delta
> instead of comparing against the stale planning snapshot.

## 2. Authority

**No ADR.** North star §4 assigns 0058-0065 to named lanes; AX29 is not one of them, and 0047-0053
are reserved for Frontier M2-M7. This lane argues in-charter — four fences it stays strictly inside:

1. **Nothing leaves the device, because there is nothing to send.** The ghost runs `planLocalTurn`,
   whose module invariant 1 (`agentLocalPlanner.ts:19-23`) is that it never constructs an
   `AgentTurnRequestV1`. No provider transport is imported or reachable from any file in §4. AC-6
   makes this an acceptance criterion with a spy that must record zero calls; §7 M6 proves the spy
   can go red.
2. **The ghost grants nothing.** No `AgentRunPlanStateV1`, no admission, no allowance, no consent, no
   committed revision. Approval is unchanged: the operator starts an ordinary run and approves the
   ordinary ADR 0013 plan card, §1F untouched. The ghost's only contribution to that card is a
   thumbnail keyed by digest (§3.5), which is display data.
3. **Staging is the existing preview posture at the existing gesture cost.** Today's `Preview` button
   already opens a disposable branch and already inerts the chrome for its duration
   (`ProposalPreviewControls.tsx:52-57` → `AgentRunWorkspace.tsx:6572` → §1D). Half B is that gesture
   with N steps instead of 1, in **one** branch instead of N. It adds no family: the previewable set
   stays exactly `PROPOSAL_PREVIEWABLE_FAMILIES` (`:56-60`).
4. **ADR 0023 is not touched.** It governs consent for bounded previews travelling *provider-ward*. A
   ghost sends nothing, so it neither needs nor may claim a preview-consent grant. A local run's
   `previewTransferState` is already `'local-only'` (`AgentRunWorkspace.tsx:3634-3638`); this lane
   does not go near it.

**Escalate and stop** if implementation finds it needs: a new provider tool declaration (§3.2 of the
north star), a new `*-lazy/` root, an edit to `AgentRunWorkspace.tsx` or any region file, or a change
to `PROPOSAL_PREVIEWABLE_FAMILIES`. Each of those is a different lane's authority.

## 3. The decision

### 3.1 Two halves, named honestly in the UI

| | Half A — **Storyboard** | Half B — **Ghost render** |
| --- | --- | --- |
| trigger | the existing 250 ms preflight settle | one explicit button, offered only when A succeeded |
| work | `planLocalTurn` at turn 1, empty journal | N executor calls + 1 composite snapshot, one branch |
| cost | one canonical JSON + one SHA-256 | GPU; inerts the chrome for its duration |
| output | the step list, with predicted directions | one thumbnail |
| runs while typing | **yes** | **no — §1D** |

### 3.2 Half A — `agentGhostPlan.ts` (the free half)

A pure module: `previewAgentGhostPlanV1(input): Promise<AgentGhostPlanV1>` where `input` is
`{ goal, status, budget }` — `status` an `AutomationEditorStatus` (`recipe/status.ts:67`), `budget`
the composer's default run budget.

It (a) builds an observation with `buildAgentObservationV1(status, [], undefined, undefined,
undefined)` (`agentObservation.ts:231-237`) — **no snapshot argument**, so no pixels are captured and
nothing is bounded or hashed for transport; (b) calls `planLocalTurn({ goal, runId: <synthetic,
pattern-valid>, turn: 1, budget, observation, journal: [], readResults: [], planArmed: true })`;
(c) classifies the result:

- `kind: 'refusal'` → `{ kind: 'refused', reasonCode, copy, detail? }` — surfaced verbatim. The
  planner's own honest sentence is better copy than anything this lane would write.
- `kind: 'turn'` with `proposal.kind === 'plan-proposal'` → `{ kind: 'storyboard', steps,
  predictions, unservedClauses, actionDigest }`.
- `kind: 'turn'` with any other proposal → `{ kind: 'single-step', … }`, rendered as a one-row
  storyboard. (This is the honest answer for a simple goal: the plan *is* one step.)

**`planArmed: true` is deliberate.** It is never serialized anywhere
(`agentProviderTurn.ts:341-348`), and for the composite branch it is not a gate at all
(`agentLocalPlanner.ts:678-684`); passing it only widens what the *preview* can show — the
single-intent descriptive plan at `:960-1015`. The run's own arming is untouched. **If this makes the
ghost disagree with an unarmed operator's run, drop it to `false` and record the deviation** — an
honest one-row storyboard beats one the run will not reproduce.

`previewAgentGhostPlanV1` must be a pure function of its inputs: no `Date.now`, no `Math.random`, no
store writes. The synthetic `runId` derives from the goal (stable slug + the goal's own digest
prefix), so identical goals produce identical ghosts — that is what makes §7 M1 possible.

> **DEVIATION (implementation, 2026-08-28):** The live composer has no `planModeArmed` input, while
> the run still passes the operator's real checkbox at `AgentRunWorkspace.tsx:3917`. Passing
> `planArmed: true` here would therefore show a two-row single-intent plan that the default unarmed
> run does not offer. The ghost passes `false`: composite offers remain whole because ADR 0013's
> amendment makes them un-gated, while a simple goal honestly storyboards only the ordinary first
> proposal the unarmed run will reproduce.

> **DEVIATION (implementation, 2026-08-28):** A turn-1 `plan-proposal` contains only the closed plan
> descriptions (`agentLocalPlanner.ts:694-704`); the executable fixed `args` remain in the matched
> recipe (`agentLocalPlannerLexicon.ts:443-583`). The staging pseudocode below therefore cannot map
> the envelope's `steps` directly through `proposalPreviewableRequest`. Half A correlates the
> parsed plan rows with the uniquely matched frozen recipe and emits separate, parser-validated
> local staging proposals. The prepended read-only `inspect_image` row stays visible in the
> storyboard but is not treated as a pixel-changing stage; otherwise every ADR 0027 plan would be
> rejected before its first actual edit.

### 3.3 Half A's cancellation: a generation token, not an `AbortSignal`

The only await is a digest; a
controller per keystroke is more machinery than the work. Increment a monotonic `useRef` on each
settle, capture it, discard the resolved ghost if it moved. *Suggested* — deviate if an
`AbortController` is cleaner, but never leave a stale storyboard under a newer goal (AC-3).

> **DEVIATION (implementation, 2026-08-28):** Goal-only cancellation is insufficient after a
> completed render: changing the open document could leave the old document's thumbnail visible
> under the same goal. The panel now subscribes to the live document and replans on a stable
> object-publication generation plus document id and revision, while deliberately freezing that
> witness during its own disposable isolation (`AgentGhostStoryboard.tsx:86-97,224-245`). The
> regression cases cover a new id, a same-id/same-revision replacement object, and opening a
> document from the empty state (`AgentGhostStoryboard.test.tsx:328-414`).

### 3.4 Half B — `agentGhostStage.ts` (the expensive half)

> **DEVIATION (implementation, 2026-08-28):** The real canvas gateway republishes its proxy
> identity when derived tab/render state changes (`useAgentCanvasGateway.ts:91-108`). The first
> browser run proved that a controller memoized directly on that identity is cancelled during its
> own disposable document branch, and that focusing the button before React clears `disabled` is
> ineffective. The panel now keeps one controller over a live actions ref and retries focus until
> the restored button is both non-inert and focusable (`AgentGhostStoryboard.tsx:85-102,209-215`).
> The browser test is the regression proof: it exercises the republishing gateway, sees the
> isolation guard open and clear, renders the image, and requires focus to return to the trigger.

`stageAgentGhostPlanV1(runtime, steps, options): Promise<AgentGhostStageOutcomeV1>`.

**Admission, before any branch opens.** Every step must map through
`proposalPreviewableRequest` to a previewable family. `isolate-and-adjust-background` (§1A) will
fail this on its `manage_selection` step, and **that is the designed outcome**: the ghost is
offered or it is not, never partially. A half-rendered thumbnail presented as "what the task looks
like" is worse than no thumbnail. Closed outcome `{ code: 'plan-not-fully-previewable', stepIndex,
tool }`; §6 AC-4 pins it.

**Staging, inside ONE branch.**

```
capture witness (document, history, generation)      // mirror :792-806
open withRevertedDocumentState(async () => {
  let current = source
  for each step:
    if (signal.aborted) → cancelled
    rebuild binding against `current`               // §1C — this is the sharp edge
    result = executeProposalOnBranch(request, current, runtime, signal)
    if (result.code !== 'committed') → { code: 'step-not-applicable', stepIndex, detail }
    current = useEditorStore.getState().document ; if unchanged → capture-unavailable
  snapshotComposite({ expectedDocument: current, expectedRevision: current.revision,
                      includeDataUrl: false, maxBytes, maxEdge, minEdge, scope: 'document' })
})
prove exact restoration (document === source && history === historyBefore && generation unchanged)
   else → { code: 'restore-mismatch' }
```

Reuse `PROPOSAL_PREVIEW_MAX_BYTES` / `MAX_EDGE` / `MIN_EDGE` (`proposalPreviewCoordinator.ts:48-50`)
by import — do not retype and do not raise them. **One** snapshot for the whole plan, never one per
step. The outcome carries the literal `committed: false as const`, exactly as `:100-101` does, and
never a receipt, a revision-after, or any mutation-authority unit.

**Bounds, all three of which must degrade to nothing rather than to slow:**

- `AGENT_GHOST_MAX_STEPS_V1` — the plan grammar's own `AGENT_PLAN_MAX_STEPS_V1` (`agentRunPlan.ts`,
  imported, not retyped). Over it: no offer.
- `AGENT_GHOST_MAX_SOURCE_MEGAPIXELS_V1` — *suggested* 24 (a 6000×4000 document). Over it: the
  button is not rendered and the panel says so in one sentence. Pick the number from your §7
  measurement if 24 proves wrong, and say which you picked.
- `AGENT_GHOST_RENDER_BUDGET_MS_V1` — *suggested* 4000. A module-scoped (not persisted, not
  cross-session) record of the last ghost render's wall time; if it exceeded the budget, the offer is
  withdrawn for the rest of the session with honest copy ("Ghost preview is off on this device — the
  last one took too long"). This is the "degrades to nothing on a slow device" requirement, and it
  must be a *measurement*, not a device sniff.

**Abort.** `stageAgentGhostPlanV1` takes an `AbortSignal`. An abort mid-plan must still let the
branch unwind and must still prove restoration before resolving — the coordinator's own documented
posture (`proposalPreviewCoordinator.ts:1005-1010`: "the live branch still restores before its (now
`cancelled`) outcome resolves"). **Never** resolve `cancelled` before the restoration proof.

> **DEVIATION (implementation, 2026-08-28):** `executeProposalOnBranch` remains private at
> `proposalPreviewCoordinator.ts:680-700`, and exporting it would require an out-of-scope edit.
> Importing `proposalPreviewableRequest` or coordinator values from a `src/lib` ghost module would
> also reverse AGENTS.md's UI-neutral automation dependency. The stage module therefore calls the
> same three checked executors directly; its UI adapter injects the existing
> `proposalPreviewableRequest` mapper and the coordinator's three capture bounds. This preserves
> the closed-family and byte-limit sources without a `lib -> ui/app` dependency or a coordinator
> edit.

### 3.5 Approval routes through the existing channel, and the thumbnail rides a digest

The ghost does **not** pre-approve, does not mint a plan state, and does not seed an allowance. The
storyboard panel offers exactly three things, and the third is copy, not a control:

- **Start this run** — submits the composer's existing `onSubmit`. Unchanged path. The run's turn-1
  `plan-proposal` then goes through §1F steps 3-6 as it always has.
- **Ghost preview** — Half B, local, uncommitted.
- One sentence explaining that approving happens on the plan card, not here.

> **DEVIATION (implementation, 2026-08-28):** `GoalComposer.onSubmit` is the workspace's current
> primary pipeline action, not a direct-run command (`GoalComposer.tsx:88-98`). For a fresh goal,
> `AgentRunIntakeRegion.tsx:269-294` routes it through **Prepare Exact Preview** before any run may
> start. Labelling that callback “Start this run” would overstate its authority. The storyboard
> calls the same unchanged callback with the truthful label “Continue with Exact Preview”; the
> workspace remains the sole owner of every later review, consent, and start transition.

The thumbnail is carried forward by **identity, never by trust**: the ghost stores its
`actionDigest` (from the same `fingerprintAgentResponseCorrelationV2` the run will compute,
`agentLocalPlanner.ts:363-367`) beside the bytes in a module-scoped handoff. A later consumer may
display it **only** when the live run's turn-1 plan-proposal digest is byte-equal. **This lane does
not build that consumer** — it lives in the workspace, which this lane may not touch (§5). AX29 ships
the handoff export and its test; wiring is a follow-up the report must name.

> **DEVIATION (implementation, 2026-08-28):** `actionDigest` is only a fingerprint of the plan
> proposal (`agentRunProtocol.ts:1087-1118`); it does not bind the goal, document, generation,
> concrete staging arguments, or planner version. Digest-only reuse would therefore allow an
> unrelated but structurally identical plan to inherit stale pixels. The handoff uses a compound
> identity (`actionDigest`, `goalDigest`, `documentId`, `revision`, `generation`, `plannerVersion`,
> and the digest of parser-validated staged acts). M1 consequently proves that a time-varying run
> id breaks deep determinism while the proposal-only `actionDigest` correctly remains stable; the
> spec's requested unequal-`actionDigest` assertion cannot be true without changing the accepted
> correlation protocol outside this lane.

### 3.6 Where the bytes live

New modules go in `agent-learn-lazy/` via exact `MANUAL_CHUNK_SOURCE_PINS` rows. `GoalComposer.tsx`
reaches the panel with `await import()` — **never** a static import, or the chunk merges back into
`agent-lazy` and the static-import boundary guard (`check-bundle-budget.ts:842-876`) is the only
thing that would notice. The import fires on the first settled goal whose preflight reason is
`local-planner-plan-match` or `local-planner-match` (`agentGoalPreflight.ts:98-99`) — i.e. the
composer already knows, for free, whether the ghost has anything to say.

> **DEVIATION (implementation, 2026-08-28):** The two suggested preflight reasons omit the
> authoritative refusal required by AC-9: a negated fixed plan reports
> `local-planner-negated-plan`, and mixed/ambiguous local goals have other local-planner reasons.
> The dynamic import therefore also admits the exact
> `local-planner-negated-plan` reason, alongside the two suggested match reasons, so
> `planLocalTurn` can render its own refusal verbatim. Other local-planner reasons, provider goals,
> and blank goals do not request the ghost chunk.

> **DEVIATION (implementation, 2026-08-28):** `MANUAL_CHUNK_SOURCE_PINS` is explicitly a registry
> of production sources (`vite.config.ts:204-213`), and its dead-pin gate rejects files absent from
> the production Rollup graph. The spec's "six new source files" wording cannot include the three
> Vitest files. Only the three new production modules receive exact `agent-learn` rows, ordered
> before the existing generic `runWorkspace/` pin; tests remain test-runner inputs, not bundle
> roots.

> **DEVIATION (implementation, 2026-08-28):** The spec assumes the lazy segment resolves. A rejected
> Vite request otherwise produced no panel, no explanation, and an unhandled promise rejection.
> The mount now catches the request and renders a quiet status until a different settled goal
> retries it (`GoalComposer.tsx:450-472,751-764`); the browser test aborts the module request and
> proves the fallback, preserved goal focus, and absence of a page error
> (`ghost-agent-run.browser.spec.ts:238-262`).

> **DEVIATION (implementation, 2026-08-28):** M9 falsified the claim that the shared bundle gate
> enforces this exact dynamic-only edge. A value-used static import emitted Rollup's
> `Circular chunk: agent-learn -> agent-run -> agent-learn` warning, but the bundle audit stayed
> green and retained a non-empty `agent-learn-lazy` root. The in-scope source test at
> `GoalComposer.test.tsx:380-393` now fails on that mutation and passes only for the dynamic import.
> The final report keeps the named bundle-mutation proof gap explicit rather than treating the
> supplementary source lock as evidence that the shared shape gate went red.

### 3.7 Value honesty — how the UI frames a weak planner

The ghost is only as good as a 1,134-line lexicon with five composite recipes and fourteen intents.
For most goals it will refuse. Four binding copy requirements:

1. **Name the author.** The heading names the on-device planner, not "the agent" (*suggested:*
   "On-device preview"). It must not read as a prediction of what a frontier model would do.
2. **Say that nothing left.** One plain sentence: this ran on your device and sent nothing. It is the
   one claim this lane can make unconditionally, and AC-6 proves it.
3. **A refusal is the planner's own sentence, verbatim** (`copy`, §1A) — never a rewrite, never a
   generic "couldn't preview". The negated-constraint copy already tells the operator what to do.
4. **Never present a refusal as a capability verdict.** *Suggested:* "The on-device planner has no
   fixed recipe for this. A provider run may still handle it." This is the sentence that prevents the
   bad first impression.

The panel takes **no** accent, badge, or celebratory tone — a quiet block below the verdict, matching
`ProposalPreviewControls`' deliberate quietness (`:24-27`).

### 3.8 Deliberately NOT done

- **No ghost on the provider path.** A provider ghost is a real turn with real spend; that is AX8's
  and AX10's territory and it is not keyless.
- **No per-step thumbnails.** N snapshots for one decision (§3.4).
- **No auto-render.** §1D.
- **No persistence.** No `localStorage`, no run history entry, no receipt, no telemetry. A ghost that
  survives a reload is a stale ghost.
- **No plan editing.** Reordering or dropping a step is AX26's plan board.
- **No plan-card wiring.** §3.5.
- **No change to `agentGoalPreflight.ts`.** It already answers the question this lane asks it.

## 4. Scope — file ownership

**Create:**
- `src/lib/automation/agent/ghost/agentGhostPlan.ts`
- `src/lib/automation/agent/ghost/agentGhostPlan.test.ts`
- `src/lib/automation/agent/ghost/agentGhostStage.ts`
- `src/lib/automation/agent/ghost/agentGhostStage.test.ts`
- `src/ui/automation/runWorkspace/ghost/AgentGhostStoryboard.tsx`
- `src/ui/automation/runWorkspace/ghost/AgentGhostStoryboard.test.tsx`
- `tests/e2e/ghost-agent-run.browser.spec.ts`

**Edit (narrowly, as described):**
- `src/ui/automation/runWorkspace/GoalComposer.tsx` — the lazy mount and its gating state only.
- `src/ui/automation/runWorkspace/GoalComposer.test.tsx` — added cases only; change no existing
  assertion.
- `vite.config.ts` — `MANUAL_CHUNK_SOURCE_PINS` rows for the six new source files only.
- `docs/AUTOMATION.md` — one appended subsection.

**Explicitly NOT yours:** `AgentRunWorkspace.tsx`, `AgentRunIntakeRegion.tsx`,
`AgentRunStreamRegion.tsx`, `AgentRunDecisionRegion.tsx`, `AgentRunWorkspace.regions.test.ts`,
`agentLocalPlanner.ts`, `agentLocalPlannerLexicon.ts`, `agentLocalPlannerRefusalCopy.ts`,
`agentGoalPreflight.ts`, `proposalPreviewCoordinator.ts`, `proposalReview.ts`,
`ProposalPreviewControls.tsx`, `agentRunPlan.ts`, `agentPlanPresets.ts`, `editorStore.ts`,
`AppShell.tsx`, `check-bundle-budget.ts`, `sw-build.ts`, `PLAN.md`, `tests/e2e/agent-run.browser.spec.ts`.

The e2e filename is chosen so the existing config needs no edit: `playwright.agent.config.ts:11-12`
matches `/(?:agent-run|…)\.browser\.spec\.ts/` **unanchored**, so `ghost-agent-run.browser.spec.ts`
is picked up. Verify that before writing the file; if it is wrong, report it rather than editing the
config (it is shared).

> **DEVIATION (implementation, 2026-08-28):** This user-visible lane requires an Unreleased
> changelog entry under the repository policy, but `CHANGELOG.md` is absent from this lane's
> exhaustive ownership list above. The lane therefore makes no out-of-scope changelog edit; the
> integration owner must add that entry before release.

## 5. Out of scope — with reasons

- **Rendering during typing.** §1D. Not a tuning problem.
- **New previewable families.** Widening `PROPOSAL_PREVIEWABLE_FAMILIES` would put destructive or
  selection work in a speculative branch; its exclusion list (`:67-77`) is a written position. This
  is also why `isolate-and-adjust-background` gets a text storyboard and no thumbnail.
- **Any provider request, of any kind.** North star §3.2 and §2 fence 1.
- **Cost or token figures.** ADR 0025 is guard-tested (`agentRunBurndown.test.ts:508,516`); AX8 owns
  that inversion under ADR 0059.
- **Rewriting the operator's goal.** `GoalComposer.tsx:52-53` — "It never rewrites or truncates what
  the user typed." The ghost reads the goal and never writes it. AX10 owns ADR 0064.
- **Raising any bundle constant.** AGENTS.md `:435-443`; the named anti-pattern.
- **A parity change.** This lane registers no editor command and changes no reachability, so
  `agentCommandParityDecisions.ts` needs no row — state that in the report rather than leaving it
  blank (spec-authoring §4: "a blank entry is how both hide").

## 6. Acceptance criteria

1. **AC-1 — Half A produces the whole plan for a composite goal.** For
   `'Give this a warm vintage look.'`, `previewAgentGhostPlanV1` returns `kind: 'storyboard'` with a
   step list matching the `warm-vintage` recipe (`agentLocalPlannerLexicon.ts:443-468`) plus the
   baseline inspect row, and index-aligned predictions.
   *Check:* `npx vitest run src/lib/automation/agent/ghost/agentGhostPlan.test.ts`
2. **AC-2 — Half A is deterministic.** Two calls with identical inputs return deep-equal results
   including `actionDigest`.
   *Check:* same file; the test asserts equality of two independent invocations.
3. **AC-3 — a stale ghost never renders.** Typing a second goal while the first ghost is in flight
   renders the second's result, never the first's.
   *Check:* `npx vitest run src/ui/automation/runWorkspace/ghost/AgentGhostStoryboard.test.tsx`
4. **AC-4 — a non-previewable plan is refused whole, before any branch opens.** For
   `isolate-and-adjust-background`'s steps, `stageAgentGhostPlanV1` returns
   `plan-not-fully-previewable` with the offending `stepIndex`, and the runtime's
   `withRevertedDocumentState` spy records **zero** calls.
   *Check:* `npx vitest run src/lib/automation/agent/ghost/agentGhostStage.test.ts`
5. **AC-5 — a multi-step ghost stages in exactly one branch and restores exactly.** A 3-step
   all-effect plan calls `withRevertedDocumentState` **once**, calls the executor three times with
   three *different* document bindings, snapshots once, and ends with `document`, `history`, and
   generation identical to the captured witness.
   *Check:* same file; assert the call counts and the restoration triple.
6. **AC-6 — a ghost makes no provider request.** A spy installed over `globalThis.fetch` **and** over
   the provider transport module boundary records zero calls across a full Half A + Half B cycle;
   additionally, `grep -rn "agentProviderTurn\|runAgentProviderTurnV1\|fetch(" src/lib/automation/agent/ghost src/ui/automation/runWorkspace/ghost` returns nothing.
   *Check:* the vitest case plus that grep, both quoted in the report.
7. **AC-7 — the performance numbers are reported, not assumed.** The report states: Half A p50 and
   p95 wall time over all five composite example goals and all fourteen intent example goals; Half B
   wall time for a 3-step plan on a 6000×4000 document, and the duration
   `automationDocumentIsolationActive` was true; and the megapixel and millisecond bounds actually
   chosen (§3.4).
   *Check:* the numbers appear in the report and the bounds appear as exported constants.
8. **AC-8 — a slow device degrades to nothing.** With `AGENT_GHOST_RENDER_BUDGET_MS_V1` forced low,
   the second ghost offer is absent and the panel renders the honest sentence; no error, no spinner,
   no retry loop.
   *Check:* `AgentGhostStoryboard.test.tsx`
9. **AC-9 — the refusal is the planner's own sentence.** For a negated composite goal the panel
   renders `AGENT_LOCAL_PLANNER_NEGATED_CONSTRAINT_COPY_V1` verbatim.
   *Check:* same file; assert against the imported constant, never a copied string.
10. **AC-10 — the ghost is off the boot and agent-lazy graphs.** The panel is reached only by
    `await import()`; the six new modules land under `dist/agent-learn-lazy/`.
    *Check:* `npm run build && npx vite-node scripts/check-bundle-budget.ts`; report all five
    numbers before and after, per AX3 §3.5 point 1. **A residual Agent on-demand delta > 2 kB gzip
    stops the lane and escalates** (AX3 §3.5 point 2).
11. **AC-11 — the full gate sweep is green.** `npm run lint` (0 errors, ≤ 33 warnings — the count
    must not grow) · `npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism`
    (baseline 871 files / ~11,158 tests / 1 skip; report the new totals) ·
    `npx vite-node scripts/check-bundle-budget.ts` · `npm run docs:check` · `npm run automation:check`
    · `npm run automation:artifacts:check` · `npm run agent:parity:check` · `npm run ui:contract:check`
    · `npm run test:e2e:agent-run`. **Never** `test:e2e:agent-run:live` — it is billed.
12. **AC-12 — an in-browser exercise.** Open Agent Run with the local planner selected, type
    `Give this a warm vintage look.`, observe the storyboard appear without the field losing focus,
    press Ghost preview, and confirm: the isolation notice appears and clears, the thumbnail renders,
    the document revision is unchanged, and the undo stack is unchanged.

> **DEVIATION (verification, 2026-08-28):** AC-11's full Agent Run browser gate is not green at the
> branch point: the 390×720 first-screen case at `agent-run.browser.spec.ts:1146-1219` expects the
> primary action to fit at scroll offset zero, but receives `false`. Final AX29 runs report 90/91
> passing with that one failure, and an isolated `f89c6e5c` worktree reproduces the identical
> assertion before AX29 exists. The test's blank Gemini goal mounts no ghost UI, and making this lane
> dormant does not repair the baseline. Fixing the existing layout or assertion requires an edit to
> the explicitly out-of-scope `agent-run.browser.spec.ts` or its owning workspace/layout files, so
> this lane leaves the failure attributed and does not weaken the gate.

## 7. Verification — the mutation script

For each: break the source, run the named command, require the named red, then restore
**byte-identically** and re-run to green. Record the file's `sha256` before and after.

- **M1 — determinism broken.** In `agentGhostPlan.ts`, make the synthetic `runId` incorporate a
  counter or `Date.now()`. → **AC-2's case goes red** on unequal `actionDigest`. Proves the ghost is
  not accidentally deterministic via a memoised path.
- **M2 — the storyboard truncated to one step.** Return only `steps[0]`. → **AC-1 red** on step
  count. If it stays green, the test is asserting shape rather than content — fix the test.
- **M3 — per-step rebinding removed.** In `agentGhostStage.ts`, bind every step against the *source*
  document instead of the branch's current one. → **AC-5 red**, and the outcome must be
  `step-not-applicable` with `detail: 'revision-changed'` at `stepIndex: 1`
  (`agentEffectExecution.ts:38-40`). **This is the mutation that proves the mechanism**, not just the
  test. If it goes red for any other reason, the fixture is not exercising a real executor.
- **M4 — the family admission dropped.** Delete the pre-branch previewability check. → **AC-4 red**:
  `withRevertedDocumentState` is now called. If AC-4 survives, the spy is not counting — an
  equivalent-mutant risk, because the executor would *also* refuse a selection step later. Neutralise
  both guards together and require AC-4 to name the *branch* count, not the outcome code.
- **M5 — the restoration proof dropped.** Delete the `document === source && history === historyBefore
  && generation` comparison. → **AC-5 red** on its restoration triple.
- **M6 — a provider request introduced.** Add a single `await fetch('https://example.invalid')` on
  the Half A path. → **AC-6 red** on the spy's call count. This is the mutation that makes the
  consent claim in §3.7 point 2 evidence rather than assertion.
- **M7 — the stale-ghost guard dropped.** Remove the generation comparison in the panel. → **AC-3
  red**. Beware the equivalent mutant: if the test's two goals resolve in submission order anyway,
  the assertion proves nothing — the fixture must resolve the *first* digest last.
- **M8 — the device budget disarmed.** Make `AGENT_GHOST_RENDER_BUDGET_MS_V1` unreachable (always
  under budget). → **AC-8 red**.
- **M9 — the static-import boundary crossed.** Convert the panel's `await import()` in
  `GoalComposer.tsx` to a static import. → **AC-10 red**: the ghost chunk merges into `agent-lazy`
  and either the Agent on-demand figure moves by the panel's full weight or `dist/agent-learn-lazy/`
  is empty. Restore and re-measure. This is the mutation that proves the byte contract is enforced by
  the gate rather than by intention.

**What this proof does NOT establish.** (a) That the ghost's thumbnail matches what the *run* will
produce — the run re-derives arguments from goal text through the execution policy, and a policy
refusal the ghost never sees can still stop it; the copy must not promise otherwise. (b) That the
storyboard is *good advice* — it is the lexicon's advice, fourteen intents wide. (c) That Half B's
isolation window is acceptable on any device but the one you measured. (d) That the digest handoff
(§3.5) works end-to-end, since its consumer is not built here. (e) That no *other* code path opens a
provider request during the exercise; AC-6 proves the ghost's own path is clean, which is the claim.

## 8. Risks / known failure modes

1. **The isolation flash is the whole UX risk.** Even behind a button, Half B blanks the app for its
   duration. If AC-7 on a large document exceeds ~1.5 s, reconsider whether the offer should exist
   above some size at all — a two-second modal lock for a 512 px thumbnail is a bad trade, and the
   honest move is to withhold the offer, not to ship it slow.
2. **Focus loss.** `inert` on an ancestor moves focus to `body`. Half B must restore focus to the
   button that started it. This is exactly what synthetic verification misses
   (`docs/agents/e2e-discipline.md` blind-spot catalog); AC-12 is where it gets caught.
3. **`planArmed: true` divergence.** §3.2. If the ghost shows a two-step descriptive plan and the
   unarmed run then proposes one ordinary call, the ghost lied. Prefer the deviation.
4. **The digest handoff rots.** §3.5 ships an export with no consumer; if the workspace lane never
   wires it, it is dead code by the next round. Name it as a follow-up so the orchestrator can
   schedule or delete it.
5. **Bundle.** Six new modules plus a storyboard UI is the largest byte risk in Round 6. Over 2 kB
   residual, the fix order is fixed (AX3 §3.5 point 7): gesture-gate, de-duplicate, escalate. Never
   raise a fence.
6. **Test-count churn** concentrates in `agentProviderTurn` snapshots, receipt parity, and the
   `AgentRunWorkspace` suites (north star §10.5). This lane touches none; if one moves, you edited
   outside §4.

## 9. Report

State, in this order:

1. The `PLAN.md` paragraph you would have written, under
   `## Agent-experience AX29 — Ghost run (<date>) <emoji>`.
2. **Every deviation**, as the dated blockquotes you added to this file, with true `file:line`.
3. The full gate sweep output for AC-11, with the new test-file and test counts against the 871 /
   ~11,158 / 1-skip baseline, and the lint warning count against 33.
4. **All five bundle numbers before and after**, the per-root figure for `agent-learn-lazy/`, and the
   residual `agent-lazy` delta against the 2 kB escalation ceiling (AX3 §3.5 point 2).
5. **The AC-7 measurements**, and the two bounds you actually chose.
6. The M1-M9 mutation table: mutation, command, observed red, sha256 before/restore.
7. The AC-12 in-browser exercise, in your own words, including whether focus returned correctly
   (risk 2).
8. The agent-parity statement: *this lane registers no editor command and changes no reachability, so
   `agentCommandParityDecisions.ts` gains no row* — or, if that is wrong, the rows.
9. Follow-ups you deliberately did not do, named: the plan-card thumbnail consumer (§3.5), and
   anything else you found and left.
