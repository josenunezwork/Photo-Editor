# AX6 — The Assignment: a durable unit above the run

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The owner's complaint is that "giving the agent projects" has friction. The diagnosis in
`.codex/north-star-agent-experience.md:17` is that **the run is the wrong unit for delegation**:
everything in today's experience is shaped around one supervised, ephemeral run against one
document. There is no object in the app that means *a project I handed to the agent*. AX6 creates
that object.

This lane is deliberately the least glamorous one in Round 1. It ships no new agent capability, no
new tool, no new consent, and — if it does its job — nothing the operator can point at and call
intelligence. It ships a **record**: a named, persistent Assignment that owns a chain of segment
runs, survives reload, and can be picked back up from the Project Hub. Five later lanes (AX9's
park/resume, AX11's post-run Refine, AX15's standing brief, AX19's segment train, AX26's plan board)
all assume such an object exists. If it does not exist, each of them invents a private half of it,
and the program ends with five incompatible notions of "the thing I asked for".

The single hardest thing to get right here is what the Assignment **is not**. A durable object that
outlives a run and can be resumed is exactly the shape that quietly accretes authority: a stored
consent, a remembered allowlist, a plan that "was already approved". The checkpoint record this lane
sits beside got that right — `interactiveRunCheckpoint.ts:90` stores the literal
`executionAuthority: 'none'` inside the parsed record, and the parser refuses any other value at
`:465`. AX6 copies that posture verbatim: **an Assignment is a container, not a grant.** Every
segment re-prepares and re-consents from zero.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md` (especially the Guardrails block at `:388-420` and the
   ADR-first rule at `:352-353`), then `docs/agents/spec-authoring.md`, then
   `.codex/north-star-agent-experience.md` §2/§3/§4/§7, then `docs/adr/0058-*` (AX4's, see §2), then
   `src/lib/automation/agent/agentRunHistoryStore.ts:1-60` — that module's header is the privacy
   argument this lane must match. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins and you
   stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Put the
   paragraph you would have written into your final report.
3. **Do not touch any file outside §4 File ownership.** In particular `AgentRunWorkspace.tsx`
   belongs to **AX9** in Round 2 and `check-bundle-budget.ts` / `chunk-policy.ts` / `vite.config.ts`
   belong to **AX3** in Round 0. If your record needs a write from the workspace, specify the seam
   (§3.6) and hand the wiring to AX9 — do not perform it.
4. **No new provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`); the fixed set is 17 plus one conditional `propose_plan` = 18;
   headroom 2, and Frontier M6 owns the raise. This lane needs none. If you conclude otherwise,
   **stop and escalate** rather than spending program-wide headroom.
5. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. When one dies on contact, record it *in this
   file* as a dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true
   `file:line` and what you built instead. Do not silently build the specced design anyway and do not
   silently substitute your own.
6. **Never weaken a fail-closed test to make it pass.** This lane adds fail-closed parsers; it
   inverts none.
7. **Never delete an `eslint-disable` comment.** Several in this tree carry hand-written
   justifications.
8. **Regeneration, never hand-editing** for `docs/generated/*` and `automation-agent-kit/*`. This
   lane should touch neither; if a gate says otherwise, regenerate with
   `npm run automation:manifest && npm run automation:agent-kit` and say so in the report.

---

## 1. Evidence

> **DEVIATION (implementation, 2026-08-27): global line drift from AX0's hook extractions.**
> `AgentRunWorkspace.tsx` is 7,831 lines at this lane's branch point, not 8,060. Re-derived
> anchors for every claim this lane actually used: the run-binding goal digest is
> `:3004-3013` (was `:3026-3036`), domain `gimpshop/interactive-run-goal/v1` at `:3013`;
> the resume handler's "Hydrate only bounded redacted progress" comment is `:7032-7033`
> and its `setStatusCode('run-cleared')` is `:7086` (was `:7261-7262` / `:7317`); the
> run-history append effect is `:6932-7005` with `store.append(entry)` inside
> `void Promise.resolve().then(...)` at `:6989` (was `:7161-7222` / `:7218`).
> `interactiveRunCheckpoint.ts:90` and `:465` were re-verified and are unchanged. The
> baseline suite counts in §6/§7 (871 files / ~11,158 tests) are superseded by the
> orchestrator's measured branch-point baseline: **877 files / 11,330 tests / 1 skip**.

### 1A — The checkpoint substrate that already exists

`src/lib/automation/project/jobs/interactiveRunCheckpoint.ts` (591 lines) is the durable
`interactive-agent-run-checkpoint-v1` record. Read in full. The load-bearing facts:

- **The schema is `:59-95`**, and it is a closed, versioned, digest-sealed body: `digests`,
  `cursor`, `counters`, `mutationSettlement`, `reload`, `journal`, `checkpointDigest`. Key sets are
  pinned as frozen arrays at `:163-183` and every read goes through
  `readExactDataRecord(value, { required: … })`, so an *extra own property fails the parse* rather
  than being ignored.
- **The authority literal is `:87-92`:**
  ```ts
  readonly reload: Readonly<{
    readonly phase: InteractiveRunReloadPhase;
    /** A parsed checkpoint is metadata only and can never grant execution. */
    readonly executionAuthority: 'none';
    readonly uncertainQuarantine: boolean;
  }>;
  ```
  and it is enforced, not merely typed: `parseCheckpointBody` refuses at `:465` with
  `rawReload.executionAuthority !== 'none'`.
- **The reload-phase classifier** is the four-member union at `:31-35` —
  `needs-source-reopen` / `needs-role-rebind` / `needs-exact-preview-review` /
  `recovery-required` — validated as a closed member list (`RELOAD_PHASES`, `:126-131`).
  `validateJournalAndCounts` at `:427-429` binds it: an uncertain journal entry forces
  `uncertainQuarantine === true` **and** `phase === 'recovery-required'`.
- **Uncertainty must be terminal.** `:409-412` allows at most one `outcome-uncertain` entry, and
  `:418` requires it to be the *last* journal index. AX6 reuses this exact shape for a pending
  segment (§3.3).
- **Bounds:** `MAX_INTERACTIVE_RUN_CHECKPOINT_BYTES = 48 * 1_024` (`:29`), canonicalized under
  `CHECKPOINT_BUDGET` (`:186-191`) on both write (`:563`) and read (`:488`).
- **Everything durable passes `assertDurableAutomationMetadataSafe`** (`:221-228`, imported from
  `./types`), which is `assertAutomationMetadataSafe` (`types.ts:409-437`) plus a bearer-token ban
  (`types.ts:440-451`). `assertAutomationMetadataSafe` runs every string through
  `inspectPortableStringSafety` and rejects any key matching
  `FORBIDDEN_KEY` (`types.ts:377`).

### 1B — The checkpoint builder, the CAS write, and the safe-boundary effect

- **Builder + write, `AgentRunWorkspace.tsx:7031-7065`.** The digests block is `:7032-7037`; the
  write is `:7058-7065`:
  ```ts
  const prior = interactiveCheckpointRef.current;
  const saved = prior
    ? await automationJobsDatabase.updateInteractiveRunCheckpoint(
        prior.jobId, prior.digest, checkpoint,
      )
    : await automationJobsDatabase.createInteractiveRunJob(checkpoint);
  ```
