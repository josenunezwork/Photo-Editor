# UX134 — Jobs Active Target Status

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux129-jobs-resume-evidence.md. Date: 2026-10-01.
Baseline: clean 062c046b in agent-engine-ux. Implementation follows UX131 in
that checkout, one builder at a time. Root integrates the independent Activity/
Ask slices serially afterward. Main remains b2ddd3c1. All testing is deferred
until the owner authorizes the end. The visible status guard is implemented;
independent adversarial, product/accessibility and reader actual-source reviews
are CLEAR. Implementation baseline: 0e409125; UX131 precedes its local commit.

## Evidence and bounded goal

database.beginItem commits a running item and batchSummary.activeOrdinal.
An execution error attempts markItemUncertain. If that settlement fails while
the lease remains current, with no cancellation request, the outer coordinator
catch can successfully transition the job to failed. That job-only transition
retains the summary/ordinal while closing steps/attempts and removing the lease.
Decoder/list accepts this record and a current refresh admits it. JobRow renders
Failed from job.status but independently renders “Working on target N” from
ordinal presence. Ordinary uncertainty/expired-lease paths clear the ordinal;
this finding is specifically failed uncertainty settlement followed by a
successful terminal write, not proof of an affected owner record.

Source references: jobs database.beginItem/transition, coordinator.runNext inner
and outer catches, IndexedDB transaction rejection, job decoder/list/store refresh
and AutomationJobsDialog.JobRow progress. Independent data discovery and
adversarial source design are GO. automationJobLiveStatus already requires a
running status before narrating the active ordinal.

## Ownership and suggested correction

One builder owns only src/ui/automation/jobs/AutomationJobsDialog.tsx.
Add job.status === 'running' to the existing visible active-target condition,
retaining its null/undefined guards. Falsify the exact projection against current
running and terminal paths; record deviations here before broadening scope.

Retain ordinal/item metadata as forensic evidence. Preserve progress/exports/
outcomes, running-target feedback, safe Resume and Cancel, locks, consent/Stop,
resource accounting and fixed limits. No copy/API/view-model/database/decoder/
ledger/coordinator/schema change, backfill, pixel/project rollback or artifact
rewrite. The existing closure already reads job.status; no new feature satellite.
Source rollback removes the UI guard only. No mandatory reader migration is
identified; the existing Running browser expectation remains valid. No new
cases, fixtures or assertions now. Root owns records/commits after the builder
returns and bypasses hooks under owner deferral.

## Deferred acceptance

```sh
npm test -- src/ui/automation/jobs/AutomationJobsDialog.test.ts
npm run verify:quick
npm run gate
```

At authorized end, witness failed uncertainty settlement followed by a successful
Failed transition. Require the row to remain readable, with partial progress and
artifacts but no current-work target claim. Preserve Running with an ordinal and
non-running retained-ordinal cases. This matches the rendered snapshot; it does
not certify continuous runner freshness or repair retained durable metadata.

All fault reproduction, browser/native, typing/source/docs and emitted fit
acceptance remains unwritten/unrun. No tests/checks/scanners/build/browser/server/
installs/gates until authorized end. This slice stays local/unqualified; main
and publication remain unchanged until one shared gate qualifies the frozen tree.

## Implementation outcome

The sole product delta adds job.status === 'running' before the existing ordinal
presence checks. The same builder implements UX131 first, then this condition,
and returns ownership to root. No design deviation, copy/API/dependency/reader
migration or new cases/fixtures/assertions. Independent GPT-6.1 Sol adversarial,
product/accessibility and reader actual-source reviews are CLEAR. The adversarial
actual review completes after one same-profile model-capacity retry.

Running target feedback remains; non-running snapshots with retained ordinals
omit the current-work claim. Narration, counts, elapsed information, controls
and durable metadata are unchanged. Fault reproduction, mounted/native behavior,
typing/source/docs and emitted fit remain unwritten/unrun. No executable checks
ran. This slice stays local/unqualified; main and publication are unchanged.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
642ac3c7e6a021583651fde79118588b7421cd68f99a08468a8c2db9347e056b
(Jobs Dialog and CHANGELOG only). This is bookkeeping, not qualification.
Commit hooks are bypassed under the owner's testing deferral.
