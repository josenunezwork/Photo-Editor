# UX228 — Effect Name Reveal

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX218/221 and held
Properties exclusions, PropertiesPanel EffectRow, Tooltip and its installed Radix
asChild implementation. Date: 2026-10-02. Clean engine baseline 98170e71561df046043db93a5a498a08515aba4f;
products/manual frozen at 387e74e5. Root owns the sole product and records/Git.
No source grant at indexing. Main b2ddd3c1 stays fixed. All execution and new test
material remain owner-deferred; independent source review is the present gate.

*Status note (2026-10-02):* Initial indexing-only grant language is historical.
The exact source is complete with actual clearances below; qualification is deferred.

## Evidence and goal

Native Properties path: select a layer with a long-name effect, such as
Brightness-Contrast, then inspect its stack at the default 288 px or admitted
240 px dock width. EffectRow reserves 22 px plus five 28 px action columns, gaps
and padding, then truncates its name and metadata in the remaining column. Its
Select button has the full selectLabel accessible name but no title/Tooltip.
Sibling action controls already reveal their full effect names through Tooltip.
This establishes constrained source layout and a missing reveal route; actual
rendered clipping and native tooltip behavior remain unrun. Goal: let pointer
hover and keyboard focus reveal the existing Select label, using the shared UI.

## Ownership and suggested contract

1. Root is the sole writer for src/ui/panels/PropertiesPanel.tsx. Wrap only
   EffectRow's existing Select button in <Tooltip content={selectLabel} side="left">.
   Keep the exact button, spans, accessible name, data-effect-select-id, type,
   classes and row callbacks. Reuse existing selectLabel and Tooltip import;
   introduce no copy sentence, new helper or metadata treatment.
2. Shared Tooltip uses Trigger asChild. Installed Radix Primitive/Slot returns
   the same single button element, so there is no extra grid item or tab stop.
   Trigger click closes its tooltip without stopping propagation or preventing
   default; the parent row keeps selection ownership. Preserve native bubbling,
   drag/reorder, enabled/unavailable/unknown-op rows and keyboard/button behavior.
3. Match existing left-side action hints. Non-touch hover and keyboard focus have
   a reveal route; touch pointer movement intentionally does not open the shared
   tooltip. No promise of touch reveal, expanded visual name space, metadata
   revelation, new selection focus, or changed Solo Escape behavior. Native
   tooltip/Solo/key ordering remains an end acceptance obligation.
4. Scope is existing module-level EffectRow markup: one local selectLabel read
   and existing Tooltip, no new callback or enclosing-function closure port.
   No source move/new module/import/state/ref/effect/controller/timer/resource/
   authority/schema/pin/command/parity/budget change. Existing lazy graph and fixed
   emitted fences stay binding; per-row Radix costs and formal measures unmeasured.
5. Preserve exact effect algorithms/parameters, pixels/Undo, mutation selection,
   styles/presets, UX218/221 composition, Solo and held focus/anchor corrections,
   provider/consent/Stop boundaries. Rollback removes only this wrapper; no data
   migration/backfill. Read existing EffectRow/PropertiesPanel selector, ordering,
   duplication/deletion and Solo readers, primitive Tooltip and source readers.
   No mandatory reader/manual migration established; final review must confirm.
6. Final indexed architecture, adversarial/readers and matching UX GOs precede
   root source; actual frozen three-role SOURCE CLEAR precedes coherent commit.
   Combined architecture and final records review follow. Falsified premises need
   dated DEVIATION and renewed GOs before reliance. One writer per checkout,
   serial integration and hooks-disabled Git remain mandatory.

## Deferred acceptance and report

