# UX201 — Brush Tip Delete Retry

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; IMP16-B, UX15 Cloud
delete/delayed brush activation, ADR 0068, ToolOptionsBar/copy, brushTipSlice,
ConfirmDialog and useDialogFocusRestore. Date: 2026-10-02. Clean engine baseline
134317c82be76eee259cbeb11f5325f28f67779a retains SOURCE CLEAR 3920ce45; qualified
main b2ddd3c1 stays fixed. Owner defers all acceptance/new test material.

## Source evidence and goal

BrushTipPicker.confirmDelete toasts then returns on storage-error. The synchronous
store returns before publishing records/cache. ConfirmDialog treats resolution
as success, closes and clears pendingDeleteId, losing retry. Its catch retains
the dialog/error, but error state survives close/reopen: Error-only repair would
leak failed A's feedback into Cancel → Delete B. UX15 SyncControls conditional
mount is precedent. This is source evidence, not native qualification.
Goal: retain failed deletion for retry and give the next target fresh dialog state.

## Ownership and suggested contract

1. Sole isolated GPT-6.1 Sol writer owns src/ui/layout/ToolOptionsBar.tsx and
   src/ui/layout/toolOptionsBarCopy.ts after root branches attached intake checkout
   from exact recorded approval base. Root owns records/staging/commit/serial
   source-only integration. UX200 root owns Library engine files; no overlap or
   inherited-source reversions. Writer returns frozen delta/ownership explicitly.
2. Add brushTipDeleteFailed beside existing brush copy with the exact sentence:
   Could not delete the brush tip from local storage. Existing import already
   supplies the leaf. Use it for existing error toast, then throw new Error with
   that same copy in storage-error. Preserve IMP16-B toast and shared catch/finally;
   only this synchronous result changes control flow.
3. Mount this ConfirmDialog only when pendingDeleteId !== null, with open true.
   Preserve body/labels/callback/dismissal setter. Failure retains same ID/instance
   for retry; Cancel/success nulls ID and unmounts so B starts fresh. No key,
   generation/captured record is needed. Name still reads current library record.
4. Preserve both selection-intent increments and every UX15 async decode/import
   exact-record guard. Failure retires older activation without changing selected
   Brush/Eraser tip, records or cache. Preserve success/not-found fallthrough,
   selection/pending-ID clearing and feedback. not-found close is not deletion proof.
5. Conditional mount removes retained closing animation and uses existing unmount
   focus restore. Popover opener may disconnect; native timing/destination
   equivalence unqualified. No focus override. Shared guarded Escape/outside and
   explicit Cancel semantics stay. Throwing storage getter is separate pre-existing
   boundary; no blanket storage recovery claim.
6. Known speech risk: error toast and inline Dialog alert are both assertive.
   Installed hideOthers exempts existing aria-live nodes, so modal hiding does
   not prove single announcement. Preserve toast contract here; a shared speech
   policy needs separate approval. Duplicate native speech remains unqualified.
7. No shared dialog/store/API/schema/history/pixel/provider/authority/resource/
   limit changes, new hooks/refs/listeners/async/import edge/extraction. Preserve
   section-map/source-tested comments/local residency. Cost one copy property/
   two references, failure-only Error and mount condition. Emitted cost unmeasured;
   rollback two files, no migration. No command added/removed/re-keyed.
8. Final indexed independent architecture/adversarial/readers/matching UX GOs
   precede source; actual reviews follow freeze. Initial inventory finds no
   mandatory reader migration; names/title/containing-block/store anchors remain.
   Failed premise needs dated DEVIATION/renewed approval before reliance; suggested
   shape varies only with recorded evidence.
9. Root commits/imports serially. No tests/readers/cases/assertions/fixtures,
   scripts/config/packages/generated files change. No executable tests/checks/
   scanners/type/lint/docs/whitespace/build/browser/server/install/gates. Git
   mutations bypass hooks. Main waits for authorized combined frozen end gate.

## Deferred acceptance and report

Unwritten/unrun: storage refusal/retry; A → Cancel → B; selected-tip/cache/decode
continuity; success/not-found; Cancel focus/Strict/popover/speech/reduced-motion
exit/zoom/narrow fit; painting/Undo/types/emitted cost. End gate includes
typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check and AGENTS requirements. Report indexed/actual
receipts/full diff/cost/readers/migrations/ownership return/local import and all
unrun witnesses. Source clearance is not runtime or landing qualification.

## Pre-source receipts (2026-10-02)

Final independent architecture, adversarial/readers and matching UX return GO
for the exact indexed contract at 24b6f90e100b6f104e0e1f7cfe9535c8e72ba888;
adversarial review also confirms the six relevant source/spec files unchanged
through records-only 512a75a6. No correction or mandatory migration. Root records
before branching the suitable isolated checkout for its sole Sol writer. Library
changes remain separate engine products; all native/executable/new material stays
deferred. Actual three-role frozen-diff review follows explicit ownership return.

## Actual-source and integration receipts (2026-10-02)

Sole Sol writer returns ownership with the complete +6/−3 two-product freeze at
isolated HEAD f3a2e8046b9ac9b6f3a59be197aa713920aecb10: ToolOptionsBar +5/−3,
copy +1/−0. All independent actual architecture/adversarial/readers/matching UX
return CLEAR. No correction, deviation or mandatory migration. Existing intent,
decode/import, body/labels, success/not-found and shared store/Dialog remain exact.

Root commits source-only b31032df4ab9c7d4ba026605d49f8d1a96e33a20 and serially
imports it to engine d10f3ba300fa816d6b6e8d132749dea845233573. Ordinary comparison
of both products between those exact commits is empty. Two attached checkouts
return to root ownership. Cost remains copy/two refs/failure Error/mount condition;
native retry/continuity/speech/focus/exit/type/emitted/shared-gate witnesses remain
unrun. Source completion/import is not qualification or main publication.
