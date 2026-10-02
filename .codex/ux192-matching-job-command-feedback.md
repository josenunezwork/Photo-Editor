# UX192 — Matching Job Command Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; current
AutomationPanel run-project-batch branch, projectAutomationModel submission identity,
AutomationJobCoordinatorProvider and project/jobs/database submit/cancel contracts.
Date: 2026-10-01. Root engine baseline 9de9f76d; qualified main b2ddd3c1 remains
unchanged. All acceptance and new test material remain owner-deferred.

## Evidence and goal

The native Run Agent Command button accepts run-project-batch with an explicit
idempotencyKey (commands:427; AutomationPanel:1613). The same canonical project,
recipe, targets, variables and key derive the same submission identity
(projectAutomationModel:700). database.submit:736 returns an existing matching
canonical plan without a status restriction. Queued cancellation updates jobs/items
without changing the Library project (database:1789), so a retained cancelled job
is a concrete terminal match. Provider:234 returns deduped and actual durableStatus.
Panel:1616–1618 nonetheless says Already queued in both result and toast.

Goal: duplicate acknowledgment truthfully identifies the saved matching job and
points to Jobs for its current status/results. Native terminal timing is unobserved;
source reachability does not qualify runtime, typing or emitted fit.

## Ownership and suggested contract

One GPT-6.1 Sol writer owns only src/ui/panels/AutomationPanel.tsx, restricted to
this command branch, and new sibling src/ui/panels/automationPanelCopy.ts in the
isolated agent-intake-clarity checkout. Root creates a branch from the explicit
final indexed receipt SHA before handoff; that branch inherits all prior engine
slices. Writer must not revert others and explicitly returns both files before root
touches that checkout. Root owns records and serial import; engine root separately
owns UX191 Adapter and UX193 Activity. No overlapping writer ownership.

1. New narrow sibling copy module exports one job-ID result template and one toast
   constant. Sibling ./ import, no broader Jobs runtime/copy graph import.
2. Only deduped result becomes: “Matching saved project automation job {jobId} found.
   Open Jobs for its current status and results.” Only deduped toast becomes:
   “Matching saved project automation job found. Open Jobs for its current status
   and results.” Complete sentences end in periods. Preserve both created strings
   byte-for-byte and toast kind success.
3. Preserve recipe/project picker consumer (:863–866), which omits explicit invocation
   identity and receives a fresh identity. Preserve query-only permission options,
   hydration/validation, canonical plan/key, actual receipt/job ID, pump/claim status,
   result textarea/read-only label, ref mirror and MCP attribution/envelope/outcome.
   MCP completed describes command handling; no job-completion assertion is added.
4. Do not project immutable receipt.durableStatus as live status. No polling,
   status mapping, new control/state/ref/effect/subscription/transport or restart.
   Preserve provider/consent/Stop/Undo/resources/accounting/fixed budgets. No data,
   schema, authority, command ID/manifest/parity change, repair or backfill.
5. Final indexed architecture/adversarial/readers/matching UX GOs precede source;
   actual independent three-role source review follows explicit writer return.
   Falsified premise or mandatory migration stops implementation; root records
   dated DEVIATION and renewed review before corrective reliance. Names/shape may
   vary only with recorded evidence, not broader scope.
6. No tests/readers/scripts/config/package changes, cases/assertions/fixtures or
   tests/checks/scanners/diff-check/type/lint/docs/build/browser/server/install/gates.
   Keep this resumed round local; main waits for owner-authorized shared end gate.

Cost: two copy definitions, one sibling import, two deduped branch substitutions;
no new status lookup or native work. Emitted cost unmeasured. Preliminary independent
architecture/adversarial/readers/matching UX GO establishes this minimum. Root
selects matching UX wording and architecture/UX sibling seam; adversarial incremental
seam review follows before final indexing approval. No mandatory reader migration
identified: existing readers require result presence/attribution; manual
automation-recipes:271 quotes the separate untouched recipe-picker toast.
Rollback removes the new module/import and restores two alternatives.

## Deferred acceptance and report

Unwritten/unrun: native repeated exact key/plan after cancellation and other retained
terminal/nonterminal matches; created/conflict/error/permission behavior, recipe
picker, job ID/result-ref/MCP propagation, current Jobs state, toast/focus/speech,
long-ID wrapping, typing and emitted fit. Once owner authorizes the frozen end gate:
typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check plus AGENTS requirements.

Report exact diff, indexed/actual receipts, copy/created parity, readers/migration,
cost/deviations, explicit writer return/local commit/serial import and every unrun
witness. Source clearance is not executable qualification or publication.

## Pre-source indexed receipts (2026-10-01)

Independent architecture, adversarial/readers and matching UX return final indexed
GO at 01bc24b1f2c2dd3746d1b4d5b1302adde51c88fa; no correction or mandatory
migration. Adversarial incremental review also accepts the new sibling seam and
selected exact UX wording. Root records these before creating the isolated branch
from this receipt commit. Root's previously reviewed UX191/193 source is inherited;
the sole GPT-6.1 Sol writer receives only Panel command branch and new sibling copy
until explicit return. Actual independent review precedes source commit/import.
Every native/executable witness remains deferred.

## Actual source receipt (2026-10-01)

Sole GPT-6.1 Sol writer explicitly returns ownership at isolated d53d1ee7, with
Panel +7/−3 and new sibling copy +6/−0, total +13/−3. Root reads full tracked diff
and complete new module. Independent actual architecture/adversarial/readers/matching
UX return CLEAR: exact indexed duplicate text, byte-equivalent created messages,
unchanged recipe branch, query-only permissions, actual receipt/job ID, synchronous
result-ref mirror and MCP attribution/envelope/outcome. No correction, implementation
deviation or mandatory migration. No state/ref/effect/status lookup/native work/
authority/schema/resource/accounting/budget change. Emitted cost unmeasured.
Root owns both checkouts after explicit return and records before source-only isolated
commit and serial engine import. Every native/runtime/typing/fit/end witness remains
unwritten/unrun; source clearance does not authorize main landing or publication.

Source-only isolated 1bb3b8cc80a5b45e60046cffa35b869ac883713c serially imports
as clean engine 50672e51640eb26460744ccad14935dc23883fab. Exact Panel/new-copy
comparison is empty, no conflict. Combined source freeze with UX191/193 changes
four products +26/−5 against baseline 9de9f76d. Independent combined architecture
follows at that exact SHA; every executable/native/end witness remains deferred.

Independent final combined architecture returns SOURCE CLEAR at frozen
50672e51640eb26460744ccad14935dc23883fab, including all four products, empty
import comparison, native Stop/refusal precedence and import-free copy leaf.
No product correction or mandatory migration. This is source inspection only;
native/runtime/type/build/emitted-fit/end gate qualification remains deferred.
