# UX147 — Paused Series Project Review

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux136-unclaimed-job-recovery-copy.md and ux141-checkpointed-target-progress.md.
Date: 2026-10-01. Source baseline: clean 9a490651 in agent-engine-ux.
Primary main b2ddd3c1. Owner says “also dont test until end”.

## Evidence and goal

Jobs Pause After Current Target reaches database.requestControl/coordinator:951.
database:1242 admits Paused only without an active target, releases lease/control
and retains safe summary/receipts. The current row is admitted by normal refresh.
Resume remains ordinary-batch-only and Paused records remain excluded from series review.
Safe summary makes requiresReview false, hiding Review Project at Dialog:1508,
while recovery guidance directs project review. Queued Pause has the same route.
Data discovery is GO; exact project navigation already exists via WorkspaceHost
openJobProject and automationWorkspaceNavigation.openJobProjectDestination.

## Ownership and suggested design

One isolated writer owns only src/ui/automation/jobs/AutomationJobsDialog.tsx.
Broaden the existing Review Project button with a separate private presentation
predicate for exact Paused creative-series/look-rollout kind, present safe summary,
activeOrdinal null, available project and callable onOpenProject callback.
Keep the existing requiresReview branch intact; do not mark these records unsafe.
Reuse existing kind constants/import edge and Review Project control/copy.
No Resume, terminal series-review/continuation, warning, stored-control, receipt,
provider/resource, consent/Stop, data/Undo or budget change. No schema/backfill/
stored-record rewrite/dependency. Source rollback changes navigation availability
only. Falsify suggested design and record justified deviations.

Root preserves the prior isolated branch, owns docs/commits and imports serially
after engine writer return. No mandatory existing reader migration identified;
the Paused look test hiding series review remains applicable.

## Deferred acceptance

`npm test -- src/ui/automation/jobs/AutomationJobsDialog.series.test.tsx src/ui/automation/jobs/AutomationJobsDialog.test.ts`
and one frozen combined `npm run gate` stay deferred until owner authorization.
Witness queued and post-target Pause for both kinds, exact project navigation,
missing/deleted project/absent callback, ordinary safe batch Resume, unchanged
Paused series-review gate and reviewed-row movement to Saved.
No new cases/assertions/fixtures now; no tests/checks/scanners/type/lint/docs/
build/browser/server/smoke/installs/gates. Native focus/navigation, typing/closure/
fit remain unqualified. Report outcome/evidence/readers/deviations and unrun
witnesses honestly. Keep this round local; qualified main unchanged.

> **DEVIATION (source review, 2026-10-01):** The initial terminal-only series
> review premise is too broad: jobs/types.ts automationJobAllowsSeriesReviewV1
> also admits interrupted creative-series records. This slice preserves that
> existing admission and only supplies exact project navigation for safe Paused.

## Implementation outcome

The sole isolated builder adds pausedSeriesProjectReview with exact Paused kind,
present safe summary/no active target, available project and callable navigation.
Its alternative render condition retains the old requiresReview branch and
explicit project narrowing. Existing Review Project copy/order/native semantics,
touch target, focus/navigation, warning and Resume/series-review/Cancel controls
are unchanged. Adversarial and matching product actual-source reviews are CLEAR;
no mandatory reader migration. Writer ownership returned; root commits locally
with hooks bypassed. No new cases/assertions/fixtures. All executable/native/
typing/closure/fit criteria remain unrun. Isolated commit b181dc12 was imported
serially as dde73bba after UX145 13c122ab. The sole CHANGELOG conflict retains
both entries and prior history; product source has no integration conflict.
