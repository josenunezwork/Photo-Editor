# UX241 — History Baseline Label

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX222, history.ts,
historyBookmarks/historySummary, HistoryPanel and history-and-undo manual.
Date 2026-10-02. Clean records baseline 9bd4b2b2; products f503b19c6. Root owns
records/manual/Git. A sole isolated writer may own the four products below only
after indexed GOs. No initial source grant. Qualified primary main b2ddd3c1 stays
fixed; all executable acceptance and new test material remain owner-deferred.

## Evidence and goal

Clear History empties command stacks while keeping the edited canvas. Front trimming
discards oldest applied commands without reversing them. historyTimelineEntries still
names the synthetic index -1 row Opened document; baseline bookmark target labels and
summary fallback repeat it. The row can therefore promise an original state no longer
retained. Source establishes the counterexample; no browser witness has run. Goal:
name the earliest state still available consistently, without changing recovery data.

## Ownership and suggested contract

1. Sole isolated writer owns src/state/history.ts, src/lib/history/historyBookmarks.ts,
   src/lib/history/historySummary.ts and new src/lib/history/historyBaselineCopy.ts in
   reused attached intake on an explicit approved engine receipt branch. Root owns
   engine records, five existing manual references, Unreleased and serial import.
2. The new UI-neutral copy leaf exports HISTORY_BASELINE_LABEL = 'Earliest available state'.
   It has no imports. State uses @/lib/history/historyBaselineCopy; the two sibling
   helpers use ./historyBaselineCopy. No React/store/bookmark/summary back edge.
3. Replace only the four baseline display literals: timeline construction, baseline
   bookmark creation, baseline bookmark reconciliation and summary's current-label
   fallback. HistoryPanel already consumes these labels and needs no product edit.
4. Keep indices, anchors, command labels/identities, history icons, thumbnail keys,
   Undo/Redo, disposal, captures and all clear/trim execution paths exact. No new
   provenance state is needed; the label is truthful initially and after clear/trim.
5. Existing string targetLabel values remain readable. Ordinary reconciliation can
   refresh valid baseline hints; session mismatch/first-command-token pruning stays
   exact. Do not revive unavailable bookmarks, change user names, bulk-backfill,
   version the schema or introduce new persistence effects.
6. The label adds nine code units per baseline hint. A near-cap envelope can use
   existing UX222 runtime-only fallback; do not claim guaranteed durable refresh.
   Its prewrite admission preserves prior stored bytes on refusal. All caps, runtime
   LRU, persistence status and lazy/data/resource semantics remain unchanged.
7. Four existing reader files require deferred literal-label migrations:
   src/state/history.test.ts, src/lib/history/historyBookmarks.test.ts,
   src/lib/history/historySummary.test.ts and src/ui/panels/HistoryPanel.test.tsx.
   Do not edit these or add tests/assertions/fixtures now. At owner-authorized end,
   align existing expectations to the copy constant without weakening their behavior.
8. Root aligns five existing baseline references in docs/manual/history-and-undo.md:
   timeline opening explanation, state-number description, copied-summary example,
   filtered-summary row-count explanation and History-depth budget note. Define the
   baseline as the state before the first retained command,
   or current canvas when no commands remain. No unrelated reflow/new acceptance text.
9. Cost: one static string, three import edges into the import-free leaf, and one new
   constant read in each of four existing functions. No new callback/ref/effect,
   byte buffer, authority or budget. Report actual outer-read changes and emitted/
   formal unknowns. Rollback restores display text and ordinary valid-hint refresh;
   no schema/data rollback or backfill. No command/parity/algorithm/provider change.
10. Indexed architecture, adversarial/readers and matching UX GOs precede source grant.
    Writer returns exact files and whole checkout before frozen actual three-role
    SOURCE CLEAR. Root commits coherent source, imports serially after UX240, then
    requests combined architecture and final records. False premises require dated
    DEVIATION here and renewed GOs before reliance. All Git mutations disable hooks.

## Deferred acceptance and report

Unwritten/unrun: initial baseline, Clear/trim retention, timeline/filter/preview,
baseline create/reconcile, summary, existing stored hints and over-cap fallback,
native speech/search/fit, type/formal/emitted and exact existing readers. At the
owner-authorized end, run one shared frozen npm run gate per AGENTS, including
typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check and native acceptance. No tests/checks/scanners/
type/lint/docs/whitespace/build/browser/server/install/gate/new material now.
Report scope/cost/readers/manual/deviations/receipts/ownership/local commit/import
and unrun limits. Source review does not qualify runtime, main or publication.
Prior UX226/UX236/UX229/UX213 reader work remains unmade. Broader loop ACTIVE.

