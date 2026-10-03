# UX249 — Inspector Effect Workspace

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX198/202/218/221/228/230/
237/242 and ADR0068. Date 2026-10-02; baseline82fa45a5. Sole isolated Inspector writer;
root owns records/manuals/Git. All executable acceptance/new test material deferred.
Use only Astra/Sol Fast routes. Primary main b2ddd3c1 unchanged; no publication.

## Evidence and goal

PropertiesPanel's installed stack is unfiltered; Looks and the full stack precede the
selected editor. EffectRow reserves about200px for seven columns in a288px dock. Add
search searches catalog, not installed effects. Deleting the selected node can focus
the next survivor while reconciliation selects the first node, splitting focus/editor.
Source evidence motivates a coherent searchable stack and selected-effect workspace,
not a renderer or saved-project redesign. Native layout/gesture results are unobserved.

## Ownership

Own src/ui/panels/PropertiesPanel.tsx plus new properties siblings:
useEffectStackBrowser.ts, EffectStackSearch.tsx, effectStackBrowserModel.ts,
SelectedEffectToolbar.tsx, effectWorkspaceCopy.ts, useInspectorEffectUndo.ts.
Keep existing parent-local LUT dynamic import and native NodeEditor callbacks/key.
No protected-source extraction merely for line count. Root updates existing adjustment
and presets/Looks manual sections and Unreleased after return. No reader edits now.

## Suggested product contract

1. Search installed nodes by registered label/category/type/parameter labels; unknown
   operations by raw type. Include LUTs, repeated nodes and canonical processing order.
   Show real position and matching/total counts through copy helpers. Search is local
   UI only; never changes selected effect or document on typing or ordinary Tab focus.
   ArrowUp/Down updates local active result, Enter explicitly selects; composition and
   keyCode229 decline first. Selected hidden node keeps its editor mounted; Reveal
   selected effect clears query. Preserve UX228 full name and UX230 current marker.
2. Compact rows keep selection and enable; selected toolbar holds Move Up/Down,
   Duplicate, Delete and reset choices. Selected keyed editor moves directly beneath
   card header ahead of stack and Looks. Explicit row selection enters editor through
   guarded focus intent; Back to effect stack focuses exact row or search fallback.
   Preserve Add/preset focus. Automatic revisions must never request focus.
3. Explain first effect runs first. While query nonempty disable all reorder routes
   with Clear search to reorder; canonical indexes/store reorder remain unchanged.
   Selection/enable/duplicate/delete target exact nodes, independent of filtered index.
4. Reset Strength uses existing setEffectOpacity(...,1), disabled and synchronously
   rechecked when already1. It retains LUT references. Full Reset preserves existing
   command, resets parameters/strength and explicitly explains LUT reference clearing.
   Disabled nodes remain editable with factual retained-but-disabled guidance. Preserve
   LUT admission and UX218 Solo refusal; no duplicate UX237/242 changes. Unknown stored
   operations remain searchable/selectable/removable by raw type with no NodeEditor;
   disable Full Reset and Duplicate with factual unavailable-operation guidance and
   recheck hasOp before either native call. Both require registered metadata and can
   throw otherwise. No new import/asset authority makes an operation available.
5. Selected-node deletion picks next full-stack node, otherwise previous, otherwise
   Add. After native return re-read current state: same document/layer owner, exact
   deletion publication and absent target, surviving candidate. Only then update
   workspace selection and use guarded focus intent to same survivor. Refusal/throw/
   owner switch/intervening focus declines success/focus. Selection adds no history.
6. After settled toolbar mutation, record an offer only with actual NEW exact current
   commandPublishedForDocument proof and exact history head. Retain document/layer IDs,
   presentation text and WeakRef<Command>, never strong command/document snapshots.
   Enable contextual Undo only while exact head/publication/context match and no effect/
   opacity draft or automation isolation owns document. A store subscription retires
   invalid offers synchronously, including Undo→Redo back to the same head. Click rechecks, retires first,
   calls ordinary undo. Invalidation retires offer; never parse label as authority.
   Reserve compact status space to avoid layout shifts.
7. Current effectDraft stores a whole before-document and native draft APIs are void;
   broad auto-cancel/revert cannot prove safe ownership. Keep live slider and typed
   drafts exact. Toolbar mutations/effect switching recheck after normal blur settlement;
   if draft persists, decline with factual finish-adjustment explanation. Check both
   native effectDraft and local data-draft-active numeric fields after ordinary blur.
   Bracket native calls with bounded history observation so multiple publications
   decline Undo/deletion handoff even if the final head looks plausible. Search never
   unmounts editor. No live numeric typing, generic revert or automatic teardown cancel.

## Costs and preservation

