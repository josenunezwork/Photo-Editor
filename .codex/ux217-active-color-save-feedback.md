# UX217 — Active Color Save Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX199/213,
ColorPanel/savedColors/workspaceSlice and native notification/readers.
Date: 2026-10-02. Clean engine baseline 6d450265a07d9d45fd156eb4e19af979d2b04d8c.
Root alone owns engine product/records; isolated UX216 owns ProjectDetail.
Qualified main b2ddd3c1 stays fixed. Owner defers execution/new test material.
At initial indexing, no source approval had been granted; final indexed GOs and
the actual source-review receipts below record the later grants.

## Evidence and goal

ColorPanel:743/783 calls addSavedColor directly from two callbacks feeding
Saved header Plus (:1705), Saved empty-state Save (:1801) and Recent empty-state
Save (:1574). savedPaletteChange (workspaceSlice:170–173) persists before palette/
Undo publication; persistSavedColors (:366–374) can throw from localStorage.
A storage rejection therefore escapes the click without feedback and preserves
the prior palette/Undo. Existing storage-full reader covers Undo, not Save.

An exception is not universal proof of no change: installed Zustand publishes
state before invoking subscribers (vanilla.js:10–13), so an observer can throw
after persistence and publication before the receipt returns. Goal: explain an
unconfirmed Save and ask the user to inspect Saved before retrying, without
claiming every exception is a storage failure or rolling back completed work.

## Ownership and suggested contract

1. Root owns only ColorPanelBody's active-color Save wiring in
   src/ui/panels/ColorPanel.tsx and an additive copy constant in existing
   src/lib/shell/savedColors.ts. Preserve native picker, pinned cancellation and
   all sibling edits. No store/persistence/other palette operation changes.
2. Add SAVED_PALETTE_SAVE_UNCONFIRMED_COPY with exact sentence:
   'Could not confirm the color was saved. Check the Saved palette before trying again.'
   Add it to the already-existing named savedColors import; no new module edge.
3. Add one private synchronous saveActiveColor handler. Its try contains only
   addSavedColor(activeColor). Its catch dispatches the existing optional
   actions?.showToast(copy, 'error') outside that protected mutation call, so
   a thrown notification cannot be recaught as another save failure. No broad
   Error.message exposure, error-type classification or success feedback.
4. Pass the same handler to existing SavedColorGrid.onAdd and
   RecentColorGrid.onSaveActive. Rendered foreground/background capture, labels,
   enabled predicates, focus, layout and ordinary success remain exact.
5. Preserve normalization/dedupe/order/24-color eviction, persistence-before-
   publication, Undo and receipts. No retry, rollback, inferred post-state or
   async owner. MenuBar/ToolOptions Save, pair/bulk saves, Delete/Sort/Clear/Undo
   remain separate future operations. Optional toast availability unchanged.
6. Cost one small synchronous handler with three local captured values, two
   callback replacements, one additive copy export/import name; no hook/state/
   ref/effect/timer/listener/resource/schema/API/residency change. Data/pixels/
   algorithms/Undo/consent/provider/Stop/accounting/fixed limits exact; emitted
   unknown. Rollback handler/bindings/copy constant/import name coherently.
7. Readers: ColorPanel Saved/Recent, palette transaction/editor-store/copy readers,
   row-width and NumberInput source geometry, memo/shared UI. No mandatory
   migration identified; final reviewers confirm. No new reader/assertion/fixture/
   config/generated or acceptance material.
8. Independent final indexed architecture/adversarial-readers/matching UX GOs
   precede source. Frozen actual three-role CLEAR precedes local commit, serial
   integration and combined review. False premises require dated DEVIATION and
   renewed GOs before reliance. All Git mutations bypass hooks.

## Deferred acceptance and report

Unwritten/unrun: each native Save entry, storage getter/write rejection, prior
palette/Undo, successful write followed by observer throw, optional/throwing
notice, check-before-retry, ordinary success, active target, speech/fit/type/
emitted output. End qualification uses frozen AGENTS shared gate including
typecheck/build/vitest/both Playwright suites, automation:check,
automation:artifacts:check/docs:check. No quick/test/type/lint/docs/whitespace/
build/browser/server/smoke/install/gate or new test material now. Report exact
receipts/diff/cost/readers/deviations/commits and unrun limits. Source-only review
does not qualify runtime, landing or publication; loop ACTIVE.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
at b0431b9eff6788292a2ba6719a2165d03b83bcff. No correction or mandatory migration.
Root records before sole engine edit. Exact neutral copy, mutation-only protected
call and shared callback bindings preserve completed writes and ordinary success.
Optional/throwing notification delivery and interrupted observer delivery remain
existing limits; no outcome guarantee. Actual frozen three-role CLEAR precedes
commit. Every native/type/emitted/end acceptance remains deferred.

## Actual source review (2026-10-02)

Root implements against approval 25cb362ca716bce3df56ed256929a78a4911ef26,
then freezes the two products. Independent architecture, adversarial/readers and
matching UX return CLEAR without correction or mandatory migration. Complete
ordinary diff confirms ColorPanel +11/−2 and savedColors +1/−0, total +12/−2.
The mutation-only try, exact neutral copy and one shared handler reach all three
Save controls. Native picker/pinned cancellation and prior palette operations,
store/Undo/persistence/cap remain unchanged.

No new hooks/state/subscriptions/resources or module edge. One synchronous
handler replaces two callbacks; emitted cost unknown. Optional/throwing toast
and interrupted observer delivery remain existing limits. Every native entry,
storage/observer failure, speech/fit/type/emitted/end gate remains unrun; no new
test material. Root may commit the coherent local slice after these receipts.
Combined source and records review follow; qualified main stays fixed and loop
ACTIVE, without runtime/landing/publication qualification.

## Combined source closeout (2026-10-02)

Palette f2226f638c71cf40bf4aa3612da2daf67d8f8c34 remains exact at immutable
combined source 882753fcff09fcbc1b0865f19a87d0b5cfa37ddf. Independent combined
architecture returns SOURCE CLEAR for Title/Palette/Solo without correction or
mandatory migration. Five products +53/−7 and manual +9/−5; aggregate twenty-nine
+581/−188 versus 9de9f76d, broader twenty-five +555/−183 versus 9250a7e1.
Optional/throwing notice and interrupted observer delivery remain existing limits.
Final records review follows with source frozen. All native/type/emitted/end
qualification and new material remain deferred; main fixed and loop ACTIVE.
