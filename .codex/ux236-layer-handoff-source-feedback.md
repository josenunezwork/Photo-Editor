# UX236 — Layer Handoff Source Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, layerCss and its
Layers/MenuBar/Properties clipboard callers, copyFormat, existing layerCss readers.
Date 2026-10-02. Engine baseline cc6e1470/products bbd0a86f. Root owns two products
and all records serially; no initial source grant. Main b2ddd3c1 stays fixed.
Every executable check and new test material is owner-deferred.

## Evidence and goal

layerCss.ts constructs clipboard payloads before callers await clipboard transport.
Its three success strings identify only CSS/HTML format. A Layers handoff can finish
after another layer is selected, leaving global notification history without the
source name. This is source evidence, not an observed native reproduction. Goal:
retain the supplied layer's name in the existing success payload without changing
clipboard content, timing, history or selection.

## Ownership and suggested contract

1. Root owns only src/lib/layer/layerCss.ts and new sibling layerCssCopy.ts.
   The copy leaf exports layerCssCopySuccess(name), layerHtmlCopySuccess(name),
   layerHtmlCssCopySuccess(name). They return respectively:
   `Copied layer CSS for “<name>”.`, `Copied layer HTML for “<name>”.`, and
   `Copied layer HTML and CSS for “<name>”.` Each uses existing
   shortenName(name.trim() || 'Layer') from @/lib/shell/copyFormat, default 20
   UTF-16 units and middle ellipsis. Layer payload imports the three sibling
   functions and supplies captured layer.name synchronously before async work.
2. Preserve LayerClipboardFormat, payload type/exports, error messages, CSS
   selectors/HTML escaping/content, transport and caller timing/tone/history,
   selection/Undo. No caller edit, current-layer lookup, copy-to-payload import
   cycle, new state, request owner, cancellation or clipboard sequencing.
3. Source cost: one leaf, three pure functions, existing formatter edge and bounded
   display strings. Original trim reads the input string; only display is bounded.
   Duplicate/shortened names can collide; this supplies context, not unique identity
   or a clipboard-completion-order/current-clipboard guarantee. Existing notification
   allocations/history remain. Formal/emitted/native cost is unmeasured.
4. Required owner-authorized end reader migration: layerCss.test.ts success
   expectations at 114/119/123 import the corresponding copy functions with the
   fixture name. Keep payload text assertions. No new assertions/fixtures/tests now.
   Layers manual's formats entry and the distinct text handoff remain accurate;
   no mandatory manual migration is identified. Final actual readers review confirms.
5. Final indexed architecture, adversarial/readers and matching UX GOs precede
   root source. Actual frozen three-role SOURCE CLEAR precedes commit; combined
   architecture then final records follow. False premise requires dated DEVIATION
   and renewed GOs. Root owns records/Git; one writer per checkout, explicit return,
   serial integration, hooks-disabled Git and fixed published main stay binding.
6. No command/pin/parity/schema/authority/provider/resource/budget/pixel/math/data
   change. Rollback two products together; no migration/backfill.

## Deferred acceptance and report

At owner-authorized end: preserve all three payload formats/content/error paths,
captured-name feedback across selection changes, empty/long/duplicate names,
notification speech/history, native clipboard and fit. Typing/formal/emitted and
the shared frozen npm run gate plus required native acceptance remain unrun.
No checks/scanners/tests/type/lint/docs/whitespace/build/browser/server/install/
new test material now. UX229/UX213 and UX226 reader obligations remain unmade.
Report exact source/readers/cost/ownership/receipts/deviations/limits; no runtime,
main or publication qualification. Broader loop ACTIVE.

## Final indexed receipts (2026-10-02)

Architecture /root/layers_discovery, adversarial/readers /root/handoff_actual_review
and matching UX /root/layered_export_ux return final indexed GO at 416afded,
unchanged through 2760ef76. No pre-source correction/deviation. Three declared
success expectations remain unmade end migrations; no mandatory manual migration.
Root records before sole serial source ownership. Actual frozen three-role SOURCE
CLEAR precedes commit, then combined architecture/final records. Initial no-grant
clause is historical after this receipt and root grant. Source/formal/emitted/native
limits, testing deferral and fixed main remain binding; broader loop ACTIVE.

## Actual frozen source receipts (2026-10-02)

Architecture /root/layers_discovery, adversarial/readers /root/handoff_actual_review
and matching UX /root/layered_export_ux return SOURCE CLEAR at approval HEAD
6ba5a64a5a1b60d764ea35e2cfff74a7e3b86edb. No required correction/deviation or additional
migration. Two products +17/−3 contain the exact supplied-name templates and retained payload
content/exports/errors. Three success expectations remain unmade end migrations.
No mandatory manual migration. Root records before coherent source commit;
combined architecture/final records follow. Three products total +18/−4; captured
input formatting and existing notification cost stay explicit. Formal/emitted/
native/executable/new-material/end acceptance and prior reader obligations remain
deferred. Initial no-grant clause is historical; root retains source/record/Git
ownership, main fixed, broader loop ACTIVE.

## Combined source receipt (2026-10-02)

/root/combined_source_architecture returns SOURCE CLEAR for immutable
a839a3fd31a94dc08fde3d744ce91eced19d1f48 against bbd0a86f: six products +224/−30,
no manual delta. No additional correction/deviation/migration. Captured supplied-name templates compose with unchanged MenuBar/Properties/
Layers payload capture and the navigation callback change. Three success expectations
remain unmade end migrations; payload content remains exact.
Exact isolated d3468eab/import a839a3fd3 navigation comparison is empty. Source
inventories and retained lifecycle/formatter/metadata costs match; formal/emitted
measurements remain unknown. Root records before independent final records review.
Every native/type/executable/new-material/end-gate/landing/publication obligation
and prior UX229/UX213 repairs remain deferred, main fixed, broader loop ACTIVE.

## Final records receipt (2026-10-02)

/root/checkpoint_records_review returns records CLEAR for the four final records
+58/−1 over 5d19e9b4. No record correction or additional migration. The immutable
source freeze remains a839a3fd3: six products +224/−30, no manual delta. Source
costs, index and Unreleased align. Root retains both checkouts; the three existing
success expectations and all current/prior end qualification remain owner-deferred.
Broader loop ACTIVE.
