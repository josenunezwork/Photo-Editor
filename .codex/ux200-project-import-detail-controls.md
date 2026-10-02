# UX200 — Project Import Detail Controls

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; ProjectsSection,
ProjectDetail, ProjectCard and existing ingest/automation readers.
Date: 2026-10-02. Clean baseline 134317c82be76eee259cbeb11f5325f28f67779a retains
ten-product SOURCE CLEAR freeze 3920ce45. Qualified main b2ddd3c1 stays fixed.
The owner expands app lanes and defers all acceptance/new test material.

## Source evidence and goal

ProjectsSection keeps card imports in ingestOwnersRef and phase/progress in
ingestState. Opening the target replaces cards with lazy ProjectDetail while
parent work continues. Detail currently knows only local ingest state: mounted
Detail loses parent progress/Stop and can offer overlapping import/automation.
This is a source-backed projection/admission gap, not a native/data-loss witness.
Goal: project the same project's parent import into mounted Detail and guard
native import/automation admission, preserving sequential durable file writes.

## Ownership and suggested contract

1. Root is sole engine writer for src/ui/hub/ProjectsSection.tsx and
   src/ui/projects/ProjectDetail.tsx and all records/commit/integration. UX201's
   sole isolated writer owns only ToolOptionsBar/copy; no overlap/reversions.
2. Detail exports optional ProjectDetailCardIngest: readonly hasRequest:
   (projectId: string) => boolean, and current: nullable readonly descriptor of
   projectId, CardIngestPhase, CardIngestProgress|null and stop: () => void.
   Add optional cardIngest prop. Parent ALWAYS passes the envelope, including
   current:null at idle. Old idle handlers can thus query newly reserved work.
   Reuse ProjectCard types via erased type specifiers and any parent Detail type
   via import type. Preserve the lazy runtime entry exactly.
3. hasRequest reads current Map membership for its explicit ID: preparing,
   adding and stopping all count, including aborted adding until file settlement
   and release. signal.aborted is not idle proof. current projects only the
   selected project's existing state and captures its exact request. stop checks
   Map identity, project existence and live selected project, then synchronously
   delegates existing parent Stop. Retirement/replacement/navigation/deletion
   decline. Parent release/summary/deletion/unmount and file-boundary Stop remain.
4. Rename only Detail state values to localIngestPhase/localIngestProgress;
   every setter/writer remains local. Exact-project local owner selects local
   presentation; otherwise matching borrowed presentation. Derive existing
   ingestPhase/ingestProgress aliases. Borrowed null progress stays null, never
   falls back to old numbers. Preserve the literal {ingestPhase ? (, existing
   onClick={stopIngest}, status role, target floor, stopping-disabled state and
   Detail wording. done/total are processing counts, not saved/merged counts.
5. Stop uses the lane selected at render. Borrowed delegation returns terminally
   even if declined, never falling through to newer local work. Add the
   shownProjectIdRef.current === project.id guard before borrowed/local dispatch;
   preserve the remaining local Stop body. Detail cleanup aborts only its local owner.
6. Native admission queries current local reservation plus hasRequest(project.id)
   and retains shownProjectIdRef's boundary: beginIngest before reservation;
   handleAddFiles before FSA/fallback intent/click, guarded begin before FSA
   picker and on fallback completion; Add Folder's existing begin before picker;
   Drop after event isolation/drag cleanup but before handle-resolution APIs,
   with existing busy feedback and final guarded begin; drag affordance through
   live ownership; Automate click before openProjectAutomation. Keep rendered
   canAutomateProject. Update callback dependencies for live query, not captured
   busy. Show drag overlay only while effective presentation is idle.
7. Back stays available; A does not block B. Add Current/Export/Cull policies
   remain. Scope begins at mounted Detail: cold lazy skeleton Stop continuity
   and visibility of other projects' imports remain explicit residuals.
8. No importer/store/schema/provider/algorithm/history/resource/authority/limit
   changes, new hooks/refs/listeners/effects/controllers or pixel copies. Cost:
   envelope/query closure and active descriptor/Stop closure holding existing
   references. Emitted cost unmeasured; rollback two products, no data migration.
   No editor command added/removed/re-keyed.
9. Final indexed independent architecture/adversarial/readers/matching UX GOs
   precede source; actual reviews follow complete frozen delta. Existing Detail
   status/callback/coarse-target reader spelling and automation predicate stay;
   optional props preserve mounts/mocks. Initial inventory finds no mandatory
   migration. A failed premise needs dated DEVIATION and renewed approval before
   reliance. Suggested shape varies only with recorded evidence.
10. Root commits locally/serially; no tests/readers/cases/assertions/fixtures,
    scripts/config/packages/generated files change. No executable tests/checks/
    scanners/type/lint/docs/whitespace/build/browser/server/install/gates. Git
    mutations bypass hooks. Main waits for authorized combined frozen gate.

## Deferred acceptance and report

Unwritten/unrun: held parent preparing/adding/stopping across Detail; stale idle
admission; borrowed Stop after replacement/new local preparation; picker completion;
drop extraction; automation; A/B navigation; deletion/unmount; exact durable
file-boundary settlement; focus/speech/fit/types/emitted cost. End gate includes
typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check and AGENTS requirements. Report exact indexed/
actual receipts, full diff/cost/readers/migrations and local commit/unrun witnesses.
Source clearance does not qualify runtime or landing.

> **DEVIATION (implementation, 2026-10-02):** The initial contract called the
> shown-project Stop check preserved. ProjectDetail's original stopIngest has no
> such check, although native ingest admissions use that boundary. The dispatcher
> adds the check before borrowed/local selection and preserves the remaining
> local body. This correction precedes source; final indexed approvals are renewed.

## Pre-source receipts (2026-10-02)

All final independent architecture, adversarial/readers and matching UX reviews
return renewed GO at exact 512a75a651da7b93e0e4f8bf8dc27e85a9ed68d0. No further
correction or mandatory migration. They accept the added shown-project dispatcher
guard, exact borrowed Stop/live admission separation, native routes, local aliases,
parent cleanup/lazy/type boundary and explicit residuals. Root records before
changing only the two Library products; every executable/native/new witness stays
deferred. Actual-source three-role review follows the complete frozen delta.

## Actual-source receipts (2026-10-02)

Root freezes +57/−12 against 0647f027181753e6243f8d9f813da43d2b833512:
ProjectsSection +17/−0 and ProjectDetail +40/−12. All independent architecture,
adversarial/readers and matching UX reviews return CLEAR. No further correction
or mandatory migration. Live Map query, exact captured Stop and terminal borrowed
dispatch, added shown-project guard, effective aliases/null progress, all native
routes/dependencies, cleanup/status readers and lazy type boundary match.

Root commits this coherent local slice. Actual runtime cost is the per-render
envelope/query closure and active descriptor/Stop closure holding existing refs;
no new hook/controller/resource/pixel copies/authority/limit. Emitted cost remains
unmeasured. Cold lazy skeleton and other-project activity residuals remain.
Every native settlement/timing/focus/speech/fit/type/shared-gate witness stays
unrun; source completion is not runtime qualification or main integration.
