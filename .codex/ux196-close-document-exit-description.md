# UX196 — Close Document Exit Description

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; CloseDocumentDialog,
its copy, Dialog/Radix Presence, useDocumentIO confirmCloseDocumentTab and existing
dialog/close readers. Date: 2026-10-02. Root-owned engine baseline
ad9ae8311d3687a536a5f60b1e66788bd36f0ace inherits frozen UX191–195 source ef04e471a.
Qualified main b2ddd3c1 remains fixed. Owner expands parallel app areas and keeps all
executable acceptance and new test material deferred until the round ends.

## Evidence and goal

Dirty tab Close reaches useDocumentIO:1859, admitting an exact live request. Every
resolve synchronously clears it (:1867) before Cancel/Discard/Save/switch continuation.
Canvas mounts CloseDocumentDialog unconditionally. Dialog:87 and tailwind:113 use a
110ms dialog-out animation; installed Radix Presence retains the closing content.
CloseDocumentDialog:22 retains the title, but request=null selects generic short
description at:28–33. A no-file document's Cancel changes its long Save Project As
explanation during exit; an inactive writable tab similarly loses switch-save copy.
These are native source routes; actual rendered animation/speech timing is unrun.

Goal: retain the last live request's complete description through exit. Each next
live request immediately supplies its own exact variant/name. Preserve controls,
capability/decision semantics, data, focus and existing initial-null copy.

## Ownership and suggested contract

Root solely owns src/ui/dialogs/CloseDocumentDialog.tsx in engine, after final indexed
independent architecture/adversarial/readers/matching UX GOs. A separately indexed
Layers lane may own only LayersPanel in isolated intake; never overlap checkout
writers. Root owns records/serial integration, and source review precedes local
commit. Preserve all previous slices and frozen combined review.

1. Keep existing title ref and description calculation. Add one private useRef seeded
   with that computed description; update its string only when request is non-null.
   Pass ref.current as Dialog description. Initial-null generic copy stays exact;
   all three live variants and every new live request update immediately.
2. Retain only descriptive text, never request, resolver or capability flags. Live
   request still owns open, conditional actions, onOpenChange and all resolve calls.
   Preserve Save/Switch/Cancel/Discard, exact native handle/currentness, no-save
   refusal, concurrent close/dirty/Undo, initial focus, footer/heading/classes and
   animation. Rewrite only the adjacent obsolete description mechanism comment.
3. No copy/import/effect/state hook/public API/schema/storage/authority/resource/
   accounting/limit change. Cost is one string ref on the mounted dialog, with
   existing description formatting; emitted cost unmeasured. No retained buffers,
   native operation or new module. Rollback removes this one-file presentation delta.
4. Suggested shape may vary only with justified recorded evidence. Falsified premise
   or mandatory migration stops source; root records dated DEVIATION before corrective
   reliance and renews approvals. Actual independent three-role review follows source.
5. Existing readers consume three open descriptions/actions, exact native close/save
   ownership, title/unsaved clause/focus and mechanical footer/title/copy rules. No
   external lastTitleRef or adjacent comment pin; no mandatory migration identified.
   Do not edit readers, tests, scripts, config, packages, cases, assertions or fixtures.
6. No tests/checks/scanners/diff-check/type/lint/docs/build/browser/server/install/
   gates. Git mutations bypass hooks. Local only; qualified main waits for the
   owner-authorized shared end gate on the combined frozen tree.

## Deferred acceptance and report

Unwritten/unrun: no-file Cancel/Discard exit, inactive Switch to Save and active Save
exit, initial null, every next request/name/variant, reduced motion, live resolver
and exact native handles/concurrent close, dirty data/Undo/recovery, focus/speech/
narrow fit/typing/emitted fit. End gate includes typecheck/build/vitest/both
Playwright suites/automation:check/automation:artifacts:check/docs:check and AGENTS
requirements. Report full diff, indexed/actual receipts, source-native boundaries,
cost/readers/migration/deviations/ownership/local commits and all unrun witnesses.
Source review is not native/runtime/type/fit/landing or publication qualification.

## Pre-source receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final indexed
GO at42aea1b7851d26bab0ea2e9cce658bbd664f77a2 for the exact existing-title/calculation
plus one live-only updated string-ref design. No correction or mandatory migration.
The prior combined six-product freeze ef04e471a independently receives SOURCE CLEAR
and is recorded at3747d213 before this implementation. Root remains sole engine
writer; only CloseDocumentDialog source may change, followed by actual three-role
review before local commit. Every native/executable/new-material witness stays
deferred; no runtime/type/fit/landing qualification is implied.

## Source closeout (2026-10-02)

Root implements only CloseDocumentDialog (+5/−4): existing title/calculation remain
exact, one unconditional description ref is seeded by that calculation and refreshed
only for live requests, and Dialog reads its string. Adjacent obsolete comment is
replaced by the current mechanism. Independent actual architecture, adversarial/
readers and matching UX return CLEAR against7fe81fdc97a97a731e1e07287e8157499271b232.
No correction, deviation or mandatory migration. Initial-null and next live variants
remain exact; live request still exclusively owns open/actions/resolvers/Save/Switch.
One string ref, no new computation/import/effect/state/native work/resource/authority/
accounting or limit. Emitted cost remains unmeasured. Root commits this coherent
local slice with every native/executable/new-material witness deferred and no main
integration or publication. Actual exit/reopen/speech/focus/data/typing/fit remain
unrun; source completion does not qualify the shared end gate.
