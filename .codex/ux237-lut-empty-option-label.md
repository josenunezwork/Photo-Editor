# UX237 — LUT Empty Option Label

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, 3d-lut registry,
ParamControl, effectStateHelpers, existing LUT renderer/import boundary/readers.
Date 2026-10-02. Engine baseline cc6e1470/products bbd0a86f. Root owns one product
and all records serially; no initial source grant. Main b2ddd3c1 stays fixed.
Every executable check and new test material is owner-deferred.

## Evidence and goal

src/engine/ops/registry.ts:579 labels the empty assetId choice `Import a 3D LUT…`.
ParamControl chooses its empty value; effectStateHelpers clears/prunes the reference
and the renderer intentionally uses identity for missing assets. The separate local
file-picker import command remains at PropertiesPanel. Source supports misleading
option copy; native behavior has not been observed. Goal: describe the empty state
honestly at that one metadata option.

## Ownership and suggested contract

1. Root owns only src/engine/ops/registry.ts, changing that empty assetId option's
   label to `No imported asset`, matching the adjacent digest option. Preserve
   empty value/default, parameter name/type/order/cardinality and all other metadata.
2. Keep actual Import 3D LUT command name, local import/file admission, assets,
   clearing/pruning, renderer identity/math/pixels, Undo/Reset/Solo, and shared
   source contracts exact. No promise an unlisted imported value appears in a
   closed trigger. No new import/function/state/lifecycle/resource or authority.
3. Cost is one string replacement only; formal/emitted/native evidence unknown.
   Existing registry readers retain values/defaults/cardinality; exact old label
   appears only at the target. No mandatory reader migration identified. Existing
   adjustments/filters manuals already describe clearing/pruning/Undo accurately;
   no mandatory manual migration identified. Actual frozen review confirms.
4. Final indexed architecture, adversarial/readers and matching UX GOs precede
   root source. Actual frozen three-role SOURCE CLEAR precedes commit; combined
   architecture/final records follow. False premise needs dated DEVIATION and
   renewed GOs. Root records/Git, one writer per checkout, explicit return,
   serial integration/hooks-disabled Git and fixed published main stay binding.
5. No command/pin/parity/schema/provider/budget/algorithm change. Rollback label
   only; no data migration/backfill.

## Deferred acceptance and report

At owner-authorized end: native empty/current selection, speech/keyboard/fit,
explicit local Import path, unchanged clear/prune/Undo/pixel behavior, typing,
formal/emitted and shared frozen npm run gate plus required native acceptance.
No checks/scanners/tests/type/lint/docs/whitespace/build/browser/server/install/
new material now. UX229/UX213/UX226/UX236 reader work remains unmade. Report exact
source/readers/cost/ownership/receipts/deviations/limits; no runtime/main/publication
qualification. Broader loop ACTIVE.

## Final indexed receipts (2026-10-02)

Architecture /root/layers_discovery, adversarial/readers /root/handoff_actual_review
and matching UX /root/layered_export_ux return final indexed GO at 416afded,
unchanged through 2760ef76. No pre-source correction/deviation or mandatory reader/
manual migration. Root records before sole serial source ownership. Actual frozen
three-role SOURCE CLEAR precedes commit, then combined architecture/final records.
Initial no-grant clause is historical after this receipt and root grant. Formal/
emitted/native/end evidence remains deferred and main fixed; broader loop ACTIVE.

## Actual frozen source receipts (2026-10-02)

Architecture /root/layers_discovery, adversarial/readers /root/handoff_actual_review
and matching UX /root/layered_export_ux return SOURCE CLEAR at approval HEAD
6ba5a64a5a1b60d764ea35e2cfff74a7e3b86edb. No required correction/deviation or additional
migration. One registry metadata label is +1/−1; all values/defaults/cardinality, import,
clear/prune/identity/Undo paths remain exact. No mandatory reader migration.
No mandatory manual migration. Root records before coherent source commit;
combined architecture/final records follow. Three products total +18/−4; captured
input formatting and existing notification cost stay explicit. Formal/emitted/
native/executable/new-material/end acceptance and prior reader obligations remain
deferred. Initial no-grant clause is historical; root retains source/record/Git
ownership, main fixed, broader loop ACTIVE.

## Combined source receipt (2026-10-02)

/root/combined_source_architecture returns SOURCE CLEAR for immutable
a839a3fd31a94dc08fde3d744ce91eced19d1f48 against bbd0a86f: six products +224/−30,
no manual delta. No additional correction/deviation/migration. The one metadata label retains empty values/defaults/cardinality and unchanged
local import/clear/prune/identity/Undo paths. No mandatory existing-reader migration.
Exact isolated d3468eab/import a839a3fd3 navigation comparison is empty. Source
inventories and retained lifecycle/formatter/metadata costs match; formal/emitted
measurements remain unknown. Root records before independent final records review.
Every native/type/executable/new-material/end-gate/landing/publication obligation
and prior UX229/UX213 repairs remain deferred, main fixed, broader loop ACTIVE.

## Final records receipt (2026-10-02)

/root/checkpoint_records_review returns records CLEAR for the four final records
+58/−1 over 5d19e9b4. No record correction or additional migration. The immutable
source freeze remains a839a3fd3: six products +224/−30, no manual delta. Source
costs, index and Unreleased align; no mandatory LUT reader/manual migration. Root
retains both checkouts and all current/prior end qualification remains owner-deferred.
Broader loop ACTIVE.