- **The auto-save effect, `:7111-7131`**, fires only at a *safe boundary*: run bindings present, a
  reviewed preview (or a non-ok mutation) present, no live controller unless a proposal review is
  pending, `executionOwnerRef.current === null`, and `stage` ∈
  `paused | finished | stopped | awaiting-consent`. Its own comment (`:7108-7110`) says it is
  "intentionally metadata-only; it never hydrates a proposal or authority back into state."

### 1C — Two facts that shape the design (both verified)

**(i) The checkpoint stores a digest of the goal, never the goal text.**
`AgentRunWorkspace.tsx:7033` reads `plan: bindings.goal`. `bindings` is `runBindingsRef.current`,
declared at `:1053-1058` as four `readonly string`s, and populated at `:3026-3036`:

```ts
runBindingsRef.current = {
  goal: await digestCanonicalJson(
    { goal: runGoal },
    { maxDepth: 2, maxNodes: 8, maxStringCodeUnits: 2048, maxUtf8Bytes: 4096 },
    { domain: 'gimpshop/interactive-run-goal/v1' },
  ),
  …
```

and the resume handler reads it straight back out at `:7269-7274` (`goal: loaded.run.checkpoint.digests.plan`).
The parser types it as a bare `HASH = /^[a-f0-9]{64}$/` (`interactiveRunCheckpoint.ts:124`, `:446`).
So a resumed checkpoint can *verify* that the operator retyped the same goal, and can never
*reproduce* it.

> Note for the implementer: the field is called `digests.plan` but is computed over `{ goal }` under
> the `interactive-run-goal/v1` domain. The north-star calls it "a plan digest"; it is a **goal
> digest under a `plan` key**. Do not build anything that assumes a plan-shaped preimage.

**Consequence:** an Assignment that can resume mid-goal must store the brief **as text**. That is a
privacy decision, and it is not greenfield — see 1E.

**(ii) The resume handler deliberately clears the run.** `AgentRunWorkspace.tsx:7308-7317`:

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

preceded by the comment at `:7261-7262`: "Hydrate only bounded redacted progress. Goal text,
proposals, provider material, pixels and authority never enter this state." **AX9 owns changing
this. AX6 must not touch lines 7236-7331 at all.**

### 1D — The Jobs DB and coordinator: the lease/fencing model, reported

The brief asked for this to be read and reported. It falsifies a natural assumption:

- **The coordinator's lease/fencing model** is real and is for *runnable* jobs.
  `AutomationJobLease = { ownerId, fencingEpoch, expiresAt }` (`types.ts:275-279`);
  `DEFAULT_LEASE_MS = 12_000` (`coordinator.ts:64`); attempts carry `ownerId` + `fencingEpoch`
  (`types.ts:169-187`) and `decodeAutomationJobRecord` requires attempt epochs to be **strictly
  increasing** (`types.ts:887`) and, while `running`, requires
  `running.ownerId === lease.ownerId && running.fencingEpoch === lease.fencingEpoch && record.fencingEpoch === lease.fencingEpoch`
  (`types.ts:894`). The coordinator renews mid-work and treats a lost lease as fatal
  (`coordinator.ts:406-414`, `:1113-1141`).
- **None of it applies to the interactive record.** `decodeAutomationJobRecord` pins
  `INTERACTIVE_AGENT_RUN_JOB_KIND` rows to `status ∈ {paused, interrupted}`, `attempts.length === 0`,
  `artifacts.length === 0`, `control.kind === 'none'`, `fencingEpoch === 0`, no `batchSummary`, and
  exactly one step (`types.ts:897-903`). `buildInteractiveRunJobRecord` (`database.ts:392-419`)
  constructs exactly that, with `lease: null`.
- **Concurrency for the interactive record is optimistic CAS on the digest, not a lease.**
  `updateInteractiveRunCheckpoint` (`database.ts:849-861`) requires
  `loaded.run.checkpoint.checkpointDigest === expectedCheckpointDigest`, returns `'conflict'`
  otherwise, and additionally requires `checkpointAdvancesMonotonically` (`database.ts:456-474`):
  identical bindings, no counter or cursor going backwards, and **the existing journal prefix
  preserved by `receiptDigest`** (`:470-472`).
- **The plan is byte-pinned.** For `interactive-agent-run-v1`, `decodeAutomationJobPlan` compares the
  submitted plan to `createInteractiveAgentRunJobPlan()` by canonical JSON and returns the *expected*
  object (`types.ts:700-705`). **There is no room in that plan for an Assignment field**; do not try.
- Store shape: `AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE = 'interactiveRunCheckpoints'`,
  `keyPath: 'jobId'`, unique index on `checkpointDigest` (`database.ts:602-606`), DB
  `gimpshop-automation-jobs` at `AUTOMATION_JOBS_DB_VERSION = 4` (`database.ts:42-43`), capped at
  `maxInteractiveRunJobs: 100` (`types.ts:370`).

**Design consequence:** AX6 must not extend the Jobs DB. Its plan decoder is byte-exact for this
kind, its version is shared with the batch coordinator, and a schema bump there is a blast radius no
Round-1 lane should own.

### 1E — Durable local goal text is already shipped, with a written privacy argument

The precedent AX6 must copy is `src/lib/automation/agent/agentRunHistoryStore.ts`. Its header
(`:9-20`) is titled "`goalText` retention (LOCAL-ONLY, user-authored)" and states the text is
"never uploaded", "never added to receipts or handoffs", and "deletable". Concretely:

- `AGENT_RUN_HISTORY_DB_NAME = 'gimpshop-agent-run-history'`, version 1, store `runs` (`:86-88`).
- `MAX_AGENT_RUN_HISTORY_ENTRIES = 50`, `MAX_AGENT_RUN_HISTORY_ENTRY_BYTES = 64 * 1024`,
  `MAX_AGENT_RUN_HISTORY_GOAL_CHARS = 2_000` (`:91-95`).
- The retained text is validated by the protocol's own grammar:
  `safeAgentRunGoalTextV1` (`:73`), which is `safeGoalText` re-exported at
  `agentRunProtocol.ts:328` and defined at `:323-326` — length bounds, a `GOAL_FORBIDDEN` reject, and
  `value === value.normalize('NFKC')`.
- Failure is never a run failure: unavailable/blocked/timeout surface as
  `{ status: 'unavailable' }` (`:52-58` header, and the result unions at `:172-193`).
- **The erase path exists and is enumerated.** `src/lib/hosted/localPrivacy.ts:19-27` lists
  `PRIVATE_DATABASES`, including `'gimpshop-agent-run-history'`, with the comment
  "agent run history (which retains the user's own typed goal text) … None of them has another
  cleanup path." `localPrivacy.test.ts:90-98` pins the **exact ordered list**.

The corresponding `docs/AUTOMATION.md:812` sentence is the public statement of the same rule: the
goal text "is local-only, user-authored text: it is never uploaded, never added to receipts or
handoffs, and is deletable."

The relevant `AGENTS.md` clauses are `:395-403` (nothing uploaded without explicit per-project
opt-in; recovery data and handles "never leave the device under any circumstances") and `:404-413`
(the Cloud-backup exception, scoped to project metadata and snapshot archives). An Assignment brief
is neither project metadata nor a snapshot archive, so it is **outside** the opt-in exception.