Search projection O(number of installed nodes); bounded local query/active-result/focus
state and one weak Undo offer. New presentation/hook satellites stay in existing lazy
panel graph with <=12 closure ports per new seam. Inventory actual hooks/captures/imports/
listeners/retained resources; formal/emitted sizes unknown and fixed budgets unchanged.
Preserve pixels/GEGL math, Undo/Redo, command IDs/parity, LUT assets/persistence/schema,
Solo, consent/Stop/provider/Cloud boundaries. No new automation or export authority.
Rollback removes local presentation; saved project representation stays exact.

## Readers, manuals and acceptance

Mandatory deferred migration: PropertiesPanel.effectStack.test.tsx expects move/delete/
duplicate on multiple rows; select target first after toolbar move. Inventory exact
additional locators and control names during implementation, preserve selected toolbar
names where accurate. Inspect accessibleNames, admission/opacity/Histogram/Add-picker,
ParamControl/ToneWidgets/Levels canary, Looks/Solo and lutImportBoundary readers.
Root updates manual region order, row-control table, reset scope, quick reference and
Looks position. All new sentences belong in copy leaf, conforming theme/copy standards.

Independent indexed architecture/adversarial/UX GOs precede grant. Falsified premises
get dated DEVIATION here before reliance. Explicit whole-checkout return precedes actual
frozen3-role SOURCE CLEAR, hook-disabled coherent commit and serial integration, then
combined architecture/final records. Root owns Git and records; no writer commits.
At authorized end: long/empty/repeated stacks, hidden selected result, IME, LUTs,
disabled state, canonical reorder/filter refusal, all deletion positions and focus
supersession; contextual Undo after every action/newcommand/trim/disposal/draft/UndoRedo;
native pixel/parameter/order/opacity/LUT identity restoration, keyboard/touch/speech/zoom;
one combined frozen npm run gate (typecheck/build/vitest/bothPlaywright/automation:check/
automation:artifacts:check/docs:check and bundle gates). No tests/checks/build/browser/
install/new material now. Broad draft-token infrastructure remains explicit separate work.

> **DEVIATION (implementation, 2026-10-02): UX review finds unsupported stored operations
> must remain searchable/removable while getOpDefinition in native Full Reset/Duplicate
> can throw. Explicitly guard and disable those registered-only actions for unknown
> types. Architecture identifies local typed drafts beyond effectDraft and batched
> Undo→Redo as observation boundaries: add DOM draft admission and synchronous offer
> retirement/call-window publication observation. Source remains ungranted; renewed
> indexed GOs precede implementation. No saved operation or store semantics change.**

> **DEVIATION (implementation, 2026-10-02): Actual UX review identifies conditional
> Clear, Reveal selected effect and contextual Undo controls removing their own focused
> buttons without a handoff. Preserve a stable focusable control or use the existing
> guarded focus request for the still-current explicit activation, targeting Search,
> the exact revealed row or a surviving workspace control. Intervening owner/focus
> intent must retire the request; do not add a second listener system. Disabled-effect
> copy says changes are retained, since parameter editing does not prove a project/file
> save. These bounded corrections remain inside the seven-product grant. Architecture
> and adversarial initial source clearances remain historical; renew actual review
> after the repaired checkout returns. No native execution is claimed.**

## Source checkpoint, 2026-10-02

All three indexed roles approved the amended unknown-operation, draft and Undo
contract before sole Sol inspector_workspace_implementation received the isolated
checkout. The writer returned seven frozen products. Actual architecture and
adversarial review cleared the implementation; UX found the action-focus/copy issues
above. The repair keeps all three action seats focusable with aria-disabled and guarded
no-op activation. It adds no automatic focus call or listener. All three actual roles
then returned SOURCE CLEAR: recent_fallback_design, small_batch_actual_review and
handoff_actual_ux. Root committed 2999ff93 and imported serially as 7092dd79c.

Seven products +753/-258; six new satellites total 586 lines. Parent-facing semantic
inputs: Browser 6, Undo 4, Search 7, Toolbar 12. Actual Browser mutate reads seven
hook-local and seven module bindings; its lifecycle effect reads eight local bindings
plus the store import. Undo observation reads four hook-local and three module bindings.
Imports/module helpers are separately priced, not concealed closure dependencies.
Five state cells, seven refs, one memo, four layout effects and twelve callbacks;
two persistent store subscriptions, seven DOM/window listeners, one MutationObserver
and one temporary call-window store subscription. Cleanup removes these resources.
Weak Undo offers retain no document snapshot. Search scans the installed stack and
command membership scans retained History. No timer, pixel buffer or new authority.

Persistent unavailable Clear/Reveal/Undo add tab stops and reserve control space;
native speech/narrow layout remain unqualified. Exact native gestures and LUT import
boundary remain unchanged. Mandatory deferred readers: effectStack selected-toolbar
sequencing/all-row action inventory and admission's now-ambiguous getByText(type).
Review the existing screenshot's last Brightness-Contrast text locator at authorized
end. Existing adjustment/Looks manuals and Unreleased are aligned by root. Formal
captures, emitted size, native focus/drafts/Undo/resource restoration and all executable
acceptance remain deferred. Combined source and final records follow final integration.
