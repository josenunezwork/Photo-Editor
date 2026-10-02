# UX221 — Inspector Search Composition

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX202/218,
PropertiesPanel/AddPopover native producers and existing Add picker readers.
Date: 2026-10-02. Clean engine baseline fac9c8f880785237fb940487ba3379320fe47359.
Root alone owns this engine product serially with UX219; isolated Sol writer owns
distinct UX220. Qualified main b2ddd3c1 fixed. Every executable check/new test
material owner-deferred; historical initial indexing issued no source grant.

## Evidence and goal

PropertiesPanel's Adjustments & Filters Add search onKeyDown:1042 and Layer Styles
Add search :3505 handle Enter/arrows without native composition or 229 admission.
Enter calls submitActiveOp→submitOp:743→addEffectToActiveLayer/addAdjustmentLayer
and closes the picker. Style Enter similarly calls addLayerStyle and closes.
Native editorStore:4683/5378 and layerStyleSlice:67 execute reversible document
mutations. Composing arrows also move the application choice and preventDefault.
Installed AddPopover is a Radix Popover dialog, whose FocusScope handles Tab;
these are the native Enter/arrow producers and global canvas keys refuse editable
targets. OS input-method behavior is source-inferred and remains unwitnessed.

Goal: tagged composing keys remain available to the input method before these
two handlers navigate or add, preserving subsequent ordinary keyboard and explicit
button editing. Do not infer composition-safe Escape from a textbox guard.

## Ownership and suggested contract

1. Root owns only the two search onKeyDown handlers in
   src/ui/panels/PropertiesPanel.tsx. No AddPopover, filtering/active-choice,
   store/mutation/Undo, layout/focus/copy/selection or consumer edits. Preserve
   completed UX202 available-stack and UX218 unavailable-Solo work.
2. Add the earliest return for event.nativeEvent.isComposing OR
   event.nativeEvent.keyCode === 229 in each handler, before the current arrow/
   Enter branches. Tagged events cause no application navigation, submission,
   closure, preventDefault or propagation change. Existing onChange filtering
   and active option derivation remain exact. No composition state/listener/helper.
3. Preserve ordinary ArrowDown/ArrowUp, empty-results handling, Enter, adjustment
   Shift+Enter and explicit row-button actions. Shared AddPopover behavior and
   focus remain exact. Escape is expressly outside this bounded contract: Radix
   DismissableLayer separately owns its dismissal, just as in the held History
   name-dialog NO-GO. Do not claim all IME behavior is established.
4. Cost two direct Boolean guards, no imports/hooks/refs/state/listeners/timers/
   resources/async work or module edge. Emitted bytes unknown; no fixed-budget
   or residency change. Pixels/math/data/History/Undo/consent/provider/Stop/
   accounting remain exact. Rollback removes both guards together; no migration.
5. Readers: PropertiesPanel.addPicker.test.tsx:59/88 ordinary focus/announcement/
   arrow/Enter/closure paths; ux12-inspector-add.editor-canary:44 native search,
   wrapping/scroll/Enter; opSearch filtering/choice; accessibleNames coarse-target,
   lutImportBoundary lazy edge; CR8 calibration/screenshot row-button consumers.
   Existing manual adjustments:174–187 ordinary keyboard flow stays true. No
   mandatory migration identified in discovery; final reviewers confirm. No
   reader/assertion/fixture/generated/config or new acceptance material.
6. Independent final indexed architecture/adversarial-readers/matching UX GOs
   precede sole engine edit. Frozen actual three-role CLEAR precedes local commit,
   serial import/combined review. False premises require dated DEVIATION in this
   spec and renewed GOs before reliance. Root owns records; all Git mutations
   bypass hooks. No editor command additions/rekey/parity/authority changes.

## Deferred acceptance and report

Unwritten/unrun: native tagged composing Enter/arrows/229, subsequent ordinary
Enter/Shift+Enter/arrows, explicit buttons, no unintended nodes/style/history,
search focus/speech/fit/type/emitted. Escape remains an unresolved outside scope.
At the authorized end use frozen AGENTS shared gate: typecheck/build/vitest/both
Playwright suites, automation:check, automation:artifacts:check/docs:check plus
native acceptance. No quick/test/type/lint/docs/whitespace/build/browser/server/
smoke/install/gate or new material now. Report exact diff/cost/readers/deviations,
approval/actual/combined receipts/local commits and unrun limits. Source-only
review does not qualify runtime, main or publication; broader loop ACTIVE.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
for the unchanged contract at index 90854b62, retained at corrected 5b98392e.
No correction or mandatory migration. Root records before sole engine edit,
serial with UX219. Earliest tagged composing/229 returns in both handlers keep
ordinary keys/buttons and filtering exact; Escape remains outside this contract.
Actual frozen three-role CLEAR precedes source commit. All native/type/emitted/
end acceptance and new material remain deferred; main fixed and loop ACTIVE.

## Actual source receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX each return SOURCE
CLEAR for the frozen sole PropertiesPanel delta against approval c5904a3b: +4/−0.
Both guards are the first statements and preserve ordinary keys, filtering, active
choice, buttons, reversible mutations and shared Popover/focus behavior. No correction,
premise deviation or mandatory reader migration. Two Boolean guards add no imports,
hooks, state, listeners, resources or module edges; emitted cost remains unknown.
Escape stays outside this contract. Root records verdicts before local commit;
serial UX220 import and combined source/records review remain. Native IME/229,
subsequent keys, speech/fit/type/emitted/end acceptance and new material stay deferred.

Local source commit e51088a0 follows naming 00fa9660; serial isolated handoff import
f53e4cb2e freezes the seven-product +53/−11 batch and manuals +13/−11 versus fac9c8f8.
Combined architecture/final records review remain; no main integration or runtime
qualification. UX222/223 remain indexed future designs without implementation.

Independent combined architecture returns SOURCE CLEAR at immutable f53e4cb2e.
The four-line Properties delta preserves UX202/218 and the ordinary Add actions;
no required correction or reader migration. Root freezes final records for review.
Escape remains outside scope and all native/type/emitted/end proof stays deferred.
