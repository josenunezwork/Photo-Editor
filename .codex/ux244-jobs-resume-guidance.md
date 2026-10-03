# UX244 — Jobs Resume Guidance

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, Jobs view model/copy,
UX129/UX165/UX170. Date 2026-10-02. Baseline 94cae021; prior products e35d93bf9.
Root owns records/Git; one engine writer may own UX244 and UX245 after indexed GOs.
No initial grant. Astra/Sol only, Fast configured; testing/new test material deferred.

## Evidence and suggested design

1. Jobs submit initializes a safe checkpointed batch with zero attempts/completions.
   Queued Pause can persist paused without a claim. The eligible resume-message branch
   nevertheless says a target completed. Astra discovery and independent Sol architecture
   confirm this source counterexample; no native record or executed witness is claimed.
2. Own only src/ui/automation/jobs/automationJobsCopy.ts and automationJobsViewModel.ts.
   Add AUTOMATION_JOBS_RESUME_REMAINING_TARGETS_COPY = 'Resume continues only the
   remaining targets.' as one complete string constant. Import on the existing edge.
3. Remove the redundant interrupted-success branch and return that constant from the
   existing canResumeAutomationJob(job) success branch. Retain the exhausted predicate
   first, status guard, eligibility, missing evidence, uncertainty and review branches.
   No record/progress inference, dialog/database/control/signature change.
4. One added constant/import binding/read; manual message outer reads 5→6. Unsafe
   interrupted cases call the same pure predicate once rather than twice. No new
   closure/ref/effect/state/controller/resource owner; formal/emitted cost unknown.
5. Two boundary-fragment expectations in automationJobsViewModel.test.ts need deferred
   migration to the copy constant. Three browser readers already match the retained
   sentence. Preserve fixtures/behavior; no test edits now. No initial manual migration.
6. Preserve Pause/Resume/Stop, leases, consent, attempts, execution/resource caps,
   target ledger and provider boundaries. No data/schema/backfill. Rollback is text only.
7. Indexed architecture/adversarial-readers/matching UX GOs precede grant. Explicit
   whole-checkout return and frozen actual three-role SOURCE CLEAR precede source
   commit. Root serially integrates isolated UX246, then combined architecture and
   final records. False premises get dated DEVIATION here and renewed GOs first.
   Hooks disabled for all Git mutations; main b2ddd3c1 unchanged, no publication.

## Deferred acceptance

At the authorized end: queued→paused before first claim, interrupted safe zero work,
completed-boundary resume, report-only/missing/uncertain/exhausted cases and native
speech/fit; existing reader migrations and shared frozen npm run gate per AGENTS
(typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check). No tests/checks/scanners/type/lint/docs/
whitespace/build/browser/server/install/gate/new material now, including diff --check.
Report source/cost/readers/ownership/receipts/commits and every unrun limit. Earlier
UX242/UX241/UX226/UX236/UX229/UX213 reader work remains unmade. Loop ACTIVE.

## Source checkpoint — 2026-10-02

Indexed architecture/adversarial/UX GOs preceded sole Sol writer grant. Writer returned
the entire engine checkout; recent_fallback_design, small_batch_actual_review and
export_workflow_design independently SOURCE CLEAR the frozen products. Root commits
UX244/245 as654aaaf6. UX244 is two products +5/-4; UX245 one product +1/-0. No deviation.
Two Jobs reader migrations remain unmade; no tests/checks/new material. Combined review
and final records follow the larger parallel round; no runtime/landing claim.