> **DEVIATION (implementation, 2026-10-02): Initial clause 8 names snapshot-target
> and preview passages that do not contain this label. Architecture and adversarial
> source review identify the five actual occurrences in history-and-undo.md at 33,
> 105, 329, 338 and 367: opening, state numbering, copied summary, filtered-summary
> row accounting and depth budget. Root corrects the bounded manual inventory before
> source grant or reliance. Product design remains exact; renewed indexed GOs must
> cover the amendment. No source or manual implementation used the false inventory.**

## Final amended indexed receipts (2026-10-02)

Architecture /root/engine_recovery_discovery, adversarial/readers
/root/native_controls_review and matching UX /root/handoff_actual_ux return renewed
final GO at 35cf3fd550e2fc1e3c4e870c7b3c8384bfe7c92f. The sole manual-inventory HOLD
is resolved before source grant. No product correction or additional migration.
Four existing reader files remain mandatory deferred work; root owns the corrected
five manual references. Root records before one isolated source grant. Initial
no-grant wording is historical after that grant; returned checkout ownership and
frozen actual three-role SOURCE CLEAR precede commit/import. Native/type/formal/
emitted/end qualification remains unrun; primary main fixed, broader loop ACTIVE.

## Actual source receipts (2026-10-02)

Sole writer /root/sample_save_implementation returns the entire intake checkout on
codex/ux241-history-baseline at base 7934328266f0e7789dd3c0eabc9a6a5e6ccbc542. The
three existing products plus new import-free copy leaf are frozen at +9/−4. Root
aligns exactly the five amended History manual references in engine (+7/−6).
Actual architecture /root/engine_recovery_discovery, adversarial/readers
/root/native_controls_review and matching UX /root/handoff_actual_ux all return
SOURCE CLEAR. No correction, additional deviation or migration is required.

Only three imports and four display literals change. Manual outer reads: timeline
1→2; bookmark creation 8→9; reconciliation 3→4 including its default-session read;
summary 11→12. One static string and three leaf edges add no callback/ref/effect or
persistence operation. Nine additional code units per baseline hint retain UX222's
existing prewrite admission and runtime fallback; prior stored bytes survive refusal.
HistoryPanel's label consumers, file icon, full accessible names and keyboard actions
remain unchanged. Root's manual now defines the earliest retained state accurately.

The four existing reader migrations remain mandatory and unmade: history.test.ts,
historyBookmarks.test.ts, historySummary.test.ts and HistoryPanel.test.tsx. Preserve
the panel's baseline search, Clear filters, accessible names and keyboard behavior
when aligning literals at the authorized end. Prior UX226/UX236/UX229/UX213 work
remains separate. Source-only review does not qualify native speech/search/fit,
typing, formal/emitted cost, runtime, main or publication. Root owns local commit
and serial import after UX240, then combined architecture and final records.

## Local integration and freeze (2026-10-02)

Root commits the exact four isolated products at
03cb4c8044082bf17f4f505f2e2b29729ca06f6a, then imports them serially after UX240's
20c85d066bc964abf06f1a02cc8de9bd41025645. Import and immutable combined source/manual
freeze: 2e2c51bff1a761d6d18b92042bbf5d97400a116c. Isolated/import comparison of all
four History products is empty. Combined against 7934328266f0e7789dd3c0eabc9a6a5e6ccbc542:
six products +59/−20, two manuals +11/−8. Source aggregate metadata is 50 files
+1197/−339 against 9de9f76d and 46 +1171/−334 against 9250a7e1. All Git mutations
disable hooks; all prior and four History reader migrations remain deferred.
Combined architecture and independent final records follow this source-only freeze.

## Combined source review (2026-10-02)

/root/combined_source_architecture returns SOURCE CLEAR for immutable 2e2c51bff
against 793432826. Six-product +59/−20 and two-manual +11/−8 scope, exact isolated/
import comparison and source/manual freeze are confirmed. No correction, additional
deviation or migration beyond the four declared History readers and prior UX226/
UX236/UX229/UX213 work. The import-free leaf has no back edge; baseline wording leaves
clear/trim, anchors, Undo/disposal and UX222 admission/runtime fallback intact. Hint
growth still may trigger runtime-only fallback. Independent final records remains;
native/type/formal/emitted/runtime/end acceptance is owner-deferred.

Final records /root/checkpoint_records_review returns RECORDS CLEAR for the frozen
three-record +85/−0 delta over 2e2c51bff. No correction or new migration; the four
History reader files retain 12 old-label occurrences for the authorized end. Root
records this receipt without source/manual changes. Local source-only checkpoint
complete; broader loop ACTIVE and executable/end qualification remains deferred.
