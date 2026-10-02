# UX218 — Unavailable LUT Solo

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and UX202.
Date: 2026-10-02. Clean engine baseline 6d450265a07d9d45fd156eb4e19af979d2b04d8c.
Root owns this engine product/manual slice serially with UX217; isolated Sol
writer owns distinct UX216. Qualified main b2ddd3c1 stays fixed. All executable
checks and new test material owner-deferred. At initial indexing, no source
approval had been granted; final indexed GOs and actual receipts record later grants.

## Evidence and goal

Native gimpshop parser (:505) retains missing/digest-mismatched LUT as disabled
with disabledReason 'missing-lut-asset'. Properties marks its row unavailable,
but effectSoloControlMeta (:75–135) admits supported disabled nodes regardless
of the marker. Existing Properties toggle (:830–839) then dispatches Solo;
documentForEffectSoloPreview (:214–218) enables that LUT and bypasses enabled
siblings. Executor (:1754–1756) identity-passes the unavailable asset, so working
Exposure disappears while unavailable LUT is announced as auditioning.

Goal: the settled Properties Solo control explains and refuses this unavailable
node, retaining active Exit and intentional audition of ordinary disabled effects.
Direct preview/store APIs and stale pre-render dispatch keep existing admission;
this is a bounded UI correction, not universal asset refusal.

## Ownership and suggested contract

1. Root owns only effectSoloControlMeta in src/lib/effect/effectSoloPreview.ts,
   new import-free sibling src/lib/effect/effectSoloPreviewCopy.ts, and three
   existing Solo claims in docs/manual/adjustments.md (:495, :506–510, :782).
   Review existing LUT recovery prose (:212, :778) for consistency, without
   changing its correct remedy. Root owns records; no other writes in engine.
2. Preserve precedence: duplicate ID → unsupported → missing selection → active
   Exit → new unavailable guard → existing only-active/default logic. The new
   guard is exactly node.disabledReason === 'missing-lut-asset' && !node.enabled.
   Active Exit must remain enabled even for direct-call preview of this target.
3. New copy leaf exports EFFECT_SOLO_UNAVAILABLE_LUT_COPY with ariaLabel and
   tooltip. Exact ariaLabel: 'Solo preview unavailable because this LUT asset is missing or corrupt — import the LUT again to create a new effect'.
   Exact tooltip: 'This LUT asset is missing or corrupt · import the LUT again to create a new effect before using Solo preview'.
   Sentence case/no trailing period; import sibling-locally. New branch returns
   that copy with disabled: true. No model/React/import-heavy copy dependencies.
4. Existing Properties aria-disabled control remains focusable and explains the
   refusal via metadata. Its existing disabled gate returns before stopping other
   previews or dispatching actions. No consumer, layout, focus, native setter,
   candidate-admission, preview derivation, executor or shader edits.
5. Ordinary valid disabled LUT/effects remain auditionable. Enabled marker nodes,
   duplicate/unsupported/missing selection and active Exit keep prior behavior.
   effectSoloTargetAvailable/createEffectSoloPreview/documentForEffectSoloPreview/
   store setEffectSoloTarget/canvas previewEffectSolo remain exact. No global
   preview guarantee. UX202 available stack count remains exact.
6. Manual qualifies disabled audition with available assets, adds unavailable
   LUT to refusal inventory with exact tooltip and replaces the stale numbered
   count with unnumbered cases, and adds missing/corrupt LUT to greyed-out reasons.
   Preserve other existing reasons and the import-again/new-reversible-effect
   remedy. No unrelated prose or new acceptance material.
7. Cost one constant-time predicate/metadata branch and small import-free copy
   leaf/import, following existing searches/counts. No hooks/state/ref/effects/
   listeners/arrays/resources/schema/authority. Existing eager CanvasView source
   reaches this module, so new leaf is reachable; emitted placement/bytes unknown.
   Pixels/math/data/History/Undo/consent/provider/Stop/accounting/fixed limits
   exact. Rollback coherent branch/copy/manual, with no migration.
8. Readers: effectSoloPreview ordinary disabled/active Exit/duplicate/unsupported,
   Properties stack/help/selection, native codec assets, Canvas/store transient
   preview/resources. No mandatory migration identified; final reviewers confirm.
   No reader/assertion/fixture/config/generated edits or new test material.
