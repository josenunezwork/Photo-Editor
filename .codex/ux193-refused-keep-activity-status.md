# UX193 — Refused Keep Activity Status

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; current
activityProjection/activityCopy, creativePartnerCanvasHost settled Keep,
assignmentCoordinator publication-settled, creativePartnerNativeKeep and exact
command/context validation contracts. Date: 2026-10-01. Engine baseline 9de9f76d;
qualified main b2ddd3c1 remains unchanged. All acceptance/new material owner-deferred.

## Evidence and goal

Mounted Ask Keep uses checked included Context through ContextHost:171 and
creativeContinuityDb:524–549. Native validation failure before action returns
revocation-uncertain; agentExactStoreCommand:316 observes no native publication and
returns commit-failed. NativeKeep:123 successful unpublished rollback produces
refused/publication-refused. CanvasHost:621 sends the actual outcome to coordinator;
coordinator:1289 clears publicationReview, retains draft and sets idle unless Stop.
Activity already groups refused publication under Needs Attention but
activityProjection:44 falls through to Draft in progress; not saved. Host:523 uses
that projection directly. The same reviewFrameId cannot automatically reprepare
native authority (:520). These are source facts, not observed database failure timing.

Goal: settled refused Keep uses existing neutral “Could not complete” headline,
preserving committed, uncertain, busy and stopped precedence. No claim about no edit,
rollback or retry. DB failure after proven native action preserves that action;
ambiguous publication, failed rollback or missing checkpoint/resource proof remains
uncertain. No native outcome interpretation is changed.

## Ownership and suggested contract

Root solely owns src/ui/automation/agentRun/creative/partner/activity/activityProjection.ts
in engine, one projectAssignmentActivity status operand. Root also owns records;
UX191 has its distinct Adapter file, UX192 receives separate isolated writer.
Preserve every prior slice. Final indexed architecture/adversarial/readers/matching
UX GOs precede source; actual independent three-role review precedes local commit.

1. Add exactly `view.publication === 'refused' ? COPY.failed` after the existing
   uncertain → busy → committed → stopped prefix and before pending-decision/draft
   fallbacks. Existing COPY.failed is sufficient; no copy/render/host/runtime edit.
2. Preserve uncertainty/recovery, pending settlement, proven Keep and stopped priority,
   partial flags, grouping/detail/review identity/focus, retained draft/snapshots,
   explicit controls and fresh native authority. No automatic Keep retry.
3. No new import/allocation/state/ref/effect/control/API/schema/storage/resource or
   authority; preserve document/History/Undo, provider consent, Stop/accounting and
   fixed limits. Rollback is this single operand; no data repair/backfill.
4. Falsified premise or mandatory migration stops implementation; root records dated
   DEVIATION and renewed review before corrective reliance. Suggested scope may vary
   only with recorded evidence. Preliminary independent architecture/adversarial/
   readers/matching UX GO establishes this exact minimum; no migration identified.
5. No tests/readers/scripts/config/package edits/cases/assertions/fixtures or tests,
   checks/scanners/diff-check/type/lint/docs/build/browser/server/install/gates.
   Local only; qualified main waits for owner-authorized shared end gate.

Cost: one equality branch using existing copy; no native work/import/allocation.
Emitted cost unmeasured. Existing committed/partial/uncertain readers remain valid;
no refused-headline source pin found. Native context/Keep transaction boundaries stay
unchanged, including possible publication uncertainty.

## Deferred acceptance and report

Unwritten/unrun: included-Context storage refusal before action; other admitted
native refusals, Stop during Keep, committed late Stop, uncertain/failed rollback/
checkpoint/resource outcomes, ordinary decision/draft/partial Activity, exact Open
Review focus/speech, typing/emitted fit. Owner-authorized frozen combined end gate:
typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check plus AGENTS requirements.

Report exact diff, indexed/actual receipts, refusal/uncertainty/Stop ordering,
readers/migration, cost/deviations/local commit and every unrun witness. Source
clearance is not native/runtime/typing/fit/landing qualification or publication.

## Pre-source indexed receipts (2026-10-01)

Independent architecture, adversarial/readers and matching UX return final indexed
GO at 01bc24b1f2c2dd3746d1b4d5b1302adde51c88fa. No correction or mandatory
migration. All three confirm exact uncertain/busy/committed/stopped precedence,
neutral failure copy and no automatic recreation of consumed Keep review authority.
Root now implements only the one projection operand; actual independent review
precedes local source commit. Native/runtime/typing/fit/end gate remain deferred.

## Actual source receipt (2026-10-01)

Root's complete projection delta is +1/−0. Independent actual architecture,
adversarial/readers and matching UX return CLEAR against c5835fd0: exact existing
COPY.failed branch after uncertain/busy/committed/stopped, every other field and
fallback unchanged. No correction, implementation deviation or mandatory migration.
No copy/import/state/allocation/API/native authority/resource/accounting/budget change;
emitted cost unmeasured. Source complete locally, all native refusal chronology,
rendered focus/speech/typing/fit and end qualification remain unwritten/unrun.
