# UX206 — History Filter Keyboard Focus

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, HistoryPanel,
SearchInput and IMP62/History focus/action/source readers. Date: 2026-10-02.
Clean engine baseline 57199654277273154a05ffe7a7258a2cc9c452b2. Root alone owns
engine/records; isolated UX205 owns distinct Export products. UX207 ProjectDetail
is serial on engine. Qualified main b2ddd3c1 stays fixed. No source approval yet.

## Evidence and goal

HistoryPanel:328 resets query/kind only. Its :773 conditional Clear filters
button and :1187 empty-state Clear search button disappear after native keyboard
activation without a handoff. Both dock hosts mount this panel. Browser focus/
Tab behavior remains unwitnessed. HistoryPanel.test:473–487 expects pointer reset
to resume following; transferring every click to Search would suppress reveal.
Goal: keyboard continuity, preserving pointer follow and IMP62 timeline policy.

## Ownership and suggested contract

1. Root owns only src/ui/panels/HistoryPanel.tsx after final indexed independent
   architecture/adversarial/readers/matching UX GOs. Keep external panel and
   annotation API exact; no primitive/store/copy/test/command changes.
2. Add one input ref to existing SearchInput.inputRef. Pass React
   MouseEvent<HTMLButtonElement> through both private reset paths; change
   private onClearSearch type. Keep direct onClick/action/DOM/role/focus order.
3. Before clearing filters, only detail === 0 with fresh activeElement equal to
   connected originating button may attempt one synchronous
   focus({ preventScroll: true }). Require foreground document focus, connected
   target in same ownerDocument outside hidden/inert ancestry. Target available
   Search input, otherwise stable clearHistoryActionRef. This baseline fallback
   is an existing focusable native button with inspectable aria-disabled refusal;
   do not reject it solely for refused action. Skip native-disabled target.
   Failed guards/focus still perform exact existing two filter resets.
4. Pointer detail > 0 never hands off. No frame/retry/effect/subscription/pending
   state. Keep filters/clear, Timeline preview/roving/follow/explicit activation,
   dialogs/snapshots/bookmarks/Undo/Redo/document/history commands exact.
5. Readers: HistoryPanel.test (empty/filtered baseline/pointer follow/Timeline/
   action hosts), qr1HistoryHookFiring, qr1ExhaustiveDeps,
   panelDialogActionTargets.contract, historyPanelCopy.policy, PanelDock,
   annotation-only agentInstantSurfacePort and AppShell/Dock mocks. No mandatory
   migration found; indexed review confirms private event change. False premises
   require dated DEVIATION and renewed approvals before reliance.
6. Cost one input ref, erased event type and bounded event-time focus branch.
   No pixels/storage/retained history/authority/provider/resources/accounting/
   fixed-limit changes. Emitted cost unknown; rollback sole panel. Frozen actual
   independent reviews precede coherent local commit and combined review.
7. No tests/readers/cases/assertions/fixtures/scripts/config/packages/generated
   files change. All executable acceptance and new test material is deferred;
   bypass Git hooks. Shared frozen end gate needs owner authorization.

## Deferred acceptance and report

Unwritten/unrun: native Enter/Space/assistive reset in both hosts, baseline
fallback, competing/hidden/inert/foreground focus, pointer follow, Timeline,
dock/speech/typing/fit/type/emitted output. End gate includes typecheck/build/
vitest/both Playwright suites, automation:check/automation:artifacts:check/
docs:check and AGENTS requirements. Report exact indexed/actual receipts,
diff/cost/readers/deviations/commit and unrun witnesses. No source qualification.

## Pre-source receipts (2026-10-02)

Final independent architecture, adversarial/readers and matching UX return GO
for exact indexed 0f62f090518f7e7eeb1c4043bddf07584e6af5e0. No correction or
mandatory migration. Root records before sole panel implementation, serial with
UX207; isolated UX205 owns distinct Export. Focusable aria-disabled baseline
fallback remains inspectable. Frozen actual review precedes local commit.
Native focus/Timeline/type/emitted/end acceptance remains deferred.

## Actual source receipts (2026-10-02)

Root freezes the sole History +23/−2 delta against approval record
1a037d400a80a623bce70f4797cf3d0978fe2b11. Independent architecture,
adversarial/readers and matching UX return CLEAR; no correction or mandatory
migration. The exact event guards/ref/private callback plumbing and one caught
synchronous focus attempt precede unchanged resets. Pointer/Timeline/annotation/
commands stay exact. Cost one input ref, erased event type, bounded DOM checks
and one focus-options object per eligible attempt; emitted cost unknown.
Root commits this coherent source/records slice locally while the distinct title
delta remains frozen and approved. Combined source/records review follows the
isolated Export return/import. Every native/type/emitted/end witness is deferred.

## Combined closeout receipt (2026-10-02)

Independent combined architecture returns SOURCE CLEAR for source freeze
9f1a54d07: the History slice composes with corrected Export and the title guard
without further correction or mandatory reader migration. Independent records
review returns CLEAR at 9a47d91d. UX205's combined receipt records exact aggregate
counts, source identity and deferred acceptance; final appended-records review
follows. Root keeps source frozen and both checkouts root-owned. Main and all
native/type/emitted/end-gate qualification remain unchanged/deferred.