9. Independent final indexed three-role GOs precede source. Frozen actual
   architecture/adversarial-readers/matching UX CLEAR precedes local commit,
   serial integration/combined review. False premises require dated DEVIATION and
   renewed GOs before reliance. Git mutations bypass hooks.

## Deferred acceptance and report

Unwritten/unrun: settled mixed/LUT-only unavailable stacks, native pointer/key
refusal, active Exit, valid disabled audition, marked-enabled/direct API boundary,
canonical flags/History, no unintended sibling bypass, tooltip/aria/speech/fit,
typing and emitted cost. At the authorized end use frozen AGENTS shared gate:
typecheck/build/vitest/both Playwright suites, automation:check,
automation:artifacts:check/docs:check. No quick/test/type/lint/docs/whitespace/
build/browser/server/smoke/install/gate or new material now. Report exact
receipts/diff/cost/readers/deviations/local commits/unrun limits; no qualification
or main/publication authority from source review. Broader loop ACTIVE.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
at b0431b9eff6788292a2ba6719a2165d03b83bcff. No correction or mandatory migration.
Root records before serial sole engine metadata/copy/manual edit. Active Exit
and direct API scope remain binding; no universal unavailable-asset admission
claim. New copy leaf's existing eager reachability is acknowledged with emitted
bytes/placement unknown. Actual frozen three-role CLEAR precedes local commit;
all native/type/emitted/end acceptance remains deferred.

## Actual source review (2026-10-02)

Root implements against approval 25cb362ca716bce3df56ed256929a78a4911ef26.
Independent architecture and adversarial/readers return CLEAR. Matching UX clears
product source but requires that the manual import-again remedy apply explicitly
to the missing/corrupt LUT reason, rather than every greyed-out reason. Root
corrects that sentence within the same owned claim; focused matching UX,
adversarial and architecture re-reviews return CLEAR. No native premise fails
and no mandatory reader migration is identified. All three roles clear the
frozen corrected scope before commit.

Complete ordinary diff and explicit untracked-leaf read confirm helper +9/−0,
copy leaf +4/−0, total two products +13/−0; corrected manual +9/−5 across the same
three claims. Active Exit precedes the exact guard. Settled Properties refuses
before stopping another preview or dispatching; ordinary disabled audition,
enabled markers and direct APIs retain prior behavior. Cost is one predicate/
metadata branch and one import-free eager-reachable leaf, with emitted placement
and bytes unknown. No new state/listener/resource/persistence/authority.

All native pointer/key/Exit/mixed-stack/speech/fit/type/emitted/end acceptance
remains unrun; direct APIs and stale pre-render admission retain existing limits.
No tests/checks/new material. Combined source and records review follow local
commit; qualified main stays fixed and broader loop ACTIVE.

## Combined source closeout (2026-10-02)

Solo product cf3b53a677a2ee3e54f6309211244599a5ee2d6a remains exact at immutable
combined source 882753fcff09fcbc1b0865f19a87d0b5cfa37ddf.
Independent combined architecture returns SOURCE CLEAR for Title/Palette/Solo
without correction or mandatory migration. Five products +53/−7 and manual
+9/−5; aggregate twenty-nine +581/−188 versus 9de9f76d, broader twenty-five
+555/−183 versus 9250a7e1. Direct/stale dispatch limits and unknown emitted
cost remain explicit. Final records review follows with source frozen. Every
native/type/emitted/end acceptance and new material remain deferred, qualified
main fixed and broader loop ACTIVE.

## Documentation scope clarification (2026-10-02)

Independent records review finds that the new manual and Unreleased description
need an explicit disabled-loaded-LUT qualifier to match the exact predicate.
Root qualifies the owned audition claim, tooltip introduction, greyed-out
inventory and Unreleased entry; the product remains frozen. Enabled marker nodes
and active Exit keep
prior behavior. This is wording consistency, not a native premise failure or
product correction; no reader migration. Independent focused architecture,
adversarial/readers and matching UX all return final documentation CLEAR after
the inventory qualifier is included. Final manual +11/−5 versus 6d450265 across
the same three claims; product cost +13/−0 stays exact. Two extra manual lines
are wrapping, with no runtime cost. Final records review follows; every native/
type/emitted/end acceptance remains deferred.
