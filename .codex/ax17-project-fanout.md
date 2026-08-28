# AX17 — Project fan-out: one goal walks the project

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

This is the literal owner ask. "Giving the agent projects" means handing over a folder of photos and
one instruction, and getting back a folder of edited photos you reviewed one at a time. Today the app
does one half of that: it runs the rich interactive agent — inspection, proposal, self-grading,
repair offer, per-mutation review — against **one** document, or it runs a **pre-frozen,
one-operation-wide envelope** across a thousand. There is nothing in between, and the thing in
between is what was asked for.

**The fact that defines this lane: no provider turn ever executes per-document inside a batch
today.** What batches is not a goal, it is an envelope. `AdaptiveGoalEnvelopeV1`
(`src/lib/automation/project/jobs/goalEnvelope.ts:11`) carries a `goalDigest` — 64 hex characters,
not text — plus a closed operations list, closed parameter bounds, closed postconditions and a closed
measurement scope. The only envelope the app can build is `createAdaptiveOpacityEnvelope`
(`adaptiveCanary.ts:87-99`): **one** operation, `set-layer-opacity`, `maxMutationsPerTarget: 1`, one
postcondition, one metric. The shipped adaptive batch vocabulary is **one operation wide**.
Everything the interactive agent knows how to do — tone, colour, masks, selections, layer authoring,
capability-gap reporting, repair after a failed self-grade — is unreachable the moment work crosses a
document boundary.

AX17 closes that without inventing a new execution model. **The harness traverses; the model never
gets a cross-document tool.** Each document is an ordinary single-document interactive segment under
`interactive-s`, with its own preflight, consent, per-mutation review and Keep/Undo — chained by a
durable, canary-first, per-target ledger the operator can leave and come back to. Nothing inside a
segment changes. What changes is that the operator stops re-typing the goal, re-finding the file, and
remembering where they were.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in order: `AGENTS.md` (Guardrails `:388-420`, the on-demand rule `:426-443`);
   `.codex/north-star-agent-experience.md` §2/§3/§4/§5/§7 **in full**; `docs/adr/0058-*` and
   `docs/adr/0060-*` (AX4's, §2); `.codex/ax6-assignment-record.md` (you consume its record — you do
   not redesign it); `.codex/ax3-bundle-runway.md` §3.5, whose per-lane byte contract binds you;
   `docs/agents/spec-authoring.md`. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins, you
   stop, and you say so.