### 1F — The draft-only handoff seam already exists

- `src/lib/agentWorkspaceGoalDraft.ts` is a 97-line, zustand-only mailbox. Header `:12-18`:
  "Publishing a draft starts nothing. No run begins, no plan is prepared, no consent is granted, and
  no authority of any kind is transferred." `publishAgentWorkspaceGoalDraft` `:84`,
  `consumeAgentWorkspaceGoalDraft` `:89`, `AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP = 2_000` `:35`. Its
  header at `:20-25` forbids importing anything from `src/lib/automation/agent/**` or
  `src/ui/automation/**` because the palette sits on the eager boot path. **AX5 owns this file.**
- `src/app/creativeStudioAgentRunHandoff.ts` is the worked example of a *non-workspace* surface
  starting a segment: `:198` calls `(runtime.publishDraft ?? publishAgentWorkspaceGoalDraft)(text)`
  then `:203` calls `(runtime.openWorkspace ?? openAgentWorkspace)()`, where `openAgentWorkspace` is
  `src/lib/agentWorkspaceLayout.ts:208`. Its doc comment at `:211-217` states the boundary: "It
  **drafts and starts nothing**."
- `src/app/interactiveAgentRunRecoveryBridge.ts` (55 lines) is the worked example of a single-use,
  foreground-only, authority-free locator handed from a non-workspace surface into the mounted
  workspace: `{ jobId, checkpointDigest, authorityGranted: false }`, `enqueue…` `:29`,
  `subscribe…` `:40`.

Between them, these three modules mean **AX6 needs zero `AgentRunWorkspace.tsx` edits to start a
segment**, and one small bridge module for AX9 to call on the way out.

### 1G — The Project Hub, and why AX6 does not add a fourth section

- `src/ui/hub/hubModel.ts:27-31` declares `HUB_SECTION_METAS` as exactly three entries
  (`projects` / `recents` / `start`), consumed by `ProjectHub.tsx:422`, `:595`, `:630`.
- `src/ui/hub/hubModel.test.ts:26-33` pins both the section list **and** the label list by exact
  array equality.
- `nextHubSection` (`hubModel.ts:88-108`) does modular roving over that array; `initialHubSection`
  (`:40-42`) is a binary projects/start decision.
- `data-hub-section="…"` is asserted in **eight** e2e files (`automation-jobs.home-library`,
  `home-library`, `ai-treatment.home-library`, `projects-browser.home-library`,
  `local-region-cleanup.home-library`, `ux-intuitiveness`, and others).

But there is a sibling shape that costs none of that: `src/ui/hub/ContinueStrip.tsx` (53 lines)
renders "above the active pane in every hub section" (`:12-18`), is a plain `<section>` with
`data-hub-continue="true"` (`:30`), and returns `null` when it has nothing to show (`:22-24`). And
the hub already lazy-loads: `ProjectsSection.tsx:61` is
`lazy(() => import('@/ui/projects/ProjectDetail')…)`.

### 1H — The bundle constraint is the sharpest thing in this lane

- `scripts/check-bundle-budget.ts:186-197`: `BOOT_GZIP_BUDGET_BYTES = 522 * KB`,
  `PRECACHED_JS_GZIP_BUDGET_BYTES = 1118 * KB`, `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB`,
  `NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 220 * KB`. Measured (PLAN.md:10060-10063): agent
  on-demand 280.40/300 (**19.6 kB**), install-precache 1117.30/1118 (**0.34 kB**), boot 521.09/522
  (**0.92 kB**).
- **On-demand roots are matched by exact chunk NAME, not by directory.**
  `scripts/chunk-policy.ts:38-54` is `AGENT_RUN_ON_DEMAND_CHUNK_NAMES`, and its header at `:32-36`
  explains why a prefix rule was rejected. `PRECACHE_ON_DEMAND_PATH_SEGMENTS`
  (`check-bundle-budget.ts:471-491`) is the emitted-path exclusion list; **`agent-project-lazy/` is
  not in it today** — AX3 (Round 0) reserves it.
- Therefore: **any module this lane emits into `assets/` is charged against a 0.34 kB fence and will
  turn the gate red.** There are exactly two safe outcomes: the modules land in AX3's reserved root,
  or nothing in the boot graph reaches them at all and Rollup emits zero bytes for them. §3.5 makes
  that a designed fallback rather than an accident.

### 1I — Files this lane must NOT trip

- `AgentRunWorkspace.regions.test.ts` scans `AgentRunWorkspace.tsx` plus non-test `.tsx` files under
  `src/ui/automation/runWorkspace/` only (`:17-31`), and pins a `REGION_MEMBERSHIP` matrix at
  `:41-68`. AX6 creates no file in that directory, so it is out of that universe entirely.
- `scripts/check-docs.ts:33-37`: every directory whose depth below `src/` is ≤ 2, **plus** every
  direct child of `src/lib/automation`, must appear in `AGENTS.md`'s `## Directory layout`.
  **A new `src/lib/automation/<anything>/` directory would force an `AGENTS.md` edit — which is
  AX4's file.** AX6 therefore creates no new directory under `src/lib/automation`.
- `scripts/check-ui-contract.ts` bans opacity modifiers on bare-`var()` semantic tokens (rule 5,
  `:201-215`) and low-contrast pairings (`:252-267`). New hub markup must use plain token classes.

### 1J — "Assignment" is a taken word in this tree

`grep -rni assignment src/` returns only *parameter* assignments: `ReviewedProcedureWorkspace.tsx:120`
(`parameters: lineage.assignments`) and `FullProjectRequestWorkspace.tsx:306`/`:1216-1222`
(`procedureSkillAssignments`). There is **no** durable delegation object named Assignment anywhere.
The neighbouring `FullProjectRequestWorkspace` / `projectIntentPlan` surface is a *batch treatment
plan* authoring flow, not this. Use the `AgentAssignment*` prefix everywhere and never export a bare
`Assignment` symbol.

---

## 2. Authority

**This lane mints no ADR. It implements against ADR 0058, drafted by AX4 in Round 0.**

`.codex/north-star-agent-experience.md:152` assigns 0058 to "**The Assignment**: a durable unit above
the run — what persists, what authority it carries (none), and that resume re-prepares and
re-consents", jointly to AX4/AX9. The ADR schedule at `:146` is binding: `0047-0053` are reserved for
Frontier M2-M7 and must not be taken; the highest in use is 0057
(`docs/adr/0057-layer-mask-goal-grammar.md` exists and is **Accepted**, `:3-9`). **Invent no ADR
number.**

**Before writing any code:** confirm `docs/adr/0058-*.md` exists and is Accepted. If it does not
exist, **stop and escalate to the orchestrator.** Do not draft it yourself — AX4 writes the eight
Round-0 ADRs as one coherent authority round precisely so six lanes do not each invent consent
policy in parallel (`north-star:139-140`). Do not edit it either; it is not in §4.

What ADR 0058 must have decided, and what your implementation must therefore be able to point at:

1. That an Assignment is a **container with no execution authority** — it stores no consent, no
   allowlist grant, no approved plan, no proposal, no preview authority, and no reusable digest.
2. That **every segment re-prepares and re-consents**: starting segment N+1 goes through the exact
   same preflight, exact-preview, policy, and human-review path as segment 1.
