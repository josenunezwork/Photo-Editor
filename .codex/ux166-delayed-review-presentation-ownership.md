# UX166 — Delayed Review Presentation Ownership

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux125-jobs-recovery-focus-ownership.md,
ux126-jobs-explicit-acknowledgements.md,
ux164-delayed-resume-presentation-ownership.md and
ux165-exhausted-ordinary-resume-guidance.md.
Date: 2026-10-01. Heartbeat baseline ba82a69e. UX165 source imports into engine
at b2fff470f from isolated c4240b8f before this writer. Primary main b2ddd3c1
stays fixed. Owner says “also dont test until end”: all executable acceptance
and new test material are deferred; this resumed round remains local.

## Evidence and bounded goal

JobRow.markReviewed awaits markJobReviewed at AutomationJobsDialog.tsx:1216–1233.
Production coordinator delegates to store.markReviewed and database.markAttentionReviewed
(:2043–2056), whose readwrite transaction awaits IndexedDB get/put. History
Search remains usable while this real storage wait is pending. handleReviewedJob
(:2776–2783) unconditionally clears History and health feedback; the Review
effect (:2504–2543) then focuses through the current root without originating
request ownership. Held acknowledgment plus Search/Clear/ABA or newer Resume,
Refresh or recovery can erase newer presentation. This is source-reachable;
no runtime reproduction or affected owner record is claimed.

Preserve the durable alert acknowledgment, current destination behavior and
factual feedback while retiring obsolete presentation. Reuse UX164's private
mechanism, as close as its existing seams allow; report any falsified assumption.

## Ownership and constraints

One sole engine builder owns exactly
src/ui/automation/jobs/AutomationJobsDialog.tsx. Root owns records, commits and
serial imports only after explicit writer return. Isolated UX165 is already
committed/imported; preserve its two products. Discovery and review lanes remain
read-only. No overlapping writers, source moves or source-reader material.

1. Share the existing latest presentation owner with Resume. No second full
   mechanism, generation/lifetime/receipt ledger or generic focus framework.
   Add a closed producer kind (resume/review) and captured exact-target token to
   the private request. Captured scope fields are readonly; only phase and once
   acknowledgment mutate. Reuse stable begin/retire/settle/scope/focus predicates.
2. Review captures event.currentTarget, committed visit and exact connected root
   containing the trigger before setters and persistence await. Missing private
   scope never blocks the durable action. Carry the request through private
   onReviewed(job, request); finally retires only the exact still-pending owner.
   Update both same-file JobRow compositions, retaining History's no-op result:
   automationJobSections excludes attention rows from History (:960–968).
3. A returned result may publish only in its captured live visit/root. Only the
   exact latest pending request with current captured-token equality and fresh
   trigger/root/body focus may clear History/health and become ready. Otherwise
   retire only that claim; never erase a successor. Derive returned-status copy
   through the unchanged exported helper and wrap existing receipt state.
4. Keep passive !loading timing and pure matching wrapper clears. Current ready
   Review becomes queued before scheduling; queued replay emits nothing and
   schedules nothing again. Reserve its single acknowledgment until destination
   decision. Declined/retired/missing/exhausted live-scope results emit the helper
   sentence once. Losing ownership after queueing must retain factual feedback.
   Closed/reopened/different-root results publish nothing into a successor visit.
5. Every frame/retry rechecks exact owner/phase/live visit/connected root/current
   captured target/fresh trigger-root-body focus. Preserve next Attention row →
   exact returned row → Saved/History heading → History fallback, and two retries.
   Consume the exact claim before focus. Preserve the existing positive
   next-Attention sentence only on eligible destination-time focus; do not emit
   factual feedback first and then another focused acknowledgment.
6. Review focus allows captured-token equality, including current targeted
   visits. Resume retains null-only admission and permanently retired targeted
   receipt scope. Keep the exact-resolution effect's unconditional early
   retirement Resume-only. Shared retirement occurs inside the first unverified
   announcement/focus block or, after pending/unverified returns, before admitted
   exact/missing one-use consumption. Already-consumed/pending/repeated-unverified
   recomputation leaves same-token Review intact. Preserve verification, Retry
   allowances, consumption and Host callback (:283–294), including its token clear.
