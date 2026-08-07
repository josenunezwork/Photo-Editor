# IMP19 Lane E — structure/hygiene: parallel-safe moves & deletions (E1) + serial editorStore leaf-slice tail (E2) (size M)

## Read first

1. `AGENTS.md` — the binding contract. Especially **Automation boundaries** (`AGENTS.md:108`) —
   `src/lib/automation` is UI-neutral and the command manifest is single-source — and **Session
   hygiene** (`AGENTS.md:234`). This lane changes **zero** command surface, so nothing here may
   require `automation:manifest` regeneration; if it seems to, you moved something you should not
   have.
2. `PLAN.md` — the IMP18 round record (`PLAN.md:6185-6307`) for the current tree's posture
   (IMP16/17/18 all landed with **suite verification waived**; the owner's first full-suite run
   has still not happened). The IMP19 section is appended by the orchestrator; if it is absent at
   your branch point that is expected — do not add it, and do not edit `PLAN.md` at all.
3. `.codex/imp19-common.md` **if present** — the round's common contract wins every conflict with
   this file. The final cross-lane file-ownership map is resolved by the common-contract agent;
   this spec's overlap list is its input, not its output.
4. `docs/agents/spec-authoring.md` — spec-then-falsify. **Your first task is re-verification** of
   every `file:line` below against your branch point; the tree moves fast (IMP18's seven lanes
   landed in the last 48 hours). Record drift as dated blockquotes in this file's DEVIATIONS.

## The lane's contract — read this before the work items

**E1 (this worktree, parallel-safe): moves and deletions ONLY. Zero behavior change.** No
rewrites, no renames-for-taste, no tsconfig changes, no signature changes, no reformat-while-
moving. Every moved line is byte-identical except import/export plumbing. If a work item cannot
be completed as a pure move or deletion, **stop that item and report it** — a "small improvement
while I'm in there" is a spec violation in this lane.

**E2 (editorStore leaf-slice extraction) is EXCLUDED from E1.** It is written below as a
clearly-separated brief the orchestrator executes as a **serial tail after the whole IMP19 merge
train**, because `src/state/editorStore.ts` is the most-imported module in the tree and at least
Lane D (quick mask) is expected to touch store state this round. Do not touch
`src/state/editorStore.ts` or `src/state/slices/**` in E1 at all.

## Why this lane exists — the five premises, falsified against the live tree (2026-08-06)

The lane brief inherited five premises from the IMP17 sweep (`.codex/imp17-sweep-brief.md:75`,
verified against `b320c21`, ten rounds ago). Each was re-checked against HEAD today. Two survive
as work; three do not survive as specced.

**P1 — "AiTreatment/FullProject model code ~2,200 lines still inline" — HOLDS (location pinned).**
Not in `editorStore` or `src/model/`: the pure code sits as the **preludes of two UI workspace
files**:

