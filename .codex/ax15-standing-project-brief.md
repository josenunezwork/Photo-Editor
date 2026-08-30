# AX15 — The standing project brief, and a decision memory that outlives the run

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The owner's complaint is that handing the agent a project has too much friction. A large part of that
friction is *retyping*. Every run against a client folder begins by re-establishing the same context —
what this shoot is for, the look already settled on, the two things that were tried and rejected — into
a 2,000-character goal box that forgets all of it the moment the run clears. The house rules live in
the operator's head, and the agent is briefed from scratch forty times.

This lane writes the house rules down **once, on the project**, in the exact shape the app already
compiles for a different purpose. `src/app/creativeStudioAgentRunHandoff.ts:139-146` already emits a
labelled `Objective / Audience / Deliverables / Strategy / Keep / Avoid / Success checks` block into the
goal mailbox. That compiler is the proof the shape works end-to-end; what is missing is a *durable
place to keep it* and a *ledger of what was settled*. `LibraryProject` already carries free-form
`notes` (`src/lib/library/types.ts:218`, capped at 10,000 chars) — an unstructured field a person types
into and nothing reads. AX15 adds the structured sibling that a compiler can read.

It also deliberately does **not** build the thing the brief for this lane assumed was buildable. There
is no link from an open document back to the Library project that owns it —
`openLibrarySnapshotInTab(tileDocumentId, title)` (`src/ui/canvas/hooks/useDocumentIO.ts:2749-2751`)
takes no project id and records no provenance, and `LibraryProject` has no reverse pointer. "A run on a
document inherits its project's brief" cannot be resolved today by any code path. §1F records that
falsification; §3E ships the honest version (operator-initiated from the project surface, on the
precedent that already ships) and hands the provenance requirement back to the orchestrator.