3. **What persists**: brief text, constraints, success checks, scope reference, lifecycle state, and
   a bounded chain of segment references — and that the brief is **local-only user-authored text**
   under the `agentRunHistoryStore` posture, not receipt/export/backup material.
4. That the Assignment **is not** a Jobs record: it does not extend
   `interactive-agent-run-v1`, take a lease, or acquire a fencing epoch.

If your reading of the landed 0058 contradicts any of the four, **the ADR wins**; record the
divergence as a deviation blockquote and build what the ADR says.

**No amendment to ADR 0025** (budget kind, never a figure) is needed or permitted here: an
Assignment carries no cost surface. That is AX8's fight, under ADR 0059.

---

## 3. The decision

Everything in §3 is *suggested* except where it restates §2 or a hard constraint. Deviate with
justification, recorded as a blockquote in this file.

### 3.1 The record — `AgentAssignmentRecordV1`

> **DEVIATION (implementation, 2026-08-27): the field is `executionAuthority: 'none'`, not
> `authority: 'none'`.** ADR 0058 decision 2 requires "a literal `executionAuthority: 'none'`
> member" mirroring `interactiveRunCheckpoint.ts:90`, and §2 makes the ADR controlling. The
> parse guard is `agentAssignmentRecord.ts:222-228` and the parsed value flows into the body
> so the guard is a single point of refusal, not shadowed by the digest seal.

