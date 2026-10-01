# UX165 — Exhausted Ordinary Resume Guidance

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux158-exhausted-job-queue-admission.md and ux164-delayed-resume-presentation-ownership.md.
Date: 2026-10-01. Heartbeat baseline ba82a69e; primary main b2ddd3c1 stays fixed.
Owner says “also dont test until end”; this round stays local, with all executable
acceptance deferred until owner authorization. UX164 remains source-reviewed
only; no runtime or emitted-fit qualification is implied.

## Evidence and bounded goal

canResumeAutomationJob (automationJobsViewModel.ts:664) admits safe ordinary
paused/interrupted batches without remaining attempt capacity. requestControl
(database.ts:1850) can save Queued with unchanged attempts at the policy cap;
storable validation rejects only counts above it. claim (:1057) refuses counts
at/above the cap, and UX158's coordinator filter (:364) excludes them each poll.
Repeated claims followed by safe cooperative pauses can reach that boundary.
The UI still offers Resume and remaining-target guidance. This is source-backed
reachability, without an affected owner record or runtime reproduction.

Remove that unusable ordinary Resume offer and explain exhausted safe saved or
already-queued batches through the existing guidance paragraph. Preserve actual
status and attempt data; no attempt refund or limit increase.

## Ownership and constraints

One isolated sole builder owns exactly:
1. src/ui/automation/jobs/automationJobsViewModel.ts
2. src/ui/automation/jobs/automationJobsCopy.ts

Root creates a new codex/ux165-exhausted-resume-guidance branch from committed
engine pre-edit records in the attached intake checkout, preserving UX163's
branch. Root owns records/commits/imports after explicit return; other lanes are
read-only discoveries. Engine source needs its own specification before a writer.
Use one writer per checkout and serial integration, with commit hooks bypassed
for the owner's testing deferral.

1. Preserve public helper parameter/return shapes and existing status/kind/safe
   gates. Use DEFAULT_AUTOMATION_JOBS_POLICY.maxAttemptsPerJob via the existing
   Jobs index import; never copy the numeric limit or import the database singleton.
2. Exhausted notice is exact ordinary project-batch-v1, safe summary, attempts
   at/above the shared cap, and status queued/paused/interrupted. Put it before
   the saved-only message early return. Queued missing/uncertain remains null;
   saved missing/uncertain explanations retain their existing precedence.
3. Running/terminal/interactive/Look/Series, requiresReview, attention grouping,
   project navigation, cancellation and other controls stay unchanged. No new
   control/live channel/focus movement or dialog edit. Safe ordinary rows have
   no Review Project and nonempty Jobs has no Open Projects; promise neither.
4. New sentence lives only in the existing copy module:
   “This batch has reached its attempt limit and cannot run again.”
   Suggested constant AUTOMATION_JOBS_RESUME_ATTEMPTS_EXHAUSTED_COPY.
5. Preserve saved schema, ledger/status/attempts, transactional admission, lock,
   scheduling, provider/resource accounting, consent/Stop, Undo and fixed limits.
   No new helper export/module/import edge, loader or execution authority.
6. No new cases/assertions/fixtures. Report mandatory existing reader migration
   before widening ownership. No tests/checks/scanners/diff --check/build/browser/
   server/install/landing gate or qualification during this implementation.

## Suggested design — falsify before editing

Add the default policy to ViewModel's existing Jobs index named imports and the
new sentence constant to its existing copy imports. The index already exports
the policy through export * from './types'; no new edge is required.

canResumeAutomationJob keeps its status/kind early refusal, then requires the
existing safe summary AND attempts.length below the shared policy cap. In
automationJobResumeMessage, put the exact safe exhausted ordinary queued/saved
predicate before the current paused/interrupted early return, returning the
new copy. Keep all remaining branches unchanged. No helper signature changes.

This represents the inspected production default database policy. Injected custom
database limits are not represented in these helper inputs; stale cross-tab
snapshots/direct control callers can still queue an exhausted job. Database claim
and coordinator remain authoritative. Do not claim transactional refusal or
custom-policy parity. A separate future alternative may pass actual policy from
Dialog; this two-file slice does not build that interface or broader classification.

Independent architecture, adversarial and matching UX designs are GO. Final
indexed spec confirmation precedes assignment; actual-source reviews follow
explicit return. Record any falsified claim as a dated DEVIATION here before
further edits. Rollback removes presentation eligibility/notice only; durable
data needs no rollback or backfill.

Final indexed pre-edit confirmations are GO from architecture, adversarial/readers
and matching UX roles. No correction or mandatory reader migration identified.

## Existing readers and deferred acceptance

No mandatory migration identified: automationJobsViewModel.test.ts:368–380,
:702–727 and :910–911 use below-cap or unavailable evidence. Existing positive
assertions retain their meaning; no new cases/assertions/fixtures now. Dialog
consumes unchanged helper signatures and its existing resumeMessage paragraph.

At owner-authorized end: npm test -- src/ui/automation/jobs/automationJobsViewModel.test.ts
src/ui/automation/jobs/AutomationJobsDialog.test.ts; npm run verify:quick; one
frozen combined npm run gate and repository boot acceptance. Witness cap-minus-one/
cap, safe paused/interrupted/already-queued, missing/uncertain evidence, unrelated
kinds/states, stale cross-tab and custom-policy limits, unchanged records/Cancel/
review/results, native keyboard/focus/speech/wrapping and successor queue fairness.
Typing/closure/emitted-fit and resource/claim runtime witnesses remain unmeasured.

Report actual delta, exact predicate/precedence, import/copy cost, reader need,
reviews/deviations and limitations. All executable acceptance stays unrun; keep
main unchanged and publication local. The earlier UX161 mechanical exception
did not recur; do not repeat it.

## Implementation receipt — 2026-10-01

Pre-edit spec/index/PLAN commit a1e62b29. The sole isolated builder returned
ownership with exactly the two owned products changed: +18/−1. ViewModel adds
two named bindings through existing imports, retains all ordinary saved/safe
gates, and compares attempt capacity with the shared default policy. Its exact
safe exhausted ordinary queued/paused/interrupted notice precedes the saved-only
early return. Copy adds the approved sentence. No other branch or reader changes.

Independent architecture, adversarial/readers and matching UX actual-source
reviews are CLEAR on this frozen delta. No required correction, specification
deviation or mandatory reader migration identified. Root records and commits
this local slice after explicit writer return, then imports it serially into
the attached engine. This is source review only: all acceptance above remains
unrun, including typing, runtime and emitted fit. Primary main stays unchanged.

Custom-policy presentation and stale/direct transactional control admission
remain bounded limits. Database claim and UX158 scheduling remain authoritative;
no refusal/refund/backfill, durable mutation, authority or fixed-limit change.
Native focus when Resume disappears, keyboard/speech discoverability and wrapping
remain unverified. No executable check or new test material ran in this heartbeat.

Serial integration receipt: isolated c4240b8fc1d544ebf7b54b94466a5a6c19fff04f
imports as engine b2fff470f. Product content is retained in combined source
freeze 19c5f3ae, alongside UX166. Primary main and local origin/main stay
b2ddd3c1; this is local source completion with executable acceptance deferred.