---

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md` (especially the Library privacy posture at `AGENTS.md:398-417`), then
   `docs/agents/spec-authoring.md`, then `.codex/north-star-agent-experience.md` §2, §3 and §7, then
   `.codex/ax3-bundle-runway.md` §3.2-§3.4. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins
   and you stop and say so in your report.
2. **Rebase relationship.** **AX0 (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and AX2
   (`ax2-region-seam.md`) merge before this lane starts — rebase onto post-AX2 `main`.** AX3
   (`ax3-bundle-runway.md`) must also have landed: this lane emits into the `agent-brief-lazy/` root
   AX3 reserves (`ax3-bundle-runway.md:328`) and **must not** create it. AX4's ADR round has landed;
   AX15 mints none (§2). Rounds 1 and 2 are also upstream: AX5's brief queue is what removes the
   `resume-required` bounce this lane inherits (§1C), and AX10 owns `GoalComposer.tsx`.
3. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Put the
   paragraph you would have written into your final report.
4. **Do not touch any file outside §4 File ownership.** In particular: not `AgentRunWorkspace.tsx`, not
   anything under `src/ui/automation/runWorkspace/`, not `GoalComposer.tsx`, not `vite.config.ts`, not
   `scripts/check-bundle-budget.ts`, not `src/lib/hosted/syncEngine.ts`, not
   `src/lib/automation/project/memory/**`.
5. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. If a claim dies on contact, record it here as a
   dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line` and
   what you built instead. Do not silently substitute your own design.
6. **Never weaken a fail-closed test to make it pass.** This lane adds user-authored text to the set of
   bytes that can leave the device. Every guard it trips is a guard doing its job.
7. **Never delete an `eslint-disable` comment.** Several in this tree carry hand-written
   justifications.
8. **No new provider tool declaration** (north star §3.2; `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   at `agentProviderTurn.ts:502`, 18 in use). This lane needs none — it writes local storage and
   compiles text into the *existing* `request.goal` channel (`agentProviderTurn.ts:625`). If you find
   yourself wanting one, stop and escalate.

---

## 1. Evidence

### 1A — The schema already exists, and its real path is `src/app/`, not `src/lib/automation/studio/`

The brief for this lane guessed `src/lib/automation/studio/…`. The compiler is at
**`src/app/creativeStudioAgentRunHandoff.ts`** (227 lines).
`compileCreativeStudioAgentRunDraftV1` is declared at `:120` and its label table at `:138-147`:

```ts
for (const [label, value] of [
  ['Creative Studio Direction', directionName],
  ['Objective', objective],
  ['Audience', audience],
  ['Deliverables', deliverable],
  ['Strategy', strategy],
  ['Keep', keep],
  ['Avoid', avoid],
  ['Success checks', success],
] as const) if (!appendLine(lines, label, value)) return null;
```

So the ideation claim (`Objective/Audience/Deliverables/Keep/Avoid/Success-checks at ~:120-150`) is
**correct in substance and one line short in extent**: there are eight labels, not six — `Creative
Studio Direction` and `Strategy` were omitted from the claim — and the table is at `:139-146` inside a
function that starts at `:120`. Sources: `brief.objective`, `brief.audience`, `brief.deliverable`,
`direction.direction`, `direction.rationale`, `[...direction.hierarchy, ...brief.requiredCopy]`,
`brief.constraints`, `brief.acceptanceCriteria` (`:131-138`).

Three mechanics are worth copying verbatim, and this lane does. **`safeText` refuses, never redacts**
(`:96-99`): whitespace collapse, `…` for `...`, then `length <= 512 &&
inspectPortableStringSafety(normalized, 512).safe && !FORBIDDEN_AUTHORITY_TEXT.test &&
!LOCATOR_FILE_OR_OPAQUE_ID.test`, else `null` — the two regexes at `:60` and `:62` ban authority words,
reference ids, URLs, paths, filenames, UUIDs and long opaque ids. **`appendLine` is cap-aware and
returns `false` rather than truncating** (`:107-113`), and one `false` aborts the compile to `null`
(`:147`). **The cap is the goal mailbox's cap**: `CREATIVE_STUDIO_AGENT_RUN_DRAFT_CHAR_CAP =
AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP` (`:32`) = `2_000` (`src/lib/agentWorkspaceGoalDraft.ts:35`), itself
pinned to `AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP = 2_000` (`agentGoalPreflight.ts:58`).

### 1B — The `Avoid:` label is a live defect in shipped code, and it is the single most important fact in this spec

`goalHasDisallowedNegativeConstruction` (`src/lib/automation/agent/agentExecutionPolicy.ts:678-680`):

```ts
return /\b(?:do\s+not|don['’]t|dont|never|avoid|without|no|not|cannot|can['’]t|cant|except|unless|if|or|refuse|…)\b/u.test(normalizedGoal);
```

It is consulted by `normalizedPositiveGoal` (`:590-604`), which returns `null` on a hit — and
`normalizedPositiveGoal` is called at **16 sites** in that file (`:357, :634, :806, :842, :870, :882,
:899, :907, :1044, :1092, :1158, :1187, :1253, :1265, :1298`, plus its own declaration at `:590`). Each
call site is a goal-proof gate for a mutating tool class.

**Consequence:** any goal text containing the bare word `avoid`, `no`, `not`, `never`, `if`, `or`,
`without`, `except` or `unless` fails every one of those sixteen grammars. The Creative Studio compiler
emits a literal `Avoid: …` line at `creativeStudioAgentRunHandoff.ts:145`, so **a Studio-seeded goal
today cannot prove any of them.** That is a shipped bug in a file this lane does not own (§5.9); report
it, do not fix it here. For AX15 it is a design constraint: **the emitted label must not be `Avoid`,
and every operator line that trips the screen must be refused at authoring time, where the person can
still rephrase it.**

### 1C — The `resume-required` bounce, and why the publication path is already sanctioned

`handoffCreativeStudioDecisionToAgentRunV1` bounces at
**`creativeStudioAgentRunHandoff.ts:195-196`** (the brief's `~:195` is exact):

```ts
if (defaultLocked() || (runtime.isAgentRunLocked?.() ?? false)) return Object.freeze({ code: 'resume-required' });
```

with `defaultLocked()` at `:87-91` reading `useAgentWorkspaceStore.getState().liveRunGuard`, and the
goal-draft store's `pending !== null` and `composerOccupied`. A publish failure also returns
`resume-required` (`:198-201`). AX5's persisted FIFO inbox is what turns that bounce into a queue; until
it lands, AX15 inherits the refusal and says so in its own copy.

The publication mechanism itself is `publishAgentWorkspaceGoalDraft` + `openAgentWorkspace`
(`:203-205`), whose module contract is written out at `src/lib/agentWorkspaceGoalDraft.ts:12-19`:
"Publishing a draft starts nothing. No run begins, no plan is prepared, no consent is granted, and no
authority of any kind is transferred." That module is also deliberately import-free (`:20-26`: it must
not import `src/lib/automation/agent/**` or `src/ui/automation/**`, ADR 0024), which is why the cap is
written out as a literal there. **AX15 reuses this exact seam and inherits that contract.**

### 1D — Storage: `notes` exists; `brief` does not; the DB needs no version bump

- `LibraryProject` is `src/lib/library/types.ts:208-227` and **already carries `notes?: string`** at
  `:218` ("Free-form user notes, hard-capped at 10,000 chars", `:214-217`). Its doc comment at
  `:203-207` states the rule this lane rides: the IMP7 fields "are optional so v1 records load
  unchanged."
- Caps live at `libraryDb.ts:70` (`MAX_LIBRARY_PROJECT_NOTES_CHARS = 10_000`), `:68`
  (`MAX_LIBRARY_PROJECT_BYTES = 4 MiB`), `:66` (thumbnail bytes).
- Persistence: `libraryDb.ts:52` `DB_NAME = 'gimpshop-library'`, `:57` `DB_VERSION = 3`, `:58`
  `PROJECTS_STORE = 'projects'`. The version comment at `:53-57` — "Version 2 (IMP7) adds only optional
  fields to existing records — no new stores and no record rewrite" — means **an additive optional field
  needs no version bump.**
- `assertProjectStorable` (`:256-283`): distinct-message notes cap (`:261-263`), colorTag set
  (`:265-267`), `isLibraryProject` (`:269-271`), thumbnail cap (`:273-277`), then
  `projectMetadataBytes(project) > MAX_LIBRARY_PROJECT_BYTES` (`:279-281`). `projectMetadataBytes`
  (`:244-254`) is `JSON.stringify` of the whole record, so **a new field is charged to the 4 MiB budget
  automatically**.
- `isLibraryProject` (`:1373-1394`) is an **open** shape check: unknown keys are accepted and
  unvalidated. This lane must add its branch, in the style of `isLibraryProjectSyncMeta` (`:1355-1371`).
- `useLibraryStore.setProjectNotes` (`src/state/libraryStore.ts:510-519`) is the shape to copy —
  `slice(0, CAP)`, `mutateProject`, `bumpedUpdatedAt`, `applyProjectMutation`; its cap is re-asserted
  end-to-end at `libraryStore.test.ts:634-640`.

### 1E — The device boundary, precisely

`AGENTS.md:398-417` is the governing text. Two clauses matter:

- Notes-class metadata "stays in the `gimpshop-library` scope, never enters a project file, recipe,
  receipt, export, or Cloud backup, and travels only to the provider the user pointed it at"
  (`AGENTS.md:400-402`).
- The **opt-in Cloud exception** (`:403-411`): a signed-in hosted user may back a project up, which
  uploads "name, notes, color tag, and per-document metadata".

The cloud projection is `toSyncableProject` at **`src/lib/hosted/syncEngine.ts:157-181`**, and it is an
**explicit allowlist**: `id, name, notes, colorTag, createdAt, updatedAt, documents`, with each document
projected field-by-field (`:159-172`). `types.ts:93-99` states the same posture for `capture`: "the
cloud projection (`toSyncableProject`) and the portable-archive writer both copy an explicit allowlist
of ref fields, so `capture` cannot ride along by omission", and `:74-75` states `versions[]` is
"LOCAL-ONLY … never uploaded". **A new `brief` field is therefore local-only by construction.** That is
a property to pin, not to assume (§6.7).

### 1F — There is no owning-project link from an open document. The claim dies here.

- `openLibrarySnapshotInTab(tileDocumentId: string, title: string)`
  (`src/ui/canvas/hooks/useDocumentIO.ts:2749-2751`) is the only path that opens a Library snapshot into
  the editor. It takes **no project id**, and the document it builds (`:2779-2788`) carries no
  provenance.
- `src/lib/library/projectDocuments.ts` exports seventeen functions (`:70, :74, :145, :212, :274, :341,
  :406, :507, :520, :573, :588, :662, :719, :733, :741, :763, :804`), every read keyed by
  `tileDocumentId`. **None maps a `tileDocumentId` back to a `projectId`**, and `LibraryDocumentRef`
  (`types.ts:24`) has no parent pointer.
- `grep -rn "libraryRefId\|originProjectId\|projectRefId" src` returns two hits
  (`aiTreatmentWorkspaceModel.ts:632,639`), both a *parameter* named `projectRefIds`, not a stored link.
- The nearest thing to a "current project" is `useLibraryStore.openProjectAutomation(projectId)`
  (`libraryStore.ts:271, :593-595`) — a transient UI route for the project-batch workspace.
- `AgentRunWorkspace.tsx` touches projects only *outbound* (`:5529, :5573, :5577-5596, :5620-5638` —
  "Apply this result to more images", `runWorkspace/ApplyRunToProject.tsx:17-28`, ADR 0028).

> **Recorded as a falsification of this lane's own brief, before implementation.** "How a run on a
> document resolves its owning project" has no answer in the current tree. §3E ships operator-initiated
> inheritance instead, and §9 requires the report to hand the provenance requirement back.

### 1G — Agent-writable project metadata: what exists, and under what review

`update-project-metadata` is an **Automation-panel visible command**, not an Agent Run tool. Payload:
`src/lib/automation/recipe/commands.ts:79` —
`{ command: 'update-project-metadata'; colorTag?: string | null; notes?: string; projectId: string }`.
Execution: `src/ui/panels/AutomationPanel.tsx:1214, :1230-1240`, inside the "Durable Library project
group" block (comment at `:1207-1211`); bridge `src/app/AutomationBridge.tsx:845`; catalog
`agentCapabilities.ts:412-424` (`sideEffect: 'project-library'`, `ALL_AGENT_TRANSPORTS`); class
`mcpToolCatalog.ts:185` → `'mutating'`. The generated description
(`docs/generated/mcp-tool-catalog.json:952`) states the review model verbatim: "Submitting it parks it
for human review in the visible Agent Command inbox; it does not run."

So a model-authored payload can today propose a change to a project's `notes` and `colorTag`, parked for
human review. **This lane must not extend that command to the brief** (§5.4): a brief is text that rides
*outbound* into every future goal, so an agent able to write it would be authoring its own future
instructions through a human reviewing a JSON blob. That self-amplifying channel is why the brief is
authored only in the project surface.

### 1H — The memory subsystem exists, is closed-shape, and must not hold free text

`src/lib/automation/project/memory/` is 2,292 lines across nine files. The 90-day outcome-exemplar claim
is **confirmed** — `OUTCOME_EXEMPLAR_RETENTION_MS = 90 * 24 * 60 * 60 * 1_000` (`types.ts:19`) — as is
ranked procedure-skill retrieval (`rankProcedureSkillsForGoalV1`, `MAX_RETRIEVED_PROCEDURE_SKILLS`,
`procedureSkillRetrieval.ts`, re-exported `index.ts:2-9`). The retrieval site is exact within a line:
`src/ui/automation/FullProjectRequestWorkspace.tsx` imports the memory database and projection at
**`:26-31`** and the skill ranker at **`:32-36`**. Storage is `AUTOMATION_MEMORY_DB_NAME =
'gimpshop-automation-memory'`, version 1, stores `procedureSkillVersions` / `outcomeExemplars` / `meta`
(`database.ts:32-36`) — **a different database from `gimpshop-library`**.

**The blocking contract**, `types.ts:150-152`:
  > A fixed-shape, privacy-safe local few-shot exemplar. It deliberately has no free-text goal, prompt,
  > names, runtime/editor identities, pixels, or receipt.

> **Recorded as a falsification of this lane's own brief.** "Extend the memory subsystem" is not the
> right home for a decision ledger whose whole value is a human sentence ("warm grade +12, kept").
> Writing free text into `outcomeExemplars` would cross the written contract at `types.ts:150-152`.
> §3F extends it **by vocabulary reuse only** — the ledger's closed fields borrow the memory module's
> own enumerations so AX27 can join the two later — and writes nothing into that database.

### 1I — Bundle: `ProjectDetail.tsx` is lazy but **install-precached**, against 0.34 kB of headroom

- `ProjectDetail` is behind a `lazy()` boundary — `src/ui/canvas/CanvasView.tsx:99-102`: "Shell +
  Start/Recents/Continue + the Projects grid ride the eager entry chunk … only ProjectDetail defers,
  inside ProjectsSection's own lazy() boundary."
- **Deferred is not the same as off the install path.** `chunkFileNames`
  (`vite.config.ts:358-390`) routes only the named on-demand chunks to a `*-lazy/` root and sends
  everything else to `assets/[name]-[hash].js` (`:389`). `PRECACHE_ON_DEMAND_PATH_SEGMENTS`
  (`scripts/check-bundle-budget.ts:471-491`) is the exclusion list, and `assets/` is not in it. There is
  no `projects-lazy` root and no `ProjectDetail` entry in the chunk policy (`vite.config.ts:201-290`;
  the only `src/ui/projects/` pin is `cull-mode` for `CullMode.tsx` at `:252`).
  **So bytes added to `ProjectDetail.tsx` land in install precache.**
- Measured headroom, `PLAN.md:10059-10061`: install-precache **`1117.66`/1118 kB — 0.34 kB**, boot
  `521.09`/522 (0.91 kB), Agent on-demand `280.40`/300.

  > Note a discrepancy the lane should not trip over: `.codex/north-star-agent-experience.md:70` quotes
  > install-precache as `1117.30`, `PLAN.md:10103` also says `1117.30`, and `PLAN.md:10059` says
  > `1117.66`. Both round to 0.34 kB of headroom. **Measure, do not quote.**
- Budget constants: `BOOT_GZIP_BUDGET_BYTES = 522 * KB`, `PRECACHED_JS_GZIP_BUDGET_BYTES = 1118 * KB`,
  `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB`, `NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 220 * KB`
  (`scripts/check-bundle-budget.ts:186-197`).
- AX3 reserves `agent-brief` → `agent-brief-lazy/` and names AX15 as one of its tenants
  (`ax3-bundle-runway.md:328`), charging it to the 300 kB Agent family. It deliberately adds **no**
  source pin: "The first lane to emit into a root adds its own pins — that is part of the byte contract"
  (`ax3-bundle-runway.md:414-415`). Round-1/2 tenants (AX5, AX10) may already have added one; check
  before adding a second.

### 1J — The scanners that can turn red on files this lane creates

- **`runWorkspace/providerRecipientCopy.test.ts`** — its `srcRoot` is
  `resolve(import.meta.dirname, '..', '..', '..')` (`:47`), i.e. **all of `src/`**, read recursively over
  every non-test `.tsx` (`:48-61`). Two live rules: five `offenders` regexes (`:68-74`) banning an inline
  company name inside a consent/transfer sentence (`/sending this exact preview,[^;]*?to Google
  Gemini/`, `/not sent to Google\./`, …), and an aggregate assertion (`:81-84`) that production source
  contains `agentRunProviderRecipientLabelV1(` and `providerRecipientLabel`. The second is satisfied
  today and cannot break by *adding* a file; **the five offender patterns are what bind this lane's new
  consent copy.**
- **`AgentRunWorkspace.regions.test.ts`** — `REGION_ROOT` is `join(import.meta.dirname, 'runWorkspace')`
  (`:19`) plus the workspace file (`:41`). `REGION_MEMBERSHIP` (`:43-67`) pins 18 literal JSX markers
  (`'<GoalComposer'`, `'<AgentConversationThread'`, `'{pendingProposalReview ? ('`, …) with an exact
  owner list, so **a new module that merely quotes one in a comment turns it red**. Staying out of
  `runWorkspace/` (§4) keeps this lane outside that universe; do not quote the markers anyway.
- **`scripts/check-docs.ts`** — `sourceDirectoryNeedsDocumentation` (`:31-37`) demands an `AGENTS.md`
  "Directory layout" entry for a directory at depth ≤ 2 below `src/`, **or** whose parent is
  `src/lib/automation` (`:14`). `src/ui/automation/<name>/` is depth 3 with a parent not in that list —
  **no `AGENTS.md` edit**. A directory under `src/lib/automation/` **would** need one. Prefer the former.
- **`scripts/check-ui-contract.ts`** — mechanical copy rules (`:9-27`): no `rounded-md`, Unicode `…`, the
  exact "GIMPshop Web" spelling, no `text-danger` inside `role="alert"` body copy, no opacity modifier on
  a semantic token colour, "Open or create" ordering.
- **`ProjectDetail.test.ts`** (59 lines) pins exported copy constants by value (`:17-38`). Export the
  string, assert it in the unit test — follow that idiom for all new copy.

> **DEVIATION (implementation, 2026-08-28):** The claim that ADR 0064 exists and owns goal-text
> composition is stale. `.codex/north-star-agent-experience.md:51,245` records that AX10 declined it
> and the number was released unused. The AX15a amendment defers every composer and handoff surface,
> so this falsification changes no code in this half-lane.

> **DEVIATION (implementation, 2026-08-28):** The budget figures in §1I and the amendment predate the
> live `f89c6e5c` build. The required clean same-HEAD baseline measured entry `298.14/340`, boot
> `521.25/522`, install-precached `1117.94/1120`, Agent on-demand `316.06/355`, and non-Agent on-demand
> `214.72/220` kB. AX15a uses those measured figures, not the stale forecast, for its landing decision.

> **DEVIATION (implementation, 2026-08-28):** The additive-record design omitted the Library's explicit
> duplicate projection at `src/state/libraryStore.ts:416-430`. Without an in-scope correction, Duplicate
> Project would silently discard both new persisted fields. AX15a preserves `brief` and `decisions`
> there while continuing to omit device-local Cloud `sync` state, and extends the existing duplicate test.

> **DEVIATION (implementation, 2026-08-28):** §1E misattributes `AGENTS.md:406-409`'s user-supplied
> provider-key rule to “notes-class metadata.” The governing basis for brief locality is instead ADR 0002's
> fixed Cloud metadata grant, restated at `AGENTS.md:410-418`, together with the exact outbound allowlist at
> `src/lib/hosted/syncEngine.ts:157-182`. AX15a pins that seven-key projection and makes no provider claim.

> **DEVIATION (implementation, 2026-08-28):** The amendment's `+0.55 kB boot, 0.00 precache`
> forecast is not borne out by the built artifact. A same-HEAD counterfactual pair at `cb47aff3` measured
> `521.24` → `522.03` kB boot (`+0.79`) and `1117.96` → `1118.68` kB install-precached (`+0.72`).
> This exceeds AX15a's `+0.60` / `0.00` allocations and makes the 522 kB boot gate red. Moving the code
> into a dormant module cannot preserve the amended mandate: `libraryDb` validation and `libraryStore`
> actions are themselves the required live persistence surface. AX15a therefore stops at the budget gate.

> **DEVIATION (implementation, 2026-08-28):** The required Creative Studio handoff cites stale source
> locations and overstates the use-site count. The shipped `Avoid` row is now
> `src/app/creativeStudioAgentRunHandoff.ts:150`, and the negative screen is
> `src/lib/automation/agent/agentExecutionPolicy.ts:679-680`. A current symbol scan finds fifteen
> `normalizedPositiveGoal(...)` calls, plus its definition and one prose mention—not sixteen call sites.

> **DEVIATION (implementation, 2026-08-28):** The OWNER RULING's claim that the lowercase React
> editor at `src/ui/automation/agentBrief/ProjectBriefEditor.tsx` “will fold into `agent-lazy`” is
> false in the live bundle policy. `manualChunkForPinnedSource` matches paths case-sensitively
> (`vite.config.ts:319-324`), `onlyExplicitManualChunks` is enabled (`vite.config.ts:387`), and an
> unrecognized chunk name falls through to install-precached `assets/` (`vite.config.ts:397-431`). A
> production-build probe with the required `ProjectDetail.tsx` `lazy()` mount and a deliberately tiny
> 296-byte-gzip editor shell emitted `dist/assets/ProjectBriefEditor-pD2SeYn6.js`, included it in
> `dist/precache-manifest.json`, and moved install precache from `1119.79` to `1120.69` kB (`+0.90`
> kB) before the actual editor or ledger existed; boot stayed `522.71` kB. That already exceeds this
> lane's `+0.60` kB allocation. Routing the UI on demand requires either moving it under an existing
> case-sensitive Agent source prefix or changing the source pins/chunk policy, both outside this
> lane's file ownership (and the latter explicitly forbidden). The probe was restored byte-identically,
> and the partial compiler/handoff work was removed rather than leaving a dormant AX15b substrate.

---

## 2. Authority

**No ADR. This lane is in charter, and the north star agrees:** the ADR schedule at
`.codex/north-star-agent-experience.md:148-160` assigns 0058-0065 to AX4/AX8/AX9/AX10/AX14/AX17/AX23/
AX24/AX25. **AX15 appears in no row.** `0047-0053` are RESERVED for Frontier M2-M7 and must never be
taken. Do not mint one.

The argument, stated so the orchestrator can check it:

1. **No new channel.** The brief travels one way: compiled into the *goal string* and published into the
   existing goal-draft mailbox. `request.goal` is already the operator-authored text field
   (`agentProviderTurn.ts:625`), bounded at 2,000 chars (`agentGoalPreflight.ts:58`) and screened by
   `safeAgentRunGoalTextV1` (`agentRunProtocol.ts:323-328`). No wire field, no schema change, no tool.
2. **No new consent.** Publishing a draft "starts nothing … no authority of any kind is transferred"
   (`agentWorkspaceGoalDraft.ts:12-19`); the per-turn exact-preview consent still stands between the
   drafted text and any byte leaving the device.
3. **The operator sees every character before consenting.** The block is materialized into the *visible,
   editable* goal composer text — not a hidden context field, not appended at request time. §6.5 makes
   this an acceptance criterion rather than an intention.
4. **It never rewrites what the operator typed.** Publication refuses when the composer is occupied
   (`creativeStudioAgentRunHandoff.ts:195`, `:87-91`) — exactly the boundary `GoalComposer.tsx:52-53`
   states and ADR 0064 (AX10's) exists to move. **AX15 does not move it.** Seeding an empty composer is
   a different act from transforming a typed goal, and only the former happens here.
5. **Storage is inside the existing posture.** Additive optional fields in the `gimpshop-library` scope
   (`libraryDb.ts:52`), charged to the existing 4 MiB per-project budget (`:279-281`), excluded from
   Cloud backup by the allowlist at `syncEngine.ts:157-181` rather than by a new rule.

**Where the brief may and may not travel — write this into the report verbatim:**

- **May:** into the `gimpshop-library` IndexedDB `projects` store on this device; into the visible goal
  composer by an explicit operator gesture; and from there provider-ward *as goal text*, under the same
  consent the goal already has and never any other.
- **May not:** into a project archive or `.gimpshop` file; into a recipe, receipt, or run history row;
  into an export; into Cloud backup (`toSyncableProject`'s allowlist); into
  `gimpshop-automation-memory` (`types.ts:150-152`); into an `update-project-metadata` payload; or into
  any provider request field other than `goal`.

**Stop and escalate to the orchestrator, rather than building, if** you conclude the feature requires:
appending the brief to a goal the operator already typed; injecting it at request-assembly time inside
`AgentRunWorkspace.tsx`; adding a `brief` key to the wire request; or making the brief writable by
`update-project-metadata`. Each of those is a different lane's authority.

---

## 3. The decision

Everything marked *suggested* is yours to improve with justification recorded in §1 as a deviation.

### 3A — The record (`src/lib/library/types.ts`)

Two additive optional fields on `LibraryProject`, documented in the same voice as `:214-226`:

```ts
/** Standing project brief (AX15). Local-only: excluded from the Cloud allowlist by construction. */
brief?: LibraryProjectBriefV1;
/** Bounded settled-decision ledger (AX15), newest last, capped at MAX_LIBRARY_PROJECT_DECISIONS. */
decisions?: readonly LibraryProjectDecisionV1[];
```

*Suggested* shapes, closed and flat:

```ts
export interface LibraryProjectBriefV1 {
  readonly objective: string;                 // <= MAX_PROJECT_BRIEF_OBJECTIVE_CHARS
  readonly keep: readonly string[];           // <= MAX_PROJECT_BRIEF_LINES entries
  readonly avoid: readonly string[];
  readonly successChecks: readonly string[];
  readonly updatedAt: number;
}
export interface LibraryProjectDecisionV1 {
  readonly id: string;
  readonly at: number;
  readonly verdict: 'kept' | 'undone';
  readonly note: string;                      // <= MAX_PROJECT_DECISION_NOTE_CHARS
}
```

*Suggested* caps, beside `MAX_LIBRARY_PROJECT_NOTES_CHARS` at `libraryDb.ts:70`:
`MAX_PROJECT_BRIEF_OBJECTIVE_CHARS = 400`, `MAX_PROJECT_BRIEF_LINE_CHARS = 240`,
`MAX_PROJECT_BRIEF_LINES = 6`, `MAX_PROJECT_DECISION_NOTE_CHARS = 160`,
`MAX_LIBRARY_PROJECT_DECISIONS = 24`. Worst case ≈ 8.7 kB of JSON against a 4 MiB record budget already
enforced at `:279-281`. The field is named `avoid` **in storage** (the operator's word) and that is
**not** the emitted label (§3C).

### 3B — Validation and the store (`libraryDb.ts`, `libraryStore.ts`)

Extend `isLibraryProject` (`:1373-1394`) with two branches in the style of `isLibraryProjectSyncMeta`
(`:1355-1371`), and add distinct-message cap checks to `assertProjectStorable` ahead of the generic
rejection, mirroring the notes check at `:261-263`. **No `DB_VERSION` bump** (`:53-57`).

Store actions modelled on `setProjectNotes` (`libraryStore.ts:510-519`): `setProjectBrief`,
`clearProjectBrief`, `appendProjectDecision` — the last clamping the note, minting `id`/`at`, appending,
and **evicting oldest-first past `MAX_LIBRARY_PROJECT_DECISIONS`**. Every write goes through
`mutateProject` + `bumpedUpdatedAt` + `applyProjectMutation`, as the existing setters do.

### 3C — The compiler (lazy chunk)

`compileLibraryProjectBriefGoalBlockV1(brief, decisions)` → `string | null`, a **pure** function written
line-for-line against `compileCreativeStudioAgentRunDraftV1` (`creativeStudioAgentRunHandoff.ts:120-150`):
its `safeText`/`safeList`/`appendLine` discipline, its refuse-never-truncate rule, and its all-or-nothing
`null`.

*Suggested* label table — note the third row:

| emitted label | source | note |
| --- | --- | --- |
| `Project brief` | project name | the block's own header line |
| `Objective` | `brief.objective` | |
| `Keep` | `brief.keep` | `; `-joined, as `safeList` does at `:101-109` |
| **`Constraints`** | `brief.avoid` | **never `Avoid`** — §1B |
| `Success checks` | `brief.successChecks` | |
| `Settled` | recent `decisions` | *suggested*: the newest ≤ 3 `kept` notes only |

Two rules the compiler owns beyond the Studio precedent:

1. **A `PROJECT_BRIEF_NEGATIVE_CONSTRUCTION` screen.** A local copy of the regex at
   `agentExecutionPolicy.ts:679`. Any line that matches is refused — at authoring time in the editor,
   with copy that says *what* to do ("rephrase as what you want, not what you don't"), and again in the
   compiler as a fail-closed second gate. **Do not import `agentExecutionPolicy.ts`**: it lives in the
   `agent-lazy` graph and importing it from a project surface would drag that graph into the precached
   chunk. The precedent for a written-out copy plus a pin test is explicit at
   `agentWorkspaceGoalDraft.ts:29-34`. §6.4 requires the pin test; §7 M2 requires it to have been red.
2. **A reserved share of the goal cap.** *Suggested*
   `MAX_PROJECT_BRIEF_GOAL_BLOCK_CHARS = 1_000`, half of `AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP`
   (`agentWorkspaceGoalDraft.ts:35`), so the operator's own sentence always has room. Exceeding it
   returns `null` and the editor says which line to shorten.

### 3D — The editor and ledger UI (lazy chunk, mounted from `ProjectDetail.tsx`)

A disclosure section in `ProjectDetail.tsx`, sibling to the Notes disclosure at `:1530-1566` and
following its exact idiom: `data-project-*` attributes, an `aria-controls`/`aria-expanded` toggle, a
counter that appears only near the cap (`detailModel.ts:28-44`), autosave with a `flushNotes`-style blur
flush (`:303`). *Suggested* attributes: `data-project-brief-section`, `-toggle`, `-objective`, `-keep`,
`-avoid`, `-success`, `-decisions`, `-publish`.

**Only the mount and the exported copy constants live in `ProjectDetail.tsx`.** Editor body, ledger
list, compiler and handoff live in the lazy module (§3G) behind `lazy()`, so `ProjectDetail`'s own
precached chunk grows by a mount and a few strings.

### 3E — Inheritance, as it can honestly be built

`Brief the agent` in the project surface:

1. Compile the block (§3C). On `null`, show which line refused and stop — publish nothing.
2. Refuse when the workspace is locked, reading `useAgentWorkspaceStore.getState().liveRunGuard` and the
   goal-draft store's `pending`/`composerOccupied` — the same three signals as
   `creativeStudioAgentRunHandoff.ts:87-91` — and say so in copy that names AX5's queue as the fix.
3. Otherwise `publishAgentWorkspaceGoalDraft(text)` then `openAgentWorkspace()`, in that order
   (`:203-205`). **Do not import `creativeStudioAgentRunHandoff.ts`** — it is pinned into the
   `creative-studio-artifacts` chunk (`vite.config.ts:270`) and importing it would pull the Studio graph
   in. Import the two store modules directly; they are the small, import-free ones by contract.

**Deliberately NOT done:** automatic inheritance. Nothing in the tree resolves an open document to its
owning project (§1F), and the two ways to fake it — a heuristic match on document title, or a "last
opened project" global — would attach one project's house rules to another project's photo with no
witness. Both are refused. The report must state the provenance requirement as a dependency for AX16.

### 3F — The decision ledger, and its boundary against AX27

AX15 ships the **record, cap, eviction, store action, list UI, and a manual "Record a decision"
affordance**. It does **not** wire the Keep/Undo thread — those controls live in `AgentRunWorkspace.tsx`
and `runWorkspace/AgentRunDecisionRegion.tsx`. Hand `appendProjectDecision(projectId, decision)` to
**AX11** with its exact signature.

Boundary against **AX27** (Round 6): AX27 derives a *statistical* prior from Keep/Undo history to
re-rank proposals. AX15's ledger is **human-authored prose the operator chose to keep** and re-ranks
nothing — it is quoted into a goal for a human-legible reason. Do not merge them here. So AX27 can join
them later, the closed `verdict` field borrows the memory module's vocabulary style
(`memory/types.ts:74-120`) rather than inventing a parallel one. **Nothing is written into
`gimpshop-automation-memory`** (§1H).

### 3G — Where the bytes go

- **Precached / boot delta:** `types.ts` (types only, zero runtime bytes), the `isLibraryProject`
  branches and cap constants in `libraryDb.ts` (**eager** — `:74-79` says so of this module), three
  `libraryStore.ts` actions, and the mount + copy constants in `ProjectDetail.tsx`. Estimate before you
  build and **measure after**: expect **200-600 B gzip against 0.34 kB of install-precache headroom and
  0.91 kB of boot headroom**. It is entirely possible this trips.
- **Agent on-demand delta:** editor, ledger UI, compiler and handoff under `agent-brief-lazy/`, charged
  to the 300 kB Agent family. Estimate 3-6 kB gzip against the program's ~19.6 kB.
- **Measure with:** `npm run build` then `npx vite-node scripts/check-bundle-budget.ts` (**there is no
  npm alias for the gate; `npm run build` is exactly `tsc -b && vite build`**), then read `dist/` to
  confirm the chunk is under `agent-brief-lazy/` and **absent** from `dist/precache-manifest.json`.
- **If a budget trips: do not raise a fence** (`AGENTS.md`; `PLAN.md:10061-10062`). Move more surface
  behind the lazy boundary; if the *validator* is what trips it, stop and report the measured numbers.
  Weakening validation to buy bytes is forbidden by lane rule 6.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/library/types.ts`
