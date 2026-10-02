# UX202 — Available Effect Stack Toggle

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; PropertiesPanel,
effectStackToggleMeta, effectStateHelpers, native gimpshop codec and existing
effect-stack/store/codec readers. Date: 2026-10-02. Product baseline 134317c8;
UX200 Library source is frozen against 0647f027, separately under actual review.
Root alone owns engine; qualified main b2ddd3c1 stays fixed and all acceptance/
new test material is owner-deferred. No source is approved by this initial record.

## Source evidence and goal

Native parseGimpshopProject retains an unresolved LUT node as enabled:false with
disabledReason missing-lut-asset (gimpshop.ts:505 at baseline). A mixed layer can
therefore contain enabled Exposure plus unavailable LUT. PropertiesPanel:801–805
feeds total 2/enabled 1 to effectStackToggleMeta, offering Enable 1 effect node.
setEffectStackEnabledValue refuses to enable the LUT; other flags already match,
but updateLayer/replaceLayers still makes a new document and runDocumentCommand
records Enable effect stack. The unchanged header offers that action again.
This is native-route source evidence; fresh rendered/History behavior is unobserved.

Goal: label and dispatch the stack toggle for available effects while preserving
the unavailable LUT guard and all-unavailable/empty presentation.

## Ownership and suggested contract

1. Root alone owns src/ui/panels/PropertiesPanel.tsx after final indexed GOs and
   after UX200's frozen actual review/commit. UX201 remains sole isolated Tool
   Options writer. Root owns records, source freeze/commit and serial integration.
   No overlap/reversions, shared store/helper/parser edits or source moves.
2. Replace the existing unavailable every derivation with a scalar count using
   the exact existing predicate: disabledReason === missing-lut-asset && !enabled.
   Use a reduction without a new array. Derive allEffectsUnavailable as
   effectCount > 0 && unavailableEffectCount === effectCount.
3. Pass original effectCount to effectStackToggleMeta for all-unavailable stacks;
   otherwise pass effectCount - unavailableEffectCount. Retain enabledEffectCount,
   layer name and helper signature/copy. Ordinary/no-unavailable and actual-empty
   cases remain exact. All-unavailable retains original disabled name/tooltip.
   Mixed enabled Exposure/missing LUT now offers Bypass 1; after bypass Enable 1
   targets that available effect. No node count or enabled flag is rewritten here.
4. Actual effectCount remains unchanged for Save Look, excluded-node counts and
   every other consumer. Keep toggle's existing disabled/tooltip/icon/active/action
   rendering; only its metadata receives the available-count projection. Existing
   native setter, unavailable guards, History/Undo/Redo, parameter gestures, row
   controls, selection, previews, disposal and algorithms stay exact.
5. No new hook/ref/state/listener/import/API/persistence/resource/authority/limit.
   Cost one scalar count, equality and conditional argument: one O(effect count)
   reduction replaces a potentially short-circuit every. Emitted cost unmeasured;
   rollback header calculations only, no data migration. No command ID added,
   removed or re-keyed; execution authority stays unchanged.
6. Final indexed independent architecture/adversarial/readers/matching UX GOs
   precede source; actual reviews follow complete frozen one-product delta.
   Initial reader inventory identifies no mandatory migration: ordinary effect
   metadata, store refusal/History and codec contracts remain. Failed premise
   needs dated DEVIATION and renewed approval before reliance. Suggested shape
   varies only with recorded evidence.
7. No tests/readers/cases/assertions/fixtures/scripts/config/packages/generated
   files change. No executable tests/checks/scanners/type/lint/docs/whitespace/
   build/browser/server/install/gates. Git mutations bypass hooks; main waits
   for owner-authorized combined frozen qualification.

## Deferred acceptance and report

Unwritten/unrun: native admitted mixed valid-effect/unresolved-LUT stack's Enable/
Bypass name/tooltip/icon/action, available flags only, one genuine command per
action with Undo/Redo, ordinary/empty/all-unavailable, rows/Save Look, focus/speech/
fit/types/emitted cost. End gate includes typecheck/build/vitest/both Playwright
suites/automation:check/automation:artifacts:check/docs:check and AGENTS requirements.
Report indexed/actual receipts/full diff/cost/readers/migrations/local commit and
all unrun witnesses. Source clearance does not qualify runtime or landing.

## Pre-source receipts (2026-10-02)

All final independent architecture/adversarial/readers/matching UX return GO for
the exact contract indexed at 849b1c27526d4c70fa2596181b30457cf52c9639, unchanged
through reviewed engine HEAD 423f6088. No correction or mandatory migration.
Root records after UX200's reviewed local commit and UX201's reviewed serial
source-only import. Properties remains at the original count-block baseline.
Only root changes its count derivation/metadata argument next, then freezes for
actual three-role review. All acceptance/new material remains deferred.

## Actual-source receipts (2026-10-02)

Root freezes the sole count-block delta +9/−2 against exact
77aab95f2dd0cd9d18448338eddbe1799b948efa. All independent architecture,
adversarial/readers and matching UX return CLEAR. No correction/deviation or
mandatory migration. Exact unavailable predicate/scalar reduction/nonempty equality
and toggle-only total projection match; enabled and actual Save Look counts,
header markup/copy/native setter and all other consumers remain unchanged.

Root commits locally, then freezes the combined source for independent composition
review. Cost one complete O(effect count) reduction replacing short-circuit every,
equality and conditional argument; no array/new hook/state/import/API/authority/
resource/persistence/limit. Emitted cost is unmeasured. Native names/actions/History/
Undo/Redo/focus/speech/fit/type/shared-gate witnesses remain unwritten/unrun;
source completion does not qualify runtime or main integration.

## Combined source closeout (2026-10-02)

Coherent Properties source/records commit and immutable combined freeze:
73af0994af7509728ca8caa1d2398c317d9157aa. Independent combined architecture returns
SOURCE CLEAR. Complete update from prior ten-product freeze 3920ce45 is exactly
five products +72/−17; earlier ten products compare unchanged. Total fifteen
products +227/−41 versus 9de9f76d, broader eleven +201/−36 versus 9250a7e1.
Both imported Tool Options products compare exactly with isolated b31032df.
No correction or mandatory migration. Optional/lazy ingest presentation, exact
Stop/admission, local cleanup/dialog lifetime and native effect/History/Undo
composition preserve existing provider/resource/consent/algorithm/fixed limits.

Independent individual/index/records review is CLEAR at 73af0994; closing receipt
review follows this append. Root freezes all source through records-only closeout.
Native timing/storage/focus/speech/fit/type/lint/tests/build/emitted/shared-gate
qualification stays deferred. Qualified main and publication remain untouched by
this work. Both checkouts are root-owned; the authorized improvement loop stays
ACTIVE. Future snapshot-feedback discovery has no source approval here.

Final independent appended records review returns CLEAR at source freeze 73af0994:
exact scope/import/ownership/deferred limits and future discovery bounds agree.
Root performs a records-only closeout, retaining identical source and local main.
