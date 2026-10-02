# UX210 — Gradient Stop Action Names

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and UX201.
Date: 2026-10-02. Clean engine 21d6515d884c2ea46d8e6f72f14782d5108aba6e,
source 9f1a54d07. Qualified main b2ddd3c1 stays fixed; this round stays local.
Owner defers every executable check and new acceptance material until the end.

## Evidence and goal

Properties → Add Gradient Map → ParamControl:87 mounts GradientRampWidget.
Add Stop permits three to thirty-two normalized stops. Each row's color,
position and opacity already identifies its ordinal, but Remove (:38) has only
the repeated visible accessible name “Remove”. Stable stop.id selects the exact
mutation; ordinal follows rendered normalizeGradientStops order. Goal: each
Remove control identifies its rendered gradient stop to assistive technology,
keeping existing visual layout, focus and exact non-destructive mutation.

## Ownership and suggested contract

Root solely owns src/ui/panels/properties/GradientRampWidget.tsx and new sibling
gradientRampWidgetCopy.ts in engine, serial with UX209. Isolated UX208 owns Jobs.
Root alone owns records. Final indexed architecture/adversarial-readers/matching
UX GOs precede source; actual frozen three-role review precedes local commit.

1. Add an import-free copy leaf function gradientStopRemoveLabel(stopNumber)
   returning “Remove gradient stop N”, sentence case and no terminal period.
   Widget imports through ./gradientRampWidgetCopy and adds only aria-label to
   each existing Remove button using the existing rendered index + 1.
2. Keep visible Remove, native button type, disabled minimum two, class/order/
   grid/row key, stable-ID filter/onSet callback, Add Stop maximum thirty-two,
   normalization, numeric draft values, shader/pixels/Undo/resource semantics
   exact. No positional mutation, new description/live region/tooltip/focus or
   effect/hook/ref/state/cache. Name changes follow existing rendered ordinals.
3. Keep ParamControl and callers/public signatures exact. No primitive/algorithm/
   store/schema/provider/consent/Stop/authority/accounting/fixed-limit changes.
   No new heavy import or residency move: the copy leaf follows the existing
   Properties caller-owned graph. Cost one small function and at most thirty-two
   render strings; emitted cost unmeasured. Rollback two products.
4. Readers: Gradient Map registry/default normalization, Properties/ParamControl
   wiring and existing numeric/color/stop/Undo readers. No mandatory accessible-
   name migration found by discovery; indexed review confirms source readers.
   False premises require dated DEVIATION and renewed GOs before reliance.
5. No tests/readers/cases/assertions/fixtures/scripts/config/packages/generated
   files change. All executable checks/tests/type/lint/docs/whitespace/build/
   browser/server/install/gates and new acceptance material remain deferred.
   Every Git mutation bypasses hooks; main/publication stay fixed.

## Deferred acceptance and report

Unwritten/unrun: native multi-stop spoken names and keyboard Remove, min/max,
reordering/stable-ID mutation, neighbor numeric drafts, Undo/redo, visual fit,
type/emitted cost. Owner-authorized frozen end gate includes typecheck/build/
vitest/both Playwright suites, automation:check/automation:artifacts:check/
docs:check and current AGENTS. Report exact receipts/diff/readers/cost/deviations/
local commit and unrun limits. Source inspection never qualifies native behavior.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
at d9892fee8e4d9c12df90ce621378b0508c4af32a; no correction or mandatory reader
migration. Records readiness is CLEAR. Root records before sole two-product
source, serial with Save/Toolbar. Render ordinal names retain stable-ID mutation
and normalized order. No native speech/removal/focus/Undo/type/emitted/end-gate
qualification; no focus-recovery promise after a removed row.

## Actual source receipts (2026-10-02)

Root freezes two products +5/−1 against approval 1b9e4a22. Actual independent
architecture, adversarial/readers and matching UX return CLEAR with no correction,
deviation or mandatory migration. Import-free three-line copy function and sole
aria attribute match rendered ordinal names; visible layout/stable-ID removal/
keys/numeric/min-max/normalization/Undo/resources stay exact. Cost one helper/
sibling import and at most thirty-two strings, emitted unknown. Root commits
locally with distinct Save/Toolbar products also frozen and actual CLEAR.
Combined review follows serial Jobs import. Native speech/removal/focus/type/
emitted/end-gate acceptance remains deferred.

## Combined closeout receipt (2026-10-02)

Independent combined architecture returns SOURCE CLEAR at bdabfea7, with no
correction or mandatory migration. The copy leaf follows current Properties
residency and names stay outside parameter/pixel/resource state. Independent
records closeout is CLEAR; UX208 holds exact combined counts/identity and limits.
Final appended-records review follows with source frozen. Native speech/removal/
Undo/type/emitted/end acceptance and publication remain deferred; main fixed.