2. **Rebase.** **AX0 (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and AX2
   (`.codex/ax2-region-seam.md`) merge before this lane starts — rebase onto post-AX2 `main`**, as do
   Rounds 1–3. Before writing a line, confirm on the rebased tree that `docs/adr/0058-*` and
   `docs/adr/0060-*` exist and are Accepted, that `agentAssignmentRecord.ts` exists, and that
   `agent-project-lazy` is registered in `scripts/check-bundle-budget.ts`. Each absence is an
   escalation, not a workaround (§8).
3. **Do NOT edit `PLAN.md`** — the orchestrator writes every entry. Hand back the paragraph you would
   have written, in the `## Agent-experience AX17 — <title> (2026-08-27) <emoji>` form.
4. **Do not touch any file outside §4.** **`AgentRunWorkspace.tsx`, the three region files and
   `AgentRunWorkspace.regions.test.ts` belong to AX19 this round** — north star §5 marks AX19
   `[workspace lane]`, not you. Where this lane wants a workspace edit it specifies a handoff (§3.7)
   and does not perform it.
5. **Quote no region marker string anywhere, comments included.**
   `AgentRunWorkspace.regions.test.ts:41-68` pins `REGION_MEMBERSHIP` as an **exact** owner list over
   nineteen literal markers (`'<GoalComposer'`, `'<AgentConversationThread'`,
   `'data-agent-run-primary-action'`, …); its universe is `AgentRunWorkspace.tsx` plus every non-test
   `.tsx` under `src/ui/automation/runWorkspace/` (`:17-31`, `:41`). Create no file there.
6. **No new provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`); 18 in use; headroom 2; Frontier M6 owns the raise. This lane needs
   none **by construction** — the traversal is harness-side and the model never learns a second
   document exists. If you conclude otherwise, **stop and escalate**.
7. **Spec-then-falsify.** Every `file:line` below was read against `main` @ `102fb644` on 2026-08-27
   and is still a hypothesis. When one dies, record it *in this file* as
   `> **DEVIATION (implementation, 2026-08-27): …**` with the true `file:line` and what you built.
   Do not silently build the specced design anyway; do not silently substitute your own.
8. **Never weaken a fail-closed test to make it pass**, and never soften the document fence (§3.2).
9. **Never delete an `eslint-disable` comment.**

---

## 1. Evidence

### 1A — The authority boundary, quoted

`agentAuthorityProfile.ts:5,7`, the two profiles that matter (frozen into `AGENT_AUTHORITY_PROFILES`
at `:45`/`:47` via `freezeDto`, `:44-48`):

```ts
| Readonly<{ …; id: 'interactive-s'; surface: 'agent-run'; maxTurns: 20; maxMutations: 4; maxVisualObservations: 12; proofRule: 'each-mutation' }>
| Readonly<{ …; id: 'project-l'; surface: 'project-batch'; maxTargets: 1000; maxMutationsPerTarget: 16; maxMilestoneTargets: 25; proofRule: 'canary-target-milestones' }>;
```

**`proofRule` has exactly one runtime consumer in the tree.** `grep -rn "proofRule" src` returns the
declarations, one test assertion (`agentExecutionPolicy.test.ts:42`), and `agentExecutionPolicy.ts`:

```ts
/** V1 remains permanently bound to Interactive S and its existing review gate. */   // :53
export const AGENT_RUN_EXECUTION_PROFILE_V1 = AGENT_AUTHORITY_PROFILES['interactive-s'];   // :54
export function agentProfileRequiresReviewAfterEveryMutationV1(profile: AgentAuthorityProfileId): boolean {
  return profile === 'interactive-s' && AGENT_AUTHORITY_PROFILES[profile].proofRule === 'each-mutation';   // :57
}
```

**This is the most important line in the lane.** `canary-target-milestones` is enforced by no policy
branch; it is the *written name* of the regime the `project-batch` pipeline implements (canary →
sealed submission → coordinator → item ledger). A fan-out whose every segment runs under
`interactive-s` is governed by `each-mutation`, unchanged, and never enters `project-batch`. §2 is
therefore about a written position, not a policy code.

### 1B — Selecting Project L does not start anything; it opens Jobs

`AgentRunSettingsDisclosure.tsx:172` is the boundary copy —
`'Durable Batch Treatment · route to Jobs · no interactive mutation'` — the third entry of the
Automation Authority tile list at `:155-175`. `AgentRunWorkspace.tsx:6174-6199`
(`selectAuthorityProfile`) reaches Project L twice, at `:6176` and `:6197`, and both call
`openProjectLJobs()` (`:6165-6173`), whose whole body is one dispatch:

```ts
window.dispatchEvent(new CustomEvent('gimpshop:open-automation-jobs', { detail: { opener: 'project-l', token } }));
```

No run, no plan, no target list; the token round-trips through `gimpshop:automation-jobs-closed` for
focus restoration only (`:1936-1962`).

### 1C — The batch substrate: reused in shape, unusable in place

- **Item ledger.** `project/jobs/types.ts:228-247`: `AutomationJobItemStatus =
  'pending' | 'running' | 'succeeded' | 'skipped' | 'uncertain'`, with `ordinal`, `attachmentId`,
  `documentRefId`, `startedAt`, `endedAt`, `exportCount`, `skipReason`; decoded per status at
  `:843-848` (a `pending` row has null timestamps and zero exports; `skipped` must carry a reason).
- **Resume invariants.** `coordinator.ts:137-249`, `batchLedgerProblem`, header `:137-141`: *"The V3
  item ledger is the resume authority. A malformed or stale ledger must never be mistaken for an
  empty/successful batch."* Clauses: ordinal *i* matches plan attachment *i* (`:167-176`); at most one
  `running` (`:186-188`); at most one `uncertain` (`:189-192`); totals reconcile (`:194-201`); the
  terminal prefix is **contiguous** and the only non-`pending` non-terminal row sits at `completed`
  (`:223-235`). §3.3 reproduces all of it.
- **Project currency.** `projectBatchPlan.ts:430-438` — project exists,
  `project.updatedAt === plan.projectUpdatedAt`, `documentRefIds` an order-preserving subset of the
  current ordered ids.
- **Per-target execution.** `projectBatchExecutor.ts:109-125` and `:51-106` both run inside a
  transient isolated lease (`withTransientImageDocument(…, { isolateDocument: true })`, `:77`, `:104`)
  — never the operator's real editor; `:127-130`: *"neither handles nor pixels enter jobs"*. Note the
  durable-write-before-side-effect ordering at `:82`.
- **Materialization** is `materializeProjectDocuments` at `src/lib/automation/recipe/runtime.ts:757`
  (**not** under `project/jobs/`): handle refs re-open via `getFile()` after a permission re-grant,
  byte-checked against a content witness when `requireHandleWitness` is set (`:775-791`); snapshot
  refs rebuild through `projectDocumentToFile` (`src/lib/library/projectDocuments.ts:804`); failures
  collect into `errors` rather than aborting (`:753-756`).

**Why the ledger cannot be a Jobs record.** `decodeAutomationJobPlan` (`types.ts:697-705`) whitelists
three kinds and, for `interactive-agent-run-v1`, compares the plan to
`createInteractiveAgentRunJobPlan()` by canonical JSON — no field to add. A `generic-v1` plan needs a
`recipeSnapshot` passing `projectBatchActionPolicyErrors` (`:707-710`), which a human-reviewed
interactive chain has not got. `decodeAutomationJobRecord:897-903` pins interactive records to
`status ∈ {paused, interrupted}`, zero attempts, zero artifacts, `control.kind === 'none'`,
`fencingEpoch === 0`, no `batchSummary`, one step. A fourth kind means teaching the coordinator not
to claim it, at `AUTOMATION_JOBS_DB_VERSION = 4` shared with the batch runner. **The owner's phrase
"in the Jobs ledger" is met by ledger *shape and invariants* in this lane's own store (§3.3, §5.2),
not by rows in `gimpshop-automation-jobs`.**

### 1D — The document fence, which this lane depends on and must not weaken

`AgentRunWorkspace.tsx:1874-1876` states the contract — *"Document identity is an authority boundary.
A same-id/revision object replacement must remove old pixels and consent before another turn could
observe them"* — and `:1887-1893` is the fence:

```ts
if (runDocumentRef.current !== null && runDocumentRef.current !== currentDocument) {
  clearRunForDocumentChange();
  return;
}
```

`clearRunForDocumentChange` (`:1808-1867`) bumps the provider execution generation, aborts the
controller, resolves any pending proposal review as `'stop'`, nulls `runIdRef`/`runGoalRef`/
`runDocumentRef`/`runBindingsRef`, clears the accepted-mutation ledger, resets repair state,
invalidates preview authority, calls `commitDeferredResults([])`, and lands on
`statusCode: 'document-changed-during-action'`. **A fan-out that switched documents mid-segment would
be destroying its own run.** §3.2 makes that structurally impossible rather than merely discouraged.

### 1E — The draft-only seam, the run guard, and the tab ceiling

- `src/lib/agentWorkspaceGoalDraft.ts:12-18`: *"Publishing a draft starts nothing. No run begins, no
  plan is prepared, no consent is granted, and no authority of any kind is transferred."*
  `publishAgentWorkspaceGoalDraft` `:84`, cap `2_000` `:35`. Its `:20-25` header forbids importing
  `src/lib/automation/agent/**` or `src/ui/automation/**` — **AX5 owns this file**; call the export.
- The worked precedent for a non-workspace surface starting a segment,
  `creativeStudioAgentRunHandoff.ts:195-203`: `defaultLocked()` (`:84-88`, i.e.
  `useAgentWorkspaceStore…liveRunGuard || goalDraft.pending !== null || composerOccupied`) → refuse
  `'resume-required'`; else `publishAgentWorkspaceGoalDraft(text)` then `openAgentWorkspace()`
  (`agentWorkspaceLayout.ts:208-210`). Its `:211-217` comment: *"It **drafts and starts nothing**."*
  The foreground-bridge shape to copy is `src/app/interactiveAgentRunRecoveryBridge.ts` (55 lines):
  module-level `queued`/`listener`, `enqueue…` `:29`, `subscribe…` `:40`, one-shot drain `:42-44`,
  `clear…ForTests` `:51`.
- **Opening a document is a real tab.** `ProjectDetail.tsx:491-527` is the reference path: refuse when
  `!actions.canAddDocumentTab` (`:495`); then `openLibrarySnapshotInTab(ref.source.tileDocumentId,
  ref.title)` (`:502`) for snapshot refs or `openFileByMode(file, 'open')` (`:517`) for handle refs;
  then `void touchProjectOpened(project.id, ref.id)` (`:518`). `MAX_DOCUMENT_TABS = 24`
  (`documentTabs.ts:22`), `canAddDocumentTab(tabs) => tabs.length < MAX_DOCUMENT_TABS` (`:177-179`).
  `closeDocumentTab` exists (`CanvasActionsContext.tsx:172`) and this lane never calls it (§3.5).
- **Verified, and it falsifies the obvious worry:** `touchProjectOpened`
  (`src/state/libraryStore.ts:535-557`) bumps `lastOpenedAt`/`openCount` on the project and the ref
  but **not `updatedAt`** — `:550-551` says so ("no re-sort: updatedAt is unchanged"). So an
  `assertProjectBatchProjectCurrent`-style pin survives the fan-out's own document opens, and only a
  genuine project edit breaks it. That is the behaviour we want.

### 1F — Where a new surface fits without paying the precache cliff

- `src/app/AutomationWorkspaceHost.tsx:83-88` already `lazy()`-mounts two surfaces and already parses
  a window open-request (`automationJobsOpenRequest`, `:99-111`). Its comment at `:126-130` is the
  property a fan-out needs: *"It deliberately lives above CanvasView: the batch runner opens
  disposable document tabs and must never unmount the planning dialog or lose its project-route
  return target."*
- `scripts/check-docs.ts:13-14,31-37`: a directory needs an `AGENTS.md` entry when its depth below
  `src/` is ≤ 2 **or** its parent is `src/lib/automation`. So `src/ui/automation/projectFanOut/`
  (depth 3) needs none, and a new directory under `src/lib/automation/` **would** — and `AGENTS.md`
  is AX4's file. Every library module here goes in the existing `agent/` directory.
- Budgets, `check-bundle-budget.ts:186-197`: boot 522, precached 1118, Agent on-demand 300, non-Agent
  220 kB. Measured (`PLAN.md:10060-10063`): Agent **280.40/300 (19.6 kB)**, install-precache
  **1117.30/1118 (0.34 kB)**, boot **521.09/522**. AX3 reserved `agent-project-lazy/` for this family.
  `AutomationWorkspaceHost.tsx` and `src/ui/hub/**` are install-precache-charged; a `lazy()` panel is
  not. `localPrivacy.ts:19-27` is `PRIVATE_DATABASES` (seven entries, "None of them has another
  cleanup path"), pinned as an exact ordered list by `localPrivacy.test.ts:90-98`.

### 1G — Shipped; do not rebuild (north star §2)

Commit-time self-grading and repair offer (`AgentRunWorkspace.tsx:4749-4779`, `:5145-5161`);
safe-boundary checkpoints (`:7111-7131`); allowlist-as-milestone trust (`agentTrustPolicy.ts:200-205`);
zone/WB/ΔE assertions (`agentOutcomeAssertion.ts:94-100`, histogram/chroma deliberately excluded at
`:90-93`); the `channel-means` rect probe (`agentToolSurface.ts:102-105`); procedure import/export
(`ProcedureSkillLibraryPanel.tsx:127-131`); auto-revert-and-retry in the milestone posture
(`:4850-4977`, refusal in the default posture argued at `:5135-5144`). **A fan-out segment is an
ordinary segment, so the fan-out inherits every one of these and re-implements none.** Say so.

---

## 2. Authority

**This lane mints no ADR. It implements against ADR 0060, drafted by AX4 in Round 0.**

North star `:154` assigns **0060** to AX4/AX17: *"Per-document review: harness-driven fan-out with
per-target human review, superseding `canary-target-milestones` by name for the interactive
surface."* The schedule at `:146` binds: **`0047-0053` are reserved for Frontier M2-M7 and must not
be taken**; `0054` is released; `0055` is conditionally IMP61D's; `0056`/`0057` are Accepted and are
the highest in the tree (`ls docs/adr/` runs `0046` → `0056`, `0057`). **Invent no ADR number.**
Confirm `docs/adr/0060-*.md` exists and is Accepted before writing code; if not, **stop and
escalate** — do not draft it and do not edit it (it is not in §4).

**What is superseded, precisely.** Not a policy branch: §1A shows `proofRule` has one consumer that
only asks whether the profile is `interactive-s`. What is superseded is a **written position** — that
project-scoped delegation is reachable only through `surface: 'project-batch'` under `project-l`, as
a pre-frozen `AdaptiveGoalEnvelopeV1` whose per-target proof is a canary plus milestone sampling
(`maxMilestoneTargets: 25`, `agentAuthorityProfile.ts:7`), with no provider turn per target.

**ADR 0060 must decide, in this order:**

1. **Surface scope.** The supersession applies to **`surface: 'agent-run'` / `interactive-s` only**.
   `project-l`, `project-batch`, `AdaptiveGoalEnvelopeV1`, `projectBatchExecutor.ts` and the Jobs
   coordinator are untouched; a fan-out never runs under `project-l` and widens no envelope
   vocabulary.
2. **Which clause moves.** The **canary clause is retained and strengthened**: ordinal 0 is a
   mandatory canary whose result a human must explicitly accept before a second document opens. The
   **milestone clause** (sampled review every ≤ 25 targets) is **replaced, for this surface only, by
   per-target review** — every target is reviewed, so sampling has nothing to sample. On the target
   axis this is strictly *tighter* than `project-l` permits.
3. **What the human reviews per document.** (a) The canary outcome, as an explicit Accept/Reject that
   is never defaulted and never inferred from a Keep. (b) Inside every segment, the ordinary
   unchanged `each-mutation` review and Keep/Undo — no batching, deferral, or carry-over of any
   approval across a document boundary. (c) One explicit per-target decision — **Reviewed → continue**
   / **Skip** / **Stop** — recorded in the ledger before the next document opens.
4. **No authority persists.** The record carries `authority: 'none'` as an enforced literal (the
   `interactiveRunCheckpoint.ts:87-92` / `:465` posture) and stores no consent, allowlist grant,
   approved plan, proposal, preview authority, or digest reusable as proof. **Every segment
   re-prepares and re-consents from zero** (ADR 0058 clause 2, restated).
5. **What is newly true, and must be disclosed.** The brief reaches a provider **once per document**.
   N documents is N segments: N× spend, N× wall clock, tab open throughout. The UI must say it (§3.6).
6. **The document fence stands.** `AgentRunWorkspace.tsx:1874-1893` and `clearRunForDocumentChange`
   (`:1808-1867`) are not weakened, suppressed or special-cased for a fan-out; the conductor changes
   the active document only between segments.
7. **A bound, and that `maxTargets: 1000` is not inherited.** That ceiling belongs to a pipeline with
   no provider turn per target. The interactive fan-out takes its own, much smaller bound (§3.1
   suggests 24, the document-tab ceiling), named in the ADR.

If the landed 0060 contradicts any of the seven, **the ADR wins**: record the divergence and build
what it says. **No ADR 0025 amendment** is needed or permitted — a fan-out shows counts of documents
and segments, never a token or money figure; `agentRunBurndown.test.ts:508,516` and
`AgentRunCompareDialog.test.tsx:349` stand. AX8 owns ADR 0059.

> **DEVIATION (implementation, 2026-08-28): ADR 0060 requires an out-of-scope fourth authority
> profile, so implementation stopped before product edits.** The Accepted ADR requires a fourth
> canonical wire profile in the closed union and frozen record
> (`docs/adr/0060-per-document-interactive-review.md:53-61`), pins its ceilings at
> `maxTargets: 24` / `maxMutationsPerTarget: 4` (`:73-82`), and requires an exact profile test
> (`:136-153`). The live `src/lib/automation/agent/agentAuthorityProfile.ts:3-7,44-53` still has
> only three profiles. That source and its test are absent from §4, whose catch-all says to stop
> when another file must change. A profile-less fan-out could look functional because the sole
> policy consumer remains bound to `interactive-s` (`agentExecutionPolicy.ts:54-58`), but it would
> ship the authority-changing behaviour while the canonical wire grammar still refused its
> Accepted profile. No deviation record can grant the missing file ownership. Resume requires an
> authority-owner prerequisite commit or a new binding amendment that adds the profile source and
> its exact-literal test to this lane.

> **DEVIATION (implementation, 2026-08-28): the proposed product entry is unreachable on a clean
> profile.** Repository search finds no production creator of a project-scoped Assignment; the only
> call to `createAgentAssignmentV1` is the workspace Park path and writes
> `scope: { kind: 'active-document' }` (`AgentRunWorkspace.tsx:7087-7111`).
> `AssignmentsStrip.tsx:46-49` also says it ships unmounted, and `rg -n "AssignmentsStrip" src
> --glob '!**/*.test.*'` finds no importer. Editing its project-only control cannot create a Hub
> gesture, while the natural mount in `ProjectHub.tsx` is outside §4. An event with no product
> dispatcher is not an entry gesture, and DevTools seeding would not satisfy the live exercise.
> No inaccessible substrate was built. Resume requires ownership for a reachable project-Assignment
> creator and a real lazy Hub mount, or a binding decision that explicitly accepts a lib-only lane.

> **DEVIATION (implementation, 2026-08-28): §3.2's byte-identical brief premise is false through
> the real draft mailbox.** `safeAgentRunGoalTextV1` returns valid NFKC text without trimming
> (`agentRunProtocol.ts:319-328`), and the Assignment parser retains it unchanged
> (`agentAssignmentRecord.ts:203-215`). The real mailbox then applies `.trim().slice(...)` and drops
> an empty result (`agentWorkspaceGoalDraft.ts:54-67`). Thus `“ Retouch the portrait ”` persists but
> reaches the composer without its edge spaces, while a whitespace-only accepted brief publishes
> nothing. A spy around an injected `publishDraft` would prove only the conductor argument, not the
> composer result. No substitute was implemented before the authority stop. Resume must reject
> Assignments whose brief is unstable under the real mailbox transform and test publish-plus-consume
> through the real mailbox, or gain ownership to change that mailbox.

> **DEVIATION (implementation, 2026-08-28): the durable-write-before-side-effect design lacks a
> reload quarantine for `open` / `running`.** §3.5 persists `open` before document opening, but its
> refusal list blocks only `uncertain`. After a crash or reload the foreground binding is gone while
> the durable live row remains, so a later advance can repeat the document open and publish the goal
> against an indeterminate active document. This contradicts the ledger's resume-safety purpose.
> No unsafe transition was built. Resume must make persisted `open`, `running`, and `uncertain`
> fail closed until an explicit operator resolution (or reconcile them to uncertainty before any
> side effect), with a fresh-conductor crash-point test that proves neither open nor draft runs.

> **DEVIATION (implementation, 2026-08-28): the snapshot reference path has a truthful result that
> §3.5 omitted.** `openLibrarySnapshotInTab` returns the closed success/failure union at
> `CanvasActionsContext.tsx:115-118`, and the real Project Detail path checks `opened.opened` before
> proceeding (`ProjectDetail.tsx:501-510`). Treating a fulfilled promise as success would publish the
> brief on the previous document after a refused snapshot open. No conductor was built. Resume must
> treat `{ opened: false }` as target-unavailable, leave no fan-out binding, and call neither draft
> publication nor workspace opening; it must also decide explicitly whether fan-out opens invoke
> the best-effort `touchProjectOpened` call at `ProjectDetail.tsx:519`.

> **DEVIATION (implementation, 2026-08-28): the durable-metadata helper requirement conflicts with
> the boundary test.** §3.1 requires `assertDurableAutomationMetadataSafe` on write and read, while
> §3.8 forbids every fan-out module from importing `project/jobs/*`. The helper is exported only by
> `src/lib/automation/project/jobs/types.ts:440`; repository search finds no core re-export. No
> second security grammar or forbidden import was introduced. Resume requires a binding choice:
> move/re-export the shared helper from an owned core boundary, or amend the fan-out scanner and
> justify the jobs import.

> **DEVIATION (implementation, 2026-08-28): the suggested record cannot supply its own store key or
> AX18 projection id.** `AgentProjectFanOutRecordV1` in §3.3 has no `id`, yet §3.4 specifies
> `keyPath: 'id'` and a minted `fanout-<uuid>`, while `projectFanOutPendingDecisions(record)` must
> return `fanOutId` from only that record. No record shape was built. Resume must add the bounded id
> to the exact-key, digest-sealed record or change the projection/store signatures coherently, then
> mutation-test the exact-key parser.

> **DEVIATION (implementation, 2026-08-28, bundle preflight): the sibling's ~+0.11 kB pin cost did
> not reproduce at the current fixed HEAD.** At `c878e98e`, the clean build gate was entry 298.10,
> boot 521.14, install-precache 1117.80, Agent 305.22/355, and non-Agent 214.69 kB. One temporary
> exact `agent-project` pin for the dependency-light, already-reachable
> `src/lib/automation/agent/agentSegmentTrain.ts` produced 298.13 / 521.17 / 1117.86 / 305.41 /
> 214.70 kB: **+0.06 kB install-precache**, below the amendment's ~0.10 kB stop threshold. The pin
> was removed and `vite.config.ts` restored byte-identically (SHA-256
> `f1154273c1b67b4b4796294d3be7da144796f66723df7021b4126820b7f495bc`). This calibration clears
> the root-overhead preflight only; it is not a measurement of unbuilt AX17 modules.

> **DEVIATION (implementation, 2026-08-28): Round-4 and verification anchors drifted.** AX19 has
> already landed: the run-start consume site is now `AgentRunWorkspace.tsx:3193-3208`, the terminal
> history effect is `:7163-7260`, `store.append(entry)` is `:7226`, and AX6's existing outcome write
> is `:7231-7248`. A future integration therefore needs a newly assigned workspace owner; it is no
> longer a prospective AX19 handoff at the old anchors. The orchestrator-supplied baseline is 935
> files / 12,049 tests, not §6's 871 / ~11,158; the Agent fence is 355 kB at
> `scripts/check-bundle-budget.ts:188-197`, not 300; and the current region correction is eighteen
> markers across five files, not §1's nineteen / three. No stale anchor was used for a product edit.

> **DEVIATION (implementation, 2026-08-28): local `main` advanced concurrently after the fixed-head
> preflight.** This worktree and local `main` both began at `c878e98e` with 0/0 divergence. After the
> baseline gates and AX17 blocker commit, another worktree moved `main` to `7fabbbc5` by merging AX23;
> AX17 then showed 10 commits behind / 1 ahead. Every bundle pair and gate result in this record was
> produced against the fixed `c878e98e` product tree. The workspace, region files, and provider-tool
> declarations are byte-identical to that captured branch point, not to the later moving `main` ref.
> Resume must rebase onto the then-current `main`, recheck the fourth-profile prerequisite and file
> ownership, and rerun the full battery before making product claims.

> **DEVIATION (implementation, 2026-08-28): non-modal coexistence is desktop-only.** Agent Run uses
> the column/sheet split at `AppShell.tsx:427-443` with a 899 px breakpoint
> (`agentWorkspaceLayout.ts:39`); while the narrow sheet is active, sibling isolation at
> `AppShell.tsx:178-193,613-619` makes the external automation host at `:836` inert. A host-mounted
> panel could remain alive for sequential focus restoration, but it cannot remain keyboard- or
> pointer-reachable beside Agent Run on narrow screens without an out-of-scope AppShell change. No
> panel was built and no narrow-coexistence claim is made.

> **DEVIATION (implementation resumed, 2026-08-28): the ADR 0060 authority prerequisite is now
> satisfied; the earlier stop remains historical evidence, not a current blocker.** Current main
> contains the additive `project-review-l` profile exactly as ADR 0060 Decision 1 requires
> (`src/lib/automation/agent/agentAuthorityProfile.ts:3-11,48-58`), keeps `project-l`
> byte-identical, and pins both facts in the exact-value test
> (`agentAuthorityProfile.test.ts:24-37`). ADR 0060's Status is now Confirmed
> (`docs/adr/0060-per-document-interactive-review.md:13-21`). AX17 can therefore implement the
> zero-authority traversal substrate without editing the authority owner’s files.

> **DEVIATION (binding owner direction, 2026-08-28): §3.6's live host and entry gesture are
> explicitly deferred; AX17 ships isolated, dormant modules only.** The owner accepted the same
> source-only posture used by AX21's Library restore point, AX25's repair Half B, and AX26's plan
> board: build and fully test the plan, ledger, store, conductor, and panel, but do not mount the
> panel, dispatch an open event, edit `AssignmentsStrip`, or create a reachable project-Assignment
> path. The earlier reachability finding remains true (`AssignmentsStrip.tsx:46-49` still documents
> that it is unmounted), but it no longer blocks this bounded substrate lane. Consequently the old
> live-browser exercise and emitted-`agent-project-lazy/` acceptance checks are inapplicable here:
> with no production importer, Rollup should emit no AX17 feature bytes and no dead source pin is
> added merely to manufacture a chunk. A future lane or the orchestrator owns the entry/mount and
> must re-measure the deferred bytes when it makes the graph reachable.

> **DEVIATION (implementation design, 2026-08-28): the exact plan and ledger shapes close three
> identity/currentness holes in §3.1–§3.4.** The plan additionally pins
> `profileId: 'project-review-l'` and the source Assignment's `recordDigest`, so later targets cannot
> silently receive a changed brief or scope under the same fan-out plan; neither digest is proof or
> consent, and `authority: 'none'` remains enforced. The ledger adds the missing bounded
> `id: fanout-<uuid>` required by the IndexedDB key path and returns that id from the AX18
> projection. Production modules do not import the authority-profile table; a test cross-locks the
> plan literal to the canonical profile instead.

> **DEVIATION (implementation design, 2026-08-28): a witnessed segment outcome and the human’s
> per-target review are separate ledger states.** The §3.3 sketch gave `open`/`running` a null
> `endedAt`, yet §3.7's outcome writer receives `endedAt`, while terminal `kept`/`undone` would
> incorrectly let automatic bookkeeping replace ADR 0060's explicit Reviewed gesture. The landed
> grammar therefore uses an `awaiting-review` row after a witnessed outcome and a distinct
> `reviewed` terminal state. Accepting/rejecting the canary is invalid before that first result is
> reviewable, and recording an outcome alone never advances the terminal prefix. Persisted
> `reserved`, `open`, `running`, and `uncertain` rows remain reload-quarantined; no fresh conductor repeats their
> side effects.

> **DEVIATION (implementation design, 2026-08-28): the durable Jobs helper remains behind the
> boundary §3.8 forbids.** `assertDurableAutomationMetadataSafe` is still exported only from
> `src/lib/automation/project/jobs/types.ts:440`, so importing it would make the named boundary
> mutation permanently green for the wrong reason. AX17 instead persists an exact-key primitive
> grammar, validates its sole free-text field (an operator skip reason) with the shared core
> `inspectPortableStringSafety`, and canonicalizes/digest-seals the whole record under the byte
> budget. No raw exception, provider output, file name, credential, pixel, handle, or opaque payload
> is persisted, and no second generic security scanner is introduced.

> **DEVIATION (implementation hardening, 2026-08-28): durable reservation and confirmed document
> open are separate V1 states.** §3.5 called the write-ahead row `open` and set `openedAt` before the
> opener ran, which made a refused snapshot or lost acknowledgement look like proof that the photo
> opened. The isolated ledger now records `pending -> reserved -> open`: `reserved` keeps
> `openedAt: null`, and only a result-bearing open port that names the exact expected
> `documentRefId` may set it. A refused or unmaterializable target is skipped with `openedAt: null`;
> a thrown, mismatched, or unpersistable acknowledgement narrows to `uncertain` and publishes no
> draft. Confirmed-open persistence is itself an awaited boundary, so the conductor then re-reads
> Assignment and project currency plus a live active-document witness immediately before drafting.
> The existing Canvas file opener still returns `Promise<void>`, so the future mounting lane
> must supply a truthful result-bearing adapter; AX17 does not claim that live adapter or edit the
> Canvas seam while the substrate is dormant.

> **DEVIATION (implementation hardening, 2026-08-28): reload quarantine is an explicit cold-start
> seam, not an ordinary load side effect.** The conductor exports a no-authority helper that
> compare-and-swap narrows `reserved`, `open`, or `running` to `uncertain` without opening a
> document, publishing a draft, focusing a workspace, or starting a run. It is deliberately not
> called by the unmounted panel or normal store reads: a React remount or second tab is not proof
> that the original foreground owner died. A future host must invoke it once at page-lifetime
> initialization before rendering recovery controls. Until then the source remains dormant, and no
> cross-tab liveness or Web Lock claim is made.

> **DEVIATION (implementation hardening, 2026-08-28): the plan and ledger use separate measured
> serialization ceilings.** The suggested 16 KiB plan ceiling remains unchanged, while the ledger
> record ceiling is 32 KiB with a 16,384-code-unit sub-budget. The old shared 16 KiB / 8,192-unit
> limits admitted a 24-target plan but could strand a valid traversal while recording only its
> eighth maximum-length outcome. Adversarial tests now complete all 24 reviewed targets at the
> accepted id/run/status bounds and, separately, one reviewed canary plus 23 witnessed targets that
> retain maximum-length run/status evidence and maximum-length safe multibyte skip reasons, then
> serialize and parse the final record under the new ceiling. Records
> remain bounded and are rejected rather than truncated.

> **DEVIATION (implementation hardening, 2026-08-28): document opening is a two-phase prepare and
> synchronous commit contract.** A one-phase awaited opener left a race after the final foreground
> fence: a run, pending draft, or occupied composer could appear while snapshot bytes and resources
> loaded, immediately before the opener changed the active document. The dormant conductor now
> requires an asynchronous scratch-only preparation that cannot add a tab or change the active
> document, re-reads the Assignment, project, exact source, tab capacity, and all three foreground
> locks after preparation, and then invokes a synchronous exact-target commit itself. Every
> abandoned preparation has a best-effort discard path; a thrown or mismatched commit is uncertain
> and publishes nothing. The current Canvas open functions do not expose this split, so a future
> mounting lane must build a truthful scratch-state adapter instead of relabelling the existing
> mutating async opener. Deferred-preparation tests prove a late lock or source change prevents the
> commit entirely.

> **DEVIATION (implementation hardening, 2026-08-28): Skip preserves a prior run witness.** The
> original skipped-row sketch erased `runKey` and `terminalStatus` even when the operator chose Skip
> only after a run had reached `awaiting-review`, contradicting the panel's requirement to retain a
> witnessed terminal result. An `awaiting-review -> skipped` transition now preserves that closed
> run evidence and advances `endedAt` monotonically to the decision time. Pre-run and uncertain
> skips still keep both witness fields null, so the ledger never invents a result.

> **DEVIATION (implementation hardening, 2026-08-28): CAS validation is an operation boundary, not
> merely a status-order check.** Because the record digest is reproducible integrity metadata, a
> caller could otherwise re-seal a grammar-valid update that rewrote an existing run witness,
> invented `openedAt` while skipping an unopened row, skipped several targets at once, or combined
> one review with the next reservation. The transition validator now admits at most one changed
> item per compare-and-swap, permits `openedAt` to appear only on `reserved -> open`, preserves an
> existing run key and terminal status byte-for-byte, and keeps `endedAt` monotone (only
> `awaiting-review -> skipped` may advance an existing value). Re-sealed hostile fixtures prove all
> four previously valid record shapes are rejected before the store writes them.

> **DEVIATION (implementation hardening, 2026-08-28): Stop is a terminal evidence boundary and the
> canary decision is atomic with its terminal row.** The generic status order originally allowed a
> stopped `open` or `running` row to accept a late outcome, and allowed cold-start reconciliation to
> rewrite a closed receipt. It also allowed ordinal zero to enter `reviewed` or `skipped` without
> changing the separate canary decision, producing a digest-valid but permanently stranded record.
> Item builders now require an active lifecycle, CAS rejects every update whose prior record is
> closed, `awaiting-review -> reviewed` at ordinal zero must atomically set `accepted`, and any
> ordinal-zero skip must atomically set `rejected` plus `closed`. Builder and digest-resealed tests
> cover late outcomes, late quarantine, stranded review, and stranded skip.

---

## 3. The decision

Everything is *suggested* except where it restates §2 or a hard constraint. Deviate with
justification, recorded as a blockquote in this file.

### 3.1 The plan — `agentProjectFanOutPlan.ts`

New `src/lib/automation/agent/agentProjectFanOutPlan.ts`: closed, versioned, bounded, digest-sealed,
parsed with `readExactDataRecord` over a frozen required-key list as
`interactiveRunCheckpoint.ts:163-183` does.

```ts
export const AGENT_PROJECT_FANOUT_VERSION = 'agent-project-fanout-v1' as const;
export const MAX_AGENT_PROJECT_FANOUT_TARGETS = 24;   // == MAX_DOCUMENT_TABS (documentTabs.ts:22)
export const MAX_AGENT_PROJECT_FANOUT_RECORD_BYTES = 16 * 1_024;

export interface AgentProjectFanOutPlanV1 {
  readonly version: typeof AGENT_PROJECT_FANOUT_VERSION;
  readonly assignmentId: string;              // AX6's `assignment-<uuid>`; the brief lives THERE
  readonly projectId: string;
  readonly projectUpdatedAt: number;
  readonly documentRefIds: readonly string[]; // exact project order; [0] is the canary
  readonly createdAt: number;
  /** A parsed fan-out is a traversal record and can never grant execution. */
  readonly authority: 'none';
  readonly planDigest: string;
}
```

- **The brief is not stored here.** `assignmentId` points at AX6's `AgentAssignmentRecordV1`, whose
  `brief` is already local-only operator text validated by `safeAgentRunGoalTextV1` and whose `scope`
  union already includes `{ kind: 'project'; projectId }`. **Consume that container; do not invent a
  second one and do not duplicate the text.** A fan-out whose Assignment is missing, `closed`, or not
  project-scoped fails to build.
- `documentRefIds` are taken in exact current project order and must be an order-preserving subset of
  `project.documents.map(d => d.id)` (`projectBatchPlan.ts:433`).
- `planDigest = digestCanonicalJson(body, BUDGET, { domain: 'gimpshop/agent-project-fanout/v1' })`,
  recomputed and compared on parse (`interactiveRunCheckpoint.ts:492-494`, `:581`). The record passes
  `assertDurableAutomationMetadataSafe` on write and on read and canonicalizes under the byte budget;
  oversized is **rejected, never truncated**.
- **24 is *suggested* and argued:** it is `MAX_DOCUMENT_TABS`, so a full fan-out cannot by itself
  demand more tabs than the app holds, and it keeps §3.6's cost disclosure at a number an operator
  can reason about. If ADR 0060 names a different bound, take the ADR's.

### 3.2 The traversal invariant: one document at a time, never during a segment

1. The conductor changes the active document **only** when no segment is live. Before every open it
   re-checks `defaultLocked()`'s three conditions verbatim
   (`creativeStudioAgentRunHandoff.ts:84-88`) — `liveRunGuard`, a non-null goal-draft `pending`,
   `composerOccupied` — and refuses `'resume-required'` exactly as that handoff does at `:195`.
2. Its **only two agent-side effects** are the two the draft-only contract permits:
   `publishAgentWorkspaceGoalDraft(brief)` and `openAgentWorkspace()`. It starts no run, prepares no
   plan, grants no consent and touches no policy module; §3.8 enforces this by source scan.
3. The brief published for document N is the Assignment's `brief` **byte-identically** — no
   per-document preamble, no "(3 of 12)" suffix, no rewriting. `GoalComposer.tsx:52-53` states the
   composer "never rewrites or truncates what the user typed", and goal-text transformation is ADR
   0064 / AX10's. M9 pins this.
4. Consequently `runDocumentRef` is bound after the document is already active and
   `documentIdentityRef` has settled, so the fence at `:1887-1893` has nothing to fire on. **The
   fan-out relies on the fence rather than working around it.**

### 3.3 The ledger — `agentProjectFanOutLedger.ts`

New pure module, no IO.

```ts
export type AgentProjectFanOutItemStatus =
  | 'pending' | 'open' | 'running' | 'kept' | 'undone' | 'skipped' | 'uncertain';

export interface AgentProjectFanOutItemV1 {
  readonly ordinal: number;                // documentRefId must equal plan.documentRefIds[ordinal]
  readonly documentRefId: string;
  readonly status: AgentProjectFanOutItemStatus;
  readonly openedAt: number | null;
  readonly endedAt: number | null;
  readonly runKey: string | null;          // witnessed only via §3.7
  readonly terminalStatus: string | null;  // the segment's own status code, when witnessed
  readonly skipReason: string | null;
}

export interface AgentProjectFanOutRecordV1 {
  readonly version: typeof AGENT_PROJECT_FANOUT_VERSION;
  readonly plan: AgentProjectFanOutPlanV1;
  readonly canaryDecision: 'pending' | 'accepted' | 'rejected';
  readonly lifecycle: 'active' | 'parked' | 'closed';
  readonly items: readonly AgentProjectFanOutItemV1[];
  readonly updatedAt: number;
  readonly authority: 'none';
  readonly recordDigest: string;
}
```

`fanOutLedgerProblem(record): string | null` reproduces `coordinator.ts:137-249` clause for clause,
returning a specific message per violation (never a boolean):

1. `items.length === plan.documentRefIds.length`, and for every `i`,
   `items[i].ordinal === i && items[i].documentRefId === plan.documentRefIds[i]` (`:167-176`).
2. Terminal = `kept | undone | skipped`; `completed` = the terminal count. Every ordinal `< completed`
   is terminal; ordinal `=== completed` may be `open`, `running` or `uncertain`; every ordinal
   `> completed` is `pending` (`:223-235`).
3. At most one row is `open` or `running`, and it sits at `completed` (`:186-188`).
4. At most one row is `uncertain`, it sits at `completed`, and **it blocks advance** — the
   `resumeSafety: 'uncertain'` posture at `:219-225`. Clearing it is an explicit human decision (Skip
   with a reason, or Stop), never automatic.
5. **Canary gate:** if `canaryDecision !== 'accepted'`, no ordinal `> 0` may be anything but
   `pending`; if it is `'rejected'`, `lifecycle` must be `closed`.
6. Per-status field discipline mirroring `types.ts:843-848`: `pending` ⇒ `openedAt`/`endedAt`/
   `runKey`/`terminalStatus`/`skipReason` all null; `open`/`running` ⇒ `openedAt` set, `endedAt` null;
   `skipped` ⇒ `skipReason` non-null; `kept`/`undone` ⇒ `endedAt` set, `skipReason` null.

Plus the **AX18 contract** (§3.9), a pure projection:

```ts
export function projectFanOutPendingDecisions(record: AgentProjectFanOutRecordV1)
  : readonly Readonly<{ fanOutId: string; ordinal: number; documentRefId: string;
                        kind: 'canary-accept' | 'target-review'; openedAt: number }>[];
```

### 3.4 The store — `agentProjectFanOutStore.ts`

A sibling of `agentRunHistoryStore.ts` and AX6's assignment store: `createAutomationIdbEnvelope` +
`idbRequestResult` from `@/lib/automation/core/index`; DB `gimpshop-agent-project-fanout`, version 1,
store `fanOuts`, `keyPath: 'id'` (mint `fanout-<uuid>`; `assignmentId` is not the key), index
`byUpdatedAt`.

- **Optimistic concurrency by digest, never a lease.** `update(id, expectedRecordDigest, next)`
  returns `'conflict'` on mismatch and `'invalid-transition'` when `fanOutLedgerProblem` rejects the
  next state or the transition is non-monotone (no terminal row reverts; `completed` never
  decreases) — `updateInteractiveRunCheckpoint` (`database.ts:849-861`) plus
  `checkpointAdvancesMonotonically` (`:456-474`) transposed. **Do not import a coordinator.**
- **Fail-closed, never fatal:** open/upgrade/blocked/timeout surface as
  `{ status: 'unavailable', reason }`; an unavailable store must never break a run, the hub or the
  editor. Cap `MAX_AGENT_PROJECT_FANOUTS = 20`, evicting **only `closed`** records
  least-recently-updated first; at the cap `create` returns `{ status: 'at-capacity' }`. Evicting live
  delegated work is the failure this lane exists to prevent.
- `'gimpshop-agent-project-fanout'` **must** be added to `PRIVATE_DATABASES` (`localPrivacy.ts:19-27`)
  and to the ordered pin in `localPrivacy.test.ts:90-98`, same commit (M8).

### 3.5 The conductor — `src/app/agentProjectFanOutConductor.ts`

Modelled on `interactiveAgentRunRecoveryBridge.ts`: module-level foreground state, one-shot consume,
a test-reset export, no import of any policy/provider/tool module, no React.

```ts
export async function startProjectFanOut(input: { assignmentId: string; projectId: string;
  documentRefIds: readonly string[] }): Promise<ProjectFanOutStartResultV1>;
/** Opens target `completed` and drafts the brief. Starts nothing, grants nothing. */
export async function advanceProjectFanOut(fanOutId: string, deps: ProjectFanOutOpenDeps)
  : Promise<ProjectFanOutAdvanceResultV1>;
/** One-shot read for the workspace side (§3.7): which target this run belongs to. */
export function consumeBoundProjectFanOutTarget(): { fanOutId: string; ordinal: number } | null;
/** Best-effort terminal write. Never throws; a store failure can never affect a run. */
export function recordProjectFanOutTargetOutcome(input: { fanOutId: string; ordinal: number;
  runKey: string; terminalStatus: string; endedAt: number }): void;
export function clearProjectFanOutConductorForTests(): void;
```

`advanceProjectFanOut` runs in this order, refusing with a coded result at every step, throwing at
none:

1. Load/parse; refuse `'fanout-closed'` if `lifecycle !== 'active'`, `'ledger-unsafe'` (carrying the
   message) if `fanOutLedgerProblem(record) !== null`, `'uncertain-target-blocks-advance'` if the row
   at `completed` is `uncertain`, and `'canary-not-accepted'` if
   `completed > 0 && canaryDecision !== 'accepted'`.
2. Re-read the project and apply the `assertProjectBatchProjectCurrent` rule
   (`projectBatchPlan.ts:430-435`): same id, same `projectUpdatedAt`, `documentRefIds` still an
   order-preserving subset — else `'project-changed'`. §1E is what makes this survivable.
3. Refuse `'tab-capacity'` if `!deps.canAddDocumentTab` (**the conductor never closes a tab**), then
   `'resume-required'` on `defaultLocked()`'s three conditions (§3.2.1).
4. Mark the row `open` with `openedAt`, via the CAS update. **The durable write precedes the only side
   effect** — `projectBatchExecutor.ts:82` is the precedent.
5. Open the document through injected deps, mirroring `ProjectDetail.tsx:500-518`: snapshot refs via
   `openLibrarySnapshotInTab`, handle refs via `resolveDocumentFile` + `openFileByMode(file, 'open')`.
   Materialization failure marks the row `skipped` with the error as `skipReason` and returns
   `'target-unavailable'`: **an unopenable document is a skip, never a failure of the fan-out**
   (`runtime.ts:753-756`'s posture).
6. `publishAgentWorkspaceGoalDraft(brief)`, then `openAgentWorkspace()`. Return
   `{ code: 'target-open', ordinal, documentRefId }`.

Everything it touches is injected (`ProjectFanOutOpenDeps`: `canAddDocumentTab`, `openFileByMode`,
`openLibrarySnapshotInTab`, `resolveDocumentFile`, `getProject`, `now`), so its tests are plain unit
tests.

**Deliberately NOT done — the conductor never closes a document tab.** `closeDocumentTab` exists
(`CanvasActionsContext.tsx:172`) and is the obvious way to stay under 24. It is wrong: after a kept
segment the document is dirty (`CanvasView.tsx:1788-1800` guards exactly this), and discarding an
operator's unsaved edited work is destructive. The fan-out refuses to advance and says "close or save
a tab to continue". Durable outputs are AX21's lane.

### 3.6 The panel — `src/ui/automation/projectFanOut/ProjectFanOutPanel.tsx`

- **The honest header, before anything else.** One sentence naming the count and the cost, e.g.
  *"12 photos, one at a time. Each photo is a separate agent run: 12 runs, 12 reviews, and this tab
  must stay open."* Counts of documents, runs and reviews — **never tokens, dollars, or a duration
  estimate** (ADR 0025; `agentRunBurndown.test.ts:508,516`). Required by ADR 0060 clause 5.
- **The canary row first, and gated.** Ordinal 0 with an explicit **Accept this result / Reject and
  stop** pair, never pre-selected and never inferred from a Keep. Until Accept, no other row has a
  control.
- **One row per target**: ordinal, the title read *live* from the Library (never stored, §5.6),
  status, and the segment's terminal status when witnessed. **Three controls on the row at
  `completed`**: *Reviewed — continue*, *Skip* (requires a reason), *Stop the fan-out*
  (`lifecycle: 'closed'`).
- Returns `null` when the store is unavailable or nothing is active (`ContinueStrip.tsx:22-24` is the
  precedent). Plain semantic token classes only — `scripts/check-ui-contract.ts` bans opacity
  modifiers on bare `var()` tokens and low-contrast pairings. **Non-modal**: the operator must reach
  the Agent Run column while it is open; follow the host file's grain, but if its only idiom is a
  modal dialog, record a deviation and pick a non-modal container — a modal fan-out panel is unusable
  by construction.

**Host and entry gesture, with a measured contingency.** Host: a third `lazy()` surface in
`AutomationWorkspaceHost.tsx` beside `:83-88`, opened by a new `gimpshop:open-project-fanout` event
parsed the way `automationJobsOpenRequest` (`:99-111`) parses its own — §1F quotes the file's own
reason for existing. Entry: one control in `src/ui/hub/AssignmentsStrip.tsx` (AX6's), shown only when
`scope.kind === 'project'`, dispatching that event with the assignment id. **Both files are
install-precache-charged, where headroom is 0.34 kB.** So: (i) build the library modules, conductor,
panel and tests; (ii) `npm run build` then `npx vite-node scripts/check-bundle-budget.ts`; (iii) add
the two mounts and measure again; (iv) **if install-precache would exceed 1118 kB, withhold both
mounts, ship the rest, and hand the gesture back.** Do not raise a fence (`AGENTS.md:435-443`). If
`AssignmentsStrip.tsx` is absent (AX6 took its own contingency), the event is the only entry and you
say so. Pin the panel and library modules into `agent-project-lazy/` by **exact**
`MANUAL_CHUNK_SOURCE_PINS` path in `vite.config.ts` (AX3 byte-contract rule 5) — never by prefix,
never before the file exists.

### 3.7 The AX19 handoff — specified here, wired there

The fan-out is **complete without it**: *Reviewed — continue* is an operator gesture, so the ledger
advances on its own. AX19 only makes the row fill itself in. **Restate this verbatim in your
report.** The insertion point is the run-history append effect at `AgentRunWorkspace.tsx:7161-7231`,
beside `store.append(entry)` at `:7217-7219`, where `pending.runKey` and `statusCode` are already in
scope — the same site AX6 §3.6 hands AX9:

```
AX19: after the existing best-effort history append, call
recordProjectFanOutTargetOutcome({ fanOutId, ordinal, runKey: pending.runKey,
terminalStatus: statusCode, endedAt: now() }) using the pair returned by
consumeBoundProjectFanOutTarget() at run start. Fire-and-forget, inside the same
try/catch posture — a conductor failure must never affect the run outcome.
```

**AX17 does not perform this edit and must not claim the chain closes automatically.** Until AX19
lands, `runKey` and `terminalStatus` stay null and the operator's gesture is the only advance. Say so.

### 3.8 The authority boundary, held as a test

New `src/lib/automation/agent/agentProjectFanOutBoundary.test.ts`: a source-text scan (the eight
existing scanners are the precedent) asserting that `agentProjectFanOutPlan.ts`,
`agentProjectFanOutLedger.ts`, `agentProjectFanOutStore.ts` and `agentProjectFanOutConductor.ts`
import **nothing** from `agentExecutionPolicy`, `agentProviderTurn`, `agentToolSurface`,
`agentToolNames`, `agentTrustPolicy`, `agentAuthorityProfile` or `project/jobs/*`; that `'none'` is
the only accepted `authority`; and that the conductor's only two agent-side effects are
`publishAgentWorkspaceGoalDraft` and `openAgentWorkspace`. Scan the real files by path, never a
fixture.

### 3.9 The AX18 contract — published, not owned

AX17 **publishes** `projectFanOutPendingDecisions` (§3.3) and a stable result shape, and **edits no
AX18 file** — not `agentReviewInbox.ts`, not `agentReviewInboxChannel.ts`, not the hub section
vocabulary. The dependency runs one way: AX18 imports this projection if it wants fan-out rows; AX17
imports nothing from AX18 and does not register a channel producer. If AX18 does not land, AX17's own
panel is the projection's only consumer and nothing is stranded.

**One real overlap, and it must be escalated rather than merged blind.**
`.codex/ax18-review-inbox.md` §4 also claims `src/app/AutomationWorkspaceHost.tsx` (for "the Jobs
producer effect only"). The two edits are disjoint in that file — AX18 adds an effect, AX17 adds a
`lazy()` const beside `:83-88`, one mount, and one open-request parser — but the north star's rule is
one lane per contended file. **Before merging, tell the orchestrator you touched it and where.** If
the orchestrator awards the file to AX18, take §3.6's contingency: ship without the mount and hand
the host wiring back as a two-line instruction.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/agent/agentProjectFanOutPlan.ts` *(new)*
- `src/lib/automation/agent/agentProjectFanOutPlan.test.ts` *(new)*
- `src/lib/automation/agent/agentProjectFanOutLedger.ts` *(new)*
- `src/lib/automation/agent/agentProjectFanOutLedger.test.ts` *(new)*
- `src/lib/automation/agent/agentProjectFanOutStore.ts` *(new)*
- `src/lib/automation/agent/agentProjectFanOutStore.test.ts` *(new)*
- `src/lib/automation/agent/agentProjectFanOutBoundary.test.ts` *(new)*
- `src/app/agentProjectFanOutConductor.ts` *(new)*
- `src/app/agentProjectFanOutConductor.test.ts` *(new)*
- `src/ui/automation/projectFanOut/ProjectFanOutPanel.tsx` *(new)*
- `src/ui/automation/projectFanOut/ProjectFanOutPanel.test.tsx` *(new)*
- `src/app/AutomationWorkspaceHost.tsx` *(the third `lazy()` mount and its open-request parse only —
  **AX18 also claims this file**; see §3.9 and escalate before merging)*
- `src/ui/hub/AssignmentsStrip.tsx` *(the one project-scope control only; only if AX6 landed it)*
- `src/lib/hosted/localPrivacy.ts` *(one `PRIVATE_DATABASES` entry only)*
- `src/lib/hosted/localPrivacy.test.ts` *(the ordered-list assertion only)*
- `vite.config.ts` *(`MANUAL_CHUNK_SOURCE_PINS` entries only — AX3 byte-contract rule 5)*
- `docs/AUTOMATION.md` *(one new subsection, appended contiguously to the Agent Run material)*
- `CHANGELOG.md` *(`[Unreleased]` only)*
- `.codex/ax17-project-fanout.md` *(deviation blockquotes only)*

Everything else is out of bounds — including `AgentRunWorkspace.tsx`, the three region files,
`AgentRunWorkspace.regions.test.ts`, `src/lib/agentWorkspaceGoalDraft.ts`,
`src/lib/automation/project/jobs/**`, `src/lib/automation/agent/agentAssignment*.ts`,
`src/app/agentAssignmentSegmentBridge.ts`, `src/ui/automation/AutomationJobsDialog.tsx`,
`scripts/check-bundle-budget.ts`, `scripts/chunk-policy.ts`, `AGENTS.md`, `docs/adr/**` and
`PLAN.md`. If you believe one must change, **stop and say so in the report**.

## 5. Out of scope — with reasons

1. **`AgentRunWorkspace.tsx` and the three regions.** AX19 is this round's `[workspace lane]`; the
   file is 8,060 lines and is the program's named contention unit. §3.7 is the handoff.
2. **Writing rows into `gimpshop-automation-jobs`.** `decodeAutomationJobPlan:697-705` byte-pins the
   interactive plan, `decodeAutomationJobRecord:897-903` pins its record shape, and a fourth kind
   means teaching the coordinator not to claim it at a DB version shared with the batch runner.
   Ledger *shape* is copied; ledger *storage* is this lane's own.
3. **Widening `AdaptiveGoalEnvelopeV1` beyond one operation.** Real and tempting — `OPS`
   (`goalEnvelope.ts:5`) has three members, one reachable — but it is the *batch* surface's vocabulary
   under the `project-l` profile this lane leaves alone, and each operation needs its own bounds,
   postconditions and canary proof. Likewise no change to the adaptive canary or the coordinator.
4. **Auto-starting a segment, and unattended/overnight advance.** Spending provider money without a
   gesture is AX20's authority. AX17 removes the retyping, not the gesture.
5. **Closing document tabs, and any automatic save or export of an edited target** (§3.5). AX21.
6. **Storing document titles.** A Library title is operator-authored text; the ledger stores ref ids
   and the panel reads titles live, so the record holds no user text and a rename cannot go stale.
7. **A new e2e spec.** The mounts are contingent (§3.6), and `playwright.agent.config.ts:11-13`
   matches only `agent-run|reviewed-procedure-v2|reviewed-procedure-v3|agent-run-evidence-ladder`, so
   a fan-out spec needs a name inside that pattern — an orchestrator decision. Do the live in-browser
   exercise and propose the spec as follow-up.
8. **Numeric per-document success verdicts** (AX22; `agentOutcomeAssertion.ts:90-93` excludes
   histogram bins and chroma percentiles with a written rationale), **any cost or token figure**
   (ADR 0025; AX8 owns ADR 0059), **per-document goal rewriting** (ADR 0064 / AX10, §3.2.3), and
   **editing ADR 0060** (AX4 wrote the Round-0 authority set as one coherent round).

## 6. Acceptance criteria

1. **Prerequisites checked before any code.** *Check:* the report quotes
   `ls docs/adr/ | grep -E '0058|0060'`, `ls src/lib/automation/agent/agentAssignmentRecord.ts`, and
   `grep -n "agent-project-lazy" scripts/check-bundle-budget.ts`, and names the §3.6 branch taken.
2. **No provider tool declaration added.** *Check:*
   `git diff main -- src/lib/automation/agent/agentToolNames.ts src/lib/automation/agent/agentToolSurface.ts src/lib/automation/agent/agentProviderTurn.ts`
   is empty.
3. **The workspace and its regions are byte-identical to `main`.** *Check:*
   `git diff --stat main -- src/ui/automation/AgentRunWorkspace.tsx src/ui/automation/runWorkspace/`
   is empty.
4. **The records are exact-key, digest-sealed, and `authority: 'none'` is an enforced literal.**
   *Check:* `grep -n "authority" src/lib/automation/agent/agentProjectFanOut{Plan,Ledger}.ts` shows
   the parse guard; tests assert that `parse({ …body, authority: 'granted' })`, one extra own
   property, and a tampered `planDigest`/`recordDigest` each yield `null`.
5. **All six `fanOutLedgerProblem` clauses are individually asserted**, each with a named test and a
   distinct message, and the canary gate is proven end-to-end: with `canaryDecision: 'pending'` and
   `completed === 1`, `advanceProjectFanOut` returns `'canary-not-accepted'`. *Check:* the six test
   names are listed in the report; M1–M4 went red.
6. **The conductor starts nothing and publishes the brief byte-identically.** *Check:*
   `grep -rn "publishAgentWorkspaceGoalDraft\|openAgentWorkspace" src/app/agentProjectFanOutConductor.ts`
   returns exactly those two effects;
   `grep -rn "agentExecutionPolicy\|agentProviderTurn\|agentToolSurface\|consent" src/app/agentProjectFanOutConductor.ts`
   returns nothing; the boundary test is green (M-boundary made it red); and a test captures the
   injected `publishDraft` argument and asserts strict equality with the Assignment's `brief` (M9).
7. **Project currency, tab capacity and the run guard each refuse with their own code.** *Check:*
   three named tests returning `'project-changed'`, `'tab-capacity'`, `'resume-required'`; M5, M7, M10.
8. **`'gimpshop-agent-project-fanout'` is in the account-erase list.** *Check:*
   `grep -n "gimpshop-agent-project-fanout" src/lib/hosted/localPrivacy.ts src/lib/hosted/localPrivacy.test.ts`
   returns one hit in each and the ordered arrays match; M8.
9. **The bundle was measured before and after**, all five numbers quoted verbatim from the gate's own
   output with a per-axis delta. *Check:* `npm run build` then
   `npx vite-node scripts/check-bundle-budget.ts` (**no npm alias exists**); the report names the root
   the modules landed in and quotes `ls dist/agent-project-lazy/`.
10. **`docs/AUTOMATION.md` states the boundary** in §2's terms: interactive surface only, per-target
    review, canary-first, no `project-l` authority, N runs for N documents, tab-open only, counts and
    never a cost figure. *Check:* the subsection exists; `npm run docs:check` green.
11. **Full battery green, ceilings held:** `npm run lint` (0 errors, **≤ 33** warnings) ·
    `npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism` (baseline **871
    files / ~11,158 tests / 1 skip** — report actuals) · `npx vite-node scripts/check-bundle-budget.ts`
    · `npm run docs:check` · `npm run automation:check` · `npm run automation:artifacts:check` ·
    `npm run agent:parity:check` (no decisions-table edit in the diff — no command or op is added,
    removed or re-keyed, so no parity tier is needed, `docs/agents/spec-authoring.md:56-66`) ·
    `npm run ui:contract:check` · `npm run test:e2e:agent-run`. **Never run
    `test:e2e:agent-run:live` — it is billed.**
12. **A live in-browser exercise happened.** *Check:* the report describes building a fan-out over a
    small real project, the canary row gating the rest, target 0 opening, the brief arriving in the
    composer with **no run started and no consent granted**, one real segment run and marked
    reviewed, target 1 opening, and the ledger surviving a tab reload — or states exactly what could
    not be observed and why.
13. **Every mutation in §7 was performed, produced the named red, and was restored byte-identically**
    with a recorded `sha256`. *Check:* the report quotes the failing assertion text for each.

## 7. Verification

Run the battery yourself (`AGENTS.md` requires a coding agent to finish typecheck and the full serial
Vitest suite green), then produce the mutation evidence. **A new assertion that has never been red is
not trusted here.** For each: make the exact edit, run the named command, quote the failing assertion
text, then **restore byte-identically** and re-run to green.

- **M1 — canary gate removed.** Delete `fanOutLedgerProblem` clause 5. *Red:* criterion 5 —
  `advanceProjectFanOut` proceeds to ordinal 1 with `canaryDecision: 'pending'`.
- **M2 — non-contiguous prefix admitted.** Delete clause 2's "every ordinal `> completed` is
  `pending`" half. *Red:* the ledger test placing a `kept` row at ordinal 3 with 1–2 `pending`.
- **M3 — two live targets admitted.** Delete clause 3. *Red:* the ledger test with `open` at ordinal 0
  and `running` at ordinal 1.
- **M4 — uncertainty stops blocking.** Delete the conductor's `'uncertain-target-blocks-advance'`
  refusal (§3.5 step 1). *Red:* the test expecting that code. This proves the
  `resumeSafety: 'uncertain'` posture was transposed, not just quoted.
- **M5 — project currency dropped.** Delete §3.5 step 2's `updatedAt` + ordered-id recheck. *Red:* the
  test that removes a document between targets and expects `'project-changed'`. **If it does not go
  red, say so** — it means the fixture's project object is shared by identity and proves nothing.
- **M6 — authority literal.** Accept any string for `authority`. *Red:* criterion 4.
- **M7 — tab gate dropped.** Delete §3.5 step 3's `canAddDocumentTab` refusal. *Red:* the test
  expecting `'tab-capacity'`.
- **M8 — erase coverage.** Delete `'gimpshop-agent-project-fanout'` from `PRIVATE_DATABASES`. *Red:*
  the ordered-array assertion in `localPrivacy.test.ts` (`:90-98` is the model). This proves the
  privacy claim is enforced rather than asserted in prose.
- **M9 — the brief is decorated.** Publish `` `${brief} (photo ${ordinal + 1} of ${total})` `` instead
  of the brief. *Red:* criterion 6's strict-equality test — the guard on `GoalComposer.tsx:52-53` and
  ADR 0064's boundary.
- **M10 — the fence bypassed.** Delete §3.5 step 3's `defaultLocked()` check. *Red:* the test that
  sets `liveRunGuard` and expects `'resume-required'`. **This is the most important mutation in the
  lane:** it proves a fan-out cannot change the active document underneath a live segment and
  silently detonate `clearRunForDocumentChange`.
- **M-boundary — authority import.** Add `import { AGENT_TOOL_NAMES } from './agentToolNames';` to
  `agentProjectFanOutPlan.ts`. *Red:* `agentProjectFanOutBoundary.test.ts`. (Lint also fails on the
  unused binding; the boundary test is the named red and must fire on its own.)

**Beware the equivalent mutant.** M1–M4 sit over layered guards — the pure clause, the conductor's own
refusal, and the store's `'invalid-transition'`. If deleting one leaves the suite green, do **not**
conclude the clause is unnecessary: neutralise the siblings too and report which single guard carried
the proof.

**What this proof does NOT establish — restate each as a non-claim, in your own words:**

- **It does not prove the ledger ever fills itself in.** Nothing calls
  `recordProjectFanOutTargetOutcome` until AX19 wires §3.7; in the shipped app `runKey` and
  `terminalStatus` are written only by an operator gesture.
- **It does not prove any provider produces good edits on document N.** Nothing here measures edit
  quality; FA7 is the only instrument that could, and it still has few measurements.
- **It does not prove the traversal is safe at 24 targets** (the live exercise is a handful of
  documents; memory, tab pressure and IndexedDB behaviour at the bound are unexercised), **nor
  IndexedDB behaviour outside the test envelope** — Safari, private windows, quota exhaustion and
  cross-tab races are unexercised, and `'unavailable'`/`'conflict'` are proven by fake-IDB tests only.
- **It proves nothing about `project-l`, the adaptive canary, or the Jobs coordinator.** None is
  touched and none of their suites was made to speak about the fan-out.
- **Green Vitest and `test:e2e:agent-run` say nothing about the `shipped`, `live`, `agentic` or
  default Playwright configs.** They were not run; the billed live config must not be run at all.
- **If §3.6's contingency withheld the mounts, the bundle numbers are unchanged baselines**, not
  evidence about this lane's bytes.

## 8. Risks / known failure modes

1. **ADR 0060 has not landed.** The lane then has no authority statement for the one thing it exists
   to do. Stop and escalate (§2); do not draft it and do not assume AX4 agrees with §3.
2. **AX6's Assignment did not land, or landed without `project` scope.** Then §3.1's `assignmentId`
   points at nothing. Escalate rather than inventing a second brief store — five later lanes assume
   one Assignment object, and a second one is the failure AX6 exists to prevent.
3. **The tempting shortcut: switch documents mid-segment.** It looks seamless and it detonates
   `clearRunForDocumentChange` (`:1808-1867`) — provider generation bumped, controller aborted,
   pending review resolved as `'stop'`, `document-changed-during-action`. M10 exists for this; §3.2 is
   the structural answer.
4. **The ledger copied by shape but not by invariant.** `coordinator.ts:137-249` is 110 lines of
   *reconciliation*, not a status enum. A ledger that tracks statuses without the contiguity,
   single-active and single-uncertain clauses will silently resume in the wrong place after a reload —
   precisely what `:137-141` was written about.
5. **Precache death by two small edits.** `AutomationWorkspaceHost.tsx` and `AssignmentsStrip.tsx` are
   both charged against **0.34 kB**. Measure before adding them, not after (§3.6). The failure mode is
   a lane that "just this once" raises `PRECACHED_JS_GZIP_BUDGET_BYTES`.
6. **Two Round-4 file collisions.** `vite.config.ts`: AX19, AX20 and AX21 all emit into
   `agent-project-lazy/` and may add `MANUAL_CHUNK_SOURCE_PINS` entries — keep your pins contiguous
   and flag an unexpected change on merge. `src/app/AutomationWorkspaceHost.tsx`: **AX18 claims it
   too** (§3.9). Neither is resolved silently; both are escalated.
7. **Two guards that fail in unrelated-looking files.** A new directory under `src/lib/automation/`
   trips `check-docs` (`:31-37`) and forces an `AGENTS.md` edit, which is AX4's file — §4 keeps every
   library module in the existing `agent/` directory. And `REGION_MEMBERSHIP` is an exact owner list,
   so a `.tsx` under `runWorkspace/` that merely quotes a marker turns it red — your UI lives outside
   that scan; keep it there and quote no marker anywhere.
8. **The panel becomes modal**, which makes the surface unusable while looking finished (§3.6). Or
   **scope gravity toward auto-start**: once the chain works, auto-starting each segment is one line
   and feels like the obvious finish. It spends provider money without a gesture; AX20's authority.
9. **Test churn in the three named places** — `agentProviderTurn` snapshots, receipt parity, the
   `AgentRunWorkspace` suites. This lane should touch none; if one moves, stop and report rather than
   regenerating a snapshot.

## 9. Report

1. Per-file diff summary for every §4 path, plus the explicit statement that
   `git diff --stat main -- src/ui/automation/AgentRunWorkspace.tsx src/ui/automation/runWorkspace/`
   is empty and that no provider-tool-declaration file changed.
2. The §3.6 contingency branch taken, with the `grep`/`ls` output that decided it, and the two bundle
   gate lines quoted verbatim (before and after) with a five-axis delta table.
3. All eleven mutation results (M1–M10, M-boundary), each with the quoted failing assertion text — or,
   for any survivor, the explicit statement that it did not go red and what that implies about which
   guard is load-bearing. Do not paper over a survivor.
4. The final line of every command in criterion 11, the new test-file/test counts against
   871 / ~11,158 / 1 skip, the lint warning count against the 33 ceiling, an explicit statement that
   `test:e2e:agent-run:live` was not run, and what you observed in the live in-browser exercise
   (criterion 12) **including what you did not manage to observe**.
5. **The AX19 handoff, verbatim** (§3.7): the wiring instruction, the exact insertion point
   (`AgentRunWorkspace.tsx:7161-7231`, beside `store.append(entry)` at `:7217-7219`), and the two
   exported conductor signatures AX19 will call. Then **the AX18 contract as landed** (§3.9): the
   projection's signature and result shape, so the Review Inbox lane need not re-read this file.
6. Every deviation you recorded as a dated blockquote in this file, restated, and every non-claim
   from §7 in your own words — especially that the ledger does not fill itself in until AX19 lands,
   and that nothing here measures edit quality.
7. The exact `PLAN.md` paragraph the orchestrator should apply, in the
   `## Agent-experience AX17 — Project fan-out (2026-08-27) <emoji>` form (`PLAN.md:9386`'s
   `## Frontier-agency M1 —` is the precedent). **Do not write it into `PLAN.md`.**
8. Anything you deliberately did not do, and why — a spec's "say so rather than half-landing it"
   clause is binding (`docs/agents/spec-authoring.md:51-53`).

---

> **ORCHESTRATOR AMENDMENT (2026-08-27) — binding: routing, and the cost of the pin.**
>
> **The `agent-project` chunk now has a `manualChunks` dispatch arm** in `vite.config.ts`, landed by
> the orchestrator ahead of this lane. AX3 reserved the root and registered it in the gate, but the
> dispatch arm was missing — a module pinned there would have fallen through to an **install-precached
> `assets/` chunk**, the exact silent landing AX3's reservation exists to stop and that AX30 measured
> going green while reaching precache. The arm is inert until a pin matches.
>
> **Writing that pin is yours, and it is not free.** AX19 measured a new pinned chunk root at
> ~**+0.11 kB of install-precache in preload-edge strings alone**, before any code — and measured that
> a pinned chunk carrying *value* imports of the local planner hoisted `agentLocalPlanner` into a
> shared precached chunk and took the gate **RED at 1146.68 kB (+28.68)**. AX19 withdrew its pin
> rather than spend that. **Install-precache headroom is 0.18 kB.**
>
> Therefore, in order: (1) keep your modules **free of value imports** that reach shared substrate —
> import types, not values, wherever the boundary allows; (2) measure the pin's cost as a same-HEAD
> pair **before** building on it; (3) if the pin alone exceeds ~0.10 kB of precache, **stop and
> escalate** — an unrouted fan-out landing ~1,290 lines in a precached chunk is far worse, so the
> answer then is to shrink the lane, not to ship it unrouted.
>
> **A second finding to design around:** `AssignmentsStrip.tsx` has **zero importers** today, so its
> entry gesture is dead code and its ~0.55 kB is a deferred bill payable by whichever lane first
> mounts it. Decide deliberately whether that is you, and say so.
>
> **Your authority ground is unchanged and is the lane's real content:** ADR 0060 exists and is
> Accepted. Note what a sibling established — `proofRule` is **enforced nowhere** at runtime (its only
> consumer asks whether the profile is `interactive-s`), so ADR 0060 supersedes **prose and wire
> shape, not a policy branch**. That makes the lane smaller than it looks and the ADR more important.
> The harness traverses; the model never gets a cross-document tool.
