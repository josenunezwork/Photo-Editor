# UX227 — Mixed Selection Lock State

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX197 and current
Layers exclusions, LayersPanel selection/header, TooltipIconButton and IconButton.
Date: 2026-10-02. Clean engine baseline 98170e71561df046043db93a5a498a08515aba4f;
products/manual frozen at 387e74e5. Root owns the sole product and records/Git.
No source grant at indexing. Main b2ddd3c1 stays fixed. Owner defers all executable
checks and new test material until the round ends; source review is the present gate.

*Status note (2026-10-02):* Initial indexing-only grant language is historical.
The exact source is complete with actual clearances below; qualification is deferred.

## Evidence and goal

Native Layers path: select a locked layer, then Cmd/Ctrl-click an unlocked layer.
Both remain selected, with the unlocked member active. The header labels its Lock
action for the selection, but active={activeLayer?.locked ?? false} reaches
IconButton's aria-pressed=false. Activating the locked member without changing the
mixed selection makes that attribute true. setLayerLocked publishes over the whole
normalized property selection; selectedLockMixed already describes that same set.
This is a source-supported state discrepancy. Native speech has not been observed.
Goal: expose the existing mixed state on the enabled batch control while preserving
its action, name, tooltip, active-member glyph and visual style.

## Ownership and suggested contract

1. Root is the sole writer for src/ui/panels/LayersPanel.tsx. Add only the header
   TooltipIconButton attribute
   aria-pressed={selectedLockMixed ? 'mixed' : activeLayer?.locked ?? false}.
   Keep its active, disabled, label, onClick, side, size, tooltip and children exact.
2. Enabled TooltipIconButton forwards remaining props; IconButton spreads them
   after its default aria-pressed. The explicit mixed state therefore wins without
   changing either shared primitive. Homogeneous selections keep their Boolean.
3. With no active layer the normalized target list is empty and mixed is false.
   The disabled TooltipIconButton wrapper retains its current false pressed state,
   disabled label/reason and focusable-wrapper contract; it does not forward rest
   props. Do not expand this slice into a primitive or disabled-control change.
4. Preserve selection normalization, activation, lock mutation/history/Undo, row
   controls, data/pixels, filtering, rename/mask/solo and held anchor/focus work.
   No new copy, commands, ids, parity, imports, callbacks, state, refs, effects,
   listeners, resources, schemas, providers, consent or budgets. Rollback removes
   this one attribute; no data migration or backfill.
5. Readers: existing LayersPanel selected-layer header lock cases and selection
   activation/normalization, TooltipIconButton and IconButton toggle contracts.
   The layers manual's batch-lock description remains accurate. No reader or
   manual migration is established; final independent review must confirm.
6. Cost one attribute/conditional using existing in-scope selectedLockMixed and
   activeLayer, already read by the component. No additional retained values or
   copied data. Formal typing, closure and emitted costs remain unmeasured.
7. Independent indexed architecture, adversarial/readers and matching UX GO
   precede root source. Actual frozen three-role SOURCE CLEAR precedes the coherent
   commit; combined source architecture and final records review follow. Record
   falsified premises as dated DEVIATION before reliance and obtain renewed GOs.
   One writer per checkout and serial integration; Git hooks stay disabled.

## Deferred acceptance and report

Unwritten/unrun: native pointer and keyboard mixed selection in Pro/Essentials,
active-member switch, homogeneous/single/empty/filtered/group targets, accessible
mixed speech, exact Lock/Unlock mutation and Undo, disabled wrapper/focus/tooltips,
viewport fit, type/formal closure/emitted cost. At the owner-authorized end use the
frozen shared npm run gate per AGENTS (typecheck/build/vitest/both Playwright suites,
automation:check, automation:artifacts:check/docs:check) and native acceptance.
No checks/scanners/tests/assertions/fixtures/build/browser/server/install/gate or
new material now. Report actual source/readers/cost/deviations/receipts and unrun
limits. Source CLEAR does not qualify runtime, main or publication. Loop ACTIVE.

## Final indexed receipts (2026-10-02)

Architecture /root/sample_save_design returns final GO at clean fe0bd6a8;
adversarial/readers /root/native_controls_review and matching UX
/root/layers_discovery return GO at ae9f3a37. Ordinary scoped comparisons show
both indexed contract and product remained exact through fe0bd6a8. No required
correction/deviation, reader/manual/data migration or ADR seam change. Enabled
prop precedence, normalized property targets, homogeneous/no-active branches and
unchanged inverse-active-member action are confirmed by source. Installed React
aria types admit mixed; this does not establish typecheck. Two existing local
reads, no new retained value/callback/hook/import. Root records receipts before
sole source. Actual frozen three-role CLEAR precedes commit. All native/type/
formal/emitted/end qualification and new material stay deferred; main fixed.

## Actual source receipts (2026-10-02)

Root completes and freezes the sole Layers +1/−0 at approval c5e429f4. Architecture
/root/sample_save_design, adversarial/readers /root/native_controls_review and
matching UX /root/layers_discovery each return actual SOURCE CLEAR before commit.
No required correction/deviation or reader/manual/data migration. Exact mixed
attribute, prop precedence, normalized selection, homogeneous/no-active behavior
and unchanged inverse-active-member action match the approved source. Two existing
local reads; no new retained value, callback/hook/import or authority. Root owns
both checkouts, with distinct isolated UX229 source pending. Coherent commit then
immutable combined review/records follow; all native/type/formal/emitted/end
qualification and new material remain deferred. Main fixed, broader loop ACTIVE.

## Local source integration (2026-10-02)

Root commits the reviewed Layers attribute with the independently cleared Properties
wrapper in coherent existing-control slice 6ed1f9d5. The two products remain +7/−4
against immutable 387e74e5. UX229 imports separately without overlap; the combined
four-product/manual tree is frozen for independent source architecture and final
records review. All native/type/formal/emitted/end qualification stays deferred;
this local source integration does not qualify main or publication.

## Combined source receipt (2026-10-02)

Independent /root/combined_source_architecture returns SOURCE CLEAR for immutable
ab94ef7a against 387e74e5: four products +40/−6, two manuals +10/−2. No required
product correction/deviation or additional migration. The normalized target, ARIA
forwarding, active-member action and reversible command remain exact. UX229's
three old failure-output expectations and prior UX213 mocked-blur explanation
repair remain unmade end work. Native/type/formal/emitted/shared-gate qualification
stays owner-deferred. Root now obtains final independent records review; products
and manuals remain immutable, main fixed and broader loop ACTIVE.

## Final records receipt (2026-10-02)

Independent /root/checkpoint_records_review returns records CLEAR for the four
record additions at ab94ef7a. Index/Unreleased/manual/source counts, named approvals,
actual clearances, ownership and conditional deferred qualification align; no
correction or additional migration. Root records before the clean local checkpoint.
Product/manual freeze stays ab94ef7a; no executable acceptance or new material.
