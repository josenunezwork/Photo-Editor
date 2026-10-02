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

> **DEVIATION (implementation, 2026-10-02):** The indexed presentation assumed
> guidance beside Format and masked scoped dimensions would remain calm. Frozen
> first-pass ExportDialog:1151 instead adds a conditional flow block that moves
> the auto-sized grid/card when support settles. Its :301 scoped-dimension mask
> also reaches exportTargetValidationError's missing-document branch and :1371
> role=alert during a valid pending scoped export. Architecture cleared the
> original source contract, but actual adversarial/readers and matching UX return
> NO-GO on these two native source paths. No source commit/import occurs. Replace
> the flow block with the existing single-line label and stable Select tooltip;
> separately project displayed queue feedback while preserving canonical queue
> validation/guards. The exact correction below needs renewed independent GOs
> before source edits and fresh frozen actual review afterward.

> **DEVIATION (implementation, 2026-10-02):** The first correction index assumed
> extracting existing duplicate checks preserved filename-collision feedback.
> But masked scoped dimensions make downloadTargets empty at ExportDialog:326,
> so duplicateFileName has no names to inspect. buildExportDownloadTargets derives
> filenames independently of geometry in workspace.ts:247. Use that existing
> helper only for bounded pending-name validation with actual validated document
> dimensions, immediately retaining its lowercase filename strings. Those
> temporary metadata dimensions never enter display, execution or persistence.
> Architecture confirms both original issues and withdraws its first CLEAR;
> renewed exact correction approval still precedes all source edits.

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
6. Remove the extra pending Format flow block. The existing Format cell gains
   min-w-0; its existing label row gains truncate and shows previewLabel while
   pending, otherwise exact 'Format'. The enabled Select always receives a
   nonempty tooltip: pending formatNote, otherwise existing copy-leaf addition
   EXPORT_FORMAT_TOOLTIP = 'Choose the export format'. Tooltip presence stays
   true so its native trigger is not reparented across readiness. Existing
   overlay/label/note/polite status preserve visible guidance. No reserved blank
   large row, new control or focus stop. Primary/Restart retain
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
8. Derive awaitingScopedAvifDimensions only for pending support,
   non-null documentId with finite positive documentWidth/Height, available
   selected scope (selection + hasSelection, or active-layer +
   activeLayerExportable), and either scoped source dimension exactly null.
   Only in that narrow case, derive pendingValidationFileNames by calling existing
   buildExportDownloadTargets with current draft filename/format/effective sizes
   and actual validated documentWidth/Height, immediately mapping to lowercase
   filename strings. Otherwise null; ordinary duplicateFileName keeps its exact
   downloadTargets scan. Pending duplicateFileName checks the projected names.
   Temporary helper targets are never retained or used in displayed dimensions,
   downloadTargets, preview, fingerprint, presets, submit/progress/recovery.
   This is bounded by the existing queue limit and reuses native normalization.
   Derive duplicateConfigurationError once from exact existing scale/name copy.
   Canonical queueError remains targetValidationError ?? duplicateConfigurationError;
   target validation still wins in the pending unknown-dimension case, so its
   result and all submit/save/disabled guards stay unchanged.
   displayedQueueError is duplicateConfigurationError only in that narrow case,
   otherwise canonical queueError. Only the existing alert consumes this
   presentation projection. Retain duplicate and genuine absent-document/known-
   dimension refusals. No prose-string classification, blanket suppression or
   execution/preset validation relaxation. Stale dimension masking stays exact.
9. Cost widened existing state, bounded projections/guards, copy/helper and two
   action Tooltip wrappers plus one stable existing Select tooltip. Correction
   adds duplicate/error and pending-scope projections, with finite checks only
   during a pending draft, plus at most one fixed-queue metadata array and one
   lowercase filename array only for pending valid scoped dimensions. Emitted
   cost unknown. No pixels/math/data/Undo/
   provider/consent/authority/resources/accounting/fixed-limit change. Rollback
   two products. Frozen actual independent three-role review precedes commit
   and serial integration; combined review follows.
10. Owner defers all tests/checks/type/lint/docs/whitespace/build/browser/server/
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

