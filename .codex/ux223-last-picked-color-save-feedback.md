# UX223 — Last Picked Color Save Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX217, ToolOptionsBar,
MenuBar native picker/menu/Command Palette producers and savedColors/store readers.
Date: 2026-10-02. Indexed product baseline e51088a0. UX219–221 integration and
combined review precede this implementation. Root owns records/Git; one isolated GPT-6.1 Sol
production writer owns two layout products after indexed GOs. Root owns distinct
engine UX222. Main b2ddd3c1 fixed. All checks/new test material owner-deferred;
the initial indexing-only clause is historical; dated final and actual receipts
below govern source approval.

## Evidence and goal

ToolOptionsBar.saveLastPickedColor:349 calls addSavedColor before success toast
without catch. Its PickerLastPickPill forwards native Save directly.
MenuBar.saveLastPickedColor:1503 likewise lacks failure feedback; Dropdown invokes
onSelect directly and CommandPalette's registered callback timer has no catch.
Native sampling publishes normalized lastPickedColor; savedPaletteChange persists
before publishing palette/Undo, and persistSavedColors directly calls setItem.
Storage refusal escapes before success copy. An observer can also throw after
persistence/publication, so a thrown mutation does not prove the color was absent.
UX217 explicitly leaves these separate sampled-color producers for later work.

Goal: give the existing neutral unconfirmed-save guidance, retaining ordinary
successful sampling/palette behavior and each producer's nullable-actions semantics.

## Ownership and suggested contract

1. Sole isolated writer owns only saveLastPickedColor handlers/imports in
   src/ui/layout/ToolOptionsBar.tsx and src/ui/layout/MenuBar.tsx. Root owns
   spec/index/PLAN/changelog/Git/import. Preserve all sibling edits and UX217/213.
   No primitive/registry/CommandPalette/store/persistence/copy/other palette edits.
2. Reuse SAVED_PALETTE_SAVE_UNCONFIRMED_COPY from existing savedColors.ts.
   ToolOptions gains a direct import of this existing leaf; MenuBar adds it to
   its existing named import. No new copy, module, hook or shared helper.
3. ToolOptions retains meta admission and alreadySaved derivation. Try contains
   only addSavedColor(meta.color). Catch optionally dispatches the existing copy
   as error then returns. Retain its original success toast outside the protected
   mutation. Absent actions still permits this producer's palette write.
4. MenuBar retains fresh state/meta and the existing unavailable toast/return.
   Explicitly return when actions is absent before mutation: the old mutation is
   inside actions?.showToast's argument, so it is currently skipped in that case.
   Keep a precisely typed receipt local (ReturnType<typeof state.addSavedColor>
   is suitable). Try assigns only state.addSavedColor(meta.color); catch delivers
   unconfirmed copy then returns. Existing savedPaletteReceiptMessage success
   dispatch remains outside try. Retain callback dependencies [actions].
5. Mutation errors can mean persisted/published work; do not roll back, retry,
   expose raw errors or assert storage-only failure/nothing saved. Throwing success
   or failure notification remains outside the mutation catch and is not recaught
   as another palette failure. Preserve sample target/normalization/order/dedup/
   24-color cap/persistence ordering/Undo/success copy and control/focus/layout.
6. Cost two bounded synchronous catch paths, one MenuBar receipt/actions guard and
   existing-copy imports. No hook/state/listener/timer/async/resource/schema/budget
   change. Source closure inventory remains below 12; measurement/emitted edge
   cost deferred, fixed limits/residency unchanged. Rollback both handlers/imports
   together; no migration. Pixels/math/data/consent/Stop/provider/accounting exact.
7. Readers: ToolOptionsBar successful sample Save/target case around1299 has no
   Canvas actions registered and must still mutate; MenuBar native inventory/
   receipt and direct Dropdown mock, memoDeps/menu-tree/catalog/command aliases,
   palette transaction and existing UX217 copy. No id/sideEffect/label/pin/parity
   or data migration; final reviewers confirm mandatory reader implications.
   No tests/assertions/fixtures/generated/config or new acceptance material.
8. Independent final indexed architecture/adversarial-readers/matching UX GOs
   precede isolated branch/grant. Explicit sole-writer return and actual frozen
   three-role CLEAR precede root coherent commit/serial import/combined review.
   False premises need dated DEVIATION and renewed GOs before reliance. Root
   serializes Git with hooks disabled; one writer per checkout.

