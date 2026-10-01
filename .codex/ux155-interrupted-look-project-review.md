# UX155 — Interrupted Look Project Review

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux147-paused-series-project-review.md and docs/ARCHITECTURE.md.
Date: 2026-10-01. Isolated baseline c2cf791c; engine product baseline 575cfa15.
Primary main b2ddd3c1. Owner says “also dont test until end”; keep work local.

## Evidence and goal

Between-target lease loss reaches recoverStaleRunning and interruptExpiredJob.
The database safe boundary includes look rollout, retains settled Library receipts
and safe summary with null active ordinal, then records Interrupted. Jobs guidance
directs project review, but safe requiresReview is false and UX147's navigation
allowance admits only Paused. Resume and interrupted-look series review correctly
stay unavailable. The existing Review Project action is hidden despite its named
destination being available. This is a source-reachable recovery path, without a
runtime reproduction or affected owner record claim.

## Ownership and suggested design

One isolated builder owns only src/ui/automation/jobs/AutomationJobsDialog.tsx.
Root owns records/commits and serial imports after writer return. The engine data
writer's report/coordinator scope is separate. Preserve old branches and edits;
one writer per checkout. Architecture, adversarial and matching UX designs are GO.
Falsify assumptions and record dated deviations in this spec before relying on
them. No new authority or data repair is implied by navigation.

Add private interruptedLookProjectReview beside pausedSeriesProjectReview:
exact Interrupted status, exact PROJECT_LOOK_ROLLOUT_JOB_KIND, present summary,
resumeSafety safe, activeOrdinal null, available project and callable onOpenProject.
OR it into the existing Review Project alternatives while preserving the outer
explicit project narrowing, existing requiresReview and Paused alternatives.
Reuse the existing label, style, button and exact host callback. Do not require a
positive processed count or load item ledgers merely to navigate. Safe interruption
before the first target is also eligible. Do not admit Interrupted creative series
through this new allowance; its existing series review remains separate.

Keep recovery warnings/acknowledgement, requiresReview, Resume, series review/
continuation, Cancel/Stop, row accounting, receipts, grants/provider/resources,
Undo, imports and fixed limits. No props/copy, schema/database, stored status,
record rewrite, new loader or dependency. Source rollback restores navigation
availability only. Project disappearance between render and click retains the
existing host-navigation boundary; no execution is dispatched by this control.
No mandatory existing reader migration is identified; interrupted-look absence
of series review remains valid. No new cases/assertions/fixtures now.

## Deferred acceptance and report

`npm test -- src/ui/automation/jobs/AutomationJobsDialog.series.test.tsx src/ui/automation/jobs/AutomationJobsDialog.test.ts src/ui/automation/jobs/automationJobsViewModel.test.ts`
and one frozen combined `npm run gate` stay deferred until owner authorization.
Witness safe interrupted look before/after a confirmed target, exact project
navigation/focus with no execution/result-review dispatch, missing/deleted project,
absent callback, uncertain interruption, Paused positives, ordinary safe Resume,
interrupted creative-series review, warning acknowledgement and Cancel.
No tests, quick checks, scanners, type/lint/docs checks, builds, browser/server/
smoke, installs or gates. Native recovery/navigation/focus/speech, typing, closure
and emitted fit remain unqualified. Report source delta, readers/deviations,
independent reviews, rollback and all unrun acceptance; keep main unchanged.

## Source outcome (2026-10-01)

The sole isolated builder returns AutomationJobsDialog.tsx with the exact private
Interrupted-look predicate and one existing button-condition alternative. Every
required safe-summary/project/callback gate and outer project narrowing remains.
No ledger/count requirement, copy, prop, import, host or stored-state change.
Architecture, adversarial and matching UX actual-source reviews are CLEAR against
44ad1483. No implementation deviation or mandatory reader migration; no new test
material. Resume, series review/continuation, warnings and Cancel stay unchanged.

Only source/spec and ordinary Git reads ran. All recovery, exact navigation/focus,
missing project/callback, speech, typing, closure and emitted-fit acceptance is
deferred and unqualified. Root owns local commit/serial import after writer return;
source rollback changes navigation only. Primary main remains b2ddd3c1.

## Serial integration receipt (2026-10-01)

Isolated pre-edit 44ad1483 imports as 19a514bd; source 34a31974 imports as
47a1d79d. The original/import product comparison is empty. Pre-edit PLAN/index
and source CHANGELOG insertion conflicts retain the complete UX153/UX155/UX157
records; no product conflict. Combined product freeze is 26e3a18c against
575cfa15. All source reviews remain CLEAR; all recovery/navigation/native/typing/
fit acceptance is unrun. Primary main stays b2ddd3c1; no gate or publication.
