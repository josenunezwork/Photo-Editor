# UX246 — Library Restore Outcome

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX15 Restore follow-up,
UX234, libraryStore, libraryVersionActions/libraryDb, ProjectDetail/ConfirmDialog.
Date 2026-10-02; baseline 94cae021. Root owns records/manual/Git. Sole isolated intake
writer follows final indexed GOs; no initial grant. Astra/Sol Fast only; tests and
new material deferred. Primary main b2ddd3c1 remains fixed.

## Evidence and suggested design

1. A captured version can be removed/evicted before confirmation. The legacy five-arg
   restore transaction returns no-op for missing ref, non-snapshot source or absent
   exact version. Store currently discards its ProjectMutationResult; fulfillment closes
   ConfirmDialog. This confirms UX15's existing unresolved limit, not a new DB defect.
   Eligible present targets always change, even for equal tile IDs; missing project is
   a separate missing outcome. Source-backed, not browser-reproduced.
2. Own only src/state/libraryStore.ts, src/ui/projects/ProjectDetail.tsx and sibling
   projectDetailCopy.ts. In store, change restoreDocumentVersion to return the already
   imported ProjectMutationResult and return result AFTER unchanged cache reconciliation.
   Preserve IDs/timestamps, legacy overload, locks/transaction and tile references.
3. ProjectDetail captures const result = await restoreDocumentVersion(projectId,
   target.ref.id, target.version.id); throw new Error with dedicated PROJECT_DETAIL_COPY
   when result.status !== 'changed'. Keep the confirmation wrapper Promise<void>,
   captured target/description and exact awaited-call source-reader substring.
4. Copy: “The selected version was not restored. Cancel to review the project, then
   reopen Versions if it is still available.” Do not diagnose eviction
   alone or imply the document necessarily survives. Update only adjacent mechanism
   comments as needed; do not sweep unrelated copy/comments.
5. Preserve ConfirmDialog pending/error/Cancel and target lifecycle. Missing project
   cache reconciliation may unmount Detail before inline error; no retained-dialog
   guarantee then. Its existing error survives Cancel/reopen until next Confirm;
   fresh error retirement/navigation ownership are separate, unimplemented concerns.
6. No new retry, serialization, cancellation, snapshot, tile cleanup, schema, storage
   operation or authority. Do not treat undefined as success to preserve a stale mock.
   Source rollback restores return/consumer/copy; no data repair or backfill.
7. Cost: store returns an existing value after its existing set; confirmation outer
   reads 3→4 via already-imported copy object, no new store captures/module edge/hooks/
   refs/effects. One Error allocation only on newly surfaced non-changed outcomes.
   Existing ConfirmDialog error publication/render is the presentation cost. Formal/
   emitted/native cost unmeasured; fixed resource/bundle limits unchanged.
8. Mandatory deferred migration: ProjectDetail.interactions.test.tsx successful retry
   mock currently resolves undefined and must resolve changed. Preserve legacy DB
   no-op/missing tests and store data-preserving expectations. The awaited-call static
   reader stays intact; no other required reader migration initially identified.
9. Root updates the existing Restore bullet in docs/manual/project-hub.md: an unavailable
   version is reported without closing confirmation while project detail survives;
   Cancel/review/reopen when the Versions control is available. No missing-project or fresh-
   error guarantee and no unrelated manual reflow. No schema/manual data migration.
10. Indexed architecture, adversarial/readers and matching UX GOs precede grant. Writer
    returns files AND whole checkout; actual frozen three-role SOURCE CLEAR precedes
    commit/import. Root integrates serially after engine UX244/245, runs combined
    architecture and final records. False premises require dated DEVIATION here and
    renewed GOs before reliance. Hooks disabled for all mutations; no main/push.

## Deferred acceptance

At authorized end: valid/equal-tile swap, missing/evicted version/ref, changed source,
missing project/unmount, rejection/retry, cache-before-result order, migrated fixture,
retained target/copy, native error/focus/reopen and shared frozen npm run gate per
AGENTS (typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check). No tests/checks/scanners/type/lint/docs/
whitespace/build/browser/server/install/gate/new test material now. Prior reader work
stays unmade. Report source/cost/receipts/manual/ownership/commits and every unrun limit.
Source review does not qualify data execution, native UX, main or publication.

> **DEVIATION (implementation, 2026-10-02): Architecture finds the initial recovery
> copy conditioned Versions on the document surviving, but ProjectDetail renders
> Versions only for snapshot-backed references. A surviving non-snapshot ref is a
> valid no-op cause with no Versions control. Root corrects clauses 4/9 to control
> availability before source grant or reliance. Product scope/cost remain exact;
> renewed indexed architecture/adversarial/UX approval is required. No source or
> manual implementation used the false condition.**

## Source checkpoint — 2026-10-02

All three indexed roles renewed GO on corrected b88c4a3f before isolated Sol grant.
Writer returns entire intake checkout; recent_fallback_design, small_batch_actual_review
and export_workflow_design SOURCE CLEAR all three products +7/-4. Root commits81d0bf0e,
serially imports asb11e99957 after UX244/245, and aligns Restore manual/Unreleased at
c12dcd82. Exact awaited call stays; changed-result retry fixture remains unmade.
No extra source deviation; inherited unmount/error limits remain. Larger combined
architecture and records pending; database/native/type/emitted qualification unrun.