## Deferred acceptance and report

Unwritten/unrun: native picker/menu/Command Palette save failure, post-publication
observer exception, null-actions distinctions, ordinary new/existing sample success,
throwing notification separation, Undo/focus/speech/type/emitted costs. At the
owner-authorized end use frozen AGENTS shared gate (typecheck/build/vitest/both
Playwright suites, automation:check, automation:artifacts:check/docs:check) and
native acceptance. No quick/check/test/type/lint/docs/whitespace/build/browser/
server/smoke/install/gate or new material now. Report scope/cost/closures/readers/
deviations/receipts/ownership/commits/unrun limits. Source review is not runtime,
main or publication qualification; broader loop ACTIVE.

## Final indexed receipts (2026-10-02)

Independent architecture /root/sample_save_design, adversarial/readers
/root/handoff_actual_review and matching UX /root/handoff_actual_ux each return
final indexed GO at f53e4cb2e for the unchanged contract. No correction or mandatory
reader/data migration. Nullable-actions distinctions, mutation-only protection,
neutral copy and success notification outside catch remain binding. Six outer source
values per handler by inspection; formal measurement/emitted/native/end acceptance
deferred. Missing/throwing notifications cannot guarantee delivery, and observer
exceptions can follow completed publication. UX219–221 combined source and records
CLEAR close the prerequisite. Root records before sole isolated Sol branch/grant;
explicit writer return/actual three-role CLEAR precedes commit/serial import.

## Actual source receipts (2026-10-02)

The sole isolated GPT-6.1 Sol production worker /root/sample_save_implementation
returns ownership to root at approval fed09bffd51c9cb84c1bca86c7ca41d6b8d235e0,
branch codex/ux223-last-picked-save. The exact frozen diff is ToolOptionsBar +7/−1,
MenuBar +13/−2, total two products +20/−3. Independent architecture
/root/sample_save_design, adversarial/readers /root/handoff_actual_review and
matching UX /root/handoff_actual_ux each return actual SOURCE CLEAR before root
commit/import. No deviation, required correction or mandatory reader/data migration.

Both actual catches protect only palette mutation, reuse the existing neutral copy
and return after failure. Success formatting/toasts remain outside protection.
ToolOptions still writes with absent actions; Menu explicitly preserves its skipped
write in that case. Fresh metadata, precise receipt, [actions], native picker/menu/
Command Palette routing, labels, gates, palette persistence/dedup/order/cap and Undo
remain exact. Existing alert presentation wraps the message without control/focus
changes. Notification delivery can be absent or throw; observer errors can follow
successful publication. No rollback/retry or outcome guarantee is introduced.

Each handler reads six outer runtime values by source inspection. Cost is two
synchronous catch paths, one Menu receipt/guard, one ToolOptions static edge to the
existing copy leaf and one Menu import name; no state, hook, timer, listener,
resource, schema or authority change. Formal closure/emitted measurements remain
unknown. Root alone owns both returned checkouts and serial Git with hooks disabled.
History source commits first; exact isolated commit/import and combined review
follow. All native/type/fit/speech/emitted/end qualification and new acceptance
material remain owner-deferred. Main stays unchanged.

Actual receipts commit 7175c22a precedes isolated two-product source b5f2d543.
Root imports it serially as 9a1656fa5; the exact two-source-file comparison is empty.
Combined immutable product/manual source 9a1656fa5fc811b8c9cda6abdf889ff0c5d2a2c0
receives independent /root/combined_source_architecture SOURCE CLEAR: four products
+29/−6 and manual +16/−10 versus fed09bffd. The native palette and History paths
compose; prior Color/UX219–221 remain exact. No required correction or migration.
Final records review follows with product/manual freeze and all qualification deferred.

Independent /root/checkpoint_records_review returns Records CLEAR for the exact
UX222–223 records at 2fd1046f and frozen source/manual 9a1656fa5. Named role
receipts, returned ownership, counts, commit/import identity, index/Unreleased and
deferred limits match; no required correction or migration. Root records before
the clean local records checkpoint. Future UX224 remains a design, with its later
dated clarification outside this completed product slice.
