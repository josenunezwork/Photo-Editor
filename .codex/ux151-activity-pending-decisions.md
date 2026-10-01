# UX151 — Activity Pending Decisions

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux130-activity-review-focus.md and ux132-stopped-draft-activity.md.
Date: 2026-10-01. Source baseline clean a4a8db70; isolated branch starts
833d9e5f. Primary main clean b2ddd3c1. Owner says “also dont test until end”.

## Evidence and goal

Compare Looks invokes runTaste:800, installs an exact checked draft/frame with
a taste decision and awaiting-choice, then waits for the explicit answer.
Guide revision-choice:631–640 reaches the same retained-draft wait.
Canvas.prepareReview:513–516 excludes these decisions from publication review.
Activity projection:44 picks developingDraft before needsDecision, so Needs
Attention says “Draft in progress; not saved” while awaiting the person's answer.
UX and independent adversarial source designs are GO for factual status precedence.

## Ownership and suggested design

One isolated builder owns only creative/partner/activity/activityProjection.ts
under agentRun. Add a branch before currentDraft for execution awaiting-choice,
nonnull decision, null publicationReview and decision kind neither partial nor
keep-review. Use existing COPY.needsDecision. Preserve uncertain/busy/committed/
stopped prefix, current checked/developing draft meanings and no-draft fallback.
No copy/import, grouping/count/partial flag, snapshots, Panel/Card, review target,
navigation/focus, action name, handler, Stop/Keep or runtime changes.
This is status projection only; no consent/provider/data/Undo/resources/budget/
schema/backfill/dependency change. Source rollback restores status precedence.
No mandatory reader migration identified; no new cases/assertions/fixtures now.
Falsify design and record dated deviations. Root owns records/commits/serial
integration; one writer/checkout, preserve unrelated edits and retained branches.

## Deferred acceptance

`npm test -- src/ui/automation/agentRun/creative/partner/activity/activityProjection.test.ts`
and one frozen combined `npm run gate` stay deferred until owner authorization.
Hold native Compare Looks and Guide revision decisions, open Activity, confirm
Needs a decision and exact Open Review; resolve explicitly with no auto work.
Preserve partial/keep-review, busy, stopped retained decision, committed/uncertain,
ordinary draft and grouping/Stop/UX130 focus. All tests/checks/scanners/type/lint/
docs/build/browser/server/smoke/installs/gates remain unrun; native/runtime/typing/
closure/fit unqualified. Report source outcome/readers/deviations accurately.

## Implementation outcome

The sole isolated builder adds only the two-line exact pending-decision branch
before currentDraft. Review required restoring the original no-draft fallback;
the corrected diff preserves it and all earlier uncertain/busy/committed/stopped
precedence. Grouping, partial warnings, review identity/navigation/focus/actions
and Stop remain unchanged. Adversarial and matching UX actual-source reviews
are CLEAR. No mandatory reader migration, design deviation or new test material.
Writer returned; root commits locally with hooks bypassed. Native comparison/
Guide review, resolution, speech/focus/layout, typing/closure and fit remain unrun.

## Local integration receipt

Isolated source commit f5ebafff imports serially as 771b6e50. The owned Activity
product diff between original and import is empty; only CHANGELOG insertion
overlap is resolved, retaining all entries. The original isolated branch remains.
Combined product tree 04446fe52865d93bf9a16bb44f75acef8b8ceb80 stays local and
unqualified. Qualified main remains b2ddd3c1; acceptance and publication defer.