- `src/lib/library/libraryDb.ts`
- `src/lib/library/libraryDb.test.ts`
- `src/lib/library/projectBriefCloudBoundary.test.ts` *(new; the source-text pin over `toSyncableProject`)*
- `src/state/libraryStore.ts`
- `src/state/libraryStore.test.ts`
- `src/ui/projects/ProjectDetail.tsx` *(mount, gesture, and exported copy constants only)*
- `src/ui/projects/ProjectDetail.test.ts`
- `src/ui/automation/agentBrief/ProjectBriefEditor.tsx` *(new, **suggested** path — see the note below)*
- `src/ui/automation/agentBrief/ProjectBriefEditor.test.tsx` *(new)*
- `src/ui/automation/agentBrief/projectBriefGoal.ts` *(new; the compiler and the negative screen)*
- `src/ui/automation/agentBrief/projectBriefGoal.test.ts` *(new)*
- `src/ui/automation/agentBrief/projectBriefGoalGrammarPin.test.ts` *(new; the regex pin over `agentExecutionPolicy.ts`)*
- `src/ui/automation/agentBrief/projectBriefHandoff.ts` *(new; publish + lock refusal)*
- `src/ui/automation/agentBrief/projectBriefHandoff.test.ts` *(new)*
- `scripts/chunk-policy.ts` *(**append-only**, and only if no sibling pin already covers the directory)*
- `docs/USER_GUIDE.md`
- `CHANGELOG.md` *(`[Unreleased]`)*
- `.codex/ax15-standing-project-brief.md` *(deviation blockquotes only)*

