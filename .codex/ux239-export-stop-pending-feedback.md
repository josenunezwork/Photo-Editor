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

## Actual source approval and returned ownership (2026-10-02)

After indexed receipts are recorded at 6f772d479881d4de08fa0924c6e6bb415ac9ce7a,
sole engine /root/export_stop_implementation returns its whole checkout and exactly
ExportDialog.tsx +25/−20 and exportBatchCopy.ts +14/−12 to root. Root then updates
the one existing saving-and-export paragraph +6/−4. Architecture /root/export_stop_design,
adversarial/readers /root/native_controls_review and matching UX /root/handoff_actual_ux
independently return SOURCE CLEAR for these frozen products/manual against 6f772d47.
No correction, deviation or additional mandatory reader migration. Required manual
migration is complete. Initial no-grant status is closed; root owns local commit.

Every admitted invocation starts with stopRequested false. Progress observes the
captured run controller's signal, keeping pending feedback through later progress.
First Stop refuses missing/already-aborted controllers, aborts before marking the
non-null existing record, and leaves count/total/name unchanged. Repeated activation
cannot fall through to Cancel. The default-false helper argument preserves existing
two-argument results. Disabled Stopping… and its shared wait reason agree with the
existing polite status. STOP_WAIT_REASON is an allowed symbol spelling, not a
contract deviation. Single/idle, primary Encoding/progressbar, partial recovery,
final-file close and native encode/download/filename boundaries stay exact.

Actual manual outer reads: progress 4→5, exit 3→4; updater parameter-only. One Boolean
extends existing records, one first-Stop replacement record and three static strings
plus bounded accessible-name concatenation use the existing copy edge. Existing
19 state hooks, eight refs, seven effects, one memo, focus-restoration hook and all
dependencies retain their counts. No new controller/resource/array/module/timer/
port/schema/authority. Reviewers use ordinary source/diff/status reads only and
change no files. Native timing, focus after disabling, assistive delivery, fit,
browser outcomes, typing, formal/emitted cost and shared end qualification stay
unrun. Existing forced external close/unmount limits stay unchanged. Prior reader
obligations remain unmade; combined architecture/final records follow serial UX238
import. Main stays fixed and broader loop ACTIVE.

## Local source commit and combined freeze (2026-10-02)

Root commits the two source products, required manual and actual role receipts at
ee9e72a9. Isolated UX238 ProjectPanel source 1fd727a8 is serially imported as
f503b19c651ff233ef7f8d42b03f305a6cc82523, with an empty exact isolated/import
comparison. The immutable combined tree against 6f772d47 contains exactly three
products +158/−62 and this one manual paragraph +6/−4. Source-only aggregates
are 46 files +1138/−319 against 9de9f76d and broader 42 +1112/−314 against
9250a7e1. These are Git metadata, not fit/runtime qualification. Root owns both
returned checkouts and fresh primary main is clean b2ddd3c1. Combined architecture
then final records remain required; all owner-deferred evidence and prior readers
stay outstanding. Broader loop ACTIVE.

## Combined source review (2026-10-02)

Independent /root/combined_source_architecture returns SOURCE CLEAR for immutable
f503b19c651ff233ef7f8d42b03f305a6cc82523 against 6f772d47: three products
+158/−62 and this manual paragraph +6/−4, with an empty isolated Project comparison.
No new correction, deviation or mandatory reader migration. Captured-controller
progress, first-Stop record update and pending copy compose with native file-boundary
execution and exact count/recovery/final-file behavior. Required manual alignment is
complete; costs and source aggregates match metadata, with native/formal/emitted
unknown. The reviewer changes no files and uses ordinary reads only. Final independent
records follows; prior readers and every owner-deferred end obligation stay open.
Main fixed and broader loop ACTIVE.

## Final records checkpoint (2026-10-02)

Independent /root/checkpoint_records_review returns RECORDS CLEAR for the frozen
three-record +80/−1 delta over 6d95e1dd. No correction or additional migration.
Source/manual remains immutable f503b19c6, with required manual complete and no
new reader adaptation. Root records the receipt for a local records commit. Costs,
receipts, index, Unreleased, import and historical statuses align. Every prior reader
and owner-deferred qualification remains outstanding; main fixed and loop ACTIVE.
