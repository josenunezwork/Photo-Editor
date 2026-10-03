# UX245 — Save Preparation Failure Stage

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, useDocumentIO.saveProject,
UX209 and current save-refusal readers. Date 2026-10-02; baseline 94cae021.
Root owns records/Git; sole engine writer may own this with UX244 after final GOs.
Astra/Sol Fast only; no initial grant, all execution/new test material deferred.

## Evidence and suggested design

1. saveProject sets saveStage to permission, then acquires the document transition
   and captures its session without resetting the stage. Acquisition can throw an
   existing transition/isolation/history refusal. Catch incorrectly gives permission
   recovery, including forced-download Save As where the permission await was skipped.
   Source classification is proved; ordinary busy/recovery/Studio guards narrow native
   exposure. No reproduced UI or guaranteed ordinary reachability is claimed.
2. Own only src/ui/canvas/hooks/useDocumentIO.ts. Insert saveStage = 'prepare' immediately
   before acquireDocumentTransition, after actual permission handling. Keep existing
   assignment to permission, await position, false/rejection recovery and catch exact.
   Transition/session errors now use the existing concrete preparation error mapping.
3. One existing-local assignment; no added state/capture/closure/import/module/buffer/
   timer/API or gate. No new copy. Preserve gesture/permission order, admission,
   source capture, savepoints, archive/download/write/close results and finally cleanup.
4. No authority/pixel/Undo/handle/Cloud/provider/schema change. No initial mandatory
   reader/manual migration. Existing hook, saveRefusal, SaveProjectAsDialog and MenuBar
   lazy-dialog readers remain applicable. Rollback removes the one assignment; no data
   repair. Formal/emitted cost and native exposure remain unknown.
5. Indexed architecture/adversarial-readers/matching UX GOs precede grant; returned
   whole-checkout ownership and actual three-role SOURCE CLEAR precede source commit.
   Root serial integration with UX244/UX246, combined architecture and final records
   follow. Dated DEVIATION and renewed GOs before relying on a falsified premise.
   Every Git mutation disables hooks; primary main b2ddd3c1 and publication unchanged.

## Deferred acceptance

At owner-authorized end: admitted transition/session refusal during download Save As
and after granted permission, denied/rejected permission, zero archive/download/write
on preparation refusal, retained modal filename/error, lease/projection cleanup, retry
after release and UX209 cleanup feedback. Shared frozen npm run gate per AGENTS:
typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check plus native save acceptance. No tests/checks/
scanners/type/lint/docs/whitespace/build/browser/server/install/gate/new material now.
Report exact source/cost/readers/receipts/ownership/commits and limits. Prior reader
obligations remain unmade; source review does not qualify runtime or main. Loop ACTIVE.

## Source checkpoint — 2026-10-02

Indexed three-role GOs, sole Sol engine writer return and actual three-role SOURCE CLEAR
(recent_fallback_design, small_batch_actual_review, export_workflow_design) precede
654aaaf6. One assignment +1/-0 matches contract; no new reader migration or deviation.
Permission and preparation exposure/native results remain untested. Larger combined
architecture and final records follow; no qualification/main/publication claim.