**On the new directory.** It must (a) sit outside `src/ui/automation/runWorkspace/` so it stays outside
`REGION_MEMBERSHIP`'s universe (`AgentRunWorkspace.regions.test.ts:19`), (b) sit outside
`src/lib/automation/` so `check-docs.ts:14,31-37` does not demand an `AGENTS.md` edit, and (c) **emit
into `agent-brief-lazy/`**. Requirement (c) depends on AX3's landed chunk policy and on whichever
Round-1/2 tenant added the first source pin. **Before writing a line: read the post-AX3
`scripts/chunk-policy.ts`, find the pin covering `agent-brief`, and put your files where it points.**
Add a pin yourself only if none covers you, append it at the end of the array, and pin the *directory
prefix*, not each file — three sibling Round-3 lanes (AX13, AX14, AX16) are aiming at the same root and
a per-file pin list is a guaranteed merge conflict. If `agent-brief-lazy/` does not exist or cannot be
reached from a project-surface `lazy()` import, **stop and escalate** — do not edit `vite.config.ts` or
`scripts/check-bundle-budget.ts`.

Anything else is out of bounds — explicitly including `src/ui/automation/AgentRunWorkspace.tsx`,
everything under `src/ui/automation/runWorkspace/` (`GoalComposer.tsx` is **AX10's**),
`src/app/creativeStudioAgentRunHandoff.ts`, `src/lib/hosted/syncEngine.ts`,
`src/lib/automation/agent/agentExecutionPolicy.ts`, `src/lib/automation/project/memory/**`,
`src/lib/automation/recipe/**`, `src/ui/panels/AutomationPanel.tsx`, `vite.config.ts`,
`scripts/check-bundle-budget.ts`, `docs/generated/**`, `automation-agent-kit/**`, `docs/adr/**`,
`AGENTS.md`, and `PLAN.md`. If you believe one must change, stop and say so in the report.

## 5. Out of scope — with reasons

1. **Automatic document→project inheritance.** No provenance link exists (§1F); building one edits
   `useDocumentIO.ts` and the document model — a Canvas-boundary change. Hand it back as an AX16
   dependency.
2. **Injecting the brief at request-assembly time.** Inside `AgentRunWorkspace.tsx`'s run loop
   (~`:2885-5810`), which this lane does not own, and it would make text travel the operator never saw
   in the composer — dissolving §2.3.
3. **Appending the brief to a goal the operator already typed.** ADR 0064 (AX10) owns whether the
   composer may transform operator text; `GoalComposer.tsx:52-53` is the standing contract.
4. **Extending `update-project-metadata` to write the brief** (§1G). A model-proposed payload that can
   write the standing brief writes its own future instructions through a human reviewing JSON. If the
   owner wants it later it is an authority decision with its own ADR, not a payload field.
5. **Writing anything into `gimpshop-automation-memory`** — `memory/types.ts:150-152`. Vocabulary reuse
   only (§3F).
6. **Cloud-syncing the brief.** `AGENTS.md:403-411` scopes the opt-in upload to "name, notes, color tag,
   and per-document metadata"; adding to that list is an ADR 0002 amendment.
7. **Wiring the Keep/Undo thread into the ledger** — those controls are in `AgentRunWorkspace.tsx` /
   `AgentRunDecisionRegion.tsx`. Hand `appendProjectDecision` to AX11.
8. **Any statistical re-ranking from the ledger.** That is AX27, Round 6 (§3F).
9. **Fixing the Creative Studio `Avoid:` defect** (`creativeStudioAgentRunHandoff.ts:145`, §1B). Real,
   shipped, in a file this lane does not own. **Report it with the `file:line` and the sixteen call sites
   it degrades**; the orchestrator decides whether it becomes its own lane.
10. **Widening `goalHasDisallowedNegativeConstruction`** (`agentExecutionPolicy.ts:678-680`) so `avoid`
    stops being banned. Tempting and wrong: that filter is shared by every tool's grammar, so moving it
    moves authority for a dozen unrelated classes at once — the reason
    `.codex/imp61f-proposal-identity-and-grammar.md:432-434` refused it.
11. **A new agent op, editor command, or provider tool.** None is added, so no
    `agentCommandParityDecisions.ts` row and no `agent:parity:check` change
    (`docs/agents/spec-authoring.md:56-67`). **Say so explicitly in the report** — "the harness cannot
    reach it" is a decision that gets written down, never a default.
12. **Regenerating `docs/generated/**` or `automation-agent-kit/**`.** No command schema changes. If a
    gate disagrees, that is a finding — report it, never hand-edit generated files.

## 6. Acceptance criteria

1. `LibraryProject` carries `brief?` and `decisions?` as additive optional fields and `DB_VERSION` is
   unchanged. *Check:* `grep -n "DB_VERSION = " src/lib/library/libraryDb.ts` still returns `3`; a
   `libraryDb.test.ts` case round-trips a v1-shaped project (no `brief`, no `decisions`) unchanged.
2. A malformed brief or decision is **rejected on write** with a distinct message. *Check:*
   `libraryDb.test.ts` cases in the shape of `:224` and `:347` assert `saveProject` rejects an
   over-long objective, an over-long list, an over-long note, and an out-of-set `verdict`.
3. `appendProjectDecision` evicts oldest-first at `MAX_LIBRARY_PROJECT_DECISIONS`. *Check:* a
   `libraryStore.test.ts` case appends cap+3 and asserts the length equals the cap and that the first
   three ids are gone — modelled on the notes clamp at `:634-640`.
4. The negative-construction regex is **pinned byte-identically** to
   `agentExecutionPolicy.ts:679`. *Check:* `projectBriefGoalGrammarPin.test.ts` reads that file, extracts
   the literal inside `goalHasDisallowedNegativeConstruction`, and asserts string equality with the
   local copy. The test must state in a comment why the copy exists (ADR 0024 / chunk isolation).
5. **The compiled block passes the screen it is pinned to, and the operator sees it before consenting.**
   *Check:* (a) a `projectBriefGoal.test.ts` case compiles a full brief and asserts the result does
   **not** match the pinned regex — this is what forbids the label `Avoid`; (b) a case asserts a brief
   line containing `no blown highlights` is refused (compile → `null`) rather than emitted; (c) a
   `projectBriefHandoff.test.ts` case asserts the published string is byte-identical to the compiled
   block and that publication goes through `publishAgentWorkspaceGoalDraft` and nothing else.
6. **The consent copy names the brief.** The publish affordance's copy states, in the project surface,
   that the brief becomes part of the goal text and leaves the device only when the operator approves
   the run's exact preview. *Check:* the string is an exported constant asserted by value in
   `ProjectDetail.test.ts` (the idiom at `:17-38`), and
   `npx vitest run src/ui/automation/runWorkspace/providerRecipientCopy.test.ts` is green — its five
   offender patterns (`:68-74`) mean the copy must not name a company inline.
7. **The brief never reaches Cloud backup.** *Check:* `projectBriefCloudBoundary.test.ts` reads
   `src/lib/hosted/syncEngine.ts`, isolates the `toSyncableProject` body (`:157-181`), and asserts it
   contains neither `brief` nor `decisions`; plus an assertion that the allowlist's key set is exactly
   the seven documented keys, so a future field cannot be added there silently.
8. Publication refuses when the workspace is locked, with copy that names the queue as the fix.
   *Check:* `projectBriefHandoff.test.ts` drives `liveRunGuard`, `pending`, and `composerOccupied`
   independently and asserts all three refuse; the refusal code is a closed string, never free text.
9. The compiler refuses rather than truncates. *Check:* a case sets a brief that exceeds
   `MAX_PROJECT_BRIEF_GOAL_BLOCK_CHARS` and asserts `null`, and asserts no prefix of the block was
   published.
10. **Bundle.** `npm run build` then `npx vite-node scripts/check-bundle-budget.ts` is green, the new
    chunk is emitted under `dist/agent-brief-lazy/`, and it is **absent** from
    `dist/precache-manifest.json`. *Check:* the report quotes all five budget numbers before and after,
    the emitted chunk path and its gzip size, and the measured install-precache and boot deltas.
11. Full gate sweep green and the warning ceiling held: `npm run lint` (0 errors, **≤ 33 warnings —
    must not grow**), `npm run typecheck`, `npm run build`, `npx vitest run --no-file-parallelism`
    (baseline **871 files / ~11,158 tests / 1 skip** — report the new totals),
    `npx vite-node scripts/check-bundle-budget.ts`, `npm run docs:check`, `npm run automation:check`,
    `npm run automation:artifacts:check`, `npm run agent:parity:check`, `npm run ui:contract:check`,
    `npm run test:e2e:agent-run`. **Never run `test:e2e:agent-run:live` — it is billed.**
12. Every mutation in §7 was performed, produced the named red, and was restored byte-identically.
    *Check:* the report quotes the failing assertion text for each and records each restored file's
    `sha256`.

## 7. Verification

Run the sweep in §6.11 yourself, then produce this mutation script. **A new assertion that has never
been red is not trusted here.** Restore every edit byte-identically and record the `sha256`.

- **M1 — the authoring screen is removed.** Delete the `PROJECT_BRIEF_NEGATIVE_CONSTRUCTION` test from
  the compiler's per-line guard. **Expected red:** §6.5(b) — the `no blown highlights` case now compiles
  instead of returning `null`.
- **M2 — the label reverts to `Avoid`.** Change the emitted `Constraints` label to `Avoid`.
  **Expected red:** §6.5(a) — the compiled block now matches the pinned regex. This is the mutation that
  proves §1B's finding is guarded rather than merely written down. If it does **not** go red, the
  assertion is testing the wrong string; say so and fix the test, not the label.
- **M3 — the pin is loosened.** Change one character inside the local regex copy. **Expected red:**
  §6.4's byte-equality assertion in `projectBriefGoalGrammarPin.test.ts`. If it stays green, the
  extraction is matching nothing and the pin is vacuous — that is the failure this mutation exists to
  catch, and it must be reported, not papered over.
- **M4 — the brief rides the cloud.** In `src/lib/hosted/syncEngine.ts:157-181`, add
  `brief: project.brief,` to the `toSyncableProject` return. **Expected red:** §6.7. Restore
  byte-identically. *(This is the one mutation that edits a file outside §4; it is a mutation, never a
  change — the file must be byte-identical afterwards and its `sha256` recorded.)*
- **M5 — validation is weakened.** Replace the `brief` branch of `isLibraryProject` with `true`.
  **Expected red:** §6.2's malformed-brief rejection cases.
- **M6 — the lock refusal is dropped.** Remove the `composerOccupied` term from the handoff's lock
  check. **Expected red:** §6.8's third case. Removing all three at once would be an equivalent-mutant
  trap: **neutralise the three signals one at a time** and confirm each has its own red, per the
  north star §7.3 warning about layered guards.
- **M7 — the ledger cap is dropped.** Remove the eviction from `appendProjectDecision`.
  **Expected red:** §6.3.
- **M8 — the surface goes eager.** Replace the `lazy()` import of the editor in `ProjectDetail.tsx` with
  a static import, rebuild, and re-run the bundle gate. **Expected red:** the install-precache budget,
  or — if it somehow stays green — a *measurably* larger precached figure that you must report. This is
  the measurement that proves the lazy boundary is load-bearing rather than decorative, and given
  0.34 kB of headroom it is the mutation most likely to be interesting.

**What this proof does NOT establish — restate these as non-claims in your report:**

- **It does not establish that a run inherits anything automatically.** There is no document→project
  link (§1F). Every inheritance in this lane is an explicit operator gesture from the project surface.
- **It does not establish that the brief improves any outcome.** Nothing here measures edit quality;
  FA7's scoreboard remains the only instrument that could, and it is not run.
- **The regex pin is a text pin, not a behaviour pin.** If `agentExecutionPolicy.ts` later changes *how*
  it screens negatives without changing that literal, the pin stays green while the compiler's screen
  drifts out of agreement. Say so.
- **Passing the negative screen is not the same as being provable.** A goal that clears
  `normalizedPositiveGoal` still faces `hasDirectCommandClause` (`:672-676`), the per-tool grammars, and
  the state gates. The brief block removes one way to fail; it grants nothing.
- **It says nothing about the Creative Studio path.** `Avoid:` at
  `creativeStudioAgentRunHandoff.ts:145` remains as it is, and no test in this lane covers it.
- **Cloud exclusion is proven for `toSyncableProject`.** The portable-archive writer and any other
  export path were not audited by this lane; §6.7 covers one boundary, not all of them.
- **The bundle numbers are one machine's build.** They are a measurement, not a guarantee about CI.

## 8. Risks / known failure modes

1. **The install-precache budget trips (0.34 kB).** The most likely way this lane fails; §3G's split is
   the mitigation. **The fix is never to raise the fence** (`PLAN.md:10061-10062`).
2. **The lazy import silently lands in `assets/`.** `ProjectDetail` is already `lazy()` and still
   precached (§1I) — "we used `lazy()`" proves nothing; only `dist/` and `dist/precache-manifest.json`
   prove it. M8 exists because this trap is invisible from the source.
3. **Three sibling Round-3 lanes aim at `agent-brief-lazy/`.** AX13, AX14 and AX16 share the root and
   possibly `scripts/chunk-policy.ts`. Pin a *directory prefix*, append at the end, and add nothing if a
   sibling pin already covers you.
4. **The `Avoid` label reappears by copy-paste.** The Studio compiler is the model for this code and
   contains the exact defect (`:145`). Whoever copies the table copies the label. M2 is the guard.
5. **The brief silently narrows what the agent may auto-execute.** Even with the screen, longer goals
   interact with sixteen grammar gates in ways nobody has measured. Keep the block short, keep it
   visible, and say in the report that this interaction is unmeasured.
6. **The ledger becomes an instruction channel.** A "decision" note is operator prose that rides into a
   goal: capped, closed-shape, screened — and it must never become agent-writable (§5.4). "Let the agent
   record its own decisions" is an ADR, not a field.
7. **`isLibraryProject` is an open shape check.** A field added without its branch is silently
   unvalidated persisted data that fails far away later. M5 exists for this.
8. **Scope creep into `AgentRunWorkspace.tsx`.** The moment inheritance feels incomplete, the run loop
   looks like the place to finish it. It is 8,060 lines and another lane's.
9. **`providerRecipientCopy.test.ts` scans all of `src/**/*.tsx`.** New consent copy is inside its
   universe; write the copy, then run that one file before anything else.

## 9. Report

Return, in this order:

1. The diff summary per file, and the exact new directory path you emitted into, with the
   `scripts/chunk-policy.ts` pin you relied on (yours or a sibling's).
2. All eight mutation results with the quoted failing assertion text, and each restored file's
   `sha256` — including `syncEngine.ts` for M4.
3. **All five bundle numbers before and after**, the emitted `dist/agent-brief-lazy/<file>` path and its
   gzip size, and confirmation it is absent from `dist/precache-manifest.json`.
4. The gate sweep results, including the Vitest file/test/skip totals against the 871 / ~11,158 / 1
   baseline and the lint warning count against the ceiling of 33.
5. The exact `PLAN.md` paragraph the orchestrator should apply, in the
   `## Agent-experience AX15 — <title> (<date>) <emoji>` heading form.
6. Every deviation you recorded as a dated blockquote in §1.
7. **The three handoffs**, each with the exact signature or requirement:
   (a) to **AX11** — `appendProjectDecision(projectId, decision)` for the Keep/Undo thread;
   (b) to **AX16/AX5** — the document→project provenance link that automatic inheritance needs, with
   `useDocumentIO.ts:2749-2751` cited as the site;
   (c) to **AX10** — that seeding an empty composer is what this lane does, and appending to typed text
   remains ADR 0064's question.
8. **The Creative Studio finding**, written so the orchestrator can act on it without re-deriving it:
   `creativeStudioAgentRunHandoff.ts:145` emits `Avoid: …`, `agentExecutionPolicy.ts:678-680` bans the
   bare token `avoid`, and `normalizedPositiveGoal` is consulted at sixteen sites — so every
   Studio-seeded goal fails all sixteen grammars today.
9. Every non-claim from §7, restated in your own words.
10. Any place where you wanted a file outside §4 and did not take it.

Do not claim a suite is green that you did not run, and do not run `test:e2e:agent-run:live`.

---

> **ORCHESTRATOR AMENDMENT (2026-08-27) — binding. This lane is SPLIT and half of it is deferred.**
>
> A forecast pass measured this lane at ~4.4 kB Agent, **+0.55 kB boot and +0.38 kB precache** — and
> **+4.8 kB precache if its modules land unrouted**. Against **0.18 kB of precache headroom and
> 0.85 kB of boot**, it cannot land as one piece.
>
> **Ship AX15a only:** the brief record types, the `libraryDb` persistence, and the `libraryStore`
> actions. That half is **+0.55 kB boot, 0.00 precache, 0.00 Agent** — it fits, and boot is where
> library state already lives. **AX15b — the project-surface editor and the run-time inheritance —
> is deferred** until precache headroom exists. Ship AX15a with no UI mounted, the pattern AX6, AX7,
> AX22, AX24, AX27 and AX30 all used successfully.
>
> **Know what unmounted means here:** it is *deferred, not free*. AX6 measured 0.00 at landing and
> AX9 paid 3.10 kB two lanes later when it wired the handoff. **Measure your modules standalone
> (minify + gzip) and state the bill AX15b will inherit.**
>
> **Do not create a new pinned chunk root.** The `agent-brief` pin is
> `prefix: src/lib/automation/agent/agentBrief` and the sibling `src/ui/automation/Agent` prefix is
> **case-sensitive**, so a lowercase `src/ui/automation/agentBrief/` tree is unrouted — but the fix is
> *not* to add a pin: AX19 measured that a new pinned root costs ~**+0.11 kB of install-precache** in
> preload-edge strings alone, and that a pinned chunk with value imports hoisted `agentLocalPlanner`
> into a shared precached chunk and took the gate **RED at 1146.68 kB**. It withdrew its pin.
> AX15a should need no pin at all; if you believe it does, stop and escalate with the measurement.
>
> **Your boot delta is the number to defend.** Quote it as a same-HEAD pair, and if it exceeds
> 0.60 kB stop and escalate — boot is the budget `check-bundle-budget.ts` calls the one to defend
> hardest, and 0.85 kB is all that is left.

---

> **OWNER RULING (2026-08-28) — AX15b is UNDEFERRED. Build it. This supersedes the split amendment
> above, which stands as the record of why AX15a shipped alone.**
>
> **Read this first, because it is why the lane exists.** AX15a landed on 2026-08-28 and **boot was
> repriced 522 → 524 kB to fit it** — about **85% of that day's boot growth (+0.77 of +0.90 kB)** for a
> persistence layer **no user can reach**. That trade was recorded as *debt*, not as a win, in three
> places: the `BOOT_GZIP_BUDGET_BYTES` comment in `scripts/check-bundle-budget.ts`, the doc comment on
> `LibraryProjectBriefV1` in `src/lib/library/types.ts`, and a new `AGENTS.md` rule ("Dormant code does
> not get boot bytes"). The debt resolves exactly two ways: **AX15b ships and the bytes become
> reachable, or AX15a is deleted.** The owner chose ship. **You are the payment.**
>
> **Therefore the binding constraint on this lane is the opposite of the last round's: NOTHING MAY
> SHIP DORMANT.** The dormant-substrate pattern that AX16, AX17, AX20 and AX31 correctly used is
> **forbidden here**. If any part of what you build cannot be reached by a person through the shipped
> UI, it does not land. A dormant AX15b would deepen the debt it exists to clear.
>
> **AX15a ALREADY EXISTS — DO NOT REBUILD IT.** `LibraryProjectBriefV1` / `LibraryProjectDecisionV1`
> and the optional `brief` / `decisions` fields are in `src/lib/library/types.ts`; the caps and strict
> validation are in `libraryDb.ts`; and `setProjectBrief`, `clearProjectBrief` and
> `appendProjectDecision` are live in `src/state/libraryStore.ts:242-249` (implementations at
> `:546-590`). **Your job is §3C, §3D, §3E and §3F only** — the compiler, the editor and ledger UI, the
> inheritance gesture, and the ledger boundary. If you find yourself writing a type, a cap, or a store
> action, stop: it is already there and you are duplicating landed work.
>
> **Budget, measured at your branch point `80894b78`.** Boot `522.69`/**524**, install-precached
> `1119.71`/**1122**, on-demand Agent Run `324.62`/**355**, entry `298.12`/340, non-Agent
> `214.86`/220. **Your allocation: 0.00 kB boot, ≤0.60 kB install-precache, ≤10 kB Agent on-demand.**
>
> **THE FENCES DO NOT MOVE AGAIN.** They were raised once for AX28, which earned it by shipping a
> reachable capability, and once for AX15a, which did not. Do not propose a reprice, do not argue for
> one, and do not read the recent movement as precedent. If you cannot fit, make more of it lazy or
> stop and report — never raise a fence.
>
> **Routing, already checked for you so you do not spend a cycle on it.** The `agent-brief` pin is
> `{ chunk: 'agent-brief', match: 'prefix', path: 'src/lib/automation/agent/agentBrief' }`
> (`vite.config.ts:316`) — a **path prefix, not a directory**, and `src/lib/automation/agent/agentBrief/`
> does not exist. So a *file* named `src/lib/automation/agent/agentBriefProjectCompiler.ts` matches the
> pin, lands in `agent-brief-lazy/`, needs **no new pin and no new directory** (which also keeps
> `check-docs.ts` quiet). Put the **pure compiler** there. The React editor may live in the existing
> `src/ui/automation/agentBrief/` (AX13's directory); it will fold into `agent-lazy`, which is fine —
> all Agent roots sum against the one fence. **Do not add a chunk pin:** AX19 measured a new pinned
> root at ~+0.11 kB of install-precache in preload-edge strings alone, and a value-importing pinned
> chunk hoisted `agentLocalPlanner` into a precached chunk, taking the gate RED at 1146.68 kB.
>
> **The precache trap is the whole difficulty of this lane, and §3D already names the answer.**
> `ProjectDetail.tsx` is lazy but **install-precached**, so only the **mount, the toggle, and the
> exported copy constants** may live there — editor body, ledger list, compiler and handoff all sit
> behind `lazy()`. Watch for the AX19 hoist: if your lazy module shares value imports with a precached
> chunk, Rollup may hoist the shared graph into precache and the +0.60 kB allocation will vanish.
> Measure install-precache as a same-HEAD pair and quote both gate lines.
>
> **Two import bans from §3C/§3E stand, and both exist to stop exactly that hoist:** do **not** import
> `agentExecutionPolicy.ts` (write the negative-construction regex out locally with its pin test, the
> `agentWorkspaceGoalDraft.ts:29-34` precedent), and do **not** import
> `creativeStudioAgentRunHandoff.ts` (pinned into `creative-studio-artifacts`).
>
> **Check AX16 before you add a project-surface gesture.** AX16 landed a scope pill whose hub entry
> point was deliberately deferred, and it did **not** edit `ProjectDetail.tsx`. Your "Brief the agent"
> gesture is a different thing from its scope handoff — but read `AgentBriefScopePill.tsx` first and
> say in your report whether the two should share one entry point rather than growing two.
>
> **One lesson from two lanes ago, paid for in a shipped defect:** a surface added **above** a primary
> action is a mobile-layout regression only the browser gate can see. AX13 mounted a strip between the
> goal and its primary action and pushed it ~35 px past the fold at 390×720 while 12,273 unit tests
> stayed green. Put new surfaces below the primary action, and run `npm run test:e2e:agent-run`
> (**91/91** today; never `test:e2e:agent-run:live`, which is billed).

> **OWNER RULING, AMENDMENT 1 (2026-08-28) — the routing guidance above was WRONG, and the ownership
> list is widened by exactly one path to fix it.**
>
> The deviation immediately above is correct and the orchestrator's ruling was not. The claim that a
> lowercase `src/ui/automation/agentBrief/` editor "will fold into `agent-lazy`, which is fine" is
> **false**: `manualChunkForPinnedSource` matches **case-sensitively** (`vite.config.ts:319-324`),
> `onlyExplicitManualChunks` is on (`:387`), and an unmatched chunk falls through to
> install-precached `assets/`. A 296-byte editor shell behind the required `ProjectDetail.tsx`
> `lazy()` mount emitted `dist/assets/ProjectBriefEditor-*.js` **into the precache manifest** and cost
> **+0.90 kB** — over the 0.60 kB allocation before the real editor existed. The lane was right to
> stop, and right to delete its prototypes rather than leave them dormant.
>
> **The fix is the one the lane proposed, and it needs no new pin and no chunk-policy edit.**
> `vite.config.ts:305` already pins `{ chunk: 'agent-run', match: 'prefix', path:
> 'src/ui/automation/Agent' }`, and files matching it (`AgentCandidateContactSheet.tsx`,
> `AgentConversationThread.tsx`, …) land in `agent-lazy/agent-run-*.js` — charged to the **Agent
> on-demand fence**, which has ~30 kB free, not to precache.
>
> **Ownership is therefore amended: `src/ui/automation/agentBrief/ProjectBriefEditor.tsx` and its
> test are REPLACED by**
> - `src/ui/automation/AgentProjectBriefEditor.tsx`
> - `src/ui/automation/AgentProjectBriefEditor.test.tsx`
>
> **Capital `A`, directly under `src/ui/automation/`. The casing is load-bearing** — lowercase
> `agentBrief` does not match the prefix and lands in precache, which is the whole defect above.
> The pure compiler stays where the earlier ruling put it
> (`src/lib/automation/agent/agentBriefProject*.ts`, matching the `agent-brief` prefix at `:316`).
>
> Everything else in the ruling stands unchanged — **nothing may ship dormant**, the fences do not
> move, no new chunk pin, no `agentExecutionPolicy.ts` or `creativeStudioAgentRunHandoff.ts` import,
> and only the mount/toggle/copy constants may live in the precached `ProjectDetail.tsx`. Your
> allocation is unchanged: **0.00 kB boot, ≤0.60 kB install-precache, ≤10 kB Agent on-demand.**
>
> Two of your three commits from the first attempt (`76c282d3` the compiler, `9d9d3b6d` the handoff)
> are on this branch's history and were reverted by `2f0c50fe`. **Recover them rather than rewriting
> from scratch** — the revert was a scope decision, not a quality one.

> **DEVIATION (implementation, 2026-08-29):** The live checkout did not start at either budget
> branch point named by the older rulings. Its clean starting HEAD was `20e82d0b`, where the required
> pre-edit build measured entry `298.12`, boot `522.69`, install-precache `1119.77`, Agent on-demand
> `324.63`, and non-Agent on-demand `214.88` kB. This lane uses measured clean endpoints and a
> same-HEAD counterfactual pair rather than subtracting either remembered baseline.

> **DEVIATION (implementation, 2026-08-29):** §3E and acceptance criterion 8 predate AX5's shipped
> brief inbox. The live Creative Studio precedent queues the exact unsent goal whenever any of
> `liveRunGuard`, a pending goal draft, or `composerOccupied` is present. AX15b therefore queues with
> `{ origin: 'workspace', goalText }`, starts and opens nothing on that path, and returns
> `resume-required` only when the local inbox refuses the draft. Its tests drive all three signals
> independently; restoring the old direct-refusal behavior would regress AX5.

> **DEVIATION (implementation, 2026-08-29):** §1F's absolute claim that no document-to-project
> provenance exists is stale. `projectDocumentLinkage.ts` now carries an exact, session-only
> `{ projectId, refId }` witness for snapshot opens and Add Current Document, while handle-source
> opens remain deliberately unlinked. Also, `openAgentWorkspace()` stays hidden while Project Hub
> owns the stage. A direct AX15b handoff therefore closes the Hub only when the active document has
> an exact link to the same project; otherwise it leaves the Hub visible and asks the operator to
> open a project document. It never guesses by title, and the incomplete provenance still cannot
> support automatic inheritance.

> **DEVIATION (implementation, 2026-08-29):** Correct capital-`A` source routing was necessary but
> not sufficient for the ≤0.60 kB install allocation. A same-HEAD probe of a direct
> `ProjectDetail.tsx` → `AgentProjectBriefEditor.tsx` lazy edge expanded Vite's precached dependency-
> name map for the full Agent Run graph and moved install-precache `1119.75` → `1120.57` kB
> (`+0.82`). AX15b instead uses a two-stage existing-root edge: Project Detail lazily reaches
> `agentBriefProjectHandoff.ts`, whose loader then imports the capital-`A` editor. No root or pin was
> added. The probe reduced the same-HEAD install charge to `+0.26` kB while leaving the editor,
> ledger, compiler, and handoff reachable in the existing Agent on-demand family.

> **DEVIATION (implementation, 2026-08-29):** §3B's instruction to advance the project-wide
> `updatedAt` clock for brief and decision writes is unsafe once AX15b makes those writes reachable.
> Cloud backup watches that same clock and uses it as its project-granularity LWW arbiter even though
> `brief` and `decisions` are excluded from the upload allowlist. A local-only edit on a stale device
> could therefore make stale allowed metadata overwrite a newer remote project. The three existing
> store actions now advance only `brief.updatedAt` or decision `at`, preserve the Cloud-content clock
> and list order, and have a frozen-clock persistence test. This narrows behavior in favor of ADR 0002's
> upload boundary without adding a schema or editing the hosted sync engine.

> **DEVIATION (implementation, 2026-08-29):** §3D's suggested editor-owned disclosure would mount
> the Agent lazy graph on every Project Detail open, even while visually collapsed. Those on-demand
> roots are intentionally absent from the offline precache, so the arrangement blocked an otherwise
> local Project Detail on a cold offline first use. The small shell and toggle therefore stay in the
> precached `ProjectDetail.tsx`, default collapsed on every project, while only an explicit expansion
> mounts the two-stage lazy body. A local load-failure body contains the optional-chunk failure instead
> of replacing the project surface.

> **DEVIATION (implementation, 2026-08-29):** AX5's three volatile busy signals are not the complete
> FIFO condition after a reload: an older durable inbox entry can remain while all three signals are
> clear. Directly publishing a new project brief in that state would overtake the older draft. AX15b
> now treats a non-empty persisted inbox as a queue condition too, so the new exact goal appends behind
> its head and the existing pump retains publication order. The inherited pump can still repeat a draft
> if its post-publication dequeue write fails; fixing that requires `agentBriefPump.ts`, which this lane
> does not own.
