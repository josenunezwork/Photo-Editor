# UX153 — Completed Series and Look Report Notice

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux150-checkpointed-cancellation-reports.md and docs/ARCHITECTURE.md.
Date: 2026-10-01. Clean engine baseline 575cfa15; primary main b2ddd3c1.
Owner says “also dont test until end”; keep this resumed round local.

## Evidence and goal

Normal checkpointed series/look targets require an editable Library install-head
commit (agentProjectLookRolloutController:201), then finishItem stores its receipt
(coordinator:936). Their completed report at coordinator:1168 calls the ordinary
projectBatchReportSummary, which says outputs are not retained. Jobs artifact
display and Copy/Download Report Summary preserve the sentence. This is a
source-reachable normal success path; no affected owner record, runtime witness
or present historical Library version is established.

Use the neutral UX150 output notice for newly generated completed series/look
reports while preserving ordinary batch bytes. The report-only coordinator:607
branch also admits the existing three checkpointed kinds, but a user-facing
crashed-series/look requeue route is unproven; qualify that acceptance. The sole
partial-summary caller is guarded legacy ordinary batch: no new-kind partial
defect is supported. Do not widen the slice to partial or stored-report repair.

## Ownership and suggested design

One data engineer owns only these engine-checkout products:
src/lib/automation/project/jobs/projectBatchReport.ts and coordinator.ts.
Root owns records/local commits and serial imports after writer return. Other
lanes remain read-only or use the separate attached checkout after assignment.
One writer/checkout; preserve prior branches/edits. Independent architecture,
adversarial and matching UX designs must be GO before writing. Falsify assumptions
and record dated deviations with source evidence in this spec before relying on
them. Do not silently widen the scope to simplify the implementation.

1. Extract a private completed-summary renderer over the existing input and
   captured job kind. Reuse the private exact series/look notice selector from
   UX150, with a general name suitable for completed and cancellation reports.
   Cancellation output and admission remain unchanged.
2. Keep exported projectBatchReportSummary(input) one argument and ordinary
   output byte-for-byte, including line order, counts, reasons, names, timestamps,
   sanitization and planner redaction. Add one narrow sibling export for the
   coordinator over that private renderer, for example
   checkpointedProjectReportSummary(input, kind). Its input may derive from
   Parameters<typeof projectBatchReportSummary>[0]. No new coordinator or barrel
   re-export. This private caller path avoids extending the old signature.
   Use AutomationJobRecord['plan']['kind'] for kind: the normal loop retains
   the full declared union. Select neutral copy only for the exact two constants;
   avoid unrelated narrowing/casts or caller changes.
3. Switch only checkpointed completion calls :607/:1168, passing the captured
   claimed.job.plan.kind/job.plan.kind respectively. Preserve every input,
   surrounding ledger check, report-phase ordering, existing-report reuse and
   transaction/terminal settlement. Legacy completion :1495 and partial :1583
   keep their current helpers and ordinary output.
4. Exact series/look copy is “This record cannot confirm local filesystem
   persistence.” It claims neither surviving Library versions nor discarded
   outputs. Zero exports/all-skipped summaries remain factual. Preserve exact
   ledger/receipt accounting; Library commits are never counted as exports.

Keep IDs/names/metrics, project naming/deleted fallback, artifact shape/retention,
the fixed 800-character ceiling, grants/lease/fences, Stop/Cancel, Undo, provider
and pixel-resource boundaries and bundle limits. No schema, database, backfill,
stored-report rewrite, new transport/authority/loader/dependency or project edit.
Already stored/reused reports remain unchanged. Rollback changes generation only;
saved neutral summaries remain decoder-compatible. No mandatory existing reader
migration identified at design; validate this against actual consumers. No new
cases/assertions/fixtures while testing is deferred.

> **DEVIATION (design review, 2026-10-01):** Current series skip paths interrupt
> immediately (coordinator:881/:929), so an all-skipped normal series completion
> is not established. The neutral renderer remains truthful for such metadata,
> but normal all-skipped acceptance belongs to look rollout; series report-only
> admission is witnessed only where its recovery entry is available. Do not claim
> that unproven user entry or alter skip/interrupt behavior to exercise the copy.

Architecture, adversarial transaction and matching UX designs are GO for this
bounded two-product implementation. All source discovery remains separate from
runtime acceptance; no mandatory reader migration is identified at design.

## Deferred acceptance and report

`npm test -- src/lib/automation/project/jobs/coordinator.test.ts src/lib/automation/project/jobs/database.test.ts`
and one frozen combined `npm run gate` remain deferred until owner authorization.
Witness successful series and look completion with confirmed Library receipts,
zero exports, supported all-skipped look targets, ordinary helper byte compatibility, cancelled
report preservation, report-only metadata generation/reuse and display/copy/
download notices. Qualify the unproven series/look report-only user entry.
All tests, quick checks, scanners, type/lint/docs checks, builds, browser/server/
smoke, installs and gates remain unrun. Report source deltas/exports/callers,
reader needs/deviations, independent reviews, rollback and remaining boundaries.
Native/runtime, typing, closure and emitted fit stay unqualified; keep main fixed.

## Source outcome (2026-10-01)

The sole data writer returns projectBatchReport.ts/coordinator.ts, +58/−37
(call-input reindent contributes). A private completed renderer and general
private notice preserve the original one-argument ordinary summary. The new
checkpointedProjectReportSummary sibling export derives the original input and
accepts the existing full plan-kind type. Only the two checkpointed completions
use it with their captured claimed/job kind; no coordinator/barrel re-export.
Legacy completion/partial, cancelled notices, ledger/receipt checks, report phases,
metrics and stored-report reuse remain unchanged by source diff.

Architecture, adversarial and matching UX actual-source reviews are CLEAR against
c2cf791c. No implementation deviation or mandatory reader migration; no new
test material. Ordinary assembly/bytes/sanitization/redaction/800 ceiling are
preserved in source. Existing historical reports keep their prior text. Source
rollback restores generation only; saved summaries keep their existing shape.
Only source/spec and ordinary Git reads ran. All runtime/native receipt, reuse,
display/copy/download, typing, closure, emitted fit and combined acceptance remain
deferred. Root owns records/local commit; primary main remains b2ddd3c1.

## Local checkpoint receipt (2026-10-01)

Pre-edit records 8dfd2110/c2cf791c precede local source 41a3606f. The combined
product freeze is 26e3a18c against 575cfa15; this two-product slice remains +58/−37
with all recorded source reviews CLEAR. PLAN's local checkpoint supersedes the
initial no-source assignment. No executable gate, main landing or publication;
all listed acceptance remains unrun and stored summaries remain unchanged.
