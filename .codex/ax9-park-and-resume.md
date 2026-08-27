# AX9 — Park and resume: making it safe to look away

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

Delegation only works if you can stop watching. Today you cannot. The checkpoint machinery under
Agent Run is genuinely good — it writes a compare-and-swap-protected, redaction-proven checkpoint at
every safe boundary, entirely without your asking — and then the two moments a person actually
leaves are the two moments it does not help. Reload the tab and the only `beforeunload` in the app
asks about your *document*, never about the run. Reopen the checkpoint from Jobs and the workspace
deliberately throws the run away: goal blanked, stage `idle`, status `run-cleared`. What survives is
counters and a redacted journal. What does not survive is the sentence you typed.

That last part is not an oversight, it is a defended position, and it is defended in the right
direction: nothing about a restored checkpoint may grant authority. `reload.executionAuthority` is
the literal string `'none'` in the schema, in the parser, and in the builder. AX9 does not touch
that. It changes exactly one thing: **your own words come back so you do not have to retype them**,
and every preview, every consent, every review still stands between the redrafted goal and any edit.
A goal draft is not a run. That distinction is the whole lane.

This is Round 2's **workspace lane**. `src/ui/automation/AgentRunWorkspace.tsx` is 8,060 lines with
no extension seam, and AX10/AX11/AX12 run beside you with an explicit instruction not to open it. If
one of them needs a line in that file, it lands here — but only lines this spec names. Anything else
is an escalation, not a favour.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then
   `.codex/north-star-agent-experience.md` §§2-5 and §7, then `docs/adr/0023`, `docs/adr/0024`,
   `docs/adr/0026`, and **`docs/adr/0058`** (minted by AX4 — see §2). Where this spec and `AGENTS.md`
   disagree, `AGENTS.md` wins and you stop and say so in your report.