> **DEVIATION (implementation, 2026-08-27): `assertDurableAutomationMetadataSafe` is not
> used.** It lives only in `src/lib/automation/project/jobs/types.ts`, and §3.7's boundary
> test (this spec's own) forbids these modules importing from `project/jobs/*` — the spec
> self-contradicts. Built instead: the history-store posture (`agentRunHistoryStore.ts`),
> which is what §1E named as the precedent — every string passes
> `safeAgentRunGoalTextV1`/closed grammars, every record passes `readExactDataRecord`
> exact-key parsing, and the whole body canonicalizes under a byte budget
> (`agentAssignmentRecord.ts:122-127`). The bearer-token surface the jobs helper adds is
> unreachable here: no field admits free text outside the goal grammar.

New module `src/lib/automation/agent/agentAssignmentRecord.ts`. Closed, versioned, bounded,
digest-sealed; parsed by `readExactDataRecord` with a frozen required-key list, exactly as
`interactiveRunCheckpoint.ts:163-183` does. Suggested body:

```ts
export const AGENT_ASSIGNMENT_VERSION = 'agent-assignment-v1' as const;
export const MAX_AGENT_ASSIGNMENT_TITLE_CHARS = 120;
export const MAX_AGENT_ASSIGNMENT_BRIEF_CHARS = 2_000;   // == AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP
export const MAX_AGENT_ASSIGNMENT_CLAUSES = 8;           // constraints, and separately successChecks
export const MAX_AGENT_ASSIGNMENT_CLAUSE_CHARS = 200;
export const MAX_AGENT_ASSIGNMENT_SEGMENTS = 32;
export const MAX_AGENT_ASSIGNMENT_RECORD_BYTES = 16 * 1_024;

export interface AgentAssignmentRecordV1 {
  readonly version: typeof AGENT_ASSIGNMENT_VERSION;
  readonly id: string;                 // `assignment-<uuid>`, closed pattern
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly title: string;              // LOCAL-ONLY, operator-authored
  readonly brief: string;              // LOCAL-ONLY, operator-authored goal text
  readonly constraints: readonly string[];
  readonly successChecks: readonly string[];
  readonly scope: AgentAssignmentScopeV1;
  readonly lifecycle: 'draft' | 'active' | 'parked' | 'closed';
  readonly segments: readonly AgentAssignmentSegmentV1[];
  /** A parsed Assignment is a container and can never grant execution. */
  readonly authority: 'none';
  readonly recordDigest: string;
}
```

- `title` / `brief` / each clause validate through **`safeAgentRunGoalTextV1`**
  (`agentRunProtocol.ts:328`) — the same NFKC + forbidden-character grammar the history store uses at
  `agentRunHistoryStore.ts:73`. Do not write a second grammar.
- `scope` is a closed union, correlation only, deliberately narrower than `AutomationJobTarget`
  (`jobs/types.ts:64-68`): `{ kind: 'active-document' } | { kind: 'project'; projectId: string }`.
  No attachments, no handles, no witnesses — a scope reference is **not** a source binding and grants
  nothing.
- `authority: 'none'` is a literal, checked on parse (mirroring `interactiveRunCheckpoint.ts:465`),
  not merely typed.
- `recordDigest` is `digestCanonicalJson(body, BUDGET, { domain: 'gimpshop/agent-assignment/v1' })`,
  mirroring `:492-494`. Parse recomputes and compares (mirroring `:581`).
- The whole record passes `assertDurableAutomationMetadataSafe` before it is stored and again when it
  is read back, and canonicalizes under a `MAX_AGENT_ASSIGNMENT_RECORD_BYTES` budget. Oversized is
  **rejected, never truncated** (`agentRunHistoryStore.ts:56-57`).

### 3.2 Storage scope — say this out loud, in the module header

The brief text is durable, local, user-authored text. Copy the `agentRunHistoryStore.ts:9-20` header
form and state, as an enforceable list:

- It lives **only** in a client-only IndexedDB database, `gimpshop-agent-assignments`, exactly like
  `gimpshop-agent-run-history`.
- It is **never uploaded.** It is not project metadata and not a snapshot archive, so it is outside
  the ADR 0002 Cloud-backup opt-in enumerated at `AGENTS.md:404-413`. Standalone builds have no
  upload path at all (`AGENTS.md:394`).
- It **never enters a receipt, a run-history row, a procedure export, a handoff artifact, a
  `.gimpshop` archive, the automation manifest, or a job plan.** Note `docs/AUTOMATION.md:849`
  already pins the neighbouring rule for procedure titles: "the goal text is never exported."
- It is **deletable**: a per-assignment delete, and the account-level erase in
  `localPrivacy.ts` — which means `'gimpshop-agent-assignments'` **must** be added to
  `PRIVATE_DATABASES` (`localPrivacy.ts:19-27`) in this lane, or the brief becomes the first durable
  user text in the tree with no cleanup path. This is not optional.
- **The one honest exception, stated plainly and not hidden:** the brief *does* reach a provider when
  the operator starts a segment — because it is drafted into the goal composer and then goes through
  the ordinary, unchanged goal path. It travels **only** by that route, only after the operator has
  seen it in the composer, and only under the existing preflight/consent/review machinery. It never
  travels from the store directly.

### 3.3 Lifecycle and segments

> **DEVIATION (implementation, 2026-08-27): the "segment ends non-terminally → parked"
> trigger is not implemented in this lane.** Classifying workspace terminal status codes as
> terminal-vs-non-terminal requires the workspace's status vocabulary, which lives in the
> `AgentRunWorkspace` graph this lane may not import. Shipped behaviour: a witnessed close
> (`recordAgentAssignmentSegmentOutcome`) leaves the lifecycle `active`; `parked` is reached
> by the operator gesture (`setAgentAssignmentLifecycleV1`), which also sweeps a pending
> segment closed as `segment-unwitnessed`. The `active → parked` row stays in the table and
> in `canAgentAssignmentLifecycleTransitionV1`; wiring an automatic park on a non-terminal
> segment end is part of the AX9 handoff.

`draft → active → parked → closed`. Suggested transition table (pure function, unit-tested):

| from | to | trigger |
| --- | --- | --- |
| `draft` | `active` | first segment start |
| `draft` | `closed` | operator discards |
| `active` | `parked` | operator parks, or a segment ends non-terminally |
| `active` | `closed` | operator closes |
| `parked` | `active` | next segment start |
| `parked` | `closed` | operator closes |
| `closed` | — | terminal; no reopen |

`closed` is terminal on purpose: a reopenable terminal state makes segment accounting
non-monotonic, and monotonicity is the property that lets the store refuse a stale writer
(`checkpointAdvancesMonotonically`, `database.ts:456-474`, is the precedent). Re-delegating a closed
Assignment creates a new one.

A segment reference is deliberately thin — **no receipt, no journal, no goal text, no digest reused
as authority**:

```ts
export interface AgentAssignmentSegmentV1 {
  readonly segmentId: string;            // `segment-<uuid>`
  readonly startedAt: number;
  readonly endedAt: number | null;       // null == pending
  readonly runKey: string | null;        // the workspace's run key, when witnessed
  readonly terminalStatus: string | null; // closed local vocabulary; null while pending
}
```

Two invariants, both mirroring shipped code:

1. **Append-only.** An update must preserve the existing `segmentId` prefix exactly — the same
   discipline as the journal-prefix check at `database.ts:470-472`.
2. **At most one pending segment, and it must be last** — the same discipline as
   `interactiveRunCheckpoint.ts:409-418`. Starting a new segment while one is pending closes the
   prior one as `terminalStatus: 'segment-unwitnessed'`, which is honest: the tab closed and we
   never saw how it ended. Do not invent a success or failure for it.

**Immutability after first segment:** once `segments.length > 0`, `brief` and `scope` are frozen.
An Assignment whose brief changes mid-chain turns its earlier segments into evidence for a different
task. Editing a live brief is AX10/AX15 territory (§5).

### 3.4 The store

> **DEVIATION (implementation, 2026-08-27): `localStorage` under `gimpshop:agentAssignments`,
> not a new IndexedDB database — ADR 0058 decision 4 wins, orchestrator-ruled on escalation.**
> The ADR explicitly rejects "a new IndexedDB database" because a `PRIVATE_DATABASES` append
> can be forgotten, while `clearGimpshopStorage` (`localPrivacy.ts:29-40`) erases every
> `gimpshop:`-prefixed key with zero edits elsewhere; `agentOperationPolicyStore.ts:1-14`
> made the same choice under ADR 0014. Consequences: the `localPrivacy.ts` and
> `localPrivacy.test.ts` entries are **dropped from §4** (no edit is needed for the erase
> path to cover the store); the IDB envelope, `byUpdatedAt` index, and DB-version items
> below do not apply; mutation M4 is replaced by M4' (see §7). Two orchestrator-added
> constraints are implemented and tested: the quota path fails closed and visible
> (`write-failed`, never silent), and reading never writes (a malformed value stays on
> disk; only the explicit `clearAllAgentAssignmentsV1` overwrites it). Everything else in
> this section — the cap of 50 with closed-only eviction, the result-union shape, CAS by
> `recordDigest`, fail-closed `unavailable` — ships as specced, transposed onto
> `localStorage`.

New module `src/lib/automation/agent/agentAssignmentStore.ts`, structurally a sibling of
`agentRunHistoryStore.ts`:

- `createAutomationIdbEnvelope` + `idbRequestResult` from `@/lib/automation/core/index`
  (`core/index.ts:1-8`).
- `AGENT_ASSIGNMENT_DB_NAME = 'gimpshop-agent-assignments'`, `..._DB_VERSION = 1`, store
  `assignments`, `keyPath: 'id'`, index `byUpdatedAt`.
- Cap: `MAX_AGENT_ASSIGNMENTS = 50`, with least-recently-updated eviction restricted to `closed`
  records. **An `active` or `parked` Assignment is never evicted**; at the cap, `create` returns
  `{ status: 'at-capacity' }` and the operator closes one. Silently evicting live delegated work is
  the failure mode this whole lane exists to prevent.
- Result unions mirror the history store's shape (`agentRunHistoryStore.ts:163-193`):
  `stored | duplicate | rejected-oversized | invalid | unavailable | conflict | at-capacity`.
- **Fail-closed, never fatal:** open/upgrade/blocked/timeout all surface as
  `{ status: 'unavailable', reason }`. An unavailable assignment store must never break the hub or a
  run.
- **Optimistic concurrency by digest**, not by lease: `update(id, expectedRecordDigest, next)`
  returns `'conflict'` on mismatch and `'invalid-transition'` when the lifecycle table or the two
  segment invariants are violated. This is the `updateInteractiveRunCheckpoint` contract
  (`database.ts:849-861`) transposed; do not import a coordinator.

### 3.5 The Project Hub entry point

> **DEVIATION (implementation, 2026-08-27): branch 2 taken — the strip ships unmounted and
> `ProjectHub.tsx` is untouched.** AX3's root exists (`agent-project-lazy` at
> `check-bundle-budget.ts:445,502,524` and the emitted-files probe at `vite.config.ts:166`),
> but **no `MANUAL_CHUNK_SOURCE_PINS` entry maps any source to the `agent-project` chunk
> name** (`grep -n "agent-project" vite.config.ts` hits only line 166), so a `lazy()` mount
> would emit `AssignmentsStrip-*.js` into `assets/` and charge the 0.33 kB install-precache
> fence. Writing the pin is a `vite.config.ts` edit — AX3's file, out of bounds here (the
> AX3×AX5 seam precedent: the lane that owns the modules writes the pin, but only when its
> spec grants it that file; this one does not). `AssignmentsStrip.tsx` + test ship anyway
> (zero emitted bytes — nothing in any entry graph imports them), so the follow-up is two
> small edits: the `agent-project` source pins in `vite.config.ts`, and the
> `lazy()`/`Suspense` mount beside `ContinueStrip` in `ProjectHub.tsx`.

**Suggested: a lazily-mounted `AssignmentsStrip`, sibling of `ContinueStrip` — not a fourth nav
section.** §1G is the argument: a fourth section means editing `hubModel.ts`, inverting a pinned
exact-array test at `hubModel.test.ts:26-33`, re-deciding `initialHubSection`, and standing in front
of eight e2e files. A strip costs one mount.

- `src/ui/hub/AssignmentsStrip.tsx`: `<section aria-label="Assignments" data-hub-assignments="true">`,
  one button per non-`closed` Assignment showing the title, the lifecycle state, and the segment
  count. Returns `null` when the list is empty or the store is unavailable (`ContinueStrip.tsx:22-24`
  is the precedent). Plain semantic token classes only (§1I).
- `ProjectHub.tsx` mounts it via `lazy(() => import('./AssignmentsStrip'))` inside
  `<Suspense fallback={null}>`, beside the existing `ContinueStrip` — the same idiom as
  `ProjectsSection.tsx:61`.
- Clicking a card calls the bridge's `startAgentAssignmentSegment(id)` (§3.6), which drafts and
  focuses. **It starts nothing.**

