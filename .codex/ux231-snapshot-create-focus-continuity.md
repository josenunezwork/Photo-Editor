# UX231 — Snapshot Create Focus Continuity

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX222/206,
HistoryBookmarks/submitBookmarkDialog/HistoryActionButton, Dialog/Tooltip and
useDialogFocusRestore, existing snapshot/admission/readers/manual. Date 2026-10-02.
Clean engine baseline 0a8fac65, products ab94ef7a. Root owns one product/records;
no initial source grant. Main b2ddd3c1 fixed; execution/new test material deferred.

## Evidence and goal

With 23 retained snapshots, New opens Create History Snapshot. Submitting the
24th commits the bookmark then closes. HistoryBookmarks swaps the remembered
native New opener for a role-button span at the cap. Dialog's restore sees the
opener disconnected and ordinarily falls to canvas if no newer focus claimant.
Both states are focusable but node identity changes. Source establishes this
chronology; native timing/focus/speech are unobserved. Goal: keep the same native
New control connected through the ordinary cap transition.

## Ownership and suggested contract

1. Root alone owns src/ui/panels/HistoryPanel.tsx, private New-control JSX only.
   Suggested stable native button with aria-disabled={createDisabled || undefined}
   and existing onCreate guarded by if (!createDisabled). Keep accessible label,
   Tooltip, classes, icon/New content, type and data-history-snapshot-create in
   both states. Preserve native tab stop at the cap, without disabled attribute.
2. Existing HistoryActionButton supplies this pattern. Leave shared Dialog focus
   restoration/newer-claimant protection unchanged. No focus request, frame,
   listener, ref, pending state or retry. Admission/create dialog/cap 24/name
   normalization/storage/anchors/pixels/history/Undo remain exact.
3. Cost one inline activation guard capturing createDisabled and onCreate (two
   source values), stable native element and existing attributes. No new import/
   resource/schema/authority/budget. Formal closure/emitted/native cost unknown.
4. Read snapshot creation/continuity, copy policy, dialog-action-target readers
   and the manual's disabled-at-24 claim. No mandatory reader/manual migration
   established; final review must confirm. Rollback restores original branching;
   no data migration/backfill. Creation cap stays enforced by existing writer.
5. Independent indexed architecture, adversarial/readers and matching UX GOs
   precede root source; actual frozen three-role SOURCE CLEAR precedes commit,
   then combined architecture/final records review. Falsified premise requires
   dated DEVIATION and renewed GOs. One writer per checkout, serial integration,
   explicit returned ownership and hooks-disabled Git remain binding.

## Deferred acceptance and report

Unwritten/unrun: native 23→24 opener identity/focus/speech, pointer/keyboard guard
at cap and other disabled states, Delete below cap/re-enable, cancellation/newer
focus claimant/hidden panel, exact create/history/storage/Undo, type/fit/formal/
emitted cost. At owner-authorized end use shared frozen npm run gate per AGENTS
and native acceptance. No tests/checks/scanners/type/lint/docs/whitespace/build/
browser/server/install/gates or new material now. Prior UX229/UX213 reader work
remains deferred. Report source/readers/cost/receipts/ownership/deviations/unrun
limits; no runtime/main/publication qualification, broader loop ACTIVE.

## Final indexed receipts (2026-10-02)

Architecture /root/sample_save_design, adversarial/readers /root/native_controls_review
and matching UX /root/handoff_actual_ux each return final indexed GO for UX231 at
0b699552, unchanged through 2471d657. No correction/deviation or additional migration.
No mandatory reader/manual migration; existing cap writer remains final admission.
Root records before sole serial source. Actual frozen three-role SOURCE CLEAR
precedes commit, then combined architecture/final records. Source inventories and
bounded existing-control costs match; native/type/formal/emitted/end qualification
and prior UX229/UX213 reader work remain owner-deferred. Main fixed; loop ACTIVE.

## Actual source receipts (2026-10-02)

Architecture /root/sample_save_design, adversarial/readers /root/native_controls_review
and matching UX /root/handoff_actual_ux each return SOURCE CLEAR for frozen History
+13/−17 at approval HEAD 3b6424ce, products previously ab94ef7a. No required correction,
deviation or migration. One native New button stays focusable with existing label/
Tooltip/classes/icon/type/selector, aria-disabled and guarded activation. The two
callback captures are createDisabled/onCreate; writer cap and shared connected-opener/
newer-focus-claimant policy stay exact. No new focus owner/state/ref/listener/retry.
Root records before coherent source commit. The introductory no-grant clause is
historical: final indexed GOs precede root's sole source ownership. Combined
architecture/final records follow. Cap-transition focus/speech/keyboard and every
executable/new-material/native/type/formal/emitted/end obligation remain deferred,
alongside prior UX229/UX213 reader work; main fixed, loop ACTIVE.

## Combined source receipt (2026-10-02)

Immutable bbd0a86f95df94927906a7c23b1ab54421a6855b against ab94ef7a receives SOURCE
CLEAR from /root/combined_source_architecture. No correction/deviation/additional
migration. One native guarded opener +13/−17 composes with existing connected-target/
newer-claimant focus policy and UX222 storage/cap enforcement. Root source 28c6941e;
combined seven products +44/−19 and two manuals +6/−1 remain frozen. Native cap-focus/
speech/control transitions, type/formal/emitted/executable/new-material/end evidence
and prior UX229/UX213 reader work stay deferred. Final independent records follows;
main fixed, broader loop ACTIVE.

## Final records receipt (2026-10-02)

/root/checkpoint_records_review returns records CLEAR for PLAN and UX230–234,
with exact immutable bbd0a86f source/manuals, index, Unreleased and review receipts.
No required correction or migration. Root records before clean local checkpoint;
qualification/prior reader work stays deferred, main fixed, broader loop ACTIVE.
