# UX141 — Checkpointed Target Progress

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux134-jobs-active-target-status.md and ux136-unclaimed-job-recovery-copy.md.
Date: 2026-10-01. Source baseline: clean 4c4b664c98bd4c0fe8b7a3d42c6337e9eb40266a
in agent-engine-ux. Primary main remains b2ddd3c1. Owner says “also dont test
until end”. Source evidence establishes reachable paths, not runtime qualification.
Root owns records, commits and serial integration; one writer per checkout.


## Source evidence and goal

automationJobsViewModel.automationJobBatchProgress at 355 rejects series and look
rollouts solely by kind. database.ts at 550/759 initializes checkpointed item
ledgers and summaries for project-batch-v1, CREATIVE_SERIES_JOB_KIND and
PROJECT_LOOK_ROLLOUT_JOB_KIND. Settlement at 1692 atomically updates the summary;
coordinator at 934 requires confirmed Library receipts for look/series success
and passes zero exports. Uncertain targets do not increment completed.

JobRow, Current Run and live status already consume the helper; the rejected
summary leaves coarse phase progress and omits confirmed target milestones.
Data, adversarial and product source designs are GO.

## Ownership and suggested design

The same sole engine worker implements after UX140, owning only
src/ui/automation/jobs/automationJobsViewModel.ts.
Import both existing kind constants through the existing jobs barrel. Admit a
present summary for exactly the three database checkpointed kinds; absent summary
and unrelated kinds retain null. Update the mechanism comment, preserve counters
and interfaces. Library commits never become browser downloads.

Keep Running-only active-target guards, initial narration silence, first settled
target/time/decile/status precedence and ordinary-batch-only Resume. Existing
observed-throughput estimates remain the helper consumers' unchanged projection.
No schema/backfill/stored-record rewrite, copy, controls, subscriptions, API,
dependency, accounting, provider or limit change. Preserve data/Undo, Stop and
consent. No required existing reader migration identified. Rollback is source
projection only. Falsify this design and record any justified deviation.

## Deferred acceptance

`npm test -- src/ui/automation/jobs/automationJobsViewModel.test.ts src/ui/automation/jobs/AutomationCurrentRun.test.ts src/ui/automation/jobs/AutomationJobsDialog.test.ts`
is deferred. Witness partial/completed summaries for all three kinds, absent and
other-kind fallback, processed/skipped/uncertain truth and zero Library exports.
Confirm Jobs/Current Run progress, Running-only ordinals, narration milestones/
throttling and batch-only Resume. Native presentation, timing, typing and fit unrun.
At the owner-authorized end, freeze the combined tree and run one shared gate:
`npm run gate`, covering typecheck, build, Vitest, both Playwright suites,
automation:check, automation:artifacts:check and docs:check. Relevant focused
commands below are also deferred; their inclusion does not authorize execution.
All tests/checks/scanners/type/lint/docs/build/browser/server/smoke/installs/gates
remain unrun. No new cases, assertions or fixtures now. Record source outcomes,
changed files, reader migrations, deviations and unrun witnesses honestly.
Local/unqualified; keep main unchanged until the authorized shared gate passes.

## Implementation outcome

The sole engine worker widens only automationJobBatchProgress's present-summary
admission to the exact three existing database checkpointed kinds and updates its
mechanism comment. Existing barrel constants introduce no new source import edge.
Stored counters/Library-zero-exports, interfaces, absent/other-kind fallback,
Running-only ordinal, narration and ordinary-batch Resume remain unchanged.
Writer ownership returned. Independent adversarial and matching product actual-
source reviews are CLEAR; baseline/current reader inspection finds no required
migration. No design deviation, new cases/assertions/fixtures, API/schema/
dependency change. Root commits locally after UX140 with hooks bypassed.
Mounted progress, settlement/narration, native/typing/fit and all executable
checks remain unrun; main unchanged.