**The bundle contingency, stated as design rather than as an accident.** Install-precache headroom is
0.34 kB (§1H) and on-demand roots are matched by exact chunk name, which is AX3's file. So, in order:

1. If AX3 has landed `agent-project-lazy/` in `PRECACHE_ON_DEMAND_PATH_SEGMENTS` **and** a
   `manualChunks`/`chunkFileNames` rule maps this lane's modules to that root, mount the strip and
   verify with `npx vite-node scripts/check-bundle-budget.ts` after `npm run build`.
2. If it has not, **do not edit AX3's files and do not raise a fence.** Ship the record, the store,
   the bridge and their tests with **no hub mount**. With nothing in the boot graph importing them,
   Rollup emits zero bytes for them and every budget is untouched. Say so in the report as a
   handback, and leave a one-line `// AX6: hub mount deferred — see .codex/ax6-assignment-record.md §3.5`
   nowhere in the source (put it in the report only; a comment that names a spec file is not a seam).

Raising a fence because a feature grew is the named anti-pattern (`north-star:82-83`).

### 3.6 The AX9 seam — specified here, wired there

New module `src/app/agentAssignmentSegmentBridge.ts`, modelled on
`interactiveAgentRunRecoveryBridge.ts` (module-level foreground state, one-shot consume, a
test-reset export). Suggested surface:

```ts
/** Drafts the brief and focuses the workspace. Starts nothing, grants nothing. */
export async function startAgentAssignmentSegment(assignmentId: string): Promise<AgentAssignmentSegmentStartResultV1>;

/** One-shot read for the workspace side: which Assignment (if any) this run belongs to. */
export function consumeBoundAgentAssignmentSegment(): { assignmentId: string; segmentId: string } | null;

/** Best-effort terminal write. Never throws; a store failure can never affect a run. */
export function recordAgentAssignmentSegmentOutcome(input: {
  readonly assignmentId: string;
  readonly segmentId: string;
  readonly runKey: string;
  readonly terminalStatus: string;
  readonly endedAt: number;
}): void;
```

`startAgentAssignmentSegment` does, in this order: load and parse the record → refuse if `closed` →
refuse if the goal composer is occupied (the Studio handoff's `resume-required` precedent,
`creativeStudioAgentRunHandoff.ts:196`) → append a **pending** segment and set lifecycle `active` →
`publishAgentWorkspaceGoalDraft(brief)` → `openAgentWorkspace()`. Errors return a coded result; none
throws.

**AX9's wiring instruction, to be restated verbatim in your report.** The insertion point is the
run-history append effect at `AgentRunWorkspace.tsx:7161-7222`, beside `store.append(entry)` at
`:7218`, where `pending.runKey` and `statusCode` are already in scope:

```
AX9: after the existing best-effort history append, call
recordAgentAssignmentSegmentOutcome({ assignmentId, segmentId, runKey: pending.runKey,
terminalStatus: statusCode, endedAt: now() }) using the pair returned by
consumeBoundAgentAssignmentSegment() at run start. Fire-and-forget, inside the same
try/catch posture — a bridge failure must never affect the run outcome.
```

**AX6 does not perform this edit and must not claim the chain closes.** Until AX9 lands, a segment is
recorded on *start* and left pending; the next start closes it as `segment-unwitnessed`. That is a
real, testable behaviour and an honest partial. Say it in the report.

### 3.7 The authority boundary, held as a test

New `src/lib/automation/agent/agentAssignmentBoundary.test.ts`: a source-text scan (the eight
existing scanners are the precedent) asserting that `agentAssignmentRecord.ts`,
`agentAssignmentStore.ts` and `agentAssignmentSegmentBridge.ts` import **nothing** from
`agentExecutionPolicy`, `agentProviderTurn`, `agentToolSurface`, `agentTrustPolicy`,
`agentAuthorityProfile`, or `project/jobs/*`, and that the string `'none'` remains the only accepted
value of `authority`. Scan the real files by path; do not scan a fixture.

### 3.8 Deliberately NOT done

- **No brief editing while active** (frozen after the first segment, §3.3).
- **No machine-checkable success criteria.** `successChecks` is operator prose. Numeric verdicts are
  AX22's lane, and `agentOutcomeAssertion.ts:90-93` already carries a written rationale for what is
  and is not an outcome target.
- **No queue, no inbox, no attachments.** AX5 owns the brief object and its FIFO inbox.
- **No cross-document fan-out.** `agentAuthorityProfile.ts:7,47` makes that an authority change under
  ADR 0060 (AX17).
- **No resume-continues-instead-of-clears.** `AgentRunWorkspace.tsx:7308-7317` is AX9's.
- **No cost, token, or spend surface.** ADR 0025 and two guard tests
  (`agentRunBurndown.test.ts:508,516`) forbid it; AX8 owns the amendment.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these. Everything else in the repository — including
`AgentRunWorkspace.tsx`, the three region files, `AgentRunWorkspace.regions.test.ts`,
`src/lib/agentWorkspaceGoalDraft.ts`, `src/lib/automation/project/jobs/**`, `scripts/chunk-policy.ts`,
`scripts/check-bundle-budget.ts`, `vite.config.ts`, `src/ui/hub/hubModel.ts`,
`src/ui/hub/hubModel.test.ts`, `AGENTS.md`, `docs/adr/**`, and `PLAN.md` — is **out of bounds**; if
you believe one must change, stop and say so in the report.

- `src/lib/automation/agent/agentAssignmentRecord.ts` *(new)*
- `src/lib/automation/agent/agentAssignmentRecord.test.ts` *(new)*
- `src/lib/automation/agent/agentAssignmentStore.ts` *(new)*
- `src/lib/automation/agent/agentAssignmentStore.test.ts` *(new)*
- `src/lib/automation/agent/agentAssignmentBoundary.test.ts` *(new)*
- `src/app/agentAssignmentSegmentBridge.ts` *(new)*
- `src/app/agentAssignmentSegmentBridge.test.ts` *(new)*
- `src/ui/hub/AssignmentsStrip.tsx` *(new)*
- `src/ui/hub/AssignmentsStrip.test.tsx` *(new)*
- `src/ui/hub/ProjectHub.tsx` *(the lazy mount only — §3.5)*
- `src/lib/hosted/localPrivacy.ts` *(one entry in `PRIVATE_DATABASES` only)*
- `src/lib/hosted/localPrivacy.test.ts` *(the ordered-list assertion only)*
- `docs/AUTOMATION.md` *(one new subsection, appended at the end of the existing Agent Run material;
  keep the insertion point single and contiguous so a Round-1 sibling merge is trivial)*
- `CHANGELOG.md` *(`[Unreleased]` only)*
- `.codex/ax6-assignment-record.md` *(deviation blockquotes only)*

## 5. Out of scope — with reasons

1. **`AgentRunWorkspace.tsx` and the three regions.** AX9 owns them in Round 2, and the file is 8,060
   lines with no extension seam (`north-star:100-109`). Two lanes editing it is the program's named
   contention unit.
2. **Any Jobs-DB schema change.** `decodeAutomationJobPlan` compares an `interactive-agent-run-v1`
   plan to `createInteractiveAgentRunJobPlan()` by canonical JSON (`types.ts:700-705`), and
   `AUTOMATION_JOBS_DB_VERSION = 4` is shared with the batch coordinator. There is no field to add.