Unwritten/unrun: full long-name Select hint on native pointer hover/keyboard focus
at min/default/wide docks, accessible naming/speech, shared tooltip touch behavior,
grid shape/tab order, click/Enter/Space and drag selection/reorder, tooltip Escape
versus Solo handling, unknown/unavailable rows, fit/type/formal closure/emitted
cost. At the owner-authorized end run the shared frozen npm run gate per AGENTS
(typecheck/build/vitest/both Playwright suites, automation:check,
automation:artifacts:check/docs:check) and native acceptance. No checks/scanners/
tests/assertions/fixtures/build/browser/server/install/gate/new material now.
Report source/readers/cost/receipts/deviations and unrun limits. SOURCE CLEAR does
not qualify runtime, main or publication. Broader loop ACTIVE.

## Final indexed receipts (2026-10-02)

Architecture /root/sample_save_design returns final GO at clean fe0bd6a8;
adversarial/readers /root/native_controls_review and matching UX
/root/properties_discovery return GO at ae9f3a37. Exact indexed contract/product
comparisons through fe0bd6a8 are empty. No required correction/deviation, reader/
manual/data migration or ADR seam addendum. The existing module-level row gains
one standard asChild Tooltip around its exact Select button; no enclosing closure
port or callback/import edge. Its fourteen existing runtime imports remain exact.

One additional per-row Radix instance owns its normal state/refs, hover timer,
handlers, portal/positioning/description and dismissal listeners. The direct source
adds no custom lifetime machinery; this is not a zero-runtime-cost claim. Native
Escape/Solo/other handler ordering, tooltip speech/fit/touch, formal/emitted costs
and all execution remain unqualified. Root records GOs before sole source; actual
frozen three-role CLEAR precedes coherent commit/combined/records review. Main
fixed, no new acceptance material and broader loop ACTIVE.

## Actual source receipts (2026-10-02)

Root completes and freezes Properties +6/−4 at approval c5e429f4. Architecture
/root/sample_save_design, adversarial/readers /root/native_controls_review and
matching UX /root/properties_discovery each return actual SOURCE CLEAR before
commit. No required correction/deviation or reader/manual/data/ADR migration.
The four existing button/span lines return with indentation only inside the exact
shared Tooltip wrapper. Name/selector/grid item/click bubbling/drag/key/Solo source
and the fourteen existing imports remain exact; zero new enclosing ports/callbacks.
Per-row standard Radix lifecycle cost remains unmeasured, native Escape ordering
unrun. Root's distinct Layers source is also cleared. Coherent local commit then
immutable combined/records review follow. No executable/new-material/type/formal/
emitted/native/end qualification; main fixed and broader loop ACTIVE.

## Local source integration (2026-10-02)

Root commits the reviewed Properties wrapper with the independently cleared Layers
attribute in coherent existing-control slice 6ed1f9d5. The two products remain +7/−4
against immutable 387e74e5. UX229 imports separately without overlap; the combined
four-product/manual tree is frozen for independent source architecture and final
records review. Standard per-row Tooltip lifecycle/formal/emitted cost and native
behavior remain unqualified. Main and publication stay fixed; broader loop ACTIVE.

## Combined source receipt (2026-10-02)

Independent /root/combined_source_architecture returns SOURCE CLEAR for immutable
ab94ef7a against 387e74e5: four products +40/−6, two manuals +10/−2. No required
product correction/deviation or additional migration. Select's exact button, slot,
selector, row selection and prior composition/Solo source remain intact. Standard
per-row Radix lifecycle and native Escape ordering remain unqualified. UX229's
three old failure-output expectations and prior UX213 mocked-blur explanation
repair remain unmade end work. All native/type/formal/emitted/shared-gate evidence
stays owner-deferred. Final independent records review follows; product/manual
freeze and main remain fixed, broader loop ACTIVE.

## Final records receipt (2026-10-02)

Independent /root/checkpoint_records_review returns records CLEAR for the four
record additions at ab94ef7a. Index/Unreleased/manual/source counts, named approvals,
actual clearances, per-row lifecycle cost and deferred qualification align; no
correction or additional migration. Root records before the clean local checkpoint.
Product/manual freeze stays ab94ef7a; no executable acceptance or new material.
