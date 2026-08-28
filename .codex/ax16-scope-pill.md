# AX16 — The scope pill: pilot-then-fleet as the stated shape of a run

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The owner's complaint is that handing the agent a project does not work. This lane is the smallest
honest piece of that: today the app has no way to say *"this image first, then those twelve."* You
open the Project Hub, pick a project, and the only agent-shaped thing you can do is leave — open one
document, open the Agent workspace from the editor's right rail, and type a sentence about the image
in front of you. Nothing you did in the hub travels. At the other end, after the result is kept, the
"Apply This Result to More Images" card asks you to choose a project from a `<select>` and then
re-derive, in a different workspace, the set you were already thinking about when you started.

**The friction is that the fleet is invisible at both ends.** The run's shape — one supervised pilot,
then a frozen replay across a set — is real and already implemented in pieces, but it is never
*stated*. AX16 makes that shape visible in the intake surface and pre-arms the existing batch exit
with the selection the operator authored.

**This lane deliberately does not make the agent smarter about projects.** A frozen recipe replayed
over twelve images is not the agent judging twelve images, and the copy this lane writes must never
imply otherwise. Per-document provider turns are AX17 (Round 4) under ADR 0060. AX16's whole claim
is legibility plus one pre-filled argument that the batch validator already accepts.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then
   `.codex/north-star-agent-experience.md` (§2, §3, §4, §5, §7 are binding), then
   `.codex/ax3-bundle-runway.md` §3.2. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins
   and you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Put the
   paragraph you would have written into your final report.