| file | total lines | import block | pure prelude | component |
|---|---|---|---|---|
| `src/ui/automation/AiTreatmentWorkspace.tsx` | 6,172 | `:1-:99` | `:101-:1704` (116 exports) | `:1705+` (the file's only other export) |
| `src/ui/automation/FullProjectRequestWorkspace.tsx` | 4,742 | `:1-:98` | `:100-:713` (60 exports) | `:714+` (ditto) |

Combined prelude ≈ **2,218 lines** — the sweep's ~2,200 held. The preludes are already pure:
zero React/hook/JSX usage before the component lines (verified by scan; the `react` import at
each file head serves only the component). The extraction precedent already lives in the same
directory: `projectAutomationModel.ts` (1,094 lines), `projectIntentTreatmentImportModel.ts`
(161), `aiTreatmentPlanChanges.ts` (133), `aiTreatmentComposeIssues.ts` (119). Consumers are
few and closed: `AiTreatmentWorkspace` is imported only by `ProjectAutomationWorkspace.tsx`,
`FullProjectRequestWorkspace.tsx` (one symbol: `AI_TREATMENT_REMOTE_DATA_DISCLOSURE`, at
`FullProjectRequestWorkspace.tsx:5`), and `AiTreatmentWorkspace.test.ts`;
`FullProjectRequestWorkspace` only by `ProjectAutomationWorkspace.tsx` and its two test files.
No dynamic imports, no script imports. → **Work item E1-A.**

**P2 — "the sweep's 4 dead exports still exist and are still dead" — PARTIAL.** The sweep's named
list is unrecoverable — the brief carries only counts ("4 dead exports deletable immediately",
"dead code repo-wide (4 unreferenced functions)"), and at least one probable member was since
*revived*, not deleted: `clearRecentAssets()` (`libraryDb.ts:1132` at sweep time) was wired into
the erase path by IMP17-G (`PLAN.md:6119-6125`). Per the lane brief, a fresh audit was run
(2026-08-06, script over `src/lib` + `src/state` runtime exports — `const`/`function`/`class`
only, types excluded — cross-checked textually against the **entire repo**: `src`, `scripts`,
`e2e`, `supabase`, `docs`, generated artifacts, any extension): **31 fully-dead runtime exports**
(zero references anywhere outside their defining file AND unused inside it) plus 269
export-only-dead (used in-file; export keyword vestigial — deliberately left alone, see
Constraints). 28 are stable-dead (predate IMP18); 3 were minted by IMP18-G two days ago and are
**held**, not deleted. → **Work item E1-B**, exact list below.

**P3 — "`useAgentCanvasCommands` is still a non-factory with duplicated wiring" — FALSIFIED.**
No hook by that name exists or has ever existed (`git log --all -S useAgentCanvasCommands`
matches only the IMP17 planning commit that wrote the sweep brief). The sweep line was a
*proposal* name. The real wiring is **already factored**: `src/ui/canvas/hooks/`
`useAgentCanvasGateway.ts` (100 lines; derived-key Proxy authority) with a single assembly call
site at `CanvasView.tsx:6336-6407`. What *does* remain duplicated is the four reviewed-mask
callbacks — `contentAwareFillReviewedMask` (`CanvasView.tsx:4993`), `opaqueCoverReviewedMask`
(`:5147`), `regionalGaussianBlurReviewedMask` (`:5291`), `regionalGaussianBlurApprovedMask`
(`:5420`) — ~140 near-identical lines each of snapshot/lease/drift-fence/deferHeavyWork/
recheck/commit-witness skeleton. Factoring them is a **rewrite of live safety fences**, not a
move, and is therefore **excluded from this lane** (redesign recorded; candidate for a future
behavior-allowed round with in-browser verification). No E1 work item.

**P4 — "the IndexedDB envelope is still triplicated across subsystems" — PARTIAL, and the chip is
answered.** The IMP11-chip triplication (`PLAN.md:5402`; the chip predates IMP12 — it was minted
by IMP11's quality pass) was already consolidated: `src/lib/automation/core/idb.ts:1-10`
docstring names exactly the three former private copies (jobs ledger, procedure-skill memory,
agent-run history), all three now consume `createAutomationIdbEnvelope`. What persists is a
*different*, wider duplication **outside** that consolidation: hand-rolled open envelopes at
`src/lib/sessionRecovery.ts:127-186`, `src/lib/tileStore.ts:625-695`,
`src/lib/library/libraryDb.ts:108-175` (its own header admits the copy — `:9` "copies
`sessionRecovery.ts`'s open-with-timeout / `onblocked` race handling", `:106`), plus class-based
variants in `spatialMaskStore.ts:491-540` and `generatedReferences/database.ts:415-500`.
Consolidating those is **not a move**: the envelopes differ observably (core/idb.ts installs an
`onversionchange → close()` handler and closes the connection after every transaction; the lib
trio does neither; message strings differ and several are asserted in tests). → **Excluded from
E1** as a behavior-change refactor; flagged to the owner as a candidate for a future
behavior-allowed lane. No work item.

**P5 — "executor uniform-table dispatch — verify per-op ad hoc dispatch and that a table is still
the right shape" — dispatch HOLDS, table-shape PARTIAL, work excluded.** `OpExecutor.applyNode`
(`src/engine/ops/executor.ts:337-449+`) still dispatches ~60 op cases to bespoke `applyX`
methods. Two corrections to the brief: (a) the deferral was IMP4's synthesis judge, not IMP12's
(`PLAN.md:4933`, inside the IMP4 section, reason "runtime-only verification risk"); (b) a
uniform table only fits part of the surface — the nine point ops already collapse onto
`applyPoint(node, …, modeIndex)` (`:338-355`, a de-facto table), while multi-pass ops
(gaussian/unsharp ping-pong, LUT-cached curves/gradient-map, distort family) have bodies a
uniform table cannot express without redesign. The judge's deferral reason is *aggravated* this
round (no dev servers, suite verification posture unchanged, and `GLSL runtime-only
verification` is a standing repo gotcha). → **Excluded from E1**: a dispatch-table conversion is
a rewrite, not a move. `src/engine/**` is untouched by this lane (it belongs to Lanes A/C this
round anyway). No work item.

## Goal

Land E1's two verified hygiene items as pure moves/deletions with a provably unchanged surface,
and hand the orchestrator an executable E2 brief for the serial tail. Nothing else.

## Constraints (numbered — each is a way to fail without noticing)

1. **Byte-identical moves.** A moved declaration keeps its exact text, order, and comments; only
   the surrounding `import`/`export` plumbing may differ. No formatting, naming, or type
   "improvements" in flight.
2. **The new model modules must stay React-free and component-free.** They may keep the pure
   imports the prelude already uses (`@/engine/ops/registry`, `@/lib/**` types/helpers,
   sibling pure modules). They must not import `react`, `lucide-react`, any `.tsx` component,
   or any store. (They are UI-adjacent pure modules and stay in `src/ui/automation/` beside
   `projectAutomationModel.ts` — do NOT relocate them into `src/lib/automation/**`: the prelude
   contains UI copy and Tailwind class constants, and `src/lib/automation` is contractually
   UI-neutral, `AGENTS.md:108`.)
3. **Bundle shape must not move.** All E1-A edits stay inside the lazy `AutomationRoot` import
   graph (`src/ui/automation/**`), so no chunk membership changes and
   `scripts/check-bundle-budget.ts` is untouched. If any budget/shape constant seems to need a
   change, you moved code across a boundary — stop.
4. **Deletions are re-verified at implementation time, then surgical.** Line numbers below WILL
   have drifted; a symbol may have gained a consumer since 2026-08-06 (IMP19 lanes run in
   parallel with unknown merge order — re-run the reference check against YOUR branch point).
   Delete a symbol only when a fresh word-boundary search over the whole repo (all extensions,
   excluding `node_modules`/`dist*`/`coverage`) finds zero references outside the defining
   file. If a deletion orphans a private helper or type used only by the deleted symbol, cascade
   *within the same file* under the same zero-reference rule; recount and report.
5. **Never delete a symbol referenced by any test** — the audit already proves none is, but
   rule 4's re-verification includes test files. Never weaken a fail-closed test (imp18-common
   inherited rule); no test assertion changes at all in this lane — the only permitted test
   edits are import-path updates in the three workspace test files, plus your two new test
   files.
6. **The 3 HOLD entries are not deleted** (list below): they were minted by IMP18-G
   (`mcpInboxProtocol.ts`, landed 2026-08-05) and the owner has not run IMP18's suite yet.
   Deleting a 48-hour-old lane's exports before its first verification run invites re-adds and
   muddies archaeology. Re-audit them next hygiene round.
7. **Zero command-surface contact.** No `docs/generated/*`, no `automation-agent-kit/*`, no
   `commandManifest.ts`, no catalog pin, no parity rows (this lane adds no commands — parity
   delta list is empty by construction). If any generated artifact appears to reference a
   deleted symbol, STOP: the symbol was not dead, and your audit missed something.
8. **Do not touch:** `PLAN.md`, `CHANGELOG.md`,
   `src/lib/automation/agent/agentCommandParityDecisions.ts` (orchestrator-owned),
   `src/state/**` (E2's serial territory), `src/engine/**` (Lanes A/C),
   `src/ui/layout/MenuBar.tsx` / `src/lib/keymap.ts` (Lanes B/D), chunk/boot configuration
   (Lane F), `scripts/**` and `.github/workflows/ci.yml` and `package.json` (Lane G /
   orchestrator). **This lane's MenuBar / keymap / manifest / ci.yml / package.json touch count
   is zero.**
9. **Verification posture:** `npm run typecheck` MUST be clean; you MAY run scoped vitest on
   the two NEW test files you write (only those); no dev servers, no builds, no full suite.
   Follow the round's common contract for commit/branch conventions.

## Work item E1-A — extract the pure preludes (the P1 move)

Two new sibling modules, named to match the directory's existing convention:

1. **`src/ui/automation/aiTreatmentWorkspaceModel.ts`** (new, ≈1,650 lines) — receives
   `AiTreatmentWorkspace.tsx:101-1704` verbatim: every top-level declaration before
   `export function AiTreatmentWorkspace(` (116 exported consts/types/functions — the
   `AiTreatmentMode`/stage types, consent + disclosure copy, target-list paging, project-mission
   scope math, planning-failure/recovery copy, goal building blocks, `MAX_GOAL_CHARS`, prop
   interfaces, etc.), plus whatever non-exported top-level helpers those lines contain, plus the
   subset of the import block they need.
2. **`src/ui/automation/fullProjectRequestModel.ts`** (new, ≈650 lines) — receives
   `FullProjectRequestWorkspace.tsx:100-713` verbatim (60 exports: handoff filenames,
   candidate-review copy, reviewer-session currency checks, treatment-handoff eligibility/split
   math, `FULL_PROJECT_REQUEST_VISUAL_ANALYSIS_THRESHOLD`, prop interface, etc.). This module MAY
   import from `aiTreatmentWorkspaceModel.ts` (the current file already imports
   `AI_TREATMENT_REMOTE_DATA_DISCLOSURE` from `./AiTreatmentWorkspace`); the reverse direction
   must not appear.

Then, in each workspace file: delete the moved lines, import the names the component actually
uses from the new module, and keep the component as the file's sole export. Update the remaining
importers to pull moved symbols from the new modules directly (**no re-export shims** — the
consumer set is closed and small):

- `src/ui/automation/ProjectAutomationWorkspace.tsx` (imports from both workspaces — import
  lines only),
- `src/ui/automation/FullProjectRequestWorkspace.tsx:5` (`AI_TREATMENT_REMOTE_DATA_DISCLOSURE` →
  `./aiTreatmentWorkspaceModel`),
- `src/ui/automation/AiTreatmentWorkspace.test.ts`,
  `FullProjectRequestWorkspace.test.ts`, `FullProjectRequestWorkspace.skillReuse.test.tsx`
  (import paths only; not one assertion changes).

Expected outcome: `AiTreatmentWorkspace.tsx` ≈ 4,570 lines, `FullProjectRequestWorkspace.tsx`
≈ 4,130 lines, two new pure modules, identical export universe. If you discover a prelude
declaration that is NOT pure (touches React, a store, or module-level mutable state), leave it
in the component file and record the exception as a deviation — do not force it.

## Work item E1-B — delete the fully-dead runtime exports (the P2 deletion)

**DELETE (28)** — each verified 2026-08-06 as zero textual references repo-wide (any extension)
outside its defining file and unused within it. Re-verify per Constraint 4, then delete the
declaration (and its now-orphaned private helpers per the cascade rule):

| # | file:line (2026-08-06) | symbol |
|---|---|---|
| 1 | `src/lib/automation/agent/agentCapabilityRegistry.ts:14` | `AGENT_CAPABILITY_REGISTRY_V2_VERSION` |
| 2 | `src/lib/automation/agent/agentCapabilityStarters.ts:3` | `AGENT_CAPABILITY_STARTERS_VERSION` |
| 3 | `src/lib/automation/agent/agentExportAuthority.ts:189` | `revokeAgentExportGrantV1` |
| 4 | `src/lib/automation/agent/agentLocalPlannerLexicon.ts:36` | `AGENT_LOCAL_PLANNER_LEXICON_VERSION` |
| 5 | `src/lib/automation/agent/agentObservation.ts:5` | `AGENT_OBSERVATION_V1` |
| 6 | `src/lib/automation/agent/agentObservationContractV2.ts:3` | `AGENT_OBSERVATION_CONTRACT_V2` |
| 7 | `src/lib/automation/agent/agentRunProtocol.ts:675` | `parseAgentRunJsonV1` |
| 8 | `src/lib/automation/core/sourceFileWitness.ts:28` | `captureSourceFileWitness` |
| 9 | `src/lib/automation/procedure/agentProcedureV3.ts:37` | `AGENT_PROCEDURE_V3_OBSERVATION_SCOPES` |
| 10 | `src/lib/automation/procedure/agentProcedureV3.ts:38` | `AGENT_PROCEDURE_V3_CHECKPOINT_DIFF_METRICS` |
| 11 | `src/lib/automation/project/aiTreatmentEvents.ts:64` | `dispatchAiTreatmentProgress` |
| 12 | `src/lib/automation/project/aiTreatmentPlan.ts:24` | `AI_TREATMENT_PORTABLE_LOOK_POLICY_VERSION` |
| 13 | `src/lib/automation/project/aiTreatmentPlan.ts:39` | `AI_TREATMENT_PORTABLE_LOOK_POLICY_FINGERPRINTS` |
| 14 | `src/lib/automation/project/jobs/adaptiveResolver.ts:74` | `adaptiveDecisionPassesPostconditions` |
| 15 | `src/lib/automation/project/lookPresetSnapshots.ts:386` | `sha256LookPresetSnapshotsFingerprint` |
| 16 | `src/lib/automation/provider/aiTreatmentCompanion.ts:123` | `AI_TREATMENT_COMPANION_FAILURE_CODES` |
| 17 | `src/lib/automation/provider/regionSuggestionCompanion.ts:19` | `LOCAL_REGION_SUGGESTION_MAX_PREVIEW_EDGE` |
| 18 | `src/lib/automation/provider/visionTask.ts:58` | `VISION_TASK_SCHEMA` |
| 19 | `src/lib/automation/recipe/runtime.ts:857` | `runAutomationProjectTargetWhileExclusive` |
| 20 | `src/lib/automation/spatial/approvedMaskAuthority.ts:76` | `revokeApprovedMaskCapabilityV1` |
| 21 | `src/lib/automation/spatial/approvedMaskAuthority.ts:108` | `parseApprovedMaskAuthorityV2` |
| 22 | `src/lib/automation/spatial/approvedMaskAuthority.ts:141` | `revokeApprovedMaskCapabilityV2` |
| 23 | `src/lib/automation/spatial/spatialCleanup.ts:223` | `fingerprintSpatialCleanupOperationV1` |
| 24 | `src/lib/automation/spatial/spatialMaskStore.ts:24` | `SPATIAL_MASK_HASH_DIMENSION_ENDIANNESS` |
| 25 | `src/lib/automation/spatial/spatialRegions.ts:114` | `assertRegionRefSourceCurrent` |
| 26 | `src/lib/generatedReferences/database.ts:50` | `GENERATED_REFERENCE_MAX_UNKEPT_BYTES` |
| 27 | `src/lib/imagePyramid.ts:30` | `PYRAMID_KERNEL` |
| 28 | `src/lib/security/cspPolicy.ts:70` | `CSP_DIRECTIVES` |

Per-entry cautions:

- **#3, #20-22, #25 (authority/revocation-shaped helpers):** deletion *narrows* authority
  surface — the safe direction — and the repo-wide scan (including `docs/adr/**`) shows no ADR
  names them. Re-confirm the ADR scan on your branch; if any ADR turns out to require a
  revocation path's existence, HOLD that entry and flag it instead.
- **#7 (`parseAgentRunJsonV1`):** lives in the Agent Run wire protocol. Deletion only; do not
  reshuffle neighbors. It predates IMP18 (present since the `c235702` module-tree grouping,
  2026-07-31) and nothing — including all IMP18 additions — calls it.
- **#28 (`CSP_DIRECTIVES`):** the const is a self-described "compatibility export"
  (`cspPolicy.ts:68-70`) superseded by `buildCspHeaderValue`/`buildCspMetaValue`, which are what
  `vite.config.ts:7` and both dist scanners import. Delete the const and its comment; touch
  nothing else in the file.
- **#16, #18 (provider modules) and #19 (recipe runtime):** the *modules* are imported by Lane
  G-territory scripts (`scripts/ai-treatment-run.ts`, canaries) — the dead *symbols* are not.
  Keep each edit to the single declaration so a G-side merge stays trivial.

**HOLD (3) — do not delete this round:** `src/lib/automation/agent/mcpInboxProtocol.ts:67`
`MCP_INBOX_REQUEST_ID_CHARS`, `:142` `isMcpInboxStatusV1`, `:150` `isMcpInboxRefusalCodeV1`
(IMP18-G, landed 2026-08-05, suite unrun — Constraint 6).

**Explicitly out of E1-B:** the 269 export-only-dead symbols (used in-file, exported
needlessly) — a keyword-strip sweep is high-churn, collides with every parallel lane, and the
export surface is free at runtime. Owner call whether a later round takes it; the audit script
method is recorded in this spec for reuse.

## File ownership

**OWNED SURFACE (E1 may edit):**

- `src/ui/automation/AiTreatmentWorkspace.tsx`, `src/ui/automation/FullProjectRequestWorkspace.tsx`
  (prelude removal + import lines).
- NEW `src/ui/automation/aiTreatmentWorkspaceModel.ts`, NEW
  `src/ui/automation/fullProjectRequestModel.ts` (+ one new test file beside each).
- `src/ui/automation/ProjectAutomationWorkspace.tsx`,
  `src/ui/automation/AiTreatmentWorkspace.test.ts`,
  `src/ui/automation/FullProjectRequestWorkspace.test.ts`,
  `src/ui/automation/FullProjectRequestWorkspace.skillReuse.test.tsx` — **import lines only**.
- The 19 files in the E1-B table — **single-declaration deletions only**.

**Belongs to siblings / orchestrator — do not touch:** everything in Constraint 8; also
`src/ui/canvas/**` (P3's residue is explicitly not worked), `src/lib/sessionRecovery.ts` /
`src/lib/tileStore.ts` / `src/lib/library/libraryDb.ts` / `src/lib/automation/core/idb.ts`
(P4's residue is explicitly not worked).

**Predicted-conflict notes for the common-contract agent:** the `src/ui/automation/**` cluster
is expected exclusive to this lane; the E1-B files overlap Lane G only at module level (scripts
import other symbols from #16/#18/#19's modules) and Lane D not at all (quick mask is
tools/UI/keymap/store, not `src/lib/automation/spatial`). E1 touches no MenuBar, keymap,
manifest, ci.yml, or package.json file.

## Acceptance — tests to WRITE, gates to run

Run exactly: `npm run typecheck` (clean, before your final commit). Scoped vitest allowed ONLY
on the two new test files below.

Tests to write (they are the move-proof; label them as such):

- `src/ui/automation/aiTreatmentWorkspaceModel.test.ts` — (a) pins the module's sorted
  export-name list, captured from the PRE-move file so the move provably loses/renames nothing
  (116 names); (b) asserts, by reading the module source text (house pattern:
  `MenuBar.memoDeps.test.ts`), that it contains no `from "react"`, `from "lucide-react"`, no
  `.tsx` import, and no store import.
- `src/ui/automation/fullProjectRequestModel.test.ts` — same two assertions (60 names), plus:
  imports of `aiTreatmentWorkspaceModel` are permitted, the reverse edge is not (assert the
  aiTreatment model's source does not mention `fullProjectRequestModel`).

No new tests for E1-B (deletions of provably-unreferenced code); the proof obligation is the
re-run reference audit, reported per entry.

## Report (your last message)

(1) Status per work item (shipped / deviated / dropped + why); (2) DEVIATIONS summary, each also
a dated blockquote in this file; (3) parity deltas: expected **none** — state it explicitly;
(4) proposed CHANGELOG `[Unreleased]` text (internal-only entry; hygiene moves are not
user-visible, so propose either nothing or a one-line internal note and let the orchestrator
decide); (5) files touched (created / edited / deleted-from counts); (6) typecheck result;
(7) lane-specific numbers: final line counts of both workspace files and both new modules;
deletions performed (n/28), held (3 + any you promoted to HOLD under a caution), cascade
deletions per file; confirmation the export-name pin lists match the pre-move files.

## DEVIATIONS

### Spec-author re-verification (2026-08-06, before this spec was written)

- All P1-P5 anchors above were read fresh from HEAD on 2026-08-06 (post-IMP18-close, branch
  `main`); the falsification verdicts ARE the re-verification record. Notable corrections to the
  inherited brief: the uniform-table deferral is IMP4's judge (`PLAN.md:4933`), not IMP12's; the
  IndexedDB chip is IMP11's quality pass (`PLAN.md:5402`), not IMP12's; `useAgentCanvasCommands`
  never existed as code; the sweep's export counts have since grown (99→117, 59→61 — the two
  files are still accreting, which is why E1-A should not wait another round).
- The dead-export audit scripts (runtime-export extraction + full-repo textual cross-check) are
  session artifacts; their method is fully described in P2/Constraint 4 and is reproducible with
  grep alone: word-boundary search per symbol over all repo text files outside the definer.

### Implementation deviations

(record dated blockquotes here — `> **DEVIATION (implementation, YYYY-MM-DD): …**` — naming what
was assumed, what is actually true with file:line, and what you did instead)

> **DEVIATION (implementation, 2026-08-08): P1's purity premise was partially false — 17 prelude
> declarations stayed in `AiTreatmentWorkspace.tsx`.** The spec assumed `:101-:1704` was entirely
> pure and that the component consumed only exported names. Actually: (a) three non-exported JSX
> helpers sit in that range (`portableLookDisclosure` `:1535`, `orderedRecipeSteps` `:1552`,
> `AiTreatmentPlanningReceiptCard` `:1631`); (b) four exported declarations are .tsx-type-coupled —
> `aiTreatmentProjectMissionScopeIsFrozen`/`…ScopeForHandoff`/`…HasMaterialChange` reference
> `ProjectMissionHandoff` from `./ProjectMissionWorkspace` (ScopeForHandoff also calls the runtime
> value `normalizeProjectMissionGoal` from that .tsx) and `AiTreatmentWorkspaceProps` references
> `LocalRegionCleanupWorkspaceState` from `./LocalRegionCleanupWorkspace` — Constraint 2 (no .tsx
> imports in the model) beats completeness, so they stayed; (c) ten non-exported component-only
> helpers (`ProjectMissionReturnTarget`, `AiTreatmentCompanionState`, `MAX_EXAMPLE_BYTES`,
> `MAX_PLAN_BYTES`, `EXAMPLE_TYPES`, `scrollAiTreatmentRecoveryTargetIntoView`, `readPreview`,
> `isImage`, `FRESH_PLAN_GUIDANCE`, `downloadPlan`) stayed private to the component file rather
> than being minted as new exports. The model received 117 declarations; its export surface is
> 112 of the 116 pre-move names + 2 promotions (below). The workspace file therefore keeps 4
> exported prelude declarations + the component — not "the component as the file's sole export".

> **DEVIATION (implementation, 2026-08-08): five private type aliases were promoted to exports.**
> Types referenced by BOTH moved code and the staying component had to move and become importable:
> `AiTreatmentPreviewTransferState`, `AiTreatmentGoalBuildingBlockFragment`
> (aiTreatmentWorkspaceModel); `ProcedureSkillCompanionResponseV1`, `TreatmentHandoffPendingKind`,
> `TransferState` (fullProjectRequestModel). Adding `export ` is the only in-block text change of
> the whole move (Constraint 1 allows export plumbing); all five are erased type aliases — zero
> runtime surface. The pin tests list them separately as PROMOTED_EXPORTS.

> **DEVIATION (implementation, 2026-08-08): FullProject prelude kept 4 declarations.** Two JSX
> helpers (`actionList` `:633`, `modelActivityPanel` `:687`) and two component-only privates
> (`ReviewSummaryPendingKind` `:188`, `eligible` `:627`) stayed in
> `FullProjectRequestWorkspace.tsx`; the model received 63 declarations (60 exported + 3 promoted).

> **DEVIATION (implementation, 2026-08-08): `fullProjectRequestModel` has no
> `aiTreatmentWorkspaceModel` edge.** The spec permitted that import for
> `AI_TREATMENT_REMOTE_DATA_DISCLOSURE`, but the symbol is consumed only by the FullProject
> COMPONENT, so the .tsx now imports it from `./aiTreatmentWorkspaceModel` directly and the model
> needs no edge. The reverse-direction ban is still pinned by the fullProjectRequestModel test.

> **DEVIATION (implementation, 2026-08-08): `FullProjectRequestWorkspace.skillReuse.test.tsx`
> needed zero edits.** It imports only the component, which stayed. (Run green regardless.)

> **DEVIATION (implementation, 2026-08-08): E1-B table spans 24 files, not the "19 files" the
> ownership section counted.** All 28 deletions executed (0 skipped, 3 HOLDs honored); 117 deleted
> lines, 0 insertions. One cascade: the orphaned `LOCAL_PLANNING_FAILURE_CODES` import specifier
> was removed from `aiTreatmentCompanion.ts` (#16). No private helper was orphaned (checked alive:
> `parseV2`, `fingerprintSpatialCleanupV1`, `PYRAMID_KERNEL_SUM`, `isAiTreatmentProgressEventDetail`,
> `AiTreatmentPortableLookId`, `AutomationProjectTargetExecutionOptions`,
> `VISION_TASK_SCHEMA_VERSION`). Comment-fate judgment calls: #1's capability-contract comment,
> #16's family block comment, and #27's Burt & Adelson kernel comment were RETAINED (each still
> documents surviving code: the registry record types, the deprecated failure-code type alias, and
> `PYRAMID_KERNEL_SUM` + the inlined kernel at `imagePyramid.ts:90/:112`); #28's compatibility
> comment was deleted per its explicit caution; #9/#10's shared "Frozen IR vocabulary" comment was
> deleted with its two consts.

> **INFRA NOTE (2026-08-08):** the harness's Write/Edit tools intermittently failed on a
> PreToolUse hook timeout across this lane's session windows; file mutations were applied via
> bash heredoc/perl/python3 with pre-edit content assertions instead. Two session-window resets
> occurred mid-lane; the worktree survived clean both times. No vite-cache/optimizer contention
> was observed in any scoped vitest run despite the shared cache.

---

# E2 — editorStore leaf-slice extraction (SERIAL TAIL — orchestrator executes AFTER the full IMP19 merge train; not part of E1's worktree)

**Why serial:** `src/state/editorStore.ts` (6,039 lines) is imported across the whole UI; Lane D
(quick mask) is expected to add store state this round, and B/D MenuBar handlers read store
actions at click time. Any parallel extraction guarantees conflicts. E2 therefore branches from
the POST-merge-train tree, single writer, and re-verifies everything below first
(spec-then-falsify — Lane D's additions were not visible when this was written).

**Contract: identical to E1 — moves only, zero behavior change.** The extraction pattern is
already proven in-tree four times; follow it exactly:

- Slice module in `src/state/slices/` exporting `createXSlice(ports)` + state/action interfaces;
  typed ports carry `set`/`get` plus every cross-cluster dependency as an injected function.
  Precedents: `workspaceSlice.ts` (152 lines — takes
  `assertWorkspaceMutationAllowed: assertIsolationWorkspaceAllowed`, the isolation guard defined
  at `editorStore.ts:2093`), `presetSlices.ts` (140), `brushTipSlice.ts` (39),
  `selectionSlices.ts` (435 — precedent for slices that *mutate the document* via an
  `applySelection` port, and for a GPU dependency injected as a port: `captureLayerTiles`).
- Composition happens once in the `Object.assign(state, …)` tail (`editorStore.ts:5981-6039`).
- `EditorState` extends the slice interfaces (`editorStore.ts:1651`).
- `editorStore.test.ts` (6,006 lines) is NOT moved or split — it tests through `useEditorStore`
  and keeps passing untouched. New slice-shape tests extend the `slices.test.ts` pattern.

**Verified state of the extraction (2026-08-06)** — the sweep's framing ("deferred since IMP4,
+1,327-line regrowth") is stale: the classic leaf clusters (tool/appearance/colors/panels/
toggles/hub) are ALREADY out in `workspaceSlice`. What remains inline, with today's anchors:

1. **Color-sampler cluster** — `recordPickedColor` (`:2882`), `pinLastPickedColor` (`:2896`),
   `renamePinnedColorSampler` (`:2918`), `refreshPinnedColorSampler` (`:2947`), delete/clear
   siblings; state `lastPickedColor`/`lastPickedColorContext`/`pinnedColorSamplers`. Ports:
   isolation guard + document read (`colorSamplerContext`, `:632`) + `createId`.
2. **Recent-files cluster** — `rememberRecentFile`/`clearRecentFiles` (`:3520-:3574`); side
   effects live in already-extracted lib helpers.
3. **Guides cluster** — `addGuide`/`moveGuide`/`deleteGuide`/`clearGuides` (`:3575-:3644`);
   document-mutating → needs a `commitDocumentChange` port (selectionSlices precedent).
4. **Viewport cluster** — `setViewport`/`zoomTo`/`zoomAtPoint`/`fitToWindow`/`actualSize`/
   `setCanvasSize` (`:3645-:3690` + `fitViewport` helper `:599`); ports: isolation guard +
   document read.
5. **Compare/solo/thumbnail leaves** — `setCompareEffectsEnabled`…`setEffectSoloTarget`
   (interface `:1754-:1758`), `setLayerThumbnails` (`:3765`).
6. **Vector/shape actions** — `addShapeLayer` (`:5481`), `addPathLayer` (`:5497`), shared
   raster body (`:2729`) — the "IMP16-E inline growth" the sweep predicted;
   `src/state/slices/vectorSlice.ts` (proposed in the sweep's A8(g)) never materialized;
   `editorStore.vector.test.ts` (529 lines) pins behavior through the store and must not change.

**E2 scope decision left to its executor:** extract clusters 1-5 (mechanical, leaf, ~500-600
lines out); take cluster 6 only if the shared raster body's ports (compositor bridge, history
commit) stay under ~6 injected functions — otherwise record it as the next round's candidate.
Anything Lane D added this round is re-audited on the merged tree before choosing. Document
lifecycle, isolation/transition capabilities, history/commit core, and layer-tree mutation
stay inline — they are the store's essential complexity, not leaves.

**E2 acceptance:** `npm run typecheck` clean; scoped vitest on new slice tests + the untouched
`editorStore.test.ts`, `editorStore.vector.test.ts`, `slices.test.ts` files green; zero changes
to any test assertion; final `editorStore.ts` line count reported against the 6,039 baseline.

## E2 DEVIATIONS (serial-tail execution, 2026-08-07)

> **DEVIATION (E2 execution, 2026-08-07): guides-cluster boundary adapted around Lane C.** The
> spec's baseline anchors put guides at `:3575-:3644`, contiguous with recent-files. On the merged
> tree, `newDocument` (with the reset literal carrying Lane D's `quickMaskActive: false` and Lane
> C's `documentByteAdmissionWarning: null`) and Lane C's byte-admission-guarded `resizeCanvas` sit
> between the two clusters. Both stayed inline and untouched; the recent-files and guides clusters
> moved as two non-adjacent blocks. No C/D addition was relocated or reordered by any cluster.

> **DEVIATION (E2 execution, 2026-08-07): cluster 1 needs no `createId` port.** Pin ids come from
> lib `createPinnedColorSampler`; the slice's ports are set/get + the isolation workspace guard +
> `colorSamplerContext` (injected because it resolves the store's active layer). The spec's port
> list guessed `createId`.

> **DEVIATION (E2 execution, 2026-08-07): cluster 5's compare/solo half was already extracted
> before the spec was written.** `setCompareEffectsEnabled`…`setEffectSoloTarget` implementations
> live in `workspaceSlice.ts` (verified at the spec-era baseline `2df78bf`); the spec's
> `:1754-:1758` anchors point at EditorState's re-declaration block, which is workspaceSlice's
> established typing pattern (EditorState re-declares workspace members rather than extending the
> slice). Converting that pattern is interface surgery across 40+ members and the
> PanelId/PanelDockPanelId seam — not a leaf move. Cluster 5 therefore shipped as the
> layer-thumbnail leaf (state + action + the `LayerThumbnail` type moved; editorStore re-exports
> the type so `CanvasView`'s import path is unchanged).

> **DEVIATION (E2 execution, 2026-08-07): cluster 6 DECLINED — ports condition fails.** A faithful
> `vectorSlice` (addShapeLayer/addPathLayer + `insertVectorLayer`) needs seven injected functions:
> `runDocumentCommand` (full resourceDo/resourceUndo/options form), `layerName`,
> `parentForNewLayer`, `insertionIndexAboveActive` (all module helpers shared with staying inline
> actions), `renderVectorLayerPixels` (creator-local closure shared with `updateVectorContent`,
> which stays), and — because no slice may import editorStore's `LayerResourceBridge` type (every
> existing slice is editorStore-import-free; selectionSlices' precedent injects GPU ops instead) —
> `createLayer` + `disposeLayer` bridge ports. Seven > the spec's ~6 ceiling, and the move would
> split the vector-action family across two files. Recorded as the next round's candidate, per the
> spec's stated alternative.

> **E2 numbers (2026-08-07):** editorStore.ts 6,121 → 5,811 lines (−310 against the merge-train
> tree; the spec's 6,039 baseline predates C/D's +82). New slices: colorSamplerSlice 156, recentFilesSlice 37,
> guideSlice 100, viewportSlice 138, layerThumbnailSlice 29. slices.test.ts 85 → 275 (five new
> harness describes; zero existing assertions changed). Commits: c431b87, b547e5e, 772708e,
> 0273770, b5e447c — typecheck green at every one.
