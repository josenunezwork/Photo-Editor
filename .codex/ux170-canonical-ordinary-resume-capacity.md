# UX170 — Canonical Ordinary Resume Capacity

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux158-exhausted-job-queue-admission.md and
ux165-exhausted-ordinary-resume-guidance.md.
Date: 2026-10-01. Engine baseline 5f57813ab; primary main b2ddd3c1.
Owner defers all executable acceptance and new test material until the end.
This resumed round stays local; qualified main remains fixed.

## Evidence and bounded goal

The real Jobs Resume handler captures an eligible ordinary batch from the UI and
waits for requestJobControl. The provider's persistJobControlWithResumeLock waits
for the execution lock held across runNext. Pause persistence bypasses that lock.
A peer can claim the final permitted attempt, receive Pause After Current Target,
settle a target with safe evidence and persist the paused row before releasing it.
Claim appends the attempt; the paused transition closes it without removing it.

The waiting Resume then reads that latest row inside requestControl's canonical
transaction. Current code checks safe evidence but queues the exhausted ordinary
batch, removes its attention acknowledgement and resets interrupted steps. The
next claim refuses it and UX158 excludes it from candidates. The row can remain
queued without a claim, while eligible other jobs continue. This is source-backed
production chronology; held-lock/native timing remains unrun. No window Resume
API or production custom-policy override is assumed.

Prevent that new transition at the canonical boundary, using the same instance
policy as claim. Preserve the existing UI refusal and every stored field on refusal.

## Sole ownership and contract

One data-engineer writer owns only
src/lib/automation/project/jobs/database.ts in the engine checkout. Root owns
records/commits after explicit return. Final indexed architecture, data-boundary,
adversarial/readers and matching UX confirmation precedes assignment; actual-source
reviews follow return. Independent discovery is read-only and has distinct scope.

1. In the existing paused/interrupted Resume branch of requestControl, keep the
   unsafe checkpoint-evidence refusal first. Immediately afterwards, refuse exact
   record.plan.kind === 'project-batch-v1' when
   record.attempts.length >= this.policy.maxAttemptsPerJob.
2. Return the existing { status: 'invalid-transition' } before attentionReviewedAt
   destructuring, resetInterruptedSteps, updatedAt calculation or jobs.put. Add no
   replacement write, item/event operation or optimistic local update.
3. Use the exact ordinary kind, not isCheckpointedProjectJobKind. Preserve queued
   Resume idempotence, safe below-cap Resume and all other kinds and controls.
   Do not change policy validation, claim, candidate filtering or attempt accounting.
4. Preserve the complete job, item and event state on refusal: attempts, attention,
   timestamps, steps, plan, summary, outcome, control, lease and fence. Local IndexedDB
   version 5 and transaction/store scope remain unchanged.
5. Add no imports, public API, schema, result code, copy, control, storage read/index,
   migration, backfill, refund, provider/external authority, resource allocation or
   budget change. Consent, Stop, Undo, pixels and fixed bundle limits remain binding.
6. No tests/checks/scanners/diff --check/type/lint/docs/build/browser/server/smoke/
   install/gate, or new cases/assertions/fixtures. Report any mandatory existing
   reader migration or falsified premise before widening. Record a dated DEVIATION
   before relying on corrective source changes.

## Readers, UX limits, cost and rollback

Independent architecture, data-boundary, adversarial/readers and matching UX design
are GO. Existing safe Resume readers use below-cap records; generic control/result,
unsafe recovery, acknowledgement and provider-lock readers keep their contracts.
No mandatory reader migration is identified. No acceptance material is added now.

Only an updated result invokes onResumed, so refusal produces no saved acknowledgement,
section handoff or Resume focus claim. Existing row status explains that the action
is no longer safe and asks for review. Pending settles through existing finally.
Refusal itself does not refresh the store snapshot: precise exhausted guidance
appears after existing refresh/hint reconciliation. No immediate capacity narration
or UI custom-policy parity is promised. Older tabs may retain the old writer, and
already queued exhausted rows remain outside this slice.

Cost is one constant-time conditional and the existing small refusal result after
the decoded-row read, in one file, with no retained allocation or dependency.
Rollback removes that guard; row
compatibility remains intact and no data repair or backfill is required.

## Deferred acceptance and required result

At owner-authorized end, review/run the appropriate existing database.test.ts,
coordinator.test.ts, provider-lock/store and Jobs readers, verify:quick, one shared
gate on the frozen combined tree and repository boot acceptance. Required witnesses:

- Real held-lock stale ordinary Resume, peer final claim and safe paused settlement,
  followed by canonical refusal from the latest row.
- Exact no-write comparison of full job/item/event state, including acknowledgement,
  timestamps, control, attempts, lease/fence and receipts.
- Paused/interrupted at applicable cap, safe below-cap positive reset, applicable
  above-cap validation precedence and a valid nondefault instance cap.
- Unsafe/missing evidence remains first; queued idempotence and other kinds/controls,
  claim/candidate enforcement and resource/attempt accounting remain unchanged.
- Mounted refusal, no saved handoff, ordinary refreshed exhaustion guidance, native
  focus/speech, typing, closure and emitted fit.

All acceptance stays unwritten/unrun until authorized. Report exact placement/delta,
preserved state/readers, independent source reviews, deviations and deferred limits.
Source clearance does not qualify runtime or landing; keep main fixed.

## Implementation receipt — 2026-10-01

Final indexed pre-edit efc6f930; architecture, data-boundary, adversarial/readers
and matching UX confirmations are GO before the sole data-engineer writer. The
writer explicitly returns before root records/commit. Actual database.ts delta
is +4/−0: exact ordinary cap refusal after unsafe evidence and before attention
destructuring. No other product, reader, dependency or storage operation changes.

Independent architecture, adversarial/readers and matching UX actual-source
reviews are CLEAR. Root reads the complete scoped diff. No required correction
or mandatory existing reader migration. Refusal preserves complete job/item/event
state and uses existing UI feedback without a saved handoff; snapshot/older-writer/
already-queued limitations remain. Cost and rollback match the indexed contract.

All held-lock/full persisted no-write/boundary/custom-policy/native/typing/closure/
emitted-fit/end-gate evidence is unrun. No new acceptance material or executable
check runs. Commit hooks are bypassed under the owner's deferral. Source clearance
remains local; main is fixed and no landing or runtime qualification is claimed.

## Local combined checkpoint — 2026-10-01

Source commit 86b212b3 is included in frozen combined
55909104cc9c7ad9acf4a25279f62fc0bf0757fc. One independent combined architecture/
source review is CLEAR: four products +153/−42 versus 5f57813ab, including this
+4/−0; six records and no reader/test/script/config/package changes. All named
held/native/typing/closure/emitted-fit/shared acceptance remains unrun; main fixed.
