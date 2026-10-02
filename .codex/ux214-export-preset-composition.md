# UX214 — Export Preset Composition

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and UX205.
Date: 2026-10-02. Clean engine baseline 4dd89bd4d9e0696016873aba9dabf7e5d0b01c2f.
Root owns engine/records; a sole isolated Sol writer follows indexed final GOs.
Qualified main b2ddd3c1 stays fixed. The owner defers all executable checks and
new test material until the end. This initial index grants no source approval.

## Evidence and goal

ExportDialog:1500–1518 handles every Enter in the preset-name input with
preventDefault and savePreset, including native composition and key code 229.
savePreset:731–759 creates or replaces a named preset; workspace:274–303
normalizes names case-insensitively and :348–358 persists them locally. A partial
composed name can therefore persist or replace a preset. This input is also
inside the real Export form (:977–983), whose submission invokes Export.

Goal: native composition can settle without saving a preset or implicitly
submitting Export. Ordinary Enter still saves the preset; explicit Save and
Export retain their existing paths. React/input typings and installed jsdom's
form-owner helper support the empty form attribute, but native browser/IME
behavior and implicit submission remain unwitnessed.

## Ownership and suggested contract

1. Sole isolated writer owns only the existing preset-name input in
   src/ui/dialogs/ExportDialog.tsx. Root owns records and serial import. Preserve
   UX205 pending AVIF, canonical validation, existing async Export receipts and
   every sibling change. No form-wide submit gate or other control edits.
2. Give this input form="" so it has no form owner, retaining its DOM position,
   layout, value, tab order, labels, maxLength and change handler. Add a short
   mechanism comment explaining that the preset input cannot submit the export
   form while native composition settles. No historical narration.
3. At the start of its onKeyDown, return if event.nativeEvent.isComposing or
   event.nativeEvent.keyCode === 229. Do not prevent the native compositional
   default. Keep the ordinary Enter body exactly preventDefault then savePreset.
   The attribute and guard are both required; a guard alone leaves implicit
   export submission owned by the ancestor form.
4. Explicit Save remains type="button" with its existing disabled/onClick path.
   Explicit Export remains type="submit". All other input/form behavior, direct
   submit, admitted targets, batch recovery, filenames and persistence stay exact.
   No general platform IME guarantee, new focus target, timer or listener.
5. Cost: one input attribute, one constant-time native-event predicate and one
   mechanism comment. No imports, state, refs, effects, resources, dependencies,
   schemas, public API, authority or module-residency change; emitted cost unknown.
   Pixels/algorithms/data/Undo, consent/provider/Stop, resource accounting and
   fixed bundle limits stay exact. Rollback those three local additions.
6. Readers: ExportDialog.test.tsx ordinary numeric Enter/preset behavior;
   qr1ExportHookFiring and exhaustive-deps anchors; vector IO's explicit preset
   Save; workspace normalization/upsert/persistence readers; MenuBar export
   batch and browser Export readers. No mandatory migration identified; final
   independent reviewers confirm. No reader/assertion/fixture/config/generated
   edits or new test material during deferral.
7. Independent final indexed architecture, adversarial/readers and matching UX
   GOs precede source and branch grant. Explicit sole-writer ownership return and
   frozen actual three-role CLEAR precede coherent local source commit/import.
   Combined source/records review follows. Falsified premises require dated
   DEVIATION and renewed GOs before reliance. Git mutations bypass hooks.

## Deferred acceptance and report

Unwritten/unrun: native composing Enter/229, composition ending then ordinary
Enter, explicit Save/Export, no implicit export, other form fields/direct submit,
focus/speech/narrow fit, native types and emitted output. At the authorized end,
run the frozen AGENTS shared gate including typecheck/build/vitest/both
Playwright suites, automation:check, automation:artifacts:check and docs:check.
All quick/type/lint/docs/whitespace/build/browser/server/smoke/install/gate runs
remain deferred. Report indexed/actual/combined receipts, exact diff/cost/readers,
deviations, local commits and unrun limits. Source review is not qualification.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
at 8082ed1ae969cb0a96267360abfafb30c8f0b305. No correction or mandatory reader
migration. Root records before branching the clean isolated checkout and granting
its sole Sol writer only the preset input. Explicit return and frozen actual
three-role CLEAR precede source commit/import. Native composition/form semantics,
type, fit/emitted and all end acceptance remain deferred.

## Actual source receipts (2026-10-02)

Sole isolated Sol writer explicitly returns checkout ownership at approval
6126b2a8 with one frozen ExportDialog product +3/−0. Independent actual
architecture, adversarial/readers and matching UX return CLEAR. No correction or
mandatory reader migration. Only the input's form attribute, native event return
and mechanism comment change. Ordinary Enter, explicit actions, all other form
fields, UX205 AVIF and UX195 admitted batch/recovery paths remain exact.
Cost constant-time predicate/attribute; no imports/hooks/resources; emitted unknown.
Root records before source commit and serial import. Every native composition/
implicit submission/explicit action/focus/speech/type/fit/emitted/end acceptance
remains deferred; source review supplies no qualification.

## Local source import (2026-10-02)

Root commits isolated source 03be97a8ab6f5c431be9987a095186cebd0a2fda after actual
three-role CLEAR and explicit return; serial import is
101e2252dfe902ce0fabe0a96ea593f897119f9e. Exact ExportDialog comparison is empty.
Recovery already commits ac255f83bcacdf14d2e53f574b9dc06e01985bc1. Immutable
combined source is 101e2252d: two products +15/−8 versus 4dd89bd4, manual +9/−4;
total twenty-six +528/−181 versus 9de9f76d and broader twenty-two +502/−176 versus
9250a7e1. Prior twenty-four products remain unchanged; Export has its intended
three-line addition. Both checkouts are clean/root-owned. Main stays clean
b2ddd3c1. Combined architecture/records review follows, with all executable/new
material/native/type/emitted/end/publication acceptance deferred.

## Combined source and records review (2026-10-02)

Independent combined architecture returns SOURCE CLEAR at immutable 101e2252d:
complete two-product +15/−8 and manual +9/−4, prior twenty-four products exact,
aggregate twenty-six +528/−181 and broader twenty-two +502/−176. Isolated Export
and committed Recovery comparisons are empty. Preset additions compose with
prior AVIF/admitted-target/progress/Stop/recovery work; Recovery metadata retains
all writer/count/snapshot/notification contracts. No correction or migration;
emitted and native behavior remain unknown.

Independent records review at 307d27be identifies only two initial PLAN source-
grant clauses needing explicit historical wording. Root applies that correction
and appends this receipt with source frozen; final bounded appended-records review
precedes checkpoint. All acceptance/new material/main integration/publication
remain deferred. Qualified main stays fixed and broader loop ACTIVE.
