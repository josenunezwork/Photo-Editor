# UX198 — Held Effect Slider Undo

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; ParameterSliderControls
EffectDraftSlider, PropertiesPanel native draft callbacks, editorStore effect commit/
executeCommand, History and global keymap, installed React/Radix event dispatch and
existing Properties/ParamControl/ToneWidgets/Levels readers. Date: 2026-10-02. Clean
engine baseline 7e883f31d9c7d2cadba80b792d8f243a7711bd6e inherits source a3ac3bf3.
Qualified main b2ddd3c1 remains fixed. All acceptance/new test material is deferred.

## Evidence and goal

Native Properties Add Exposure publishes Add and selects its keyed NodeEditor
(PropertiesPanel:1411/:4088). Held ArrowRight starts one EffectDraftSlider gesture
and native effectDraft previews without a parameter History command. Ordinary
Cmd/Ctrl+Z is not a step key; installed Radix leaves it unclaimed. Role slider is
outside the keymap editable boundary, so global window Undo (:723) consumes Add,
removes the node and unmounts the keyed editor before its held-key release. No
slider unmount settlement clears that draft. This is a source-native chronology;
held timing/focus/History outcomes remain unobserved.

Goal: for the unchanged mounted native owner with an active changed-preview keyboard
gesture, settle it before ordinary Undo reaches the existing global listener. On
settlement throw, stop this event and preserve the exact error. No broader gesture
exit, arbitrary callback success or publication-proof claim is made.

## Ownership and suggested contract

Root solely owns src/ui/panels/properties/ParameterSliderControls.tsx in engine after
final indexed independent architecture/adversarial/readers/matching UX GOs. Separate
isolated writer owns only LayersPanel under UX197; root owns records/serial imports.
Never overlap checkout writers. Preserve every inherited slice.

1. In existing onKeyDownCapture, before step-key tracking, recognize Cmd or Ctrl + Z,
   case-insensitively, with no Shift/Alt. Preserve defaultPrevented/composition
   exclusions. Require gesture.active, at least one held step key and pointer false.
   Call existing endGesture synchronously. Normal return leaves the event to the
   existing window Undo listener and returns from this capture branch.
2. Catch settlement throw only to call preventDefault and stopPropagation, then
   rethrow the identical error. Global keymap ignores defaultPrevented; React guards
   handler throws before rethrowing them, so propagation stopping is mandatory.
   No local Undo, retry, reactivation, draft clear, cancel, document restore or rollback.
3. Keep finish/endGesture and their claim retirement order exact: keys/pointer clear,
   active false before commit. Late release cannot commit this retired gesture again.
   Existing later changed preview may start a fresh gesture. Preserve step tracking,
   no-op/endpoints, pointer takeover/cancel, blur, Gamma/numeric and all consumers.
4. Native commit returns void. Missing/mismatched draft and unchanged branches may
   return normally: normal return is not general publication proof. The positive
   chronology is the unchanged mounted native changed-preview owner. Native settled
   commit appends its existing effect command and clears old Redo by current divergent
   edit policy; global Undo restores draft.before and moves that command to Redo.
   No promise preserves an older Redo branch. Native command failure/recovery and
   selection-memory/History disposal/accounting stay exact.
5. Shift+Z, Ctrl+Y, pointer-owned gesture, no-held-key, no-active-preview, composing/
   prevented events, window loss and other command teardown are outside this branch.
   DOM blur retains its existing endGesture. General teardown/window/Redo/failure
   recovery gaps are follow-up only, not additional predicates or repaired claims.
6. Cost: one constant predicate, one existing settlement call, a catch with two
   event methods and same-error rethrow. No import/hook/ref/state/listener/module/
   public API/native pixel/compositor/persistence/schema/authority/resource/accounting/
   limit change. Emitted cost unmeasured. Rollback removes one capture branch.
7. Suggested shape may vary only with recorded evidence. Falsified premise or
   mandatory migration stops source; root records dated DEVIATION before corrective
   reliance and renews review. Actual independent three-role review precedes commit.
   Initial reader inventory finds no required caller/reader migration; existing
   gesture tests do not establish this global held-key Undo ordering.
8. No edits/additions to tests/readers/cases/assertions/fixtures/scripts/config or
   packages. No tests/checks/scanners/diff-check/type/lint/docs/build/browser/server/
   installs/gates. Git mutations bypass hooks. Keep local; qualified main waits for
   owner-authorized combined frozen end gate.

## Deferred acceptance and report

Unwritten/unrun: native Add Effect → held step → ordinary Undo before release,
effect/value/draft/History and late keyup, subsequent Redo; settlement failures before/
after publication stopping global Undo and preserving same error; no-op/endpoints,
held repeat, pointer takeover/cancel, blur, Gamma/numeric, modifiers/composition/
prevented paths. Window loss/open-gesture Redo/other teardown remain separate work.
Focus/speech/typing/emitted fit and shared end gate remain deferred. Gate includes
typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check plus AGENTS requirements. Report full diff, native chronology/
failure boundary, indexed/actual receipts, costs/readers/migrations/deviations/local
commits and every unrun witness. Source clearance is not runtime qualification.

## Pre-source receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final indexed
GO at af0b6d713481b6f51d5f1dd2ce60f676698f2cfd. No correction or mandatory migration.
The native held-key/changed-preview success scope, void-return limit, capture/global
event ordering and failure propagation guard are confirmed. Root records before
the one-file branch and remains sole engine writer. Isolated UX197 writer has
returned; its frozen source is undergoing independent actual review. All acceptance,
new material and emitted/runtime qualification remain deferred.

## Source closeout (2026-10-02)

Root implements exactly the approved capture branch (+13/−0). Actual independent
architecture, adversarial/readers and matching UX return CLEAR against
61cdc6330829f5e750624af36b7aa75356833769. All predicate exclusions, synchronous
endGesture, successful propagation and preventDefault/stopPropagation/same-error
rethrow match the indexed contract. Existing finish/endGesture/step/pointer/blur/
preview/callback and native store/History/keymap paths remain exact. No correction,
deviation or mandatory migration. No new import/hook/ref/state/listener/API/resource/
authority/accounting/limit; emitted cost unmeasured. Native successful chronology,
void-return and excluded lifetime limits remain explicit. Root commits this local
slice while unrelated Layers is held for corrective ownership review. Every native/
error/focus/speech/typing/fit/end witness remains unwritten/unrun and unqualified.