3. **Reserving or renaming a `*-lazy/` root.** AX3 owns `chunk-policy.ts`, `vite.config.ts`, and
   `check-bundle-budget.ts`. Editing them from here double-books Round 0's only reason to exist.
4. **Drafting or editing ADR 0058.** AX4 writes the Round-0 authority set as one coherent round
   (`north-star:139-140`). Implement against it; escalate if it is missing.
5. **A fourth hub nav section.** `hubModel.test.ts:26-33` pins the exact three-element section and
   label arrays, `nextHubSection` does modular roving over them, and `data-hub-section` is asserted
   in eight e2e files. The cost is out of proportion to the benefit; §3.5's strip is the cheap shape.
6. **A new e2e spec.** The hub mount is contingent (§3.5) and a Playwright spec pinned to a surface
   that might legitimately be withheld is worse than none. Do the **live in-browser exercise**
   required by `north-star:283` and report exactly what you observed; propose the spec as follow-up.
7. **Machine-checkable success assertions.** AX22, and `agentOutcomeAssertion.ts:90-93` deliberately
   excludes histogram bins and chroma percentiles with a written rationale — widening that is an ADR
   amendment, not a lane.
8. **Any provider-visible field.** Nothing in this lane crosses the wire.
   `agentPolicyFeedback.ts:1-9` is ADR 0031's closed vocabulary; no hint id is minted here.
9. **Editing `src/lib/agentWorkspaceGoalDraft.ts`.** AX5 owns it. Call
   `publishAgentWorkspaceGoalDraft` — the exported function is already the seam
   (`creativeStudioAgentRunHandoff.ts:198` proves it).
10. **Migrating existing run-history rows into Assignments.** Tempting and wrong: a history row's
    `goalText` is evidence of a past run, not of a delegation the operator ever named. Inventing
    Assignments retroactively fabricates intent.

## 6. Acceptance criteria