3. **Do not touch any file outside §4 File ownership.** If you believe one must change — in
   particular `vite.config.ts`, `scripts/check-bundle-budget.ts`, or
   `src/ui/automation/AgentRunWorkspace.tsx` — **stop and say so in the report**; do not edit it.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. When one dies on contact, record it here as a
   dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line`
   and what you built instead. Do not silently build the specced design anyway, and do not silently
   substitute your own.
5. **Never weaken a fail-closed test to make it pass.** `validateProjectAutomationPlan`'s
   project-order subsequence check (`projectAutomationModel.ts:493-506`) is the fence this lane
   leans on. Tighten around it; never relax it.
6. **Never delete an `eslint-disable` comment.** Several in the files below carry hand-written
   justifications (e.g. `AgentRunWorkspace.tsx:5996-6003`'s exhaustive-deps note).
7. **No new provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 in use. If you conclude this lane needs a tool, **stop** — it
   does not, and if you think it does you have drifted into AX17.
8. **Measure the bundle before you polish.** §8.1 is the most likely way this lane goes red, and it
   goes red at build time, not at review time. Run the gate on your first buildable slice.

---

## 1. Evidence

### 1A — The hub has no agent entry point and no document multi-select. Both confirmed.

- **`src/lib/projectHub.ts` is 42 lines and is the whole facade.** `openProjectHub(options?)` at
  `:31-41` sets `hubOpen` on `useEditorStore` and optionally `hubSection`/`hubProjectId` on
  `useLibraryStore`. No selection, no goal, no agent concept.
- **Zero agent references in the hub.** `grep -rni "agent" src/ui/hub/ src/lib/projectHub.ts`
  returns three hits, all substring false positives: `ProjectsSection.tsx:110` (`bulkIngest`),
  `:140` (`handleCardDragEnter`), `:492` (`onCardDragEnter`). **The ground-truth pass is correct:
  no hub surface offers an agent entry point.**
- **The hub's "selection" is one project, not many documents.** `libraryStore.ts:123-124` declares
  `hubSection` and `hubProjectId: string | null`; `ProjectsSection.tsx:296` reads it to pick
  `selectedProject`. No `Set<string>`, checkbox, or shift/meta-click handler exists anywhere in
  `src/ui/hub/` — that grep returns only `ProjectsSection.tsx:213`'s unrelated `handledNames`.
- **The documents grid lives in `ProjectDetail.tsx` (1,831 lines) and has no selection either.**
  `grep -n "Set<string>\|selected\|checkbox\|aria-selected"` there returns two doc comments (`:137`,
  `:182`) and a cloud-backup checkbox (`:402`, `:1596`). The grid is header + cards; the two
  project-wide actions sit at `:948-976` — `PROJECT_AUTOMATION_LAUNCH_LABEL = 'AI & Automation'`
  (`:132`) gated by `canAutomateProject(documentCount, ingestBusy)` (`:141`), and "Cull documents"
  (`data-cull-open`, `:975`).
- **`cullRequest` is the precedent for a cross-surface navigation request.** `libraryStore.ts:138` —
  `cullRequest: { projectId: string; initialIndex: number } | null`, documented at `:135-137` as
  "UI state, not data — reset on reload", opened by `openCull(...)` (`:275`).
  `projectAutomationProjectId` (`:132`, opener `:271`) is the same shape.

### 1B — The scope vocabulary is real, closed, and **carries no identity predicate**.

The ideation's citations are near-misses. The true paths and lines:

- `src/lib/automation/project/projectMissionScope.ts` (425 lines). `ProjectMissionScopeV1` is at
  **`:25-37`**, not `:22-38`: `{ kind, version, criteria: ProjectTargetCriteriaV1,
  criteriaFingerprint, selectedTargetCount, documentRefIds: readonly string[],
  representativeDocumentRefId }`, with `:28` annotating the criteria "Closed, local matcher AST
  only. Natural-language text is intentionally absent." and `:30` calling the fingerprint
  "Correlation-only… never authority". Its header (`:1-10`) states it "is not an instruction,
  entitlement, approval, or runtime resolver".
- `src/lib/automation/project/projectTargetCriteria.ts` — the closed AST is at **`:21-58`**, not
  `:11-45`. `ProjectTargetPredicateV1` (`:21-49`) admits exactly these fields: `rating`
  (`eq|gte|lte|unset`), `flag` (`pick|reject|unflagged`), `title`
  (`equals|contains|starts-with|ends-with`), `width`/`height`/`layer-count`, `orientation`
  (`landscape|portrait|square`), `source-kind` (`handle|snapshot`), `megapixels`/`aspect-ratio`
  (`gte|lte` only). `ProjectTargetCriteriaV1` (`:52-58`) is `{ match: 'all'|'any', predicates,
  order: 'project-order'|'rating-desc'|'added-newest'|'title-asc', take: number | null }`, capped at
  12 predicates and 1,000 candidates (`:11-13`).
- **`:51` is a written position:** *"Closed proposal shape. IDs, paths, treatment, scripts, and
  executor fields are intentionally absent."*

> **This kills the naive design.** An arbitrary hand-picked twelve out of forty is **not expressible
> as `ProjectTargetCriteriaV1`**, and `validateProjectMissionScopeV1`
> (`projectMissionScope.ts:369-400`) requires the criteria to *re-resolve* to exactly the frozen
> `documentRefIds` in project order or it throws. So AX16 **cannot** compile a hub multi-select into
> a `ProjectMissionScopeV1`. See §3.1 for what it does instead, and §5.2 for why widening the AST is
> not this lane's business.

- **Selection today is rule-authoring, not picking.** `ProjectMissionWorkspace.tsx` (1,138 lines)
  drives `criteria` state (`:770-783`), re-resolves on every change (`:785-790`), and renders a form
  of `Select`s over flag / rating / orientation / source-kind / title / order / take (`:322-520`).
  Its own copy, `PROJECT_MISSION_COPY.boundary` at `:63-64`: *"Manual matching makes zero provider
  requests."* "Manual" means **the human authors the rules**, not that the human picks images.
- **CRITICAL INVARIANT — selection is human-authored, and no production path turns text into a
  target set.** A natural-language → criteria planner exists but is **development-only and removed
  from production builds**: `ProjectMissionWorkspace.tsx:26-31` gates
  `ProjectMissionDevelopmentCriteriaPlanner` behind `import.meta.env.DEV` with the comment "Keep the
  local-companion client graph out of every production artifact… allowing Rollup to remove this
  dynamic branch… entirely from static builds", and
  `provider/projectTargetCriteriaCompanion.ts:16-17` labels its endpoint
  "Development-only, metadata-only Project Mission planning endpoint."
  **AX16 must not create a production natural-language target-selection path, must not extend the
  DEV one, and must not let any provider output choose which documents are in scope.** Every id in
  an AX16 scope originates in a human click.

### 1C — The terminal exit: what `ApplyRunToProject` actually does.

`src/ui/automation/runWorkspace/ApplyRunToProject.tsx` is 184 lines. Read in full:

- **What it does** (`:65-93`): mints a recipe from the accepted-mutation ledger
  (`mintAgentRunRecipeV1(ledger, { mutationsUsed })`, `:55-58`), saves it into the **device-local
  custom recipe library** (`loadCustomAutomationRecipes` → `automationRecipeWithUniqueId` →
  `persistCustomAutomationRecipes`, `:71-76`), then calls
  `onOpenAutomateProject(projects.length > 0 ? projectChoice || projects[0]!.id : null)` (`:78-80`).
- **What it pre-fills**: nothing but the recipe. The project `<select>` (`:126-137`) defaults to
  `projects[0]!.id` — the *first project in the list*, not one the operator was working in. No
  target set, no count, no pilot.
- **Where it routes**: `AgentRunDecisionRegion.tsx:492-499` mounts it (lazily, `:84-86`) with
  `onOpenAutomateProject={openAutomateProjectForMintedRecipe}` =
  `AgentRunWorkspace.tsx:5619-5644`, which adds the current document to the chosen (or a freshly
  created `"<name> Batch"`) project and ends with `openProjectAutomation(project.id)` (`:5640`).

> **The ideation's routing claim is FALSE.** `grep -rn "submitProjectBatch" src` shows no hit in
> `ApplyRunToProject.tsx`, `AgentRunDecisionRegion.tsx`, or `AgentRunWorkspace.tsx`. The
> `AutomationBridge.tsx:811` `submitProjectBatch` call is a *different* surface — the
> `run-project-batch` automation-command payload path, reached from `src/app/AutomationBridge.tsx`,
> not from the run terminal. The real terminal path is
> `ApplyRunToProject → openAutomateProjectForMintedRecipe → openProjectAutomation(projectId) →
> ProjectAutomationWorkspace`, whose own queue gesture calls `onSubmit(...)`
> (`ProjectAutomationWorkspace.tsx:589-591`), wired to `submitProjectBatch` at
> `src/app/AutomationWorkspaceHost.tsx:254`. Four hops, not one, and the card's own doc comment
> (`ApplyRunToProject.tsx:16-28`) says so: *"Saving and opening is the end of this control's
> authority: nothing is queued."*

### 1D — The pre-arm has a real socket, and it is already validated.

- **`validateProjectAutomationPlan` takes an explicit target list.**
  `src/ui/automation/projectAutomationModel.ts:474-479`:
  ```ts
  export function validateProjectAutomationPlan(
    project: LibraryProject,
    recipe: AutomationRecipe | null,
    variables: AutomationRecipeVariables,
    documentRefIds: readonly string[] = projectAutomationDocumentRefIds(project),
  ): ProjectAutomationPlanValidation
  ```
  and it fences the argument at `:493-506`: the list must be non-empty, distinct, and a
  **subsequence of project order** (`for (const id of projectOrder) if (documentRefIds[cursor] === id)
  cursor += 1;` then `cursor !== documentRefIds.length` → *"Select one or more current project
  targets in project order."*). The resulting plan carries `documentRefIds: [...documentRefIds]`
  (`:525`).
- **The plain-recipe path never passes it.** `ProjectAutomationWorkspace.tsx:341` calls
  `validateProjectAutomationPlan(project, selectedRecipe, variables)` — three arguments, so the
  default fires and **every plain-recipe batch runs over the entire project**. The only caller that
  supplies a subset is the AI-treatment approval at `:628-633`
  (`approvedArtifact.selectedProjectRefIds`).

**That gap is AX16's socket.** The frozen selection can reach the batch through a parameter that
already exists, already validates, and already flows into the plan — no new authority, no new
schema, no criteria synthesis.

### 1E — The goal-draft channel, and the mailbox precedents.

- **`openAgentWorkspace()` takes no arguments.** `src/lib/agentWorkspaceLayout.ts:208-210` is
  exactly `useAgentWorkspaceStore.getState().openWorkspace();` — the ideation's `~:208-210` citation
  is exact. Callers: `MenuBar.tsx:2050`, `AutomationPanel.tsx:1991`, `panelDock.ts:163`.
- **The brief rides a one-shot mailbox, not a global.** `src/lib/agentWorkspaceGoalDraft.ts` (96
  lines) is a zustand store holding `{ goalText, seq }` (`:37-42`), published by
  `publishAgentWorkspaceGoalDraft` (`:84`) and consumed once at `AgentRunWorkspace.tsx:5992-6004`
  (watch `pending.seq` → `consume()` → `updateGoal(drafted)` → focus). Its header (`:20-26`) carries
  the binding constraint: **"The palette sits on the eager boot path, so this module must not import
  anything from `src/lib/automation/agent/**` or `src/ui/automation/**` (ADR 0024 keeps that graph
  on demand)."**
- **The reverse-direction precedent already exists.**
  `src/lib/automation/agent/agentLocalRegionHandoff.ts` (87 lines) is a **memory-only,
  projectId-keyed, one-shot** handoff: `AgentLocalRegionHandoffV1 { projectId, documentRefId,
  reviewedGoal }` (`:9-14`), strict `safeId`/`safeGoal` parsing (`:21-29`), `stage…` (`:31-42`),
  `consume…(projectId)` (`:69-74`), `peek…` for StrictMode (`:76-80`). Header (`:3-7`): *"carries no
  mask, coordinates, treatment, consent, approval, provider output, or execution authority."* Used
  at `AgentRunWorkspace.tsx:5564-5574`, immediately before `openProjectAutomation(projectId)`.
  **AX16's scope object is this shape, pointed the other way.**
- **AX5 exists and has already reserved this lane's slot — but it carries a count, not ids.**
  `.codex/ax5-brief-object-and-queue.md:382-386` declares
  `AgentBriefScopeRefV1 { kind: 'active-document' | 'project-selection'; documentCount: number }`
  (1..999), hung off `AgentBriefV1.scope?` at `:397`. Its `:409` states the field is **"reserved
  shape only in this lane — nothing writes them and nothing reads them"**, and its §5.6 (`:586`)
  assigns filling `scope` to AX16 by name. **`AgentBriefScopeRefV1` has no `projectId`, no
  `documentRefIds`, and no pilot** — so it can drive the *pill's sentence* but cannot drive §3.4's
  pre-arm on its own. §3.2 splits accordingly.

> **DEVIATION (implementation, 2026-08-28): §3.2's assumption that AX5's reserved scope slot can
> carry this lane's handoff is false in the landed tree.** `EnqueueAgentBriefInputV1` accepts only
> `origin` and `goalText` (`src/lib/automation/agent/agentBriefInbox.ts:69-72`), its exact-record
> gate refuses extra keys (`:193-205`), and the pump publishes only `head.goalText` before removing
> the brief (`src/lib/automation/agent/agentBriefPump.ts:55-69`). `AgentBriefV1.scope` exists only
> in the record parser (`agentBrief.ts:87-106,157-162`). Built instead: a frozen, presentation-only
> scope binding local to the Agent Run chunk; producing, correlating, and transporting it through
> the brief inbox remain deferred to the entry-point lane, so AX5's scope slot stays unfilled.

### 1F — Contention and routing facts you must design around.

- `AgentRunIntakeRegionProps` at `runWorkspace/AgentRunIntakeRegion.tsx:57` is **not exported**
  (`interface`, no `export`); the component is at `:120`. The file is 420 lines and mounts
  `GoalComposer` / `GoalComposerHelpers` (imported `:45`).
- `AgentRunWorkspace.regions.test.ts:43-68` pins `REGION_MEMBERSHIP`; the intake row (`:44-50`) is
  exactly `['<GoalComposer', '<PlanModeToggle', 'data-agent-run-primary-action',
  '<AgentRunSourceSelector', '<GoalComposerHelpers']`, and `:41` adds `AgentRunWorkspace.tsx` itself
  to the ownership universe. **Second-order trap (north star §3.4): a new module that merely quotes
  one of those 18 marker strings in a comment turns the suite red.** Do not write
  `// sits beside <GoalComposer` anywhere.

> **DEVIATION (implementation, 2026-08-28): §1F's intake-seam and marker-site claims are stale
> after AX2.** `AgentRunIntakeRegionProps` is exported at
> `src/ui/automation/runWorkspace/AgentRunIntakeRegion.tsx:53`, but adding the optional mount also
> requires its structural marker declaration.
> AX2 also moved Intake marker ownership into
> `src/ui/automation/runWorkspace/AgentRunIntakeRegion.membership.test.ts:9-26`, which is outside
> AX16's file ownership. Built instead: the owned Intake component has one optional pill mount whose
> ref defaults to `null`, while the lane-owned pill test calls AX2's shared `expectOwnedMounts`
> scanner over the full production universe and proves that mount has exactly one owner. The
> out-of-scope co-located marker file stays byte-identical. Current workspace callers omit the ref,
> so the pill renders nothing until a later workspace-owned lane supplies it.
- **Routing: `runWorkspace/` is pinned to `agent-run`.** `vite.config.ts:242-243`:
  `{ chunk: 'agent-run', match: 'prefix', path: 'src/ui/automation/Agent' }` and
  `{ chunk: 'agent-run', match: 'prefix', path: 'src/ui/automation/runWorkspace/' }`, emitted to
  `agent-lazy/[name]-[hash].js` (`vite.config.ts:447-448`).
  > **Therefore a new file under `runWorkspace/` lands in `agent-lazy/`, NOT in
  > `agent-brief-lazy/`.** Reaching AX3's reserved root needs a new `MANUAL_CHUNK_SOURCE_PINS` entry
  > in `vite.config.ts`, which AX16 does not own and AX3 deliberately did not add
  > (`ax3-bundle-runway.md` §7 criterion 7: *"No source pin was added"*). This costs **zero
  > headroom**: AX3 charges all five roots to the same `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB`
  > "Agent on-demand family" (`ax3-bundle-runway.md:332-334`), so the sub-segmentation is
  > *attribution*, not budget. Land in `agent-lazy/`, say so in the report, and let the orchestrator
  > decide whether a pin is worth a `vite.config.ts` edit later.
- Fences (`scripts/check-bundle-budget.ts:186-197`): boot `522 kB` (measured 521.09, **0.92 kB**),
  precache `1118 kB` (measured 1117.30, **0.34 kB**), Agent on-demand `300 kB` (measured 280.40,
  **19.6 kB**), non-Agent on-demand `220 kB`.

> **DEVIATION (implementation, 2026-08-28): the original bundle and suite baselines predate this
> branch point.** The binding branch is `f89c6e5c`; a clean same-HEAD build measured entry
> `298.14/340`, boot `521.25/522`, install-precached `1117.94/1120`, Agent on-demand
> `316.06/355`, and non-Agent on-demand `214.72/220` kB. The orchestrator's current suite baseline
> is 941 files / 12,090 tests (12,089 passed, 1 skipped), not 871 / approximately 11,158. AX16 uses
> the user's revised allocation of 0.00 kB boot and 0.00 kB install-precache and remeasures the
> final pair at one HEAD.

> **DEVIATION (implementation, 2026-08-28): the sketched full-scope interface cannot perform the
> brief correlation its own prose requires, and its 1,000-ref ceiling cannot fit AX5's live count
> slot.** Section 3.2 says the full scope is correlated by `AgentBriefV1.id`, but the shown
> `AgentBriefScopeV1` has no brief id. The isolated handoff therefore adds a local-only `briefId` to
> the detailed scope, returns a one-shot `{ briefId, seq }` publication ref, and caps its frozen ref
> list at 999, matching
> `AgentBriefScopeRefV1.documentCount`
> (`agentBrief.ts:87-90`). Neither the correlation id nor the selected refs enter goal text, a
> provider request, a receipt, a project record, or a batch plan.

> **DEVIATION (implementation, 2026-08-28): the binding amendment makes the original producer and
> batch-enforcement acceptance paths unreachable in this lane.** No owned production path can
> supply a scope, prove project-order normalization or pilot previewability, or pass frozen ids
> into Project Automation. The hub E2E, selection module, Project Automation target test, and
> mutations M1, M2, and M6 are deferred rather than simulated. AX16 ships only optional Agent-side
> consumers; current callers omit their scope props, and the terminal card performs a fresh target
> review without narrowing any batch.

---

## 2. Authority

**No ADR. This lane is in charter, and the argument has to be made precisely because the lane's
name sounds like it moves authority.**

Every one of the eight AX numbers (0058–0065, north star §4) is assigned to another lane, and
`0047-0053` are reserved for Frontier M2–M7. AX16 takes none of them.

Why no new authority moves:

1. **Nothing new crosses the wire.** No provider tool declaration (§rule 7); no field added to
   `AgentTurnResponseV1` or any provider request; the scope is never serialized into a prompt, a
   goal string, or a policy hint. It is local UI provenance and one function argument.
2. **The selection is human-authored end to end** (§1B). No provider output and no natural-language
   parse chooses a document. The pill *displays* ids the operator clicked.
3. **The pre-armed argument is one the validator already accepts and fences.**
   `validateProjectAutomationPlan`'s fourth parameter (`projectAutomationModel.ts:478`) exists,
   defaults to the whole project, and rejects anything that is not a distinct in-order subsequence
   (`:493-506`). Supplying a *smaller* set is strictly narrowing.
4. **No consent step is removed.** `ApplyRunToProject`'s contract (`:16-28`) — "nothing is queued";
   the Automate Project workspace still requires project review, target selection, test photo, and
   an explicit queue gesture — survives byte-for-byte. AX16 pre-*fills* a review; it does not
   pre-*approve* one. Compare `AgentRunWorkspace.tsx:5135-5144` on deleting human decision points:
   this lane deletes none.
5. **`proofRule: 'canary-target-milestones'` is untouched** (`agentAuthorityProfile.ts:7,47`). No
   provider turn executes per document; that boundary is AX17's to cross, under ADR 0060.

**Two escalation triggers. If you hit either, STOP and report rather than building:**

- **You conclude the scope must be a `ProjectMissionScopeV1`.** It cannot be (§1B); making it one
  requires an identity predicate in `ProjectTargetCriteriaV1`, which crosses the written position at
  `projectTargetCriteria.ts:51` and is an ADR with no number allocated to it.
- **You conclude the pill needs to tell the model anything.** It does not. The moment scope text or
  scope ids enter a provider request, this is a different lane with a different ADR.

---

## 3. The decision

Four parts. Parts 1, 2 and 3 are the lane's spine; part 4 is the pre-arm and is where the honesty
risk lives.

### 3.1 Hub-side: multi-select in the project documents grid → a frozen, human-authored scope

*Suggested placement:* the documents grid in `src/ui/projects/ProjectDetail.tsx`, whose header row
(`:945-976`) already hosts the two project-wide actions. This is the only surface in the hub that
lists documents; `src/ui/hub/**` shows *projects*, so a per-image selection there has nothing to
select (§1A). **If you find a better host, say so before building.**

- **Selection model lives in a new pure module**, `src/ui/projects/projectBriefSelection.ts`,
  following the file's own grain (`detailModel.ts`, `browserModel.ts`, `projectDocumentLinkage.ts`
  are pure siblings with `.test.ts` partners). It owns: `toggle(selected, id)` plus a shift-range
  extend; `normalizeToProjectOrder(selected, documents): readonly string[]` — the **only** way ids
  leave the module, so the subsequence fence at `projectAutomationModel.ts:493-506` cannot be
  violated by construction; `choosePilot(orderedIds, documents)` — the first selected document whose
  `thumbnail` satisfies `isBoundedLocalLibraryThumbnail` (the predicate `projectMissionScope.ts:340`
  uses for its representative); and `briefScopeBlockedReason(...)` returning a closed union
  (`'empty' | 'no-previewable-pilot' | 'ingest-busy' | 'over-cap'`), mirroring
  `ProjectMissionWorkspace.tsx:78-95`.
- **Cap the selection at 1,000** to match `PROJECT_MISSION_SCOPE_V1_MAX_DOCUMENT_REFS`
  (`projectMissionScope.ts:23`) and `PROJECT_TARGET_CRITERIA_V1_MAX_CANDIDATES`
  (`projectTargetCriteria.ts:13`). Refuse above it; never truncate silently.
- **UI:** a per-card selection affordance plus a "Brief the agent" action in the grid header beside
  `PROJECT_AUTOMATION_LAUNCH_LABEL`, enabled only when `briefScopeBlockedReason` is `null`, using
  the disabled-with-a-stated-reason pattern the file already has (`DisabledProjectAction`, `:960-966`).
- **Accessibility is not optional.** The grid is buttons today; a multi-select list needs
  `aria-multiselectable`/`aria-selected` (or labelled checkboxes) and a keyboard path that is not
  shift-click-only. `docs/agents/e2e-discipline.md`'s synthetic-input catalog says pointer-only
  affordances are where this repo has shipped bugs.

### 3.2 The channel: the scope rides the brief, not a new global

`AgentBriefScopeV1` — a closed, frozen, memory-only record:

```ts
export interface AgentBriefScopeV1 {
  readonly projectId: string;
  readonly projectName: string;
  /** A selected member with a bounded local preview. The run's pilot document. */
  readonly pilotDocumentRefId: string;
  /** Exact selected refs, already normalized to current project order. */
  readonly documentRefIds: readonly string[];
  /** Bumped per publish so an open workspace can watch for a fresh scope. */
  readonly seq: number;
}
```

Parse it the way `agentLocalRegionHandoff.ts:21-29` parses: id grammar check, control/bidi rejection
on `projectName`, length cap, distinctness, and `pilotDocumentRefId ∈ documentRefIds`. Refuse by
returning `false`/`null`, never by throwing into a click handler.

**Where it lives — decide by measurement, not by taste (see §8.1).** *Suggested primary:*
`src/lib/agentBriefScopeDraft.ts`, a sibling of `agentWorkspaceGoalDraft.ts` with the same import
discipline (zustand only; **nothing** from `src/lib/automation/agent/**` or `src/ui/automation/**`,
per that file's `:20-26` and ADR 0024). *Fallback, only on a measured precache-fence failure:* an
ephemeral slice on `useLibraryStore` beside `cullRequest` (`libraryStore.ts:138`) and
`projectAutomationProjectId` (`:132`) — every consumer already imports that store, so no new shared
chunk is created. Record the measurement either way.

Publishing is `stage…(scope)` then `openAgentWorkspace()` — the palette's
`publishAgentWorkspaceGoalDraft(...)` + `openAgentWorkspace()` pairing. **Publishing starts nothing**:
no run, no plan, no preview, no consent. Say that in the module header, in the goal-draft file's own
words.

**Rebase contract.** *AX0 and AX2 merge before this lane starts — rebase onto post-AX2 `main`.*
Rounds 1 and 2 land first, so **AX5's brief object and AX10's composer changes are already in the
tree when you begin.** AX5 reserved `AgentBriefScopeRefV1 { kind, documentCount }` for you (§1E) and
its own §5.6 assigns filling it to AX16. Therefore, **as landed**:
- **Fill AX5's `scope` slot** with `{ kind: 'project-selection', documentCount: N }` when the brief
  originates from a hub selection. That is what makes the pill's sentence part of the brief rather
  than a parallel channel, and it is the field AX5 built for you. Do **not** widen
  `AgentBriefScopeRefV1` with ids or a `projectId` — that is AX5's schema and its parser is pinned.
- **Carry the ids and the pilot separately**, in `AgentBriefScopeV1` above, correlated to the brief
  by `AgentBriefV1.id`. §3.4 needs the id list; AX5's ref cannot supply it.
- If AX5 did not land, ship `AgentBriefScopeV1` alone and say so; if AX5 landed with a *different*
  scope shape than `:382-386`, record the deviation and follow the tree.

### 3.3 The pill in the intake surface

A new `src/ui/automation/runWorkspace/AgentBriefScopePill.tsx`, mounted in
`AgentRunIntakeRegion.tsx` near the composer, rendering the shape as one sentence plus a count:

> **This image (pilot) → then 12 more in *Autumn Shoot*.**
> The agent works on the pilot with you. Afterwards you can save what it did as a batch recipe and
> review it against the other 12 — nothing runs on them until you queue it.

Copy rules, binding:

1. **Never say the agent will edit the other images**, will "look at", "judge", "handle", or
   "process" them. It will not (§1 of this document, and north star §2's last row).
2. **Never imply anything is queued.** Match `ApplyRunToProject.tsx:113-117`'s existing register.
3. The pill is **dismissible** and its dismissal clears the staged scope. A stale scope silently
   surviving into an unrelated run is worse than no scope.
4. **Product name spelled "GIMPshop Web"** if named at all, no three-dot ellipsis in an opener label
   (`scripts/check-ui-contract.ts` rules 2, 3), no `rounded-md`, no token alpha modifiers
   (rules 1, 5).

**Ownership and rebase for the mount.** North star §5 marks AX9 as Round 2's `[workspace lane]` and
assigns **no** workspace lane in Round 3 — AX13/AX14/AX15/AX16 are all brief-side and all plausibly
want an intake mount. Therefore: **rebase onto post-AX2 `main` and use the seam AX2 built** — if AX2
exported `AgentRunIntakeRegionProps` and introduced the run-state context, take the scope from there
and **do not touch `AgentRunWorkspace.tsx`**. If AX2 did not deliver a seam, do **not** perform the
five-file prop-drill (it collides with every Round-3 sibling); have the pill subscribe to the
mailbox/store slice **directly**, which is the whole reason §3.2 puts the scope in a store rather
than in workspace state. Add exactly one marker, `'<AgentBriefScopePill'`, to
`REGION_MEMBERSHIP['runWorkspace/AgentRunIntakeRegion.tsx']`
(`AgentRunWorkspace.regions.test.ts:44-50`), and say in the report that you touched that array.

**Consumption.** Mirror `AgentRunWorkspace.tsx:5992-6004`: watch `seq`, consume once, ignore while a
run's goal is locked (`goalLocked`), never replace a live run's scope; `peek` in render and `consume`
in a committed effect, per `agentLocalRegionHandoff.ts:76-80`'s StrictMode note.

### 3.4 The terminal pre-arm

Two steps, and the second is what makes the pill honest.

**(a) `ApplyRunToProject.tsx` accepts an optional `scope`.** When present it (i) preselects
`scope.projectId` in the `<select>` at `:126-137` instead of `projects[0]!.id`, and (ii) states the
frozen count in the minted-recipe paragraph (`:106-112`). When absent, behaviour is byte-identical to
today. The new prop is `readonly scope?: AgentBriefScopeV1 | null` — **optional**, because the card
must still work for a run that never came from the hub.

**(b) The frozen selection reaches the batch plan.** On apply, re-stage the scope (the same mailbox,
keyed to `projectId` like `agentLocalRegionHandoff.ts:69-74`) before
`onOpenAutomateProject(scope.projectId)`. `ProjectAutomationWorkspace.tsx:341` then consumes it and
passes it as the fourth argument:

```ts
validateProjectAutomationPlan(project, selectedRecipe, variables, scopedTargetIds ?? undefined)
```

with a **visible, revisable** review row — "12 of 40 documents in this project" plus a "Use all 40"
control that clears the scope. The validator's own error string ("Select one or more current project
targets in project order.") is the fail-closed path when the project changed underneath.

> **Suggested, and the lane may land only (a) if (b) proves larger than it looks.** But then the
> pill and the card copy **must not claim the batch is scoped** — say "you can review it against the
> other 12", never "it will run on those 12". A copy claim the code does not enforce is the exact
> failure this lane exists to avoid. State plainly in the report which of (a)/(b) landed.

### What is deliberately NOT done

- No per-document provider turn, no traversal, no fan-out. (§5.1)
- No new criteria, no criteria synthesis, no `ProjectMissionScopeV1` construction. (§5.2)
- No natural-language target selection, in production or DEV. (§5.3)
- No flag/rating mutation to "record" a selection — that would silently edit the operator's library.
- No persistence: the scope is ephemeral like `cullRequest`, gone on reload. (§5.6)
- No change to `openAgentWorkspace()`'s signature — the scope rides a mailbox, not a parameter.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/agentBriefScopeDraft.ts` *(new; or the `libraryStore` fallback per §3.2 — not both)*
- `src/lib/agentBriefScopeDraft.test.ts` *(new)*
- `src/state/libraryStore.ts` *(only if §3.2's fallback is taken on measured evidence)*
- `src/state/libraryStore.test.ts` *(same condition)*
- `src/ui/projects/projectBriefSelection.ts` *(new)*
- `src/ui/projects/projectBriefSelection.test.ts` *(new)*
- `src/ui/projects/ProjectDetail.tsx`
- `src/ui/projects/ProjectDetail.test.ts`
- `src/ui/automation/runWorkspace/AgentBriefScopePill.tsx` *(new)*
- `src/ui/automation/runWorkspace/AgentBriefScopePill.test.tsx` *(new)*
- `src/ui/automation/runWorkspace/AgentRunIntakeRegion.tsx`
- `src/ui/automation/AgentRunWorkspace.regions.test.ts` *(one added marker string only)*
- `src/ui/automation/runWorkspace/ApplyRunToProject.tsx`
- `src/ui/automation/runWorkspace/ApplyRunToProject.test.tsx`
- `src/ui/automation/ProjectAutomationWorkspace.tsx`
- `src/ui/automation/ProjectAutomationWorkspace.test.ts`
- `tests/e2e/projects-browser.home-library.spec.ts`
- `docs/USER_GUIDE.md`
- `CHANGELOG.md` *(`[Unreleased]`; this is behaviour-altering)*
- `.codex/ax16-scope-pill.md` *(deviation blockquotes only)*

Everything else is out of bounds — explicitly including `PLAN.md`, `AGENTS.md`, `vite.config.ts`,
`scripts/**`, `docs/adr/**`, `src/ui/automation/AgentRunWorkspace.tsx`,
`src/ui/automation/ProjectMissionWorkspace.tsx`,
`src/lib/automation/project/projectTargetCriteria.ts`,
`src/lib/automation/project/projectMissionScope.ts`,
`src/ui/automation/projectAutomationModel.ts`, `src/lib/agentWorkspaceGoalDraft.ts`, and
`src/lib/agentWorkspaceLayout.ts`. **If you believe one must change, stop and say so in the report.**

## 5. Out of scope — with reasons

1. **Per-document provider turns / project traversal.** AX17 (Round 4) under **ADR 0060**; it
   crosses `proofRule: 'canary-target-milestones'` (`agentAuthorityProfile.ts:7,47`). Nothing here
   may imply a provider turn per document — not in code, not in copy, not in a test name.
2. **Any change to `ProjectTargetCriteriaV1`.** `projectTargetCriteria.ts:51` states IDs are
   "intentionally absent"; an identity predicate is authority movement with no ADR number
   allocated. AX16 routes around the AST entirely (§1D).
3. **Natural-language → target selection.** Absent in production (§1B) and must not be created. Do
   not touch `ProjectMissionDevelopmentCriteriaPlanner`, `projectTargetCriteriaCompanion.ts`, or
   `projectTargetCriteriaPlanningContract.ts`.
4. **The Batch Treatment / Project Mission path.** It freezes a *criteria* scope for the
   AI-treatment canary; AX16's is a simpler object for the plain-recipe path. Bridging them is a
   later, ADR-shaped question.
5. **A `vite.config.ts` source pin to reach `agent-brief-lazy/`.** §1F: no headroom cost, and the
   file belongs to AX3. Land in `agent-lazy/` and report the bytes.
6. **Persisting the scope across reloads.** `cullRequest` and `projectAutomationProjectId` are
   explicitly ephemeral (`libraryStore.ts:119`, `:126-128`). Durable scope is AX6's Assignment
   (ADR 0058).
7. **Cost or token figures in the pill.** ADR 0025 stands until AX8 lands ADR 0059;
   `agentRunBurndown.test.ts:508,516` will fail you.
8. **Changing `openAgentWorkspace()`'s signature** or the goal-draft mailbox's contract — both have
   boot-path callers (`MenuBar.tsx:2050`, `panelDock.ts:163`) and sibling-lane consumers.
9. **Widening `AgentRunWorkspace.tsx`.** §3.3 gives two ways to avoid it; editing an 8,060-line file
   that Round-3 siblings also want is how a round loses a week.
10. **A "Brief the agent" on the *projects* grid.** A project card has no document selection to
    freeze; the resulting scope would equal today's whole-project default and say nothing.

## 6. Acceptance criteria

1. Selecting N documents and pressing "Brief the agent" opens the Agent workspace with a pill naming
   the pilot and `N-1` followers. *Check:* the new e2e case in
   `tests/e2e/projects-browser.home-library.spec.ts` asserts the pill's text contains the count and
   the project name.
2. The scope's `documentRefIds` are always a distinct, in-project-order subsequence.
   *Check:* `npx vitest run src/ui/projects/projectBriefSelection.test.ts` includes a case that
   selects out of order (last card first) and asserts the emitted array equals project order.
3. The pilot always has a bounded local preview. *Check:* a `projectBriefSelection.test.ts` case
   where the first selected document has `thumbnail: null` asserts `choosePilot` returns the next
   previewable member, and that an all-null selection is refused with `'no-previewable-pilot'`.
4. Publishing a scope starts nothing. *Check:* `agentBriefScopeDraft.test.ts` asserts the module's
   own source text imports nothing from `src/lib/automation/agent/**` or `src/ui/automation/**`,
   and that `stage` + `consume` returns the record exactly once, `null` thereafter.
5. A live run's goal is never overwritten by a late scope. *Check:* an
   `AgentBriefScopePill.test.tsx` case with `goalLocked` true asserts the scope stays pending.
6. `ApplyRunToProject` preselects the scope's project. *Check:* a new
   `ApplyRunToProject.test.tsx` case renders with a scope whose `projectId` is `projects[1].id` and
   asserts the `<select>` value is that id, not `projects[0].id`; the existing no-scope cases
   (`:72-190`) stay green unchanged.
7. **(if §3.4(b) landed)** The batch plan carries only the scoped targets. *Check:* a
   `ProjectAutomationWorkspace.test.ts` case asserts `plan.documentRefIds` equals the scoped subset,
   and that "Use all N" restores the full project list.
8. No copy claims the agent will edit, judge, or process the non-pilot images.
   *Check:* `grep -rniE "(edit|judge|process|handle|apply to) (all|the other|those) [0-9]" src/ui/automation/runWorkspace/AgentBriefScopePill.tsx src/ui/automation/runWorkspace/ApplyRunToProject.tsx`
   returns nothing, and the report quotes every new sentence verbatim for the orchestrator to read.
9. Bundle: boot and precache deltas are **0 bytes**, and the Agent on-demand family grows by
   **≤ 1.5 kB gzip**. *Check:* `npm run build` then
   `npx vite-node scripts/check-bundle-budget.ts` (there is **no** npm alias for it), with
   before/after numbers for all four fences in the report.
10. `npm run lint` is 0 errors and **≤ 33 warnings**; `npm run typecheck`, `npm run build`,
    `npx vitest run --no-file-parallelism`, `npm run docs:check`, `npm run automation:check`,
    `npm run automation:artifacts:check`, `npm run agent:parity:check`, `npm run ui:contract:check`,
    `npm run test:e2e:agent-run`, and `npx playwright test tests/e2e/projects-browser.home-library.spec.ts`
    are green. Baseline: 871 files / ~11,158 tests / 1 skip. **Never run
    `test:e2e:agent-run:live` — it is billed.**
11. No new editor command is added or re-keyed, so no `agentCommandParityDecisions.ts` row changes.
    *Check:* `npm run agent:parity:check` green with no diff to that file; state this explicitly in
    the report per `docs/agents/spec-authoring.md` §4.
12. A `CHANGELOG.md` `[Unreleased]` entry and a `docs/USER_GUIDE.md` paragraph exist and describe
    only what shipped (in particular, whether §3.4(b) landed).

## 7. Verification

Run the gates in the order of criterion 10. Then produce this mutation script; a new assertion that
has never been red is not trusted here. **Restore each edit byte-identically and record the sha256
of the restored file.**

- **M1 — order normalization removed.** In `projectBriefSelection.ts`, make
  `normalizeToProjectOrder` return the click order (`[...selected]`) instead of project order.
  **Expected red:** criterion 2's out-of-order case; and, if §3.4(b) landed, the
  `ProjectAutomationWorkspace.test.ts` case, with
  `"Select one or more current project targets in project order."` from
  `projectAutomationModel.ts:499`.
- **M2 — pilot previewability dropped.** Make `choosePilot` return `orderedIds[0]` unconditionally.
  **Expected red:** criterion 3's null-thumbnail case.
- **M3 — mailbox becomes re-consumable.** Delete the clear-on-consume in the scope store so
  `consume()` returns the record repeatedly. **Expected red:** criterion 4's "null thereafter"
  assertion, and — this is the one that matters — the e2e case that opens a second, unrelated run
  and asserts **no** pill is present.
- **M4 — the goal lock ignored.** Remove the `goalLocked` guard from the pill's consumption effect.
  **Expected red:** criterion 5. *If it does NOT go red, say so and do not paper over it* — it means
  no test exercises a locked goal with a pending scope, and criterion 5 is proven only by reading.
- **M5 — the project preselect reverted.** In `ApplyRunToProject.tsx`, restore
  `value={projectChoice || projects[0]!.id}` unconditionally. **Expected red:** criterion 6.
- **M6 — the scope silently widened.** *(only if §3.4(b) landed)* In `ProjectAutomationWorkspace.tsx`,
  pass `undefined` as the fourth argument at `:341` while leaving the "12 of 40" copy on screen.
  **Expected red:** criterion 7's `plan.documentRefIds` assertion. This is the mutation that proves
  the pill's promise is enforced by code rather than by a sentence.
- **M7 — the bundle fence.** Temporarily add a ~2 kB gzip string constant to
  `AgentBriefScopePill.tsx`, rebuild, and record which fence moves and by how much. **Expected:** the
  Agent on-demand number rises and the boot/precache numbers do not. If precache moves, you have
  discovered §8.1 and must report it. Revert byte-identically.

**What this proof does NOT establish — state these as non-claims in your report:**

- It does not establish that the batch *result* is good. A frozen recipe replayed across twelve
  images is not the agent judging twelve images, and nothing here measures whether the replay is
  appropriate for any image but the pilot. FA7 is the only instrument that could, and it was not run.
- It does not prove the operator understands the pilot-then-fleet shape. No telemetry, no usability
  test; the copy is an argument, not evidence.
- Green `test:e2e:agent-run` says nothing about the `shipped`, `live`, or `agentic` configs.
- The bundle numbers are one build on one machine. They do not prove a sibling lane's bytes will fit
  beside yours in the same 19.6 kB.
- If only §3.4(a) landed, the pre-arm is a preselected `<select>` and a count. It does **not** narrow
  what the batch runs on, and your report must say so in exactly those words.
- Nothing here proves `AgentRunWorkspace.tsx` is unaffected beyond the region test and typecheck;
  the file is 8,060 lines and this lane read only the cited spans.

## 8. Risks / known failure modes

1. **The precache fence, at 0.34 kB, is the likeliest red.** A tiny module imported by *both* a
   non-Agent lazy chunk (`ProjectDetail`) and the Agent chunk (`AgentBriefScopePill`) gets hoisted
   into a shared `assets/` chunk — which is install-precached. 0.34 kB of headroom
   (`check-bundle-budget.ts:187`, measured 1117.30/1118) is less than the module. Mitigations, in
   order: (i) build and measure on your first buildable slice, before any UI polish; (ii) take
   §3.2's `libraryStore` fallback so no new shared chunk exists; (iii) if both fail, **stop and
   report — do not raise a fence.** Raising a fence because a feature grew is the named
   anti-pattern in `AGENTS.md`.
2. **The pill promising what the batch does not enforce.** If §3.4(b) is dropped, the pill must be
   reworded. M6 exists precisely so the promise and the argument are tested together.
3. **`REGION_MEMBERSHIP` collateral.** `AgentRunWorkspace.regions.test.ts:43-68` pins an exact owner
   list over 19 markers; a comment in your new module that merely quotes `'<GoalComposer'` or
   `'data-agent-run-primary-action'` turns the suite red confusingly. Grep your own diff first.
4. **Prop-drilling into `AgentRunWorkspace.tsx`.** The instinct when the pill needs data is the
   five-file transaction (props interface, destructure, JSX, call site `:7836`, regions test). Do
   not. §3.3 gives two seam-respecting alternatives; if neither works, stop and report.
5. **AX5 landing a brief object that already has a scope slot**, making the mailbox duplicate
   plumbing. Read the post-Round-2 tree before writing a line of §3.2; record the deviation.
6. **`ProjectDetail.tsx` at 1,831 lines with a `.ts` (not `.tsx`) test file.** Selection logic left
   inline is untestable at the unit level and invisible to the three `.tsx`-only scanners (north
   star §3.4). Keep it in `projectBriefSelection.ts`.
7. **Multi-select accessibility as an afterthought.** A shift-click-only grid is unreachable by
   keyboard and unverifiable by synthetic input — the blind spot `docs/agents/e2e-discipline.md`
   catalogues as a source of shipped bugs here.
8. **Scope staleness.** A document removed between hub selection and terminal apply makes the frozen
   ids wrong. The validator fails closed (`projectAutomationModel.ts:493-506`) — correct — but the
   operator-facing *message* must be actionable, not the raw validator string. Add a case.
9. **Scope leaking into an unrelated run.** One-shot consume plus dismissal is the guard; M3 is the
   proof. A scope surviving into the next run is a correctness bug, not a cosmetic one.
10. **Drifting into AX17.** Every conversation about this lane reaches "and then the agent looks at
    each one". That is ADR 0060 and another round. Stop at the pill and the argument.

## 9. Report

Return, and do not claim any suite is green that you did not run:

1. A per-file diff summary against §4, naming which conditional entries you took (§3.2 primary vs
   `libraryStore` fallback; §3.4(a) only vs (a)+(b); whether you touched the regions test).
2. AX5's landed `AgentBriefScopeRefV1` shape as you found it, whether you filled its `scope` slot,
   and which §3.2 branch you therefore took.
3. All seven mutation results (M1–M7) with the quoted failing assertion text — or, for M4 and M6,
   the explicit statement that nothing went red and why.
4. Before/after numbers for all four bundle fences (`npm run build` then
   `npx vite-node scripts/check-bundle-budget.ts`), the M7 probe's attribution, and which root your
   chunk actually emitted to.
5. Every new user-visible sentence verbatim, checked against §3.3's copy rules, plus an explicit
   statement of whether the batch is scoped **in code** or only in words.
6. Every deviation you recorded as a dated blockquote in §1, with the true `file:line`.
7. Every non-claim from §7, restated in your own words.
8. Lint warning count (≤ 33), test file/test/skip counts against 871 / ~11,158 / 1, and confirmation
   that `agentCommandParityDecisions.ts` is unchanged.
9. The exact `PLAN.md` paragraph for the orchestrator, using the
   `## Agent-experience AX16 — The scope pill (<date>) <emoji>` heading form.
10. Anything you deliberately did not do, and what an owner would need to decide for it to happen.

---

> **ORCHESTRATOR AMENDMENT (2026-08-27) — binding. Acceptance criterion 9 is WRONG and is replaced.**
>
> AC-9 requires "boot and precache deltas are 0 bytes". A forecast pass measured this lane at
> **+2.30 kB install-precache** — twelve times the 0.18 kB available — and found the cause is
> structural, not sloppy: the hub surfaces this lane must touch (`ProjectDetail`,
> `ProjectAutomationWorkspace`) are **both install-precached**, and the `libraryStore` mailbox
> fallback converts a precache charge into a **boot** charge rather than zeroing it. **An impossible
> acceptance criterion is worse than a hard one** — it makes a lane either stall mid-round or quietly
> weaken itself, so it is corrected here rather than left to bite.
>
> **The replacement criterion: the Agent-side pill must cost 0.00 kB on boot and precache, and the
> hub-side entry point is deferred.** Build the pill and the frozen-scope plumbing inside the agent
> chunk, where the bytes are affordable. Do **not** edit `ProjectDetail`, `ProjectAutomationWorkspace`,
> or the `libraryStore` hub actions in this lane.
>
> That leaves the hub multi-select → "Brief the agent" gesture unbuilt, so **say plainly in your
> report that the entry point is deferred and the pill is reachable only from a scope a later lane
> supplies.** Ship the consuming half behind an optional prop so it renders nothing until then — the
> pattern AX11, AX15a and AX21 used.
>
> **Do not create a new pinned chunk root** to route around this: AX19 measured a new pinned root at
> ~**+0.11 kB of install-precache** in preload-edge strings alone, with a value-importing pinned chunk
> hoisting `agentLocalPlanner` into a shared precached chunk and taking the gate **RED at 1146.68 kB**.
>
> Measure precache and boot as a same-HEAD pair and quote both gate lines. **If either moves by more
> than hash noise (~0.02 kB), stop and escalate before landing.**
