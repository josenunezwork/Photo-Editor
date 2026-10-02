# UX205 — AVIF Preset Readiness

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX195,
ExportDialog/preview copy, encoder/probe, preset parser, MenuBar and their readers.
Date: 2026-10-02. Clean engine baseline 57199654277273154a05ffe7a7258a2cc9c452b2.
Root owns engine/records. A sole isolated Sol writer follows final indexed GOs
and a fresh branch from recorded approval. History/ProjectDetail lanes are distinct.
Qualified main b2ddd3c1 stays fixed. Initial index grants no source approval.

## Evidence and goal

ExportDialog:263 starts support false while the asynchronous native probe at
:392 is unresolved. Its :408 fallback changes a stored AVIF preset applied
through :674 to PNG. The parser permits AVIF; later true does not restore it.
MenuBar also changes the extension. The retained mount and asynchronous encode
probe establish the native source path; actual timing remains unwitnessed.
Goal: preserve selected AVIF until support is known, with truthful feedback and
no unsupported preview/export admission.

## Ownership and suggested contract

1. Sole isolated writer owns only src/ui/dialogs/ExportDialog.tsx and existing
   src/ui/dialogs/exportPreviewCopy.ts. Root owns records/serial integration.
   Do not revert sibling edits. No shared Select/encoder/schema/MenuBar/test or
   command changes, source moves, packages, configs or generated files.
2. Existing state becomes boolean | null, initially null; keep probe/cancellation/
   mount lifetime. Derive avifSupportPending for selected AVIF + null, and
   avifExportBlocked for selected AVIF + support !== true. Fall back to PNG only
   at support === false. Offer AVIF when true or selected/pending; unknown PNG
   offers no new AVIF choice. Accept reselection of the displayed pending item.
3. Submit refuses blocked AVIF before controller/progress/partial state. Primary
   and Restart All disabled gates use the same predicate. Enter/Remaining/direct
   submit share admission; false is blocked until PNG props arrive. Resolution
   queues nothing. Preserve admitted format/targets/name/count/Stop/Cancel/busy/
   progress/fingerprints/completed ref and exact UX195 recovery accounting.
4. Existing preview effect invalidates request/revokes URL, then blocked AVIF
   clears existing preview into idle/null image/bytes/error/fallback/dimensions
   and returns before timer/capture/decode/encode. Keep snapshot cache and
   cancellation fences. Add only avifExportBlocked to its dependencies. Mask
   stale image/error/bytes/encoded-source/fallback presentation in the initial
   blocked render too. True resumes normal preview; no extra effect/state/timer/
   resource owner/pending enum. Support stays out of configuration fingerprint.
5. Suggested copy-module addition: EXPORT_AVIF_PENDING_COPY with previewLabel
   'Checking AVIF support…', measurementNote 'Encoded size is unavailable while
   AVIF support is checked.', formatNote 'Checking AVIF support… You can choose
   another format.', actionReason 'AVIF support is being checked'; helper
   exportAvifPendingActionLabel(label) appends ' — ' and actionReason. Existing
   fallback constants/helper stay exact. Pending-only projections replace asset
   label, preview status/overlay and measurement note. Use existing polite
   preview region; idle data-export-progress stays empty; aria-busy is run-only.
   False support never announces checking.
6. Pending Format guidance sits beside enabled control. Primary/Restart retain
   native types/handlers/identity/focus order/disabled semantics. Pending and
   !exporting aria labels append the reason to exact existing captions; existing
   Tooltip supplies the reason. Normal names/admitted Encoding remain exact.
   Disabled triggers gain no keyboard reachability claim; visible guidance and
   polite status convey reason. No new focus stop/modal; existing tokens.
7. Readers: ExportDialog.test, qr1ExportHookFiring, qr1ExhaustiveDeps:106–121,
   encoder/workspace/MenuBar.exportBatch, browser/export/bundle fixtures. Keep
   exact [open] effect and following if(!open) anchor, fallback copy/non-AVIF
   behavior. No mandatory migration identified; indexed reviewers confirm.
   Falsified claims require dated DEVIATION and renewed GOs before reliance.
8. Cost widened existing state, bounded projections/guards, copy/helper and two
   existing Tooltip wrappers. Emitted cost unknown. No pixels/math/data/Undo/
   provider/consent/authority/resources/accounting/fixed-limit change. Rollback
   two products. Frozen actual independent three-role review precedes commit
   and serial integration; combined review follows.
9. Owner defers all tests/checks/type/lint/docs/whitespace/build/browser/server/
   installs/gates and new test material. Git mutations bypass hooks. Source
   review never qualifies native behavior or landing. Main/publication stay fixed.

## Deferred acceptance and report

Unwritten/unrun: held support with preset/reselection, true/false resolution,
stale preview/bytes, Enter/Restart/Remaining, admitted batch draft changes,
close/Stop/cancel/Select/focus/speech/fit/type/emitted output. End gate includes
typecheck/build/vitest/both Playwright suites, automation:check,
automation:artifacts:check/docs:check and AGENTS requirements. Report exact
indexed/actual receipts, diff/cost/readers/deviations/commit and unrun witnesses.
The autonomous loop remains ACTIVE.

## Pre-source receipts (2026-10-02)

Final independent architecture, adversarial/readers and matching UX return GO
for exact indexed 0f62f090518f7e7eeb1c4043bddf07584e6af5e0. No correction or
mandatory migration. Source remains unchanged from 57199654. Root records all
three GOs, branches isolated intake from this approval record, then grants its
sole Sol writer the two products. Stable Tooltip compositions retain native
hosts; initial blocked masking and idle clear are both required. Explicit writer
return and frozen actual reviews precede coherent commit and serial import.
No native/type/emitted/end qualification or main/publication authority.
