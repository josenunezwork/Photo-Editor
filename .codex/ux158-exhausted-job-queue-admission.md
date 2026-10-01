# UX158 — Exhausted Job Queue Admission

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
docs/agents/automation-contracts.md and ux145-checkpoint-write-admission.md.
Date: 2026-10-01. Engine baseline f1245964; primary main b2ddd3c1 stays fixed.
Owner says “also dont test until end”; this resumed round remains local.

## Evidence and goal

AutomationJobCoordinator.runNext chooses the oldest due supported queued job
(coordinator.ts:349–370) without the attempt cap. AutomationJobsDatabase.claim
refuses an at-cap record without changing it (database.ts:1057). The provider
breaks its pump on a result other than ran
(AutomationJobCoordinatorProvider.tsx:568–571). requestControl can resume a safe
paused/interrupted record into queued without a cap check (database.ts:1850).
An exhausted oldest A can therefore prevent eligible B from being considered
on subsequent polls. The production cap is 100 claims (types.ts:531); no affected
owner record or runtime reproduction is established.

Exclude exhausted candidates before oldest-first selection. Keep the exhausted
row intact and the database claim authoritative. Its own Resume offer/guidance
is a separate limitation, outside this scheduling slice.

## Ownership and suggested design

One data-engineer owns only
src/lib/automation/project/jobs/coordinator.ts in the attached engine checkout.
Root owns specifications/index/PLAN, outcomes and local commits after explicit
writer return. UX159 has its own writer in the separate attached intake checkout;
root integrates serially. Other lanes are read-only. No overlapping writer.

Suggested design: add one attempts.length < database.policy.maxAttemptsPerJob
filter to the combined candidate array, immediately before its existing sort.
Preserve queuedProjectJobs and grantedRollouts construction and unsupportedAdaptive
calculation. In particular, filtering the ordinary source list would change its
unsupported-adaptive blocked fallback. Both ordinary and granted Look/Series
candidates must pass the cap filter; below-cap createdAt/id ordering stays exact.

Preserve kind, due-time, adaptive, runtime, live-tab grant, lease/execution-lock,
recovery, report-only and transactional claim guards. Do not loop past genuine
claim contention or retry a failed claim. No status/event/attempt/receipt/item
rewrite, attempt refund, limit increase, deletion, new authority/transport,
schema/backfill, module/dependency/loader or pixel/history change. Stop and Undo,
provider/resource accounting and fixed bundle limits remain binding.

Falsify source assumptions before edits; record dated deviations here before
using them. Independent architecture/adversarial/UX designs must be GO. Inspect
existing consumers/readers; report mandatory migration before changing one.
No new cases/assertions/fixtures during testing deferral.

Rollback removes the eligibility filter only. Persisted records retain their
existing shape and facts; no data rollback is necessary.

Architecture, adversarial and matching UX design reviews are GO for this exact
combined-array placement. No deviation or mandatory reader migration identified.

## Deferred acceptance and report

At authorized end: `npm test -- src/lib/automation/project/jobs/coordinator.test.ts src/lib/automation/project/jobs/database.test.ts`,
`npm run verify:quick`, and one shared frozen combined `npm run gate` plus the
repository boot acceptance. Witness exhausted A + eligible B for ordinary and
live-granted rollout kinds, below-cap tie order, all-exhausted/custom policy,
unsupported adaptive fallback, future schedules, no live grant, runtime absence,
genuine claim contention, no mutation to A and exact attempt/receipt accounting.

All tests/quick checks/scanners/type/lint/docs/whitespace checks/builds/browser/
server/smoke/installs/gates remain unrun. Source review is separate from executable,
native, typing/closure and emitted-fit acceptance. Report delta, reader need,
deviations, independent reviews and remaining limitations; keep main unchanged.

## Source outcome (2026-10-01)

Sole data writer returns coordinator.ts, +1/−0 against pre-edit 8a74d715.
The combined-array cap filter immediately precedes the existing sort. Source
lists, unsupported-adaptive fallback, grant evaluation, runtime/claim branches,
ordering and durable accounting are unchanged. Architecture, adversarial and
matching UX/engine actual-source reviews are CLEAR. No deviation or mandatory
reader migration; no new test material. Exhausted Resume guidance and snapshot
claim races retain their separate limitations. All executable/native/typing/
closure/emitted-fit and shared acceptance remain deferred; root commits locally.

Local source commit 27d0ae03 follows indexed pre-edit 8a74d715. The combined
product tree is frozen at 9614f55cb against heartbeat baseline f1245964; root
records alone follow. This is source bookkeeping, not landing qualification.
