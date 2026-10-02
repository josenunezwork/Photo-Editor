# UX230 — Inspected Effect Current State

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX228/218/221,
Properties selectedNode/EffectRow, VectorSection current markers and existing
Select/focus/readers. Date: 2026-10-02. Clean engine baseline 0a8fac65, products
ab94ef7a. Root owns one product and records serially; no initial source grant.
Main b2ddd3c1 fixed. Every executable check and new test material owner-deferred.

## Evidence and goal

Properties resolves selectedNode from the stored effect selection or first-node
fallback, passes active by its ID into EffectRow, and displays that node's editor
or unavailable explanation. The existing Select button names/reveals the effect
but active only changes row color/border. A user selects Brightness-Contrast or
Vibrance and revisits those controls by keyboard or screen reader; the inspected
target has no programmatic current state. This is source evidence, without native
speech reproduction. Goal: expose the same current inspectee as the visual state.

## Ownership and suggested contract

1. Root alone owns src/ui/panels/PropertiesPanel.tsx, exact existing Select-button
   attribute. Suggested aria-current={active ? 'true' : undefined}. Preserve UX228
   Tooltip, accessible name, spans, classes, data selector, type and row callbacks.
2. Read the existing active Boolean. Keep selectedNode/store reconciliation,
   fallback, effect admission/parameters/Solo/drag/delete focus/Undo unchanged.
   Marker describes the displayed inspectee; malformed duplicate IDs retain the
   existing ID-highlighting ambiguity, without a one-current-row guarantee.
3. No callback/state/ref/effect/import/module edge, authority, resource or budget
   change. Cost one conditional attribute/local read; formal/emitted unknown.
   Existing VectorSection current buttons are the local semantic precedent.
4. Read exact Select-name/focus selector/LUT/dialog/coarse-target readers and the
   Inspector Add popover's scoped current query. No required reader/manual
   migration established; final independent review must confirm. Rollback removes
   the attribute, no data migration or backfill.
5. Independent final indexed architecture, adversarial/readers and matching UX
   GOs precede root source. Actual frozen three-role SOURCE CLEAR precedes commit;
   combined architecture and final records review follow. Falsified premises need
   dated DEVIATION before reliance and renewed GOs. One writer per checkout,
   returned isolated ownership/serial integration and hooks-disabled Git binding.

## Deferred acceptance and report

Unwritten/unrun: native current-state speech, selection/fallback/transitions,
unknown/unavailable/duplicate-ID rows, Tooltip/Solo/keyboard/touch/fit, typing,
formal and emitted cost. At owner-authorized end use shared frozen npm run gate
per AGENTS and native acceptance. No tests/checks/scanners/type/lint/docs/whitespace/
build/browser/server/install/gates or new assertions/fixtures/material now. Prior
UX229's three incompatible expectations and UX213 reader repair remain end work.
Report source evidence/readers/cost/receipts/ownership/deviations/unrun limits.
No runtime/main/publication qualification; broader loop ACTIVE.

## Final indexed receipts (2026-10-02)

Architecture /root/sample_save_design, adversarial/readers /root/native_controls_review
and matching UX /root/handoff_actual_ux each return final indexed GO for UX230 at
0b699552, unchanged through 2471d657. No correction/deviation or additional migration.
No mandatory reader/manual migration.
Root records before sole serial source. Actual frozen three-role SOURCE CLEAR
precedes commit, then combined architecture/final records. Source inventories and
bounded existing-control costs match; native/type/formal/emitted/end qualification
and prior UX229/UX213 reader work remain owner-deferred. Main fixed; loop ACTIVE.

## Actual source receipts (2026-10-02)

Architecture /root/sample_save_design, adversarial/readers /root/native_controls_review
and matching UX /root/handoff_actual_ux each return SOURCE CLEAR for the frozen
Properties delta +1/−1 at approval HEAD 3b6424ce, products previously ab94ef7a.
No correction/deviation or mandatory migration. The exact current attribute reads
existing active; Tooltip/name/selector/type/spans/classes/callbacks and displayed
fallback remain unchanged. Duplicate IDs retain existing ambiguity. No new ports,
imports/state/lifecycle; formal/emitted/native costs remain unmeasured.
Root records before coherent source commit. The introductory no-grant clause is
historical: final indexed GOs precede root's sole source ownership. Combined
architecture/final records follow. Every executable/new-material/native/type/end
obligation and prior UX229/UX213 reader work remains deferred; main fixed, loop ACTIVE.

## Combined source receipt (2026-10-02)

Immutable bbd0a86f95df94927906a7c23b1ab54421a6855b against ab94ef7a receives SOURCE
CLEAR from /root/combined_source_architecture. No correction/deviation/additional
migration. The current marker composes with UX228 Tooltip and existing displayed
fallback/delete focus; source delta remains +1/−1. Root source is 28c6941e; combined
seven products +44/−19 and two manuals +6/−1 remain frozen. Formal/emitted/native/
executable/new-material/end evidence and prior UX229/UX213 reader work stay deferred.
Final independent records review follows; main fixed, broader loop ACTIVE.

## Final records receipt (2026-10-02)

/root/checkpoint_records_review returns records CLEAR for PLAN and UX230–234,
with exact immutable bbd0a86f source/manuals, index, Unreleased and review receipts.
No required correction or migration. Root records before clean local checkpoint;
qualification/prior reader work stays deferred, main fixed, broader loop ACTIVE.