## First-pass actual disposition and correction index (2026-10-02)

Sole writer returns ownership with exactly two frozen products +85/−50 against
1a037d40. Architecture initially returns CLEAR for the original contract and
withdraws it after confirming both presentation issues; independent
adversarial/readers and matching UX return NO-GO for the two recorded presentation
paths. No mandatory migration identified. Root alone updates this correction
index/PLAN on engine; isolated source stays frozen and uncommitted. Renewed exact
indexed architecture/adversarial/readers/matching UX GOs are required before sole
writer reassignment. History/title are separately reviewed/committed on engine.
Every executable/native/type/emitted/end witness remains deferred.

## Renewed pre-correction receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
for exact corrected index 5bf35179f5fb8fc950e4808080b257b46752667b. No further
correction or mandatory migration. First-pass source remains frozen NO-GO at
intake base 1a037d40 until correction. Root records before reassignment of the
same sole two-product Sol writer. Nullable dimensions are visibly narrowed for
the temporary native-name helper; canonical validation and resource/run state
remain separate from displayed feedback. Explicit return and fresh full actual
three-role review precede source commit/import. No acceptance qualification.

## Corrected actual source receipts (2026-10-02)

Sole writer explicitly returns ownership with complete corrected two-product
+105/−58 against intake base 1a037d40. Fresh full independent architecture,
adversarial/readers and matching UX return CLEAR against corrected contract/GOs
recorded at 65dfe47e. Both presentation findings and the filename gap are resolved
by inspection; no further correction or mandatory migration. Stable one-line
Format/Select composition and narrow displayed queue projection preserve genuine
refusals and canonical guards. Temporary helper results become lowercase names
only; no geometry/target/persistence/run leakage. Probe/mask/admission/pins/UX195
remain exact. Cost bounded predicates/projections, existing tooltip compositions
and fixed-queue arrays including helper normalization; emitted cost unknown.

Root commits isolated ec6305c74637859123493daf76fea125bd4158ad, then serially
imports 9f1a54d07d9ede29560ae0d404d8f35e8246c1cd on engine. Exact two-product
comparison is empty. Both checkouts are root-owned; source freeze is 9f1a54d07.
Reviewed keyboard slices are already separate commits ed6c4c20 and 80537c22.
Combined source/records review follows. All native/type/emitted/end witnesses
remain unwritten/unrun; ordinary scoped-loading feedback after true is unchanged.

## Combined source and records receipts (2026-10-02)

Independent combined architecture returns SOURCE CLEAR for immutable source
freeze 9f1a54d07d9ede29560ae0d404d8f35e8246c1cd. The four-product update is
+132/−60 versus 57199654; twenty-one total products are +393/−110 versus
9de9f76d, and seventeen broader products are +367/−105 versus 9250a7e1.
Earlier seventeen products remain unchanged; Export UX195 and ProjectDetail
UX200/203 contain their intended additions. Isolated ec6305c7 matches the two
imported Export products exactly. No correction or mandatory reader migration.
The bounded copy/tooltip/filename projections, History focus and title
composition guards compose without new native resources, dependencies, pixel
algorithms, data/Undo authority, consent/provider/Stop or fixed-limit expansion.
Emitted cost and native behavior remain unmeasured.

Independent records review returns CLEAR at 9a47d91d for all three indexed specs,
README, PLAN and Unreleased entries. It confirms both dated UX205 deviations,
withdrawn initial architecture CLEAR, renewed GOs, corrected actual three-role
CLEAR, explicit writer return, serial import and source freeze. History/title
receipts and exact totals are accurate. Future Jobs/Save/Gradient remain
discovery/design only; Layers stays NO-GO. Source remains frozen while root
records this combined closeout; final appended-records review follows.
No tests/checks/type/lint/docs/whitespace/build/browser/server/install/gate or new
acceptance material ran or was created. Both checkouts are root-owned, main
b2ddd3c1 remains fixed, and the improvement loop remains ACTIVE.

Final independent appended-records review returns CLEAR with only the four
closeout records modified and the source comparison against 9f1a54d07 empty.
Root commits this records-only local checkpoint. All qualification remains
deferred; the active loop continues from this frozen source.
