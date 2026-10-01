# UX129 — Jobs Resume Evidence

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux126-jobs-explicit-acknowledgements.md. Date: 2026-10-01.
Baseline: 91f053aa. Work in the clean attached agent-intake-clarity checkout,
branch codex/ux129-jobs-resume-evidence. Its previous detached 519a1b62 is an
ancestor of this baseline; no work was discarded. Context UX128 has a separate
sole writer in agent-engine-ux. Root integrates reviewed slices serially there;
qualified main remains b2ddd3c1. Owner says “also dont test until end”.

## Evidence and goal

automationJobsViewModel.canResumeAutomationJob permits an untouched paused
project-batch-v1 without batchSummary, and automationJobResumeMessage claims
safe resumption. Production decode/list retains those legacy records, and
database.requestControl('pause') can pause an unclaimed queued row without
adding a summary. Its Resume boundary rejects every project batch without a
safe batchSummary. A readable paused row therefore exposes a control that the
durable boundary always refuses. Source evidence does not establish that the
owner currently has an affected row.

Align the presented control with that existing durable rule and explain the
missing confirmed resume evidence. Do not claim that work occurred or that
every target ledger entry is absent merely because the summary is absent.
Engine discovery and independent adversarial source design are GO.

## Ownership and suggested implementation

One builder is the sole writer in this checkout. Own only:

- src/ui/automation/jobs/automationJobsViewModel.ts
- src/ui/automation/jobs/automationJobsCopy.ts
- src/ui/automation/jobs/automationJobsViewModel.test.ts: the one existing
  missing-summary Resume expectation; preserve identity/export assertions.

Preserve paused/interrupted and project-batch-v1 predicates; require
batchSummary?.resumeSafety === 'safe'. Remove the untouched legacy fallback.
Add a copy-owned missing-summary explanation for paused/interrupted project
batches before the generic attempted-work explanation. Suggested wording:
“Resume cannot be confirmed for this saved batch. Review the project to start
a new batch.” Existing safe and uncertain explanations retain their meaning.
Remove unreachable legacy safe wording rather than leave a false live branch.

No dialog interface, store/database/coordinator/schema, provider callback or
target ledger change. Current submissions initialize safe summaries, so ordinary
untouched current batches remain resumable. Retained legacy records stay readable
and unchanged. Preserve progress, artifacts, job/project identity, safe current
Resume routing, uncertain refusal, locks, consent/Stop/Cancel, document history,
provider boundaries, accounting and fixed bundle limits. No new cases, fixtures
or assertions during deferral; migrate the one necessary existing expectation.

Falsify the seam through source reads and report deviations before expanding
ownership. Root owns records after builder returns. Source rollback reverts
only this projection/copy slice, with no storage/backfill/data rollback.

## Deferred acceptance

```sh
npm test -- src/ui/automation/jobs/automationJobsViewModel.test.ts
npm run verify:quick
npm run gate
```

At authorized end, prepare meaningful witnesses for a retained valid legacy
queued row that pauses, remains readable and receives the missing-evidence
message with no Resume control; no claim of attempted work for an untouched
row. Preserve safe paused/interrupted current batches, exact remaining-target
routing and uncertain refusal. Direct legacy Resume still returns
invalid-transition and leaves the durable record unchanged. Native interactions,
typing/source/docs and combined bundle fit remain unqualified.

No tests/checks/scanners/builds/browser/server/installs/gates now. Independent
actual-source product, adversarial and reader review precedes the local coherent
commit. Hooks are bypassed under the owner's deferral. No main integration or
publication until one authorized shared gate passes on the frozen combined tree.

## Outcome

The builder changes two products and the one necessary existing expectation,
then returns writer ownership to root. The source delta adds 12 lines and
removes 12. The existing parameter shapes, status/kind guards, safe paused/
interrupted and uncertain messages remain; the missing-summary predicate/copy
are aligned with the unchanged durable boundary. Final independent GPT-6.1
Sol adversarial, product/accessibility and reader actual-source reviews are
CLEAR. No additional required reader migration or new cases/assertions/fixtures.
All executable acceptance remains deferred; source clearance does not prove
mounted controls, native behavior, typing or fit. This slice is local/unqualified.
Root serially imports source commit 74b63da4 into agent-engine-ux as f697a9d9
after UX128's fcfed31b. Only shared record conflicts require reconciliation;
completed UX128 prose and all UX129 records are retained. Main is unchanged
and nothing is published.

## Local commit receipt

Staged product/reader/changelog binary-diff SHA-256:
45792604821d8e67644bf4c61670384b0f50d059d02d6fffa9724fab2f19164a
(two products, the existing reader and CHANGELOG only). This is bookkeeping,
not qualification. Hooks are bypassed under the owner's testing deferral.
