# UX204 — Command Result Visibility

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; CommandPalette,
its navigation/Ask helpers, existing availability/focus/announcement/offer and
UX13 browser readers. Date: 2026-10-02. Clean engine baseline dbaa73ae76c61b0d03301dc185d6dee65b672be1,
source identical to 625b66c7. UX203 owns four distinct products in isolated intake;
root alone owns engine, records and eventual serial integration. Qualified main
b2ddd3c1 remains fixed; all acceptance/new test material is owner-deferred.
This initial index grants no source approval.

## Evidence and goal

MenuBar:3523/3806 assembles/mounts the real menu/tool/preset command corpus.
CommandPalette:163 pages 60 results; native Next:958 replaces rows. A user can
drag the scrollbar while activeIndex remains zero. The selection effect:268
then chooses a different page's first active command at the same zero index.
The visibility effect:278 depends only on activeIndex, so it makes no new
scrollIntoView call for the changed command. Retained scroll/scroll anchoring
and actual hidden-row behavior remain unobserved; missing synchronization is
source-backed. The synthetic Ask row also has a fixed ID for a changing goal.

Goal: synchronize visibility when the selected action changes at the same row
index, retaining manual scroll when the selected action remains unchanged.

## Ownership and suggested contract

1. Root solely owns src/ui/layout/CommandPalette.tsx after final indexed
   architecture/adversarial/readers/matching UX GOs. Isolated UX203 writer
   changes no palette source. Root owns all records, frozen reviews and local
   commits; no overlap or unrelated reversal.
2. Beside activeMatch derive stable primitive activeMatchId from
   activeMatch?.command.id, and activeMatchGoal as agentOfferGoal only when
   activeMatchId === COMMAND_PALETTE_AGENT_OFFER_ROW_ID, otherwise null.
   Keep activeMatchFavorite and all other derivations unchanged.
3. Add those two primitives to the existing visibility effect's dependency
   list beside activeIndex. Keep the existing negative-index return, selector,
   list ref and scrollIntoView({ block: 'nearest' }) exact. No new effect, state,
   ref, timer, frame, listener, object identity or array-as-dependency. The
   existing dependency array is extended only; no group/page dependency.
4. Keep selection/reset/pagination, disabled inspection, keyboard and pointer
   navigation, aria IDs/roles, announcements, favorites, query/group behavior,
   Ask draft/consent, close/destination focus and delayed command dispatch exact.
   A changed command or active Ask goal resynchronizes; unchanged action on an
   unrelated render keeps manual scroll. Do not claim every same-identity list
   replacement resynchronizes. No copy/DOM layout/import/command ID changes.
5. Cost two primitive derivations and two dependency comparisons, invoking the
   existing DOM scroll only on changed identity as well as existing index
   changes. No pixels/storage/Undo/provider/resource/Stop/authority/fixed-limit
   changes. Emitted cost unmeasured; rollback two derivations and dependencies.
6. Initial reader inventory finds no mandatory migration: availability readers
   cover pagination/keyboard/reset with no replacement-scroll assertion; UX13
   real-corpus page reader checks attributes, not scroll position. Focus, Ask,
   announcements and lazy/catalog/UI pins remain. Falsified premises require
   dated DEVIATION and renewed approvals before corrective reliance. Actual
   frozen independent reviews precede commit and combined source review.
7. No tests/readers/cases/assertions/fixtures/scripts/config/packages/generated
   files change. No executable checks/tests/type/lint/docs/whitespace/build/
   browser/server/install/gates. Git mutations bypass hooks. Main waits for
   owner-authorized shared qualification on the combined frozen tree.

## Deferred acceptance and report

Unwritten/unrun: real scrollbar drag then Next/Previous changing action at the
same index; command and synthetic Ask-goal identity; unchanged-action manual
scroll on unrelated renders; keyboard/page/disabled/focus/announcement/fit/type/
emitted output. End gate includes typecheck/build/vitest/both Playwright suites,
automation:check/automation:artifacts:check/docs:check and AGENTS requirements.
Report exact indexed/actual receipts, diff, cost, readers/migrations, local commit
and all unrun witnesses. Source review does not qualify native scroll or landing.

## Pre-source receipts (2026-10-02)

Final independent architecture, adversarial/readers and matching UX return GO
for exact indexed 65bee85cd441c9a5f3259cb182c930592ac0d0ac. No correction or
mandatory migration. Palette source remains the same through reviewed serial
UX203 import e1ae9a2fe. Root alone records before deriving the two primitives
and extending the existing dependencies, then freezes the complete sole-product
delta for actual independent three-role review. No acceptance/new material or
main integration is authorized by these source receipts.

## Actual source receipts (2026-10-02)

Root freezes the complete sole-palette +4/−1 delta against exact
45ccceda246f7f46babded58f0c13a5abac93506. Actual independent architecture,
adversarial/readers and matching UX return CLEAR with no correction or mandatory
migration. Two primitives and exact dependency extension match; effect body,
selection/reset/DOM/navigation/Ask/focus/dispatch/imports stay unchanged. No new
state, effect, listener, timer, copy or authority. Cost two derivations and
dependency comparisons plus existing scroll calls on changed selected identity;
emitted cost unmeasured. Native retained geometry, intermediate timing, unchanged
manual scroll, speech/type/fit and end qualification remain unwritten/unrun.

Root commits this coherent local source/records slice and freezes the combined
tree for independent composition and records review. Main/publication stay fixed.

## Combined source closeout (2026-10-02)

Immutable combined source freeze is 514fd7a95ffd5f0858e80016f8fb68b654e017a8.
Independent architecture returns SOURCE CLEAR with no correction or migration;
the complete five-product scope/import/cost and deferred witnesses are recorded
in UX203's combined closeout. Corrected individual/index/records review is CLEAR;
final appended receipt review follows. Root makes only records edits next. All
native scroll/refusal/notification/Undo/Stop/focus/type/emitted/end-gate witnesses
remain unwritten/unrun. Source review does not authorize main integration or
publication; qualified main stays unchanged and the improvement loop stays ACTIVE.

Final independent appended records review is CLEAR at frozen source 514fd7a9.
Root performs a records-only local closeout, preserving that source and deferral.
