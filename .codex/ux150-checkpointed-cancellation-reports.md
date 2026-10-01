# UX150 — Checkpointed Cancellation Reports

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux147-paused-series-project-review.md and docs/ARCHITECTURE.md.
Date: 2026-10-01. Product baseline: clean a4a8db70; isolated branch starts
833d9e5f (UX149 pre-edit records). Primary main clean b2ddd3c1.
Owner says “also dont test until end”; this round stays local.

## Evidence and goal

Current valid series/look submissions have checkpoint summaries and target item
ledgers. database.requestControl Cancel:1840 and cancellation finalization:1749
require reports for ordinary batch, creative-series and look-rollout. Both report
builders in projectBatchReport:164/214 reject every kind except project-batch-v1.
Queued/Paused Cancel returns corrupt before jobs.put; Running cancellation saves
its request but cannot terminalize its valid ledger. Data and independent
adversarial source discovery/design are GO for aligning report eligibility with
those exact existing transaction kinds. No runtime reproduction is claimed.

## Ownership and suggested design

After the isolated feedback writer returns, one data engineer owns only
src/lib/automation/project/jobs/projectBatchReport.ts in the isolated checkout.
Root owns specs/index/PLAN/CHANGELOG, commits and serial imports after the engine
writer returns. Preserve old branches and unrelated changes; one writer/checkout.

Use a private predicate for exactly project-batch-v1, CREATIVE_SERIES_JOB_KIND and
PROJECT_LOOK_ROLLOUT_JOB_KIND in canonical and unavailable cancellation builders.
Reuse existing constants from sibling ./types. Keep project-target requirements,
exact attachment/item identity/order/count, contiguous terminal prefix, pending
remainder, uncertain target and active-state rejection, export counts and summary
agreement. No coarse-counter inference or validation bypass. Generic artifact
decoder accepts the existing report shape for these project-target plans.

The new kinds retain Library versions at confirmed successful targets, so their
cancellation report must not inherit the unqualified “Outputs are not retained”
sentence. Keep ordinary-batch copy byte-for-byte. Select the neutral existing
sentence fragment “This record cannot confirm local filesystem persistence.”
for series/look through a private report-copy branch in this module's summary
functions. Apply to canonical AND unavailable reports. Do not assert Library
survival from a corrupt ledger. Preserve exported helper signatures; a private
summary renderer may select this closed copy without adding a public parameter.
The shorter line fits the existing fixed 800-character ceiling; do not raise it.

Keep canonical IDs/names, sanitization, metric grammar, planner provenance,
retention/upsert, transaction ordering/atomicity, lease/session/grant revocation,
Cancel/Stop, Undo, stored Library receipts, provider/resource boundaries, Resume
eligibility and all fixed limits. No schema/version/API, dependency, migration,
backfill/deletion or manual record rewrite. Existing stuck jobs use only existing
fenced recovery transactions after this source correction; no separate repair job.
Rollback restores old report admission only; new Cancelled records remain decoder
compatible. Falsify assumptions and record dated deviations with source evidence.

No mandatory existing reader migration identified when batch bytes/signatures
stay unchanged. No new cases/assertions/fixtures while acceptance is deferred.

## Deferred acceptance and report

`npm test -- src/lib/automation/project/jobs/database.test.ts src/lib/automation/project/jobs/coordinator.test.ts`
and one frozen combined `npm run gate` remain deferred until owner authorization.
Those existing coordinator readers import the exported summary helper; its
signature/default bytes remain fixed. No tests/checks/scanners/type/lint/docs/build/
browser/server/smoke/installs/gates now. Witness both kinds Queued/Paused/
Interrupted/Running, confirmed partial and uncertain active targets, recovered
expired lease, legacy/corrupt unavailable ledger, repeated Cancel, zero exports,
retained Library receipts, retention limits and atomic write failure. Inconsistent
ledgers remain refused. Report exact files/eligibility/payload/reader changes,
rollback implications and unknowns. Native/runtime, typing/closure/emitted fit
remain unqualified; keep qualified main unchanged.

## Source outcome (2026-10-01)

The sole data writer returned projectBatchReport.ts with a private exact-three-kind
predicate in both cancellation builders and a private kind-aware renderer/notice.
The exported one-argument summary helper retains ordinary-batch output. Series
and look canonical/unavailable reports use the neutral filesystem sentence;
ordinary-batch assembly order and bytes remain unchanged by source comparison.
The one product diff is +38/−11. No database, schema, transaction, receipt,
Resume, resource or fixed-limit change; no reader, assertion or fixture changes.
No implementation deviation or mandatory reader migration was identified.

Independent architecture, adversarial transaction and matching UX reviews are
CLEAR on the actual frozen source against f5ebafff. Exact ledger admission,
uncertainty, terminal prefix, export accounting and the 800-character ceiling
remain. The existing sibling types module now contributes its two kind constants
as values; emitted fit is unmeasured. No migration/backfill/manual job repair;
rollback restores source admission/copy, and saved reports retain the existing
decoder-compatible shape. Root owns this local commit and serial engine import.

Only source/spec and ordinary Git reads ran. Every acceptance command and native
cancel/recovery/atomic failure witness above is unrun. This is a source-reviewed
local implementation, with runtime, typing, closure and emitted fit unqualified.

## Local integration receipt

Isolated source commit 2157149b imports serially as 04446fe5 after the engine
writer returns. The owned product diff between original and import is empty.
The import resolves only CHANGELOG insertion overlap while retaining every entry.
The original isolated branch and commit remain available. Combined product tree
04446fe52865d93bf9a16bb44f75acef8b8ceb80 stays local/unqualified; primary main
remains b2ddd3c1. No gate, push or stored-data rewrite occurs.
