# UX232 — Layered Export Unavailable Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX209/195/219/229,
useDocumentLifecycle interchange exports, CanvasView context-loss/error surface,
File menu/canvas action contracts, readers/parity/manual. Date 2026-10-02. Engine
baseline 0a8fac65/products ab94ef7a. Root owns indexing/records/manual/Git; one
isolated GPT-6.1 Sol writer may own two products after final GOs, no initial grant.
Main b2ddd3c1 fixed. Every executable check/new test material owner-deferred.

## Evidence and goal

File Layered Interchange enables OpenRaster, flattened OpenRaster and Photoshop
from hasDocument. CanvasView context loss nulls compositorRef while retaining
document; the error card is nonmodal/canvas-local. Each export callback reads
current document/compositor and silently returns when either is absent, before
codec/pixel/download/recents work. An enabled export can therefore do nothing
without action feedback. This is source chronology, without native reproduction.
Goal: explain that refusal with one fixed notice and retain all export semantics.

## Ownership and suggested contract

1. Sole isolated writer owns three existing early-return guards in
   src/ui/canvas/hooks/useDocumentIO.ts and new sibling layeredExportCopy.ts.
   Root owns existing interchange troubleshooting passage in
   docs/manual/saving-and-export.md plus spec/index/PLAN/Unreleased/Git. Returned
   ownership and actual frozen clearances precede source commit/serial import.
2. No current document remains silent. Current document with missing compositor
   emits existing showToast info notice, fixed in import-free copy leaf:
   The canvas is not ready for export. Check the canvas before trying again.
   Narrow catch only around this new observer keeps refused Promise<void>
   resolved even when notification delivery throws. Do not recategorize it as
   codec/export failure or change any existing healthy-path catch.
3. Preserve captured document/compositor, all healthy imports/bytes/warnings/
   names/downloads/recents and no-document result. Rejected path still performs
   no codec import/pixel capture/archive allocation/download. No raw error/name/
   file/path/provider/key/pixel detail, timed recovery/retry/reload promise,
   action-interface/store/catalog/renderer/permission/Stop change.
4. The three existing IDs remain external, confirmation-required, manual-only;
   no id/command/parity promotion or new authority. This changes fixed feedback
   at an existing refusal only. Preserve ADR 0068 coordinator/satellite ownership,
   Undo/consent/provider/Cloud/resources and fixed lazy/bundle limits.
5. Cost one import-free copy leaf/sibling edge and three bounded observer guards;
   callbacks reuse showToast/compositorRef and existing dependency lists. No new
   callback/ref/state/listener/timer/resource/retained data. Formal/emitted unknown.
6. Read useDocumentIO families/admission slices, MenuBar pins/catalog and native
   Photoshop canary. No required reader migration established; final review
   confirms. Root manual must describe missing-canvas refusal without promising
   completion. Rollback source/copy/manual together, no data migration/backfill.
7. Independent final indexed architecture, adversarial/readers and matching UX
   GOs precede sole grant. Actual frozen three-role SOURCE CLEAR precedes commit/
   import, combined architecture then final records. Falsified premise needs
   dated DEVIATION and renewed GOs before reliance. Hooks-disabled Git binding.

## Deferred acceptance and report

Unwritten/unrun: three unavailable-renderer gestures/open document, no-document
silence, throwing observer resolved void, unchanged healthy bytes/warnings/name/
download/recents and restoration, native info visibility/speech/fit, typing,
formal/emitted/lazy boundaries. At owner-authorized end use shared frozen npm run
gate per AGENTS/native acceptance; no checks/scanners/tests/type/lint/docs/
whitespace/build/browser/server/install/gates/new material now. Prior UX229/UX213
reader work remains unmade. Report actual source/readers/cost/receipts/returned
ownership/commits/deviations/unrun limits. Main/publication unqualified; loop ACTIVE.