7. Existing Search user setters (including Clear/ABA), new Review/Resume, admitted
   Refresh, recovery, Cancel opening, committed visit/root/token transitions and
   teardown retire the shared slot. Preserve trigger-unmount→body positives and
   irrevocable named retirement. No close-intent wrapper or wider dialog lifetime.
8. Preserve public props/helper return shapes/copy, polite live region, event
   identities, duration, labels, control gates, QR1 ordinary Refresh extraction
   markers/semantics/dependencies and recovery ownership. No store/coordinator/DB/
   copy-module/schema/export/import edge, provider/resource/consent/Stop/Undo/
   pixels/bundle-limit/authority change. No new execution or persistence capability.
9. No tests, checks/scanners (including diff --check), type/lint/docs, builds,
   browser/server/smoke, installs or landing gate. No new cases/assertions/fixtures.
   Report a mandatory existing reader migration before widening ownership.

## Suggested design — falsify before editing

Rename ResumePresentationRequest/owner/retirement to reflect both private
producers. Keep one ref; add a private Review receipt wrapper alongside the
existing Resume wrapper. Begin can take a producer kind; both retire prior
presentation and ordinary Refresh before await. Live-scope and current-focus
predicates may be stable callbacks reading refs. Keep destination effects separate
so their copy timing and order remain explicit. Use shared exact-request pending
settlement; private Review callback transports the captured record.

Review effect clears only its exact wrapper and validates scope. Eligible ready
claim queues without announcing. Replay of the queued claim returns. Otherwise
it consumes only its own claim and emits once through the request flag. A queued
frame refusal also emits once if live, without touching a successor owner. Positive
frame consumes before publication/focus, preserving the existing conditional
sentence. State-clear cleanup must not cancel a valid frame or row-unmount positive.

At exact resolution, inspect kind before the early retirement. Add shared
retirement only in first unverified publication and admitted one-use exact/missing
resolution; pending or already-consumed recomputation remains non-owning.

Architecture, adversarial/readers and matching UX designs are GO on the refined
target-aware boundary. Final indexed spec confirmation precedes assignment;
actual-source review follows explicit return. Record falsified claims here as
dated DEVIATION blocks before corrective source work. Source rollback affects
presentation only; durable acknowledgments need no backfill or rollback.

## Readers, cost and deferred acceptance

No mandatory migration identified: AutomationJobsDialog.test.ts:381–407 Review
helper and :448–475 Resume helpers retain shapes and copy. Existing browser
positive tests/e2e/automation-jobs.home-library.spec.ts:1790–1802 requires next
Attention focus and conditional sentence. QR1 Refresh readers, exact-target
one-use/pending readers and cancellation behavior remain binding. No new material.

Bounded private cost: two request fields, generalized existing owner/callbacks,
Review receipt wrapper and one request per existing invocation. Existing waits
and frames retain their requests until settlement. No new module/loader/dependency
or durable cost; typing/closure/emitted bytes remain unmeasured. Single-slot receipt
coalescing and historic Pin/Start Now gestures after returning to body remain
explicit boundaries; no global focus guarantee or speech queue is claimed.

At owner-authorized end: npm test -- src/ui/automation/jobs/AutomationJobsDialog.test.ts
src/ui/automation/jobs/AutomationJobsDialog.focus.test.tsx; repository verify:quick,
one frozen combined npm run gate and repository boot acceptance. Witness held
storage plus Search/ABA/Clear, competing gestures, every retry, row-unmount/body,
current targeted Review, exact pending/repeated-unverified/already-consumed vs
admitted takeover, token-clear, close/reopen, Strict replay, missing destination
fallback, once-only factual/positive speech and unchanged stored acknowledgment.
Native keyboard/focus/speech, runtime, typing, closure and emitted fit stay unrun.

