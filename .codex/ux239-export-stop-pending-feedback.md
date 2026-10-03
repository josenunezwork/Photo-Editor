# UX239 — Export Stop Pending Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX195, current
ExportDialog/exportBatchCopy, MenuBar and native composite export contracts,
existing ExportDialog readers and saving-and-export manual. Date 2026-10-02.
Clean records baseline 21ae9796; products a839a3fd3. Sole engine product writer
may own exactly ExportDialog.tsx and exportBatchCopy.ts after final indexed GOs.
Root owns records/manual/Git after returned checkout. No initial source grant.
Primary main b2ddd3c1 stays fixed; all execution/new material remain deferred.

## Evidence and goal

ExportDialog's Stop handler aborts the existing controller but changes no progress
projection. Until the current native encode settles, the same Stop stays enabled
and ordinary Encoding feedback continues. The native executor checks Stop between
files, not inside an encode. Goal: acknowledge the request immediately and explain
the wait while preserving encoding and partial-run recovery. Source evidence only;
native timing and assistive delivery have not been observed.

## Ownership and suggested contract

1. Sole engine writer owns src/ui/dialogs/ExportDialog.tsx and existing sibling
   exportBatchCopy.ts. Root owns only the existing batch paragraph in
   docs/manual/saving-and-export.md plus spec/index/PLAN/Unreleased/Git, after writer
   return. Isolated UX238 has separate ownership and is serially imported later.
2. Extend existing private exportProgress with stopRequested. Each fresh, remaining
   or restart run's initial record sets false; every existing onProgress record
   reads captured controller.signal.aborted. Preserve completed/total/singleFileName
   and original admitted total, synchronous completed ref and partial fingerprint.
3. canStopExportBatch retains its admitted multi-file predicate. Its exit handler
   reads current existing controller, returns for missing/already-aborted controller,
   aborts once, then uses functional spread of a non-null progress record to mark
   stopRequested true. A repeated stale handler never closes the dialog or retries.
   Existing single-file refused Cancel and ordinary idle Cancel remain exact.
4. Existing exportFooterActionMeta gains default-false third stopRequested argument,
   preserving two-argument projections. Within its multi-file branch a requested
   Stop yields disabled label Stopping… and shared tooltip/accessibility reason
   Waiting for the current file to finish. Add those constants plus the complete
   polite status sentence Stop requested. Waiting for the current file to finish.
   in existing copy module; disabled accessible name combines label and reason.
5. Only the existing polite status switches to the stop-request sentence while
   exporting and marked. Count, primary Encoding label, progressbar numeric/encoding
   values and footer admitted names stay exact. Finally clears progress/controller
   as today. Partial Remaining/Restart, failure count/reason, final-file close,
   header-close refusal, preview, filenames and all native data paths stay exact.
6. Required manual migration: existing batch paragraph currently promises written
   files and Saved 3 of 8 files. Describe disabled Stopping…/current-file wait and
   existing Requested downloads for 3 of 8 files. request accounting. Do not claim
   arrival on disk; current encode can finish and request its download. Keep this
   one paragraph only, with no unrelated reflow or new acceptance material.
7. Cost: one Boolean on already allocated progress records, one functional progress
   update at first Stop and bounded copy/projection strings. Existing onProgress
   manual outer reads 4→5 (controller); exit callback 3→4 (setExportProgress).
   No new hook/ref/effect/controller/target array/module edge/timer/port/schema/
   authority. Use current copy import edge; report actual inventory. Formal/emitted
   and native cost remain unknown, fixed bundle limits unchanged.
8. No mandatory existing-reader migration initially found; final reviewers preserve
   ExportDialog Stop/final-file/single-file/progress/partial/failure and MenuBar
   controls readers, existing two-argument helper behavior and UI-contract signals.
   No tests/assertions/fixtures/readers changed now. No command/pin/parity or native
   abort/encoding/download/byte/algorithm/resource/Undo/consent/provider change.
   Roll back both products and manual together; no data migration/backfill.
9. Final indexed architecture, adversarial/readers and matching UX GOs precede
   source grant. Writer returns exact ownership before frozen actual three-role
   SOURCE CLEAR and coherent local commit. Serial UX238 import, combined architecture
   and final records follow. False premise requires dated DEVIATION and renewed GOs
   before reliance. All Git mutations disable hooks; primary main remains fixed.

## Deferred acceptance and report

Unwritten/unrun: held native encode Stop without another progress callback, repeated
activation, progress after Stop, request totals, final-file completion, partial failure,
Remaining/Restart, single-file refusal, close, native focus/speech/fit and type/formal/
emitted limits. At owner-authorized end run one shared frozen npm run gate per AGENTS
and native acceptance; current/prior existing-reader work remains unmade. No tests/
checks/scanners/type/lint/docs/whitespace/build/browser/server/install/gates/new test
material now. Report exact diff/captures/cost/readers/manual/receipts/ownership/
deviations/local commit and every unrun limit. Source review does not qualify runtime,
main, landing or publication. Broader loop ACTIVE.

## Final indexed receipts (2026-10-02)

Architecture /root/export_stop_design returns GO at 517a4e24 for this unchanged
contract; adversarial/readers /root/native_controls_review and matching UX
/root/handoff_actual_ux return GO at amended records HEAD 0f8e1d9c. No correction
or mandatory existing-reader migration; exactly one existing manual paragraph must
align after writer return. Root records before a sole engine product grant. Initial
no-grant wording is historical after that grant; returned ownership and frozen
actual three-role SOURCE CLEAR precede commit. Every native/type/formal/emitted/
executable/new-material/end obligation remains deferred, main fixed, loop ACTIVE.
