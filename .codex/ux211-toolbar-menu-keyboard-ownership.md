# UX211 — Toolbar Menu Keyboard Ownership

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and UX14.
Date: 2026-10-02. Engine indexed records 14edbbc5, source remains 9f1a54d07.
Qualified main b2ddd3c1 stays fixed. Owner defers all executable acceptance and
new material until the end; current improvements stay local.

## Evidence and goal

Native Essentials → More tools → menu Home is handled by installed Radix
roving-focus (index.mjs:162–178), which calls preventDefault. Dropdown:258 portals
menu content in the Toolbar React tree. Toolbar.handleToolbarKeyDown:276 ignores
defaultPrevented, and toolbarRovingKeyboardAction:49 maps Home from More to the
first selectable Move stop; Toolbar:295 publishes that selection. Thus menu
navigation can select a toolbar tool before explicit menu activation. Menu
portal propagation/native focus timing remain unrun. Arrow handling on the
closed More trigger already defers correctly; helper behavior is intentional.

Goal: respect an already claimed keyboard event, preserving ordinary toolbar
roving, closed-trigger Home/End and explicit More menu item activation.

## Ownership and suggested contract

Root alone owns src/ui/layout/Toolbar.tsx in engine, serial with UX209/210;
isolated UX208 owns Jobs. Root owns records; final indexed independent
architecture/adversarial-readers/matching UX GOs precede source. Frozen actual
three-role review precedes coherent local commit and combined review.

1. Extend handleToolbarKeyDown's existing early refusal to return when
   event.defaultPrevented is true, before resolving toolbarRovingKeyboardAction.
   Preserve null-document refusal and every ordinary action/default/propagation/
   focus/active-tool publication statement. No helper or primitive edit.
2. Respect Radix's claimed menu Home/End without adding blanket portal-target
   suppression. Unclaimed keys and closed More trigger/direct toolbar Home/End/
   arrows retain exact handling. Menu activation/focus return/tool reveal and
   overflow behavior remain unchanged.
3. Cost one guard expression; no imports/hooks/state/refs/copy/listeners/records/
   resources or asynchronous work. Lazy EditorChrome residency stays exact;
   emitted cost unmeasured. Keep pixels/algorithms/data/History/Undo/provider/
   consent/Stop/accounting/fixed-limit and no-document boundaries unchanged.
4. Readers: Toolbar.test.tsx (Dropdown is mocked), toolbarNav.test.ts closed
   trigger semantics, toolRegistry.contract, EditorChromeSkeleton class pins,
   AppShell/UX14 native tool-reveal and responsive overflow. No mandatory
   migration found; final indexed review confirms. Native portal behavior is
   not established by mocked readers. Rollback sole guard expression.
5. Falsified premises require dated DEVIATION and renewed GOs before reliance.
   No source-reader/test/assertion/fixture/config/package/generated changes or
   new acceptance material. Every executable check/test/type/lint/docs/
   whitespace/build/browser/server/install/gate is deferred; Git bypasses hooks.

## Deferred acceptance and report

Unwritten/unrun: native More Home/End preserving active tool/menu focus, explicit
item activation, closed-trigger/direct-tool roving, no-document behavior,
focus/speech/reveal/overflow/fit/type/emitted output. Owner-authorized frozen end
gate includes typecheck/build/vitest/both Playwright suites, automation:check,
automation:artifacts:check/docs:check and AGENTS. Report exact indexed/actual/
combined receipts, diff/cost/readers/deviations/commit and unrun limits. No
native/runtime/typing/emitted/landing or publication qualification is implied.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
at d9892fee8e4d9c12df90ce621378b0508c4af32a. No correction or mandatory reader
migration; records readiness is CLEAR. Root records before sole Toolbar guard,
serial with Save/Gradient. Existing closed-trigger helper semantics and explicit
activation remain exact. All native portal/focus/reveal/type/emitted/end-gate
acceptance remains deferred.

## Actual source receipts (2026-10-02)

Root freezes sole Toolbar +1/−1 against approval 1b9e4a22. Actual independent
architecture, adversarial/readers and matching UX return CLEAR; no correction,
deviation or mandatory migration. Existing early guard gains defaultPrevented;
helper/action/default/propagation/publication/focus and null-document behavior
remain exact. Cost one condition; no import/hook/layout/resource/residency
change, emitted unknown. Root commits locally with distinct Save/Gradient also
frozen and actual CLEAR; combined review follows serial Jobs import. All native
portal/menu/focus/overflow/type/emitted/end acceptance stays deferred.

## Combined closeout receipt (2026-10-02)

Independent combined architecture returns SOURCE CLEAR at bdabfea7: the single
Toolbar guard composes without changes to ordinary navigation or native tool
activation. No correction or mandatory migration. Records closeout is CLEAR;
UX208 holds exact aggregate counts, import identity and deferred limits. Final
appended-records review follows with all source frozen. Native portal/focus/
overflow/type/emitted/end acceptance and publication stay deferred; main fixed.