2. **Rebase relationship.** **AX0 (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and AX2
   (`ax2-region-seam.md`) merge before this lane starts — rebase onto post-AX2 `main`.** Design
   against the seam AX2 provides; do not re-derive prop-drilling through the 66/56/49-prop region
   interfaces. **AX6 (`ax6-assignment-record.md`, Round 1) also merges before you** and owns the
   durable goal text this lane consumes (§3C). If AX6's module is absent after rebase, stop, record a
   deviation, and ship §3A and §3B only.
3. **Do NOT edit `PLAN.md`** — the orchestrator writes every entry. Hand back the paragraph you would
   have written, in the `## Agent-experience AX9 — <title> (<date>) <emoji>` heading form.
4. **Do not touch any file outside §4.**
5. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main`
   @ `102fb644` on 2026-08-27 and is still a hypothesis. When one dies on contact, record it here as
   a dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line`
   and what you built instead. Do not silently substitute your own design.
6. **Never weaken a fail-closed test to make it pass.** One copy pin genuinely must move
   (`copy.checkpoint.policy.test.ts:145-152`); §7 requires it **converted, never deleted**, with the
   old assertion still standing over the old status code.
7. **Never delete an `eslint-disable` comment.** `AgentRunWorkspace.tsx` carries exactly two
   (`:5049`, `:5745`), and `CanvasView.tsx:1800` carries the one you will be tempted to imitate.
8. **No new provider tool declarations.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 in use. Nothing in this lane needs one; if you believe otherwise,
   stop and escalate.

---

## 1. Evidence

### 1A — The checkpoint machinery ships. Do not rebuild it.

- **Auto-save at every safe boundary.** `AgentRunWorkspace.tsx:7110-7131` is a `useEffect` computing
  `safeBoundary`; the load-bearing conjuncts, verbatim from `:7112-7122`:
  ```ts
  const safeBoundary =
    Boolean(runBindingsRef.current) &&
    (Boolean(preview) || journalRef.current.some((entry) => entry.sideEffect === 'mutation' && entry.outcome !== 'ok')) &&
    (!controllerRef.current || Boolean(pendingProposalReviewRef.current)) &&
    executionOwnerRef.current === null &&
    (stage === 'paused' || stage === 'finished' || stage === 'stopped' || stage === 'awaiting-consent');
  if (safeBoundary) void saveInteractiveCheckpoint();
  ```
  Its header comment at `:7107-7109` states the intent: "Safe boundaries only… intentionally
  metadata-only; it never hydrates a proposal or authority back into state."
- **The writer.** `saveInteractiveCheckpoint` is declared at `:6948` and carries **its own** refusal
  gate at `:6956-6968` — it returns early with no preview and no failed-mutation journal, with no
  bindings, while a write is in flight, with a live `controllerRef` and no pending proposal, with a
  non-null `executionOwnerRef`, and when `stage === 'executing' || stage === 'requesting'`. **This is
  the predicate AX9's Park must reuse; a Park offered where this returns early is a button that lies.**
- **The builder call.** `:7031-7056` — `buildInteractiveRunCheckpointV1({ digests, cursor, counters,
  reloadPhase, journal })`. `reloadPhase` is `'recovery-required'` when any journal mutation is
  non-ok, else `'needs-exact-preview-review'` (`:7050-7054`).
- **The CAS write.** `:7058-7065` — `updateInteractiveRunCheckpoint(prior.jobId, prior.digest,
  checkpoint)` when a prior link exists, else `createInteractiveRunJob(checkpoint)`.
- **The schema.** `src/lib/automation/project/jobs/interactiveRunCheckpoint.ts:59-91`;
  `readonly executionAuthority: 'none';` at **`:90`**, re-asserted at the parser's rejection
  (`:465` — `|| rawReload.executionAuthority !== 'none'`), at the rebuild (`:479`), and at the
  builder (`:548`). The parse is **exact-key**: `readExactDataRecord(value, { required:
  CHECKPOINT_WITHOUT_DIGEST_KEYS })` at `:437`, with `RELOAD_KEYS` frozen at `:183`. Every key of
  the checkpoint is enumerated and the whole body is digested (`checkpointDigest`, `:521`).
  **Adding a field to this schema breaks every stored checkpoint and every pinned digest.** §5.1.
- **Manual button.** `runWorkspace/AgentRunSettingsDisclosure.tsx:280-287` — "Save Checkpoint to
  Jobs", `disabled={checkpointDisabled}`, `onClick={() => onSaveCheckpoint()}`; wired from
  `AgentRunWorkspace.tsx:7350` / `:7361`.
- **Resume path.** `AgentRunWorkspace.tsx:7236-7330`, a `useEffect` returning
  `subscribeInteractiveAgentRunRecovery(resume)` at `:7325`. It refuses a racing run at `:7241-7250`
  and loads through `loadInteractiveRunForExplicitResume(detail.jobId, detail.checkpointDigest,
  true)` at `:7252-7257`.
- **Driven from Jobs.** `AutomationJobsDialog.tsx:123` — `enqueueInteractiveAgentRunRecovery(locator)`
  inside `dispatchAutomationJobsContinueInteractiveAgentRun`; the operator control is
  `openInteractiveAgentRunRecovery` at `:138`, called from `continueInteractiveAgentRun` at `:1530`
  after a double read-and-verify (`:1518-1529`).

**Verdict: every line in delta 1 of the brief is confirmed.** Nothing about the substrate is rebuilt.

### 1B — "No close guard exists" is FALSE for the panel and TRUE for the tab.

> **FALSIFIED (planning, 2026-08-27):** A panel close guard already ships. `AgentWorkspaceShell.tsx`
> reads `liveRunGuard` from the layout store at `:405`, and `requestClose` at `:431-438` raises a
> `ConfirmDialog` instead of closing:
> ```tsx
> const requestClose = useCallback(() => {
>   if (liveRunGuard) { setConfirmingClose(true); return; }
>   onClose();
> }, [liveRunGuard, onClose]);
> ```
> The dialog is at `:538-546` — title `"Close the Agent Workspace?"`, `cancelLabel="Keep Working"`,
> `confirmLabel="Close & Discard Run"`, body "A run is still live in this workspace. Closing it
> discards this run, its receipts, and its journal. Edits the run already applied are kept and stay
> undoable in History." The flag is published from `AgentRunWorkspace.tsx:1150-1157` via
> `setLiveRunGuard(agentRunStageNeedsCloseGuard(stage))`, where the predicate
> (`runWorkspace/types.ts:28-30`) is `stage !== 'idle' && stage !== 'finished' && stage !== 'stopped'`
> and is pinned stage-by-stage at `runWorkspace/types.test.ts:9-25`. It is proven end-to-end at
> `tests/e2e/agent-run.browser.spec.ts:1710-1830` and in three unit tests at
> `AgentWorkspaceShell.test.tsx:112-145` / `:190-215`.
>
> **What is missing is not the guard — it is the third option.** Today the dialog's only forward
> door is labelled `Close & Discard Run`. That is the delta AX9 closes.

- **The tab-close claim stands, verbatim.** `grep -rn "beforeunload" src tests scripts` returns three
  hits: `CanvasView.tsx:1798`/`:1799` (add/remove) and `export/encode.ts:611` (revoking download
  URLs). The listener, `CanvasView.tsx:1788-1801`:
  ```ts
  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (!useEditorStore.getState().dirty && !documentTabsRef.current.some((tab) => tab.dirty)) return;
    event.preventDefault();
    event.returnValue = '';
  };
  ```
  It reads editor dirty state and tab dirty state and **nothing else**. A paused Agent Run on a clean
  document produces no prompt at all.

### 1C — Resume deliberately clears, and the checkpoint holds a digest.

- **The clear.** `AgentRunWorkspace.tsx:7308-7317`, verbatim:
  ```ts
  runIdRef.current = null;
  runGoalRef.current = null;
  runDocumentRef.current = null;
  setGoal('');
  setAgentWorkspaceComposerOccupied(false);
  setResultConversation(null);
  setStage('idle');
  setStatusCode('run-cleared');
  ```
  What survives is above it: `setTurns(...)` `:7293`, `setMutations(...)` `:7304`, `setVisuals(...)`
  `:7305`, and `persistedCheckpointJournalRef` `:7263`. The comment at `:7259-7260` states the rule:
  "Hydrate only bounded redacted progress. Goal text, proposals, provider material, pixels and
  authority never enter this state."
- **The digest, not the text.** `:7033` writes `plan: bindings.goal`, and `bindings.goal` is itself a
  digest: `:3025-3033` sets `runBindingsRef.current = { goal: await digestCanonicalJson({ goal:
  runGoal }, {…}, { domain: 'gimpshop/interactive-run-goal/v1' }), … }`. On resume, `:7268-7273`
  reads it straight back: `goal: loaded.run.checkpoint.digests.plan`. The parser hashes each digest
  field (`interactiveRunCheckpoint.ts:449`), so a goal string could not survive there even if written.
  It is used exactly once, as an equality fence at `:3001` (`goalDigest !== bindings.goal` →
  `checkpoint-bindings-mismatch`).

**Verdict: delta 3 is confirmed in both halves.**

### 1D — Durable local goal text already has precedent, a validator, and a cap

This is the finding that makes §3C buildable rather than novel.
`src/lib/automation/agent/agentRunHistoryStore.ts:9-19` documents `goalText` retention in an
IndexedDB ledger — "**never uploaded**… **never added to receipts or handoffs**… **deletable**". The
field is declared at `:126-127`, validated at `:304` by
`safeAgentRunGoalTextV1(input.goalText, 0, MAX_AGENT_RUN_HISTORY_GOAL_CHARS)`, where the cap is
`2_000` (`:95`) and the validator is the run protocol's own `safeGoalText`
(`agentRunProtocol.ts:328`). `agentGoalPreflight.test.ts:281` pins that cap to
`AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP`. AX6's Assignment record should reuse exactly these; AX9 only
reads it.

### 1E — The seam the redrafted goal must travel through

`src/lib/agentWorkspaceGoalDraft.ts` is a one-shot mailbox whose module contract (`:12-18`) is
already the exact guarantee AX9 needs: *"Publishing a draft starts nothing. No run begins, no plan is
prepared, no consent is granted, and no authority of any kind is transferred."* `publish` is at
`:82-84`, `consume` at `:87-89`, cap `AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP = 2_000` at `:35`. The
workspace-side consumer is `AgentRunWorkspace.tsx:5991-6003`, which routes the text through
`updateGoal(...)` — the same path "Use as New Goal" takes, so preview invalidation and consent
revocation apply identically (`:5960-5983`).

The resume block already calls into this store: `setAgentWorkspaceComposerOccupied(false)` at
`:7312`. Publishing a draft there is a two-line change against an existing, contract-documented seam.

### 1F — What Jobs can and cannot see

- The Jobs row copy comes from `interactiveAgentRunJobPresentation`,
  `src/ui/automation/automationJobsViewModel.ts:51-78`. `canContinue: job.status === 'paused'` (`:75`);
  `recoveryCopy` for that case (`:73-74`) currently reads *"Interactive Agent Run · local recovery
  checkpoint. Open recovery in Agent Run to recheck the current document with fresh review; no
  background runner can replay it."* It is rendered at `AutomationJobsDialog.tsx:1061-1065`, and the
  Continue control at `:1074-1083` is labelled "Open Recovery in Agent Run".
- **Every fresh checkpoint already lands in "Needs Attention."** `createInteractiveRunJob`'s doc
  comment (`database.ts:712-714`) says the record is "paused/interrupted", and
  `hasAutomationJobAttentionCondition` (`jobs/types.ts:929-937`) returns true for `status ===
  'paused'`, so `automationJobNeedsAttention` (`:940-941`) is true until `attentionReviewedAt` is
  set. `automationJobSections` puts those in the `attention` section (`automationJobsViewModel.ts:880`).
  **The placement is already right; only the words are operations-desk words.**
- **`pinned` is NOT available as a park marker.** It exists (`jobs/types.ts:294`,
  `database.ts:1706-1714` `setPinned`) and it does exempt a row from retention eviction
  (`:1747`, `:1753`) — but it is an existing operator control with a published meaning: the dialog
  renders Pin/Unpin at `AutomationJobsDialog.tsx:1233-1255` and the help copy at `:290` says "Pin
  terminal jobs to retain them beyond normal local cleanup." Overloading it means one Unpin click
  silently un-parks a run. Rejected. §5.4.
- **The Jobs graph may not import the agent graph.** `interactiveRunCheckpoint.ts:8-13` states it
  deliberately avoids `agentRunProtocol` because that hub "pinned ~60 kB of Agent-Run-only code into
  the install precache", and `agentWorkspaceGoalDraft.ts:21-23` restates the rule: an eager/precached
  module "must not import anything from `src/lib/automation/agent/**` or `src/ui/automation/**`
  (ADR 0024 keeps that graph on demand)." **So the Jobs surface can never read AX6's Assignment
  store, and the parked/auto distinction cannot be drawn there.** §3B is designed around this.

### 1G — Does any test pin `run-cleared` on resume? One does, and it is a copy pin.

- `grep -rn "Run cleared" src tests docs` → two hits: the table entry
  `runWorkspace/copy.ts:181` (`'run-cleared': 'Run cleared.'`) and
  `tests/e2e/agent-run.browser.spec.ts:3627`. **The e2e hit is not a resume test** — it follows a
  click on "Clear Run & Receipts" at `:3626`, which is the `:5406-5407` path, not `:7315`. No e2e
  spec resumes a checkpoint from Jobs.
- **The real pin is copy, not flow.** `runWorkspace/copy.checkpoint.policy.test.ts:145-152`:
  ```ts
  it('keeps the redacted resume honest about what did not come back', () => {
    const resumed = CHECKPOINT_STATUS_COPY['checkpoint-resumed-redacted'];
    expect(resumed).toMatch(/redacted/);
    expect(resumed).toMatch(/no goal text/);
    expect(resumed).toMatch(/no proposal/);
    expect(resumed).toMatch(/no permission to change anything/);
  });
  ```
  against `copy.ts:413-414`. **`/no goal text/` becomes false on the rehydrating path.** §7's M6 is
  the conversion, and the rule is: the old code keeps all four assertions unchanged; the new code gets
  its own, stricter block. Nothing is deleted.
- Two structural pins in the same file govern any new checkpoint code: `:68-74` requires the workspace
  to read the table key literally as `CHECKPOINT_STATUS_COPY['<code>']` (dead copy is a failure), and
  `:92-105` requires a distinct, complete sentence per code.
- `STATUS_COPY` codes are a different matter: `agentRunInsights.ts:127-139` and
  `agentRunReceipt.ts:543-548` both classify `'run-cleared'` in closed sets. **AX9 mints no
  `STATUS_COPY` code** for exactly that reason (§3C).

---

## 2. Authority

**AX9 mints no ADR.** The north-star §4 table assigns **ADR 0058** to *AX4/AX9*: "**The Assignment**:
a durable unit above the run — what persists, what authority it carries (none), and that resume
re-prepares and re-consents." AX4 (Round 0) writes it; AX9 implements under it. `0047-0053` are
RESERVED for Frontier M2-M7 and must never be taken.

**Before writing code, open `docs/adr/0058-*.md` and confirm it decides all five of the following.**
If it decides fewer, stop and escalate to the orchestrator rather than legislating in a lane spec:

1. That a restored Assignment carries **no execution authority** — `reload.executionAuthority: 'none'`
   is preserved unchanged, and resume still requires a fresh exact preview and fresh consent before
   any edit.
2. That **operator goal text is durable, local-only, and deletable**, on the
   `agentRunHistoryStore.ts:9-19` model: never uploaded, never added to a receipt or handoff, removed
   by an explicit delete and by eviction.
3. That the goal text is **restored as a draft, not as a run** — it re-enters through the ordinary
   goal-edit path so preview invalidation and consent revocation apply identically, and the run
   identity (`runIdRef`, `runGoalRef`, `runDocumentRef`) stays cleared.
4. That **the `InteractiveRunCheckpointV1` schema does not change**: the Assignment is a sibling
   record keyed by `(jobId, checkpointDigest)`, on the ADR 0026 "sibling of the receipt, deliberately
   not part of it" precedent quoted at `agentRunHistoryStore.ts:38-49`.
5. That **parking is a save, not a grant**: leaving deliberately writes the same checkpoint the
   auto-save writes and nothing more.

Everything else in this lane is in charter without an ADR. A `beforeunload` prompt is a browser
affordance that grants nothing. A third button on an existing confirm dialog moves no authority. The
Jobs copy rewrite (§3B) changes words only — no new field, no new state, no new control.

---

## 3. The decision

> **DEVIATION (implementation, 2026-08-27): anchors drifted; every `file:line` below was re-derived
> by grep.** `AgentRunWorkspace.tsx` is 7,826 lines at the post-Round-1 merge base (f0a9c694), not
> 8,060: the checkpoint writer's refusal gate is `:6733-6745` (was `:6956-6968`), the safe-boundary
> auto-save `:6888-6908` (was `:7110-7131`), the resume effect `:7013-7108` (was `:7236-7330`), the
> clear block `:7085-7092` (was `:7308-7317`), the goal-draft consumer `:5946-5957` (was
> `:5991-6003`), and the two `eslint-disable` comments sit at `:5287` and `:5893` (was `:5049`,
> `:5745`). The copy pin "keeps the redacted resume honest" is `copy.checkpoint.policy.test.ts:161-167`
> (was `:145-152`) and the distinct-sentence check `:105-122` (was `:92-105`). The shell's guard reads
> at `AgentWorkspaceShell.tsx:405/:431-438` held. None of the drifted anchors changed the design.

> **DEVIATION (implementation, 2026-08-27): AX6 landed a different Assignment interface than §3C
> assumes, and the design adapted rather than growing a second store.** There is no read accessor
> keyed by `(jobId, checkpointDigest)` and no park-write accessor in
> `src/lib/automation/agent/agentAssignmentStore.ts` — the landed interface is
> `listAgentAssignmentsV1` / `createAgentAssignmentV1` / `updateAgentAssignmentV1` over records
> keyed by assignment id, whose `brief` is the operator's goal text
> (`agentAssignmentRecord.ts:92-110`). What was built instead:
>
> - **Park-write:** `parkInteractiveRunForClose` (AgentRunWorkspace.tsx) ensures, best-effort after
>   the checkpoint write settles, one Assignment whose `brief` is byte-identical to
>   `runGoalRef.current`, via `createAgentAssignmentV1`. No duplicate is created when a matching
>   brief already exists. The record is created as `draft` and left there: AX6's lifecycle table
>   (`agentAssignmentRecord.ts:460-470`) has **no `draft → parked` transition** (`parked` is
>   reachable only from `active`), and the hub strip that would render the lifecycle shipped
>   unmounted (`AssignmentsStrip.tsx:46-49`), so nothing user-facing renders the label; the Jobs
>   row is the user-facing park surface.
> - **Read:** `restoreParkedGoalDraft` matches by digest, not by key: a stored brief is restored
>   iff `digestCanonicalJson({goal: brief}, …, 'gimpshop/interactive-run-goal/v1')` equals the
>   checkpoint's own `digests.plan` — the digest the checkpoint derived from the run's goal at
>   start (`:3010-3020`). This is strictly stronger than the specced `(jobId, checkpointDigest)`
>   key: the restored sentence is *provably* the exact goal of the checkpoint being resumed, an
>   edited or superseded sentence can never masquerade as it, and criterion 7 / M5 hold with the
>   digest fence as the load-bearing check.

### 3A — Close guard: warn on reload, and offer a third door on close

**A1 — a run-aware `beforeunload`, registered from the workspace.** Add one `useEffect` in
`AgentRunWorkspace.tsx`, adjacent to the `setLiveRunGuard` effect at `:1150-1157`, that registers a
`beforeunload` listener while `agentRunStageNeedsCloseGuard(stage)` is true and removes it otherwise.
Shape it on `CanvasView.tsx:1789-1796` — `event.preventDefault(); event.returnValue = '';` — and
nothing else.

Deliberately **not** done, and say so in the report:

- **No text.** Browsers ignore custom `beforeunload` strings; writing one is theatre.
- **No write.** `beforeunload` cannot await IndexedDB. Any "save on unload" here would be a promise
  the browser is free to break, and a checkpoint that *might* exist is worse than one that does not.
  The auto-save at `:7110-7131` has already written every safe boundary; the prompt exists to buy the
  person the seconds needed to press Park.
- **`CanvasView.tsx` is not touched.** Two listeners both calling `preventDefault` produce one native
  prompt. Registering from the workspace keeps the guard's lifetime exactly the run's, and keeps this
  lane out of the canvas file entirely.

**A2 — a third action on the close confirm.** *Suggested:* extend `ConfirmDialog`
(`src/ui/primitives/ConfirmDialog.tsx:6-18`, `:33-44`) with two **optional** props —
`alternateLabel?: string` and `onAlternate?: () => void | Promise<void>` — rendering a third button
between Cancel and Confirm, styled as a neutral secondary (the Cancel button's classes at `:80-86`),
sharing the same `confirming`/`error` machinery at `:48-60` so a failed park leaves the dialog open
with a recovery message instead of closing. Absent props render exactly today's two buttons, so the
other 18 call sites are behaviourally byte-identical and `ConfirmDialog.test.ts` stays green.

`AgentWorkspaceShell.tsx:538-546` then passes, when and only when a park is actually possible:

- `alternateLabel="Park Run & Close"`
- `onAlternate={parkAndClose}`
- a body that names all three outcomes rather than only the destructive one.

*Suggested* body: *"A run is still live in this workspace. Park Run & Close saves a local recovery
checkpoint to Jobs first, so you can pick this up later; Close & Discard Run throws away this run,
its receipts, and its journal. Either way, edits the run already applied are kept and stay undoable
in History."* Exact wording is yours, subject to: it names all three doors, it keeps the two clauses
`copy` and the e2e already pin — `discards this run, its receipts, and its journal` and
`stay undoable in History` — verbatim, and it promises nothing about the provider.

**Bundle fallback, stated up front.** `src/ui/primitives/` is boot-critical and precached, and
precache headroom is **0.34 kB** (`PLAN.md:10059-10062`). Measure after the change (§6.9). If either
the boot or precache budget trips, **fall back** to a shell-local three-button `alertdialog` built on
`Dialog` inside `AgentWorkspaceShell.tsx`, reusing the exported `CONFIRM_DIALOG_ACCESSIBILITY`
(`ConfirmDialog.tsx:20-25`) and `CONFIRM_DIALOG_BUSY_LABEL` (`:27`) so the a11y contract is imported
rather than retyped — the shell is in the on-demand agent graph and pays against the 19.6 kB
instead. Record which one you shipped.

> **DEVIATION (implementation, 2026-08-27): the fallback shipped directly, without first building
> the primitive extension.** Measured precache headroom at the merge base is **0.28 kB**
> (1117.72/1118), not 0.34, and §3B's Jobs copy — which must live in the precached
> `automationJobsViewModel.ts` — already spends part of it. Any non-trivial growth of the precached
> `ConfirmDialog.tsx` risks the tightest fence in the repo for zero benefit over the sanctioned
> fallback, and §8.3 of this spec says to take the fallback without arguing with the gate. Shipped:
> `CloseWorkspaceConfirmDialog`, shell-local in `AgentWorkspaceShell.tsx`, built on `Dialog` with
> `CONFIRM_DIALOG_ACCESSIBILITY`, `CONFIRM_DIALOG_BUSY_LABEL`, `confirmationErrorMessage`, and
> `DIALOG_FOOTER_CLASS` imported from the primitives. `src/ui/primitives/ConfirmDialog.tsx` and its
> test are untouched, and the other call sites are byte-identical by construction.

### 3B — Park: an honest button, and Jobs words that admit a person is waiting

**B1 — publish parkability, not a new state machine.** `agentWorkspaceLayout.ts:154`/`:164`/`:176`/`:180`
already carry `liveRunGuard` and `setLiveRunGuard` as presentation-only fields. Add, in the same
shape:

- `parkRun: (() => Promise<'parked' | 'unavailable'>) | null` — set by `AgentRunWorkspace` on mount,
  cleared in the same cleanup that clears `liveRunGuard` at `:1154-1156`.
- The callback resolves `'parked'` **only after** `saveInteractiveCheckpoint()` has settled and
  `interactiveCheckpointRef.current` is non-null; otherwise `'unavailable'`.

The shell offers `alternateLabel` iff `parkRun !== null && parkable`, where `parkable` is a boolean
published by the same effect and computed from **the exact predicate `saveInteractiveCheckpoint`
already uses** (`AgentRunWorkspace.tsx:6956-6968`). Factor that predicate into one named function in
`AgentRunWorkspace.tsx` and call it from both sites — two copies of this condition is how the button
starts lying. Mid-`requesting`/`executing`, Park is not offered and the dialog is exactly today's
two-button form; the body then says why, in one clause: the run is mid-action, so Stop first.

**A `parkRun` callback in a Zustand layout store grants nothing** — it is the same lifetime-scoped
presentation channel `liveRunGuard` already is, it closes over no proposal and no consent, and the
only thing it can cause is a write the auto-save effect would make on its own at the next safe
boundary. Say so in a comment, on the model of `:1146-1149`.

> **DEVIATION (implementation, 2026-08-27): `parkRun`/`parkable` publish from their own effect after
> the checkpoint writer's definition, not from the `liveRunGuard` effect.** The guard effect sits at
> `:1157-1164`, thousands of lines before `const saveInteractiveCheckpoint` — referencing the park
> callback there is a temporal-dead-zone `ReferenceError` at render time. The published shape is as
> specced (set while mounted, cleared to `null`/`false` in cleanup); `parkable` is computed each
> render as `!interactiveCheckpointUnavailable()` — the shared predicate — and the effect deps are
> exactly the two values it publishes, so no new `react-hooks/exhaustive-deps` warning is spent
> against the frozen 33-warning budget.

**B2 — `parkAndClose` in the shell.** `await parkRun()`; on `'parked'`, call `onClose()`; on
`'unavailable'`, **throw** so `ConfirmDialog`'s existing catch (`:54-56`) shows a recovery message and
leaves the workspace open. Never close on a failed park — that is the exact bug this lane exists to
kill, reintroduced in a nicer wrapper.

**B3 — Jobs copy.** Rewrite `automationJobsViewModel.ts:73-74`'s `recoveryCopy` for the
`canContinue` case from operations language to waiting-on-you language. *Suggested:* **"Waiting on
you. This run is parked with a local recovery checkpoint — open it in Agent Run to pick it up. It
starts with a fresh preview and your consent, and no background runner can replay it."**

Three constraints on that string, all hard:

1. **It may not say "parked" implies a deliberate act** if you cannot prove one. Per §1F the Jobs
   graph cannot see AX6's store, so a checkpoint written by the auto-save and one written by Park are
   indistinguishable here. **That is acceptable and it is the honest reading**: both mean *a run of
   yours stopped at a safe point and is waiting*. If your wording would be false for an auto-saved
   checkpoint, rewrite it. Do **not** invent a marker to tell them apart.
2. **It must stay gzip-neutral or better.** `automationJobsViewModel.ts` is in the install-precache
   graph with 0.34 kB of headroom. If the new string is longer, shorten it or trim the neighbouring
   `interrupted` copy at `:65-66` by the same measure. Measure, do not estimate (§6.9).
3. `automationJobsViewModel.test.ts:243-249` asserts the **interrupted** presentation with `toEqual`
   including its exact `recoveryCopy`; `:238-242` uses `toMatchObject` for the saved case and does
   **not** pin its string. Add an assertion for the new saved-case string so the copy is pinned
   rather than free-floating.

### 3C — Mid-goal rehydration: the goal comes back, the authority does not

At `AgentRunWorkspace.tsx:7308-7317`, keep every line. Then, **after** `setStatusCode('run-cleared')`,
read AX6's Assignment for `(loaded.run.job.id, loaded.run.checkpoint.checkpointDigest)`. If it yields
goal text:

1. `publishAgentWorkspaceGoalDraft(goalText)` — the existing one-shot mailbox (§1E). The workspace's
   own consumer at `:5991-6003` picks it up on the next render and routes it through `updateGoal`,
   which is the "Use as New Goal" path with all its teardown.
2. Set `setCheckpointStatus(CHECKPOINT_STATUS_COPY['checkpoint-resumed-with-goal'])` instead of
   `['checkpoint-resumed-redacted']` at `:7316-7318`.

Everything else is unchanged and that is the point: `runIdRef`/`runGoalRef`/`runDocumentRef` stay
`null`, `setGoal('')` still runs first (the draft arrives through the composer, not by assignment),
`invalidatePreviewAuthority()` at `:7258` still runs, `resolvePendingProposalReview('stop')` at
`:7257` still runs, the stage is still `'idle'`, and the status code is still `'run-cleared'`.
**The run really is cleared. A draft is not a run.**

**Match the digest, not just the job.** Read the Assignment keyed by **both** `jobId` and
`checkpointDigest`. A checkpoint that has been superseded by a later CAS write must not hand back a
goal from a different point in the run's history. M5 exists for this.

**No new `STATUS_COPY` code.** Per §1G, `'run-cleared'` is a member of closed sets in
`agentRunInsights.ts:127-139` and `agentRunReceipt.ts:543-548`, both outside this lane's ownership.
The rehydration announces itself only through `CHECKPOINT_STATUS_COPY`, a workspace-local table whose
only obligations (`copy.checkpoint.policy.test.ts:68-105`) are satisfied inside owned files.

*Suggested* copy for `checkpoint-resumed-with-goal`: *"Your document was not changed, and the run
itself did not come back — no proposal, and no permission to change anything. Only your own goal
text, saved on this device, was put back in the box so you do not have to retype it. Prepare a new
exact source preview and give consent again to carry on."* It must (a) not claim the run resumed,
(b) still say no proposal and no permission to change anything, (c) say the text is local, and
(d) name the fresh preview and consent as required next steps.

**What is deliberately NOT done:** no re-preparation of a preview, no re-consent, no re-issue of a
provider turn, no restoration of the plan, the proposal, the conversation, or the accepted-mutation
ledger (`:7276-7280` stays), no reuse of `runIdRef`, and no path by which a checkpoint older than the
current document can drive an edit. If you find yourself wanting to auto-prepare the preview because
the goal is already there, stop: that is ADR 0058 clause 1 and it is the invariant this lane is
measured on.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/ui/automation/AgentRunWorkspace.tsx`
- `src/ui/automation/runWorkspace/AgentWorkspaceShell.tsx`
- `src/ui/automation/runWorkspace/AgentWorkspaceShell.test.tsx`
- `src/ui/automation/runWorkspace/AgentRunSettingsDisclosure.tsx`
- `src/ui/automation/runWorkspace/copy.ts`
- `src/ui/automation/runWorkspace/copy.checkpoint.policy.test.ts`
- `src/ui/automation/runWorkspace/types.ts`
- `src/ui/automation/runWorkspace/types.test.ts`
- `src/lib/agentWorkspaceLayout.ts`
- `src/lib/agentWorkspaceLayout.test.ts`
- `src/ui/primitives/ConfirmDialog.tsx` *(A2 primary design only; untouched if the fallback ships)*
- `src/ui/primitives/ConfirmDialog.test.ts` *(same condition)*
- `src/ui/automation/automationJobsViewModel.ts`
- `src/ui/automation/automationJobsViewModel.test.ts`
- `src/ui/automation/AgentRunWorkspace.park.test.tsx` *(new)*
- `tests/e2e/agent-run.browser.spec.ts`
- `docs/manual/agent-run.md`
- `docs/AUTOMATION.md`
- `docs/USER_GUIDE.md`
- `CHANGELOG.md` *(`[Unreleased]`; all three parts are behaviour-altering)*
- `.codex/ax9-park-and-resume.md` *(deviation blockquotes only)*

Anything else is out of bounds. If you believe one must change, stop and say so in the report.

## 5. Out of scope — with reasons

1. **`src/lib/automation/project/jobs/interactiveRunCheckpoint.ts` and `database.ts`.** The
   checkpoint parse is exact-key over a frozen list (`:167-183`, `:437-443`) and the whole body is
   digested (`:521`). A new field invalidates every stored checkpoint, every pinned digest, and
   `interactiveRunDatabase.test.ts`. The Assignment is a sibling record (ADR 0058 clause 4).
2. **`src/ui/canvas/CanvasView.tsx`.** Its `beforeunload` is the document's, gated on `dirty`
   (`:1788-1801`), and it carries a justified `eslint-disable` at `:1800`. AX9 registers its own
   listener with the run's lifetime; two `preventDefault` calls yield one native prompt.
3. **`src/ui/automation/AutomationJobsDialog.tsx`.** The copy change lands entirely in the view model
   at `automationJobsViewModel.ts:73-74`; the dialog reads it at `:1061-1065` and needs no edit. Not
   editing a precached 1,500-line dialog is the point.
4. **`pinned` as a park marker.** Real, tempting, rejected: it is an existing operator control with a
   published retention meaning (`AutomationJobsDialog.tsx:290`, `:1233-1255`), so Unpin would silently
   un-park a run and Pin would falsely claim one.
5. **New `STATUS_COPY` codes** (`runWorkspace/copy.ts:119`). Members are classified in closed sets in
   `agentRunInsights.ts:127-139` and `agentRunReceipt.ts:543-548`, neither owned here.
6. **AX6's Assignment module itself.** AX9 imports its read accessor and its park-write accessor and
   edits neither. If the interface does not fit, report it — do not widen a sibling lane's file.
7. **A new provider tool declaration.** §3.2 of the north star; headroom is 2 and Frontier M6 owns
   the raise. Nothing here needs one.
8. **Auto-parking on tab hide / `visibilitychange` / a timer.** Unattended writes without a person's
   decision are a different authority question, and the auto-save at `:7110-7131` already covers
   every safe boundary. AX20 owns unattended execution.
9. **Resuming a checkpoint whose bindings no longer match.** `:2998-3010` already emits
   `checkpoint-bindings-mismatch`. AX9 restores goal text, which is exactly the input that fence
   re-derives its digest from; it does not relax the fence.
10. **The stale `PLAN.md` framing that closing the panel is unguarded.** True and worth correcting —
    the orchestrator owns `PLAN.md` (lane rule 3). Put it in the report.

## 6. Acceptance criteria

1. A `beforeunload` listener is registered from `AgentRunWorkspace.tsx` exactly while
   `agentRunStageNeedsCloseGuard(stage)` is true, and removed otherwise. *Check:*
   `grep -rn "beforeunload" src/` shows four hits — the two existing `CanvasView.tsx` lines,
   `export/encode.ts:611`, and the new pair in `AgentRunWorkspace.tsx`; the new effect's dependency
   list contains `stage`.
2. The listener calls `preventDefault()` and sets `returnValue`, and does **no** async work.
   *Check:* the effect body contains no `await`, no `void `, and no `automationJobsDatabase`
   reference.
3. The close confirm offers a third action iff a park can actually be written. *Check:* a new unit
   test in `AgentWorkspaceShell.test.tsx` renders with `parkRun` set + `parkable` true and finds
   `Park Run & Close`; renders with `parkable` false and asserts `queryByRole('button', { name:
   'Park Run & Close' })` is `null` while `Close & Discard Run` remains.
4. `parkable` is computed from one shared predicate, not a second copy. *Check:*
   `grep -n "stage === 'executing'" src/ui/automation/AgentRunWorkspace.tsx` returns the same count as
   before the change **plus zero** — the condition moved into a named function called from both sites.
5. A failed park does not close the workspace. *Check:* `AgentWorkspaceShell.test.tsx` case where
   `parkRun` resolves `'unavailable'`: `onClose` is not called, the alertdialog is still present, and
   an element with `role="alert"` is rendered.
6. Resume restores goal text as a **draft** and nothing else. *Check:*
   `AgentRunWorkspace.park.test.tsx` drives a recovery locator with a stubbed Assignment and asserts
   the goal textarea holds the text **and** `[data-agent-run-stage="idle"]` is present, no exact
   preview image is rendered, and the consent checkbox is unchecked.
7. A superseded checkpoint digest yields no goal text. *Check:* same test file, Assignment stored
   under digest A, resume requested for digest B → textarea empty and
   `CHECKPOINT_STATUS_COPY['checkpoint-resumed-redacted']` is the rendered status.
8. `InteractiveRunCheckpointV1` is unchanged. *Check:*
   `git diff --stat -- src/lib/automation/project/jobs/` is empty.
9. Bundle. *Check:* `npm run build`, then `npx vite-node scripts/check-bundle-budget.ts` (there is
   **no** npm alias for this — do not invent one). Report all three measured numbers. Expected cost:
   **≤ 2.0 kB gzip against Agent Run on-demand** (280.40 → ≤ 282.4 of 300) and **≤ 0.0 kB net against
   install-precache** (1117.66 of 1118 — 0.34 kB, the tightest budget in the repo,
   `PLAN.md:10059-10062`). If precache moves at all, take the §3A fallback and re-measure. **Raising a
   fence is not an option available to this lane.**
10. Every mutation in §7 was performed and produced the named red. *Check:* the report quotes the
    failing assertion text for each, and states the byte-identical restore.
11. `npm run lint` is 0 errors and **≤ 33 warnings**; `npm run typecheck`, `npm run build`,
    `npx vitest run --no-file-parallelism`, `npm run docs:check`, `npm run automation:check`,
    `npm run automation:artifacts:check`, `npm run agent:parity:check`, `npm run ui:contract:check`,
    and `npm run test:e2e:agent-run` all pass. Baseline 871 files / ~11,158 tests / 1 skip. **Never
    run `test:e2e:agent-run:live`** — it is billed.
12. Docs and changelog. *Check:* `docs/manual/agent-run.md:420-423` gains the Park door beside "Save
    Checkpoint to Jobs"; `docs/AUTOMATION.md:967` and `docs/USER_GUIDE.md:690` state that resume
    restores local goal text as a draft and still requires a fresh preview and consent; `CHANGELOG.md`
    `[Unreleased]` carries one entry per part.

## 7. Verification

Run targeted tests during development, then one serial final sweep per `AGENTS.md`. Narrow Playwright
to `agent-run.browser.spec.ts` while iterating. **A new assertion that has never been red is not
trusted here** — perform every mutation below, record the exact failing text, and restore
**byte-identically** (`git diff` empty; record the file's `sha256` before and after).

- **M1 — the tab guard is inert.** Delete `event.preventDefault()` from the new `beforeunload`
  handler. **Expected red:** the new unit assertion that dispatching a `beforeunload` event during a
  guarded stage calls `preventDefault` (assert on a spied event object; jsdom does not surface the
  native prompt). If nothing goes red, the guard is untested, not shipped.
- **M2 — park closes before the write settles.** In the shell's `parkAndClose`, drop the `await` and
  call `onClose()` immediately. **Expected red:** the `AgentWorkspaceShell.test.tsx` case where
  `parkRun` returns a promise that resolves `'unavailable'` — `onClose` is now called and the
  assertion that it was not fails.
- **M3 — resume hands back a live stage.** In `AgentRunWorkspace.tsx:7314`, change `setStage('idle')`
  to `setStage('paused')`. **Expected red:** criterion 6's assertion that
  `[data-agent-run-stage="idle"]` is present. This is the mutation that proves the *rehydrated goal
  did not become a rehydrated run* — the ADR 0058 clause 1 invariant.
- **M4 — resume keeps stale preview authority.** Delete `invalidatePreviewAuthority()` at
  `AgentRunWorkspace.tsx:7258`. **Expected red:** criterion 6's assertion that no exact preview image
  is rendered after resume, and/or the consent checkbox assertion. **If neither goes red, say so
  plainly and do not paper over it** — it means the resume test starts from a state with no preview to
  invalidate, and the invariant is then proven only by reading. Strengthen the fixture (resume *while*
  a prepared preview is on screen) rather than deleting the mutation.
- **M5 — the digest fence is ignored.** Make the Assignment read key on `jobId` alone. **Expected
  red:** criterion 7 — the stale-digest case now returns goal text.

  > **DEVIATION (implementation, 2026-08-27):** the landed AX6 interface has no `jobId` key at all
  > (see §3's deviation), so "key on jobId alone" is not writable. The equivalent mutation is
  > **bypassing the digest comparison** — restore the first stored brief unconditionally — which is
  > exactly the fence criterion 7 pins.
- **M6 — the copy conversion, and its floor.** This is the one pin that moves, so prove both halves:
  - First, **convert**: `copy.checkpoint.policy.test.ts:145-152` keeps all four assertions over
    `'checkpoint-resumed-redacted'` **unchanged**, and gains a sibling `it(...)` over
    `'checkpoint-resumed-with-goal'` asserting `/no proposal/`, `/no permission to change anything/`,
    a local-storage clause, a fresh-preview-and-consent clause, and — the load-bearing one —
    `expect(withGoal).not.toMatch(/resumed the run|picked up where|continued the run/i)`.
  - Then **mutate**: set `CHECKPOINT_STATUS_COPY['checkpoint-resumed-with-goal']` to the old
    `'checkpoint-resumed-redacted'` string. **Expected red:** two failures — the new block's
    local-storage/fresh-preview assertions, and `copy.checkpoint.policy.test.ts:92-97`'s
    distinct-sentence check (`new Set(sentences).size`).
- **M7 — parkability lies.** Force `parkable` to `true` unconditionally. **Expected red:**
  criterion 3's negative case — `Park Run & Close` now renders mid-`executing`, where
  `saveInteractiveCheckpoint` returns early at `:6956-6968` and the button would silently do nothing.
- **M8 — the e2e round trip.** Extend `tests/e2e/agent-run.browser.spec.ts:1710-1830` (do **not**
  fork it — it is the existing close-guard proof, and its Keep Working / Close & Discard Run
  assertions must survive byte-identically) with a Park branch: park a paused run, assert the
  workspace closed, open Jobs, assert the row carries the new waiting-on-you copy and the "Open
  Recovery in Agent Run" control, continue it, and assert the goal textarea holds the original
  sentence while the stage is `idle` and the consent checkbox is unchecked. **Mutation:** make
  `parkAndClose` call `onClose()` without invoking `parkRun` at all. **Expected red:** the Jobs row
  assertion — no checkpoint row exists.

  > **DEVIATION (implementation, 2026-08-27):** "no checkpoint row exists" cannot be the red: this
  > spec's own §1A establishes that the safe-boundary auto-save has already written a Jobs row by
  > the time a paused run can be parked, so the row exists whether or not Park ran. The honest red
  > for this mutation is the **goal-textarea assertion** — skipping `parkRun` skips the goal-text
  > retention, so the resumed composer stays empty and the redacted status renders instead of the
  > with-goal status.

  > **DEVIATION (implementation, 2026-08-27): where a run can really be parked.** The e2e proved
  > the shared predicate does real work: at the applied-result pause and at the proposal-review
  > pause the live turn still owns the run (Stop is live), the checkpoint writer would refuse, and
  > the confirm honestly shows only its two doors plus the Stop-first clause. The boundary where
  > Park is offered end-to-end is the consent checkpoint after an applied edit — the exact state
  > the safe-boundary auto-save already provably covers (the "creates a fresh consent checkpoint"
  > spec) — so the extended e2e drives the run there before parking, rather than parking the
  > `:1710`-spec's own applied-result pause. Separately, extending this spec surfaced and fixed a
  > latent shipped defect in the shell's modal focus walk: modern Chrome renders a closed
  > `<details>`' content with `content-visibility: hidden`, whose skipped children still report
  > client rects, so the walk's `last` disagreed with native Tab order and focus could escape the
  > sheet; `checkVisibility()` now backs the rects filter.

**What this proof does NOT establish — state these as non-claims in the report:**

- It does not prove any browser shows the unload prompt. jsdom cannot; Playwright suppresses it. The
  test proves `preventDefault` is called on a guarded stage, which is the whole of what the page
  controls. A live in-browser reload during a paused run is the only real check, and it is a manual
  step in your report, not an automated claim.
- It does not prove a park survives a *crash*. Park is a deliberate act with an awaited write. A tab
  killed mid-run still relies on the last auto-saved safe boundary, exactly as today.
- It does not prove parked and auto-saved checkpoints are distinguishable in Jobs. Per §1F they are
  not, deliberately, because ADR 0024 forbids the Jobs graph from reading the agent graph. The copy is
  written to be true of both.
- It does not prove the restored goal is the goal that produced *this* document state. The digest
  fence at `:2998-3010` still governs that, and it fires on the person's next prepared preview, not
  on resume.
- It says nothing about `test:e2e:agent-run:shipped`, `:agentic`, or `:live`. Those are separate
  configs and were not run.
- Bundle numbers are one measurement on one machine's build. They are not a claim about the
  program's remaining runway after AX10-AX12 land beside this lane.

## 8. Risks / known failure modes

1. **`REGION_MEMBERSHIP` goes red because a comment quotes a marker.**
   `AgentRunWorkspace.regions.test.ts:43-68` pins 19 literal JSX markers to an **exact** owner list,
   including `'<GoalComposer'`, `'data-agent-run-primary-action'`, `'<RunCheckpointList'`,
   `'<SaveRunAsProcedure'`, `'{pendingProposalReview ? ('`, `'<AgentConversationThread'`, and
   `'id="agent-run-connection-status"'`. `productionSources` includes `AgentRunWorkspace.tsx` itself
   (`:41`). **A new comment in an owned file that merely mentions one of these strings turns the
   suite red.** Write about "the checkpoint list", never `<RunCheckpointList`.
2. **A second copy of the parkability predicate.** The most likely defect in the lane: the shell's
   enablement and `saveInteractiveCheckpoint`'s early return drift, and Park becomes a button that
   appears to work and writes nothing. Criterion 4 and M7 exist for exactly this.
3. **Precache trips on the primitives change.** 0.34 kB is roughly one long sentence of gzip. Measure
   before you polish the copy, and take the §3A fallback without arguing with the gate.
4. **The e2e close-guard spec is load-bearing and old.** `agent-run.browser.spec.ts:1710-1830` is an
   IMP47 regression proof with a written provenance comment at `:1712-1721`. Extend it; do not
   restructure it, and keep every existing assertion byte-identical.
5. **`copy.checkpoint.policy.test.ts` walks `.tsx` only.** North star §3.4: three of the eight source
   scanners, this one included, read `.tsx` and would not see logic extracted to a `.ts`. If you move
   the resume block anywhere, check that `AGENT_RUN_PRESENTATION_SOURCE` still contains the literal
   `CHECKPOINT_STATUS_COPY['checkpoint-resumed-with-goal']` — the dead-copy check at `:68-74` is what
   catches a code that no surface reads.
6. **AX6 lands a different interface than §3C assumes.** Likely, and fine. Record the deviation with
   the real accessor names and consume it; do not build a second store (that is the specific thing
   this lane was told not to do).
7. **`ConfirmDialog`'s third button breaks initial focus.** `CONFIRM_DIALOG_ACCESSIBILITY`
   (`ConfirmDialog.tsx:20-25`) pins `initialFocusTarget: 'cancel'` and the shell test at
   `AgentWorkspaceShell.test.tsx:190-215` asserts the nested alertdialog owns focus and lands on
   `Keep Working`. Insert the third button **after** the cancel button in DOM order and re-run that
   test before anything else.
8. **Scope creep into "just prepare the preview too".** The goal is back; auto-preparing feels like
   finishing the job. It is ADR 0058 clause 1 and M3 is aimed at it.
9. **AX10 owns `GoalComposer.tsx` this round.** Your rehydration must reach the composer through
   `publishAgentWorkspaceGoalDraft` and the existing consumer at `:5991-6003`. Do not open the
   composer.

## 9. Report

Return: the per-file diff summary; which A2 design shipped (primitive extension or shell-local
dialog) and the three measured bundle numbers that decided it; the eight mutation results with the
quoted failing assertion text, and for M4 the explicit statement if it did not go red; the exact
interface you consumed from AX6 and any deviation from §3C; the exact `PLAN.md` paragraph the
orchestrator should apply, including the correction that the panel close guard already shipped and
the missing piece was the third door; every deviation blockquote you recorded in §1; every non-claim
from §7 restated in your own words; and the result of one manual in-browser check — start a run,
reload the tab, confirm the browser prompts.
