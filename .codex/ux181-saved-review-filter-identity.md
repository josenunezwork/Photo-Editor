# UX181 — Saved Review Filter Identity

Read first: AGENTS.md, PLAN.md and docs/agents/spec-authoring.md.
Date: 2026-10-01. Baseline clean engine 46eb06e9; main b2ddd3c1 stays fixed.
All executable acceptance and new test material are owner-deferred until the end.

## Evidence and goal

Activity can open persisted unchanged series A, select Unchanged, return using the
header Activity button and open separately persisted ready series B. AskExperience
hides its Series slot without unmounting. Host supplies B to the same unkeyed
SavedSeriesReviewBody, whose private filter still belongs to A. B has correct facts
but no photo cards under Unchanged, despite its checked-draft summary. The separate
controller's saved-review route already defaults All. The native two-record witness
remains unrun; architecture, adversarial/readers and matching UX design are GO.

## Ownership and suggested contract

One sole GPT-6.1 Sol isolated worker owns only CreativePartnerWorkspaceHost.tsx
on a fresh codex/ branch from indexed combined engine state. Root owns records/
commits after explicit return; final indexed GO and actual-source reviews precede
serial import. Other engine writers have separate checkout ownership.

1. Add exactly key={savedSeriesId} to existing SavedSeriesReviewBody. Key no parent,
   Ask surface, Series container or live runtime. Keep every other prop exact.
2. Different saved ID remounts only inert metadata review and defaults filter All.
   Same ID/tab departure/metadata or missing-entry refresh retains its filter.
   Existing in-body Back clearing savedSeriesId retains its existing reset.
3. Preserve canonical record selection, labels/IDs/headings/data attributes, parent
   heading focus and pure saved children. No runtime/subscription/read/resource is
   mounted by that body; saved selection/inspection/result actions stay unavailable.
4. No copy/import/API/schema/provider/consent/Stop/Undo/accounting/budget change.
   No mandatory existing reader migration identified.
5. No tests/checks/scanners/diff-check/type/lint/docs/build/browser/server/install/
   gates or new cases/assertions/fixtures. Report falsification or mandatory migration
   before widening; dated DEVIATION precedes corrective reliance.

Cost is one JSX key and inert review remount for a different saved ID. Rollback
removes it without data repair. Native persisted A/Unchanged/header Activity/B→All,
same-ID filter retention, explicit Back, missing entry, focus/speech/zoom/layout,
no native/runtime/resource calls, typing/closure/fixed fit and shared frozen end gate
remain unwritten/unrun. Source review grants no runtime or landing qualification.

## Final indexed design review

Indexed 6d930ea9 receives architecture, adversarial/readers and matching UX GO.
No correction or mandatory reader migration required. Actual-source reviews follow
isolated writer return; all executable acceptance/new material remains deferred.

## Actual source checkpoint

The sole GPT-6.1 Sol worker returns isolated ownership at ec6d88cf with exactly
Host +1/−1: key={savedSeriesId} on SavedSeriesReviewBody, every other prop exact.
Root reads the full product diff. Independent architecture, adversarial/readers
and matching UX reviews return CLEAR without correction or mandatory migration.
Different IDs recreate the inert body and its All filter; same-ID header navigation,
metadata and missing-entry intervals retain identity. Parent heading focus and the
live Series runtime stay outside the key; no reads, subscriptions or resources
are added. No implementation deviation, reader edits or new test material.

Local source completion only. All native navigation/focus/speech/layout, typing,
closure, emitted fit and shared frozen end acceptance above remain unrun. Root
records and commits this isolated slice before serial import into the engine;
qualified main remains b2ddd3c1. Git mutation hooks are bypassed for the deferral.