1. **`agent-project-lazy` (or AX3's actual name) was checked before any UI was written.**
   *Check:* `grep -n "agent-project-lazy" scripts/check-bundle-budget.ts scripts/chunk-policy.ts` —
   the report states the result and which branch of §3.5 was taken.
2. **`AgentAssignmentRecordV1` carries `authority: 'none'` as an enforced literal.**
   *Check:* `grep -n "authority" src/lib/automation/agent/agentAssignmentRecord.ts` shows the parse
   guard, and a test asserts `parse({ …body, authority: 'granted' })` is `null`.
3. **The record parser is exact-key.** *Check:* a test asserts that a body with one extra own
   property fails to parse; `grep -n "readExactDataRecord" src/lib/automation/agent/agentAssignmentRecord.ts`
   shows the required-key list is a frozen array.
4. **The brief validates through `safeAgentRunGoalTextV1`, not a new grammar.**
   *Check:* `grep -n "safeAgentRunGoalTextV1" src/lib/automation/agent/agentAssignmentRecord.ts`
   returns a hit; `grep -rn "normalize('NFKC')" src/lib/automation/agent/agentAssignment*.ts` returns
   none (no second implementation).
5. **`'gimpshop-agent-assignments'` is in the account-erase list.**
   *Check:* `grep -n "gimpshop-agent-assignments" src/lib/hosted/localPrivacy.ts src/lib/hosted/localPrivacy.test.ts`
   returns one hit in each, and the test's ordered array matches the source array.
6. **Segments are append-only and at most one is pending, last.**
   *Check:* two named tests exist; and mutations M2 and M6 in §7 were performed and went red.
7. **`brief` and `scope` are frozen once `segments.length > 0`.**
   *Check:* a named test; and mutation M3 went red.
8. **No authority import reaches the assignment modules.**
   *Check:* `npx vitest run src/lib/automation/agent/agentAssignmentBoundary.test.ts` passes, and
   mutation M5 made it red.
9. **The bridge starts nothing.** *Check:*
   `grep -rn "publishAgentWorkspaceGoalDraft\|openAgentWorkspace" src/app/agentAssignmentSegmentBridge.ts`
   returns exactly those two effects, and `grep -rn "agentExecutionPolicy\|agentProviderTurn\|consent"
   src/app/agentAssignmentSegmentBridge.ts` returns nothing.
10. **`AgentRunWorkspace.tsx` is byte-identical to `main`.**
    *Check:* `git diff --stat main -- src/ui/automation/` is empty.
11. **The gate battery.** `npm run lint` (0 errors; **33 warnings is the ceiling and must not grow**)
    · `npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism` ·
    `npx vite-node scripts/check-bundle-budget.ts` (**no npm alias exists; it must follow `build`**)
    · `npm run docs:check` · `npm run automation:check` · `npm run automation:artifacts:check` ·
    `npm run agent:parity:check` · `npm run ui:contract:check`.
    *Check:* the report quotes each command's final line and the new test-file / test counts against
    the baseline of **871 files / ~11,158 tests / 1 skip**. **Never run `test:e2e:agent-run:live`** —
    it is billed.
12. **A live in-browser exercise happened.** *Check:* the report describes creating an Assignment,
    reloading the tab, seeing it again, starting a segment, and confirming the brief appeared in the
    goal composer with **no run started and no consent granted** — or states that §3.5 branch 2 was
    taken and the strip was not mounted.
13. **`docs/AUTOMATION.md` states the storage scope** in the §3.2 terms, including the honest
    composer exception. *Check:* the new subsection exists and names
    `gimpshop-agent-assignments` and the word "deletable".
14. **No agent command or op was added, removed, or re-keyed**, so no parity tier is needed
    (`docs/agents/spec-authoring.md:56-66`). *Check:* `npm run agent:parity:check` passes with no
    decisions-table edit in the diff.

## 7. Verification

Run the battery yourself (AGENTS.md requires a coding agent to finish typecheck + the full serial
Vitest suite green), then produce the mutation evidence below. **A new assertion that has never been
red is not trusted here.** For each: make the exact edit, run the named command, quote the failing
assertion text, then **restore byte-identically** and re-run to green.

- **M1 — authority literal.** In `agentAssignmentRecord.ts`, change the `authority` check to accept
  any string. *Expected red:* the criterion-2 test, on `parse({ …, authority: 'granted' })`
  returning a record instead of `null`.
- **M2 — prefix rewrite.** In `agentAssignmentStore.ts`, delete the append-only segment-prefix check.
  *Expected red:* the store test that rewrites an earlier `segmentId` and expects
  `{ status: 'invalid-transition' }`.
- **M3 — brief mutability.** Remove the `segments.length > 0` freeze on `brief`. *Expected red:* the
  criterion-7 test.
- **M4 — erase coverage.** Delete `'gimpshop-agent-assignments'` from `PRIVATE_DATABASES`
  (`localPrivacy.ts:19-27`). *Expected red:* the ordered-array assertion in `localPrivacy.test.ts`
  (the shipped one at `:90-98` is the model). This is the mutation that proves the privacy claim is
  enforced rather than asserted in prose.

> **DEVIATION (implementation, 2026-08-27): M4 is replaced by M4' under the §3.4 storage
> deviation** (no `PRIVATE_DATABASES` entry exists to delete). **M4':** strip the
> `gimpshop:` prefix from `AGENT_ASSIGNMENT_STORAGE_KEY` in `agentAssignmentStore.ts`.
> *Expected red, twice:* the literal-prefix pin in `agentAssignmentStore.test.ts`
> ("stores under a 'gimpshop:'-prefixed key") **and** the behavioural erase test ("is
> erased by eraseLocalWorkspaceData"), which seeds a fake `window.localStorage` with the
> key and requires `eraseLocalWorkspaceData()` to remove it via the prefix mechanism —
> the assertion that survives a refactor of `isGimpshopKey`.
- **M5 — authority import.** Add an unused
  `import { AGENT_TOOL_NAMES } from './agentToolNames';` — or, better, an import from
  `agentExecutionPolicy` — to `agentAssignmentRecord.ts`. *Expected red:*
  `agentAssignmentBoundary.test.ts`. (Lint will also fail on the unused binding; the boundary test is
  the named red and must fire on its own.)
- **M6 — pending ordering.** Allow a pending segment at a non-final index. *Expected red:* the
  ordering test. If it does **not** go red, say so plainly — it means the invariant is only typed,
  not proven, and the fix is a better test, not a quieter report.
- **M7 — one-shot consume.** Make `consumeBoundAgentAssignmentSegment` not clear its state.
  *Expected red:* the bridge test asserting a second consume returns `null`. This is the guard that
  stops one segment's binding leaking into the next run.
- **M8 — bound.** Raise `MAX_AGENT_ASSIGNMENT_SEGMENTS` from 32 to 64 without touching tests.
  *Expected red:* the bound test. If nothing goes red, the caps are decorative — report that.

**What this proof does NOT establish — restate these as non-claims in your report:**

- **It does not prove a segment chain ever closes.** Nothing calls
  `recordAgentAssignmentSegmentOutcome` until AX9 wires §3.6. Terminal statuses in the shipped app
  are written only by the next segment's `segment-unwitnessed` sweep.
- **It does not prove the brief never leaves the device.** It proves no code path *in the scanned
  modules* sends it, and that the store's database is on the account-erase list. The negative is
  scoped to what the boundary test scans.
- **It does not prove IndexedDB behaviour outside the test envelope** — Safari, private windows,
  quota exhaustion, and cross-tab races are unexercised. The `'unavailable'` and `'conflict'` paths
  are proven by fake-IDB tests only.
- **It does not prove the hub strip works at 375 px or under a screen reader.** AX33 owns touch
  review; this lane's browser exercise is desktop and manual.
- **It measures nothing about the bundle unless the mount shipped.** If §3.5 branch 2 was taken, the
  budget numbers in your report are unchanged baselines, not evidence about this lane's bytes.
- **Vitest and the gate battery green say nothing about the `shipped`, `live`, `agentic`, or default
  Playwright configs** — they were not run.
- **It says nothing about whether an Assignment makes delegation feel better.** No telemetry and no
  usability instrument exists here, and none is in scope.

## 8. Risks / known failure modes

1. **AX3's root does not exist or does not cover these filenames.** Then the strip cannot mount
   without charging a 0.34 kB fence. §3.5 branch 2 is the designed answer; the failure mode is a lane
   that "just this once" edits `check-bundle-budget.ts`. Do not.
2. **ADR 0058 has not landed.** The lane then has no authority statement to implement against. Stop
   and escalate (§2); do not draft it, and do not build the record on the assumption that AX4 will
   agree with §3.
3. **Someone tries to fit the Assignment into the Jobs record.** It looks like the natural home and
   is byte-blocked: `types.ts:700-705`. The second-order version is adding a store to
   `gimpshop-automation-jobs` and bumping `AUTOMATION_JOBS_DB_VERSION`, which silently affects the
   batch coordinator.
4. **The brief quietly becomes authority.** The likely shapes: storing the goal *digest* alongside
   the text and using it to skip a re-preflight; caching a scope's source witness; keeping the last
   segment's `runKey` and treating it as a live run. All three are ADR 0058 violations. The record
   holds no digest of anything but itself.
5. **A new directory under `src/lib/automation/` trips `check-docs`.** `check-docs.ts:33-37` requires
   direct children of `src/lib/automation` to be listed in `AGENTS.md`'s `## Directory layout`, and
   `AGENTS.md` is AX4's. §4 puts every library module in the existing `agent/` directory for exactly
   this reason.
6. **`localPrivacy.test.ts` pins an ordered array.** Adding the database in one file and not the
   other produces a confusing red in a file that looks unrelated to this lane. Edit both, in the
   same commit.
7. **Naming collision with procedure-parameter "assignments"** (`FullProjectRequestWorkspace.tsx:306`,
   `ReviewedProcedureWorkspace.tsx:120`). Always `AgentAssignment*`; never a bare `Assignment` export
   and never `assignments` as a variable name in a procedure-adjacent file.
8. **The hub is boot-critical.** A static import of the store from `ProjectHub.tsx` pulls the whole
   assignment graph — and potentially the automation core — into the 0.92 kB boot headroom. The mount
   must be `lazy()` + `Suspense`, matching `ProjectsSection.tsx:61`.
9. **Eviction eats live work.** An LRU that can evict an `active` Assignment destroys exactly the
   thing being promised. §3.4 forbids it; a reviewer should check the eviction predicate first.
10. **Test churn in the three named places** — `agentProviderTurn` snapshots, receipt parity, the
    `AgentRunWorkspace` suites. This lane should touch none of them. If one moves, something is
    wrong: stop and report rather than regenerating a snapshot.

## 9. Report

Return, in your closing summary:

1. Per-file diff summary for every path in §4, and an explicit statement that
   `git diff --stat main -- src/ui/automation/` is empty.
2. Which §3.5 branch you took, with the `grep` output for `agent-project-lazy` that decided it, and —
   if you mounted the strip — the four bundle numbers from
   `npx vite-node scripts/check-bundle-budget.ts` (boot, install-precache, agent on-demand, non-agent
   on-demand) against the baselines in §1H.
3. All eight mutation results, each with the quoted failing assertion text — or, for any that did not
   go red, the explicit statement that it did not and what that means about the invariant.
4. The final line of every command in criterion 11, plus the new test-file and test counts against
   871 / ~11,158 / 1 skip, plus the lint warning count against the 33 ceiling.
5. What you observed in the live in-browser exercise (criterion 12), in your own words, including
   what you did *not* manage to observe.
6. **The AX9 handoff, verbatim**: the §3.6 wiring instruction, the exact insertion point
   (`AgentRunWorkspace.tsx:7161-7222`, beside `store.append(entry)` at `:7218`), and the exported
   bridge signatures AX9 will call.
7. Every deviation you recorded as a blockquote in §1, restated.
8. Every non-claim from §7 restated in your own words — especially that the segment chain does not
   close until AX9 lands.
9. The `PLAN.md` paragraph the orchestrator should apply, in the
   `## Agent-experience AX6 — The Assignment record (2026-08-27) <emoji>` heading form
   (`PLAN.md:9386` is the `## Frontier-agency M1 —` precedent). **Do not write it into `PLAN.md`.**
10. Anything you deliberately did not do, and why — a spec's "say so rather than half-landing it"
    clause is binding (`docs/agents/spec-authoring.md:51-53`).