Report actual scope/delta, callback and phase behavior, target distinction, reader
need, source reviews/deviations and limits. Root freezes the combined source for
independent review, then records coherent local slices with hooks bypassed for
owner deferral. Main remains unchanged until authorized shared qualification.

## Implementation review correction — 2026-10-01

Final indexed architecture, adversarial/readers and matching UX confirmations
are GO on pre-edit 53a7573c. The sole named builder returned one dirty product;
three independent actual-source passes require the same two corrections and
identify no further blocker or mandatory reader migration. Root's source read
agrees. The frozen initial delta is +219/−81 against pre-edit 53a7573c; the
builder's reported −80 deletion count is corrected by ordinary Git metadata.
This first implementation is not CLEAR or qualified.

> **DEVIATION (implementation review, 2026-10-01):** The initial implementation
> declares and supplies onReviewSettled but omits it from JobRow's destructured
> props. markReviewed's finally references that unbound name before clearing
> pending. Bind the private callback without changing exact pending settlement.

> **DEVIATION (implementation review, 2026-10-01):** announceAcknowledgement
> initially checks only once, although a negative queued frame calls it after
> captured visit/root retirement. Recheck captured live visit, exact current
> root and connection inside this helper before its flag/publication. Keep
> factual acknowledgment independent of latest owner, focus and target token.
> This restores the specified quiet successor-visit boundary.

The corrective sole-writer pass is limited to these two changes. Begin functions
and producer guard expressions remain locally duplicated; that bounded choice
needs no broader framework/refactor. Corrected-source review must precede commit.
All tests/checks/runtime/native/typing/closure/emitted-fit/gate acceptance remains
unrun, and there is no new reader material or authority change.

## Corrected implementation receipt — 2026-10-01

The same sole builder returned after exactly the two recorded corrections.
JobRow binds onReviewSettled; the factual helper validates captured live visit,
exact current root and connection before marking/publishing. Corrected product
delta is +226/−81 against pre-edit 53a7573c. Root reads the corrections and
metadata; independent architecture, adversarial/readers and matching UX corrected
actual-source passes are CLEAR, with no remaining required correction or reader
migration. No new cases/assertions/fixtures or executable acceptance.

The private shared owner carries readonly producer/token/scope, with Review
captured before durable await and exact pending-only finally. Review wrapper
clear is identity-matching; ready→queued reserves one acknowledgment for its
destination decision. Negative/exhausted frames retain factual once feedback
only in the originating live scope. Every retry checks owner/phase/scope/token/
focus. Current targeted Review positives and null-only Resume remain distinct;
early exact recomputation retires Resume alone, admitted takeover retires either.
Named newer gestures retire shared presentation; durable controls remain intact.

Cost is the existing owner generalized, two captured fields, one private Review
wrapper and request per existing Review invocation, with local producer callbacks
and guards. No new module/edge/ledger/authority. Source rollback affects only
presentation; stored acknowledgments remain canonical. All held timing, Strict,
native focus/speech, typing, closure, emitted-fit and shared end gate witnesses
stay unrun. Single-slot coalescing and historic Pin/Start Now gestures remain
bounded limits. Root freezes combined source and keeps primary main fixed.

Source commit 19c5f3ae2910e355cd82d077bc52abd63ddb1d87 follows pre-edit
53a7573c and correction record 8eaa9f82. Combined heartbeat source against
ba82a69e is exactly three products +244/−82, with no reader/test-file changes.
Root closes records without changing this source freeze. No main integration,
push or deployment; all acceptance remains deferred to the owner-authorized end.

Independent combined architecture source review is CLEAR on 19c5f3ae against
ba82a69e, with exact three-product scope +244/−82 and no further source correction
or contract migration. UX165 composes through existing eligibility/copy and UX166's
private callbacks; durable boundaries remain unchanged. This receipt is source
review only and does not qualify runtime, typing, native behavior or emitted fit.
