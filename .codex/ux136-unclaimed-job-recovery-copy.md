# UX136 — Unclaimed Job Recovery Copy

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux129-jobs-resume-evidence.md / ux134-jobs-active-target-status.md.
Date: 2026-10-01. Source baseline: clean 290369477 in agent-engine-ux.
Root prepares an isolated branch in the attached agent-intake-clarity checkout
after committing these records. One writer per checkout; serial integration.
Primary main remains b2ddd3c1. Owner defers all testing until the end.

## Source evidence and goal

Creative Series submission awaits durable creation before registering execution.
If the owner disposes or accepted artifacts retire during that await, the returned
Created job is revoked before registration. interruptUnclaimedCreativeSeries
admits only the exact queued plan with no lease, zero attempts and an all-pending
ledger without journals or Library receipts. It saves Interrupted, then the real
render host refreshes Jobs. Generic automationJobResumeMessage says “Work was
attempted” for this admitted record although its interruption proves no claim.

References: creativeSeriesJobPort.createCreativeSeriesSubmissionCoreV1,
database.interruptUnclaimedCreativeSeries, creativeSeriesRenderHost interruption
adapter, automationJobsViewModel.automationJobResumeMessage and JobRow.
Independent data discovery, adversarial and product source designs are GO. This is a
reachable branch, not an observed affected owner record; interruption can fail
if a worker already claimed it or storage cannot commit.

## Ownership and suggested design

One builder owns automationJobsCopy.ts and automationJobsViewModel.ts under
src/ui/automation/jobs. Add a copy-owned generic sentence:
“Review the project before running again; this job cannot auto-resume.”
Return it from the existing final fallback only. Falsify the proposed seam
against current source; record deviations here before expanding scope.

Keep paused/interrupted guards, safe Resume, missing-summary and dispatched
uncertainty explanations. No new status inference, control, authority, schema,
storage/coordinator/ledger change, backfill or data/pixel/artifact rollback.
Preserve consent/Stop/provider, Undo, resource accounting and fixed limits.
No mandatory reader migration identified; no new cases/fixtures/assertions now.
Root owns records and hook-bypassed commits after the writer returns ownership.
Source rollback restores the former fallback only.

## Deferred acceptance

```sh
npm test -- src/ui/automation/jobs/automationJobsViewModel.test.ts
npm run verify:quick
npm run gate
```

At authorized end, hold durable creation, dispose or retire the owner, settle
Created, admit exact unclaimed interruption and refresh Jobs. Require neutral
recovery guidance, readable retained metadata and unchanged safe/missing-summary/
uncertain branches. Preserve failed-interruption behavior and execution grant
revocation. Runtime, native speech/focus, typing/source/docs and emitted fit
remain unwritten/unrun. All tests/checks/scanners/type/lint/docs/build/browser/
server/smoke/installs/gates stay deferred. Local/unqualified; main stays unchanged
until one authorized shared gate qualifies the combined frozen tree.

## Implementation outcome

The sole builder adds AUTOMATION_JOBS_RESUME_REVIEW_PROJECT_COPY and imports it
for the existing final recovery fallback. Preceding safe/missing-summary/uncertain
branches are unchanged. The builder implements disjoint UX139 serially, then
returns ownership. No design deviation, required reader migration, new cases,
fixtures/assertions, public API or dependency change. Independent GPT-6.1 Sol
adversarial and product actual-source reviews are CLEAR, including current-reader
compatibility. Held interruption/rendering, native, typing/source/docs and fit
remain unwritten/unrun. Root commits this slice locally with hooks bypassed,
then imports d9924e40 as b186cde4 after engine UX135/UX138/UX137. Only CHANGELOG
requires reconciliation; all entries remain. No executable checks or publication;
qualified main is unchanged.
