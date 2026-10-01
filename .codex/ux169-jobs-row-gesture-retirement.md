# UX169 — Jobs Row Gesture Retirement

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux164-delayed-resume-presentation-ownership.md and
ux166-delayed-review-presentation-ownership.md.
Date: 2026-10-01. Heartbeat baseline c6e56e26; isolated source ea02fdb4.
Owner defers all executable acceptance and new test material until the end.
Primary main b2ddd3c1 stays fixed; this resumed round remains local.

## Evidence and bounded goal

JobRow captures Resume presentation before requestJobControl (Dialog:1095).
The production provider's persistJobControlWithResumeLock (:321) waits for the
same execution lock held during a running pump. Another queued row's Start Now
remains independently available and calls setJobNotBefore directly (Dialog:1120;
Provider:694). The canonical update removes notBeforeAt (database:2019), the store
publishes it, and the conditional Start Now button disappears (Dialog:1476).

Neither Start Now nor Pin/Unpin retires the shared Review/Resume owner. If button
removal leaves body/root focused, old Resume settlement still admits that focus,
can clear health/History presentation and queue its destination (:2866; :2660).
This is a source-reachable route; native focus loss and held timing remain unrun.
Pin/Unpin is a newer explicit gesture, but its button itself remains mounted.
Row-local late feedback does not transfer across close/reopen: production close
unmounts Jobs. No separate cross-visit Pin/Start Now defect is claimed.

Retire older presentation at these two explicit gestures, preserving their
durable writes, current factual receipts and existing visible feedback.

## Sole ownership and contract

One isolated builder owns only
src/ui/automation/jobs/AutomationJobsDialog.tsx. Engine Context has a separate
sole writer. Root owns isolated records/commits and serial engine integration
after explicit returns. Final indexed architecture, adversarial/readers and UX
confirmation precedes implementation; actual-source review follows return.

1. Add one stable private row-gesture callback adjacent to retirePresentation.
   Call retirePresentation(); clear ordinaryHealthRefreshOwnerRef.current and
   latestHealthRefreshFeedbackRef.current; setFocusAfterHealthRecovery(false).
   Keep visible healthRefreshFeedback and History query intact at the gesture.
2. Transport one private callback prop through JobRow's declaration/destructure
   and both current compositions. Invoke it synchronously first in startNow,
   before pending/feedback/write, and first in Pin/Unpin click before its async work.
3. Retire pending and already queued Review/Resume and ordinary Refresh focus
   presentation. Ordinary Refresh already rechecks its exact owner after await
   and inside the frame. Do not extend general retirement or sweep other gestures.
4. Do not refuse controls or condition retirement on successful persistence.
   Preserve admission, disabled gates, pending settlement, messages, timestamps,
   pin retention, schedule writes and returned-result handling.
5. Preserve factual retired Review/Resume acknowledgment in its exact live
   originating visit/root. Add no receipt, focus destination, request/ref/state,
   public API, import edge, module or new live channel.
6. No database/store/provider/execution-lock/lease/accounting/schema/data/consent/
   Stop/Undo/resource/budget changes; no new authority or lowered bundle limits.
7. No tests/checks/scanners/diff --check/type/lint/docs/build/browser/server/smoke/
   install/gate, or new cases/assertions/fixtures. Report mandatory existing reader
   migration or falsified premise before widening; dated DEVIATION precedes fixes.

## Readers, cost, rollback and deferred acceptance

Architecture, adversarial discovery and matching UX design are GO. No mandatory
reader migration identified: existing Pin and Start Now browser positives retain
their messages/control removal; exported Review/Resume helpers and QR1 Refresh
extraction markers/dependencies retain their contracts. No new reader material.

Cost is one callback/prop, two composition bindings and two gesture-entry calls.
No durable allocation or import. Rollback removes private wiring only; no backfill.
This does not promise a feedback queue, a general focus framework or cancellation
of the admitted durable write. Native focus, typing, closure and fit are unmeasured.

At owner-authorized end, use existing AutomationJobsDialog.test.ts and appropriate
tests/e2e/automation-jobs.home-library.spec.ts readers, verify:quick, then one shared
gate on the frozen combined tree and repository boot acceptance. Witness held
Resume/Review/ordinary Refresh plus another Start Now/control removal; Pin/Unpin
success/refusal; queued retries; newer owners; valid factual acknowledgment;
close/reopen and native keyboard/speech. All acceptance stays unwritten and unrun.

Report exact delta, callback timing/wiring, preserved factual/current feedback,
readers, independent source reviews/deviations and deferred limits. Keep main fixed.

## DEVIATION — Deferred reader path correction (2026-10-01)

Final indexed UX and adversarial reader review found that the initial browser
reader path does not exist. Corrected it to the existing home-library spec, whose
Pin and Start Now positives remain binding. No product design or reader migration
changes; no reader was executed or edited. Corrected indexed confirmation precedes
assignment.

## Implementation receipt — 2026-10-01

Corrected indexed pre-edit: fc1eaeee27caed779898c6d3c513d17a97c10e21.
Sole isolated builder returned ownership before root records/commits. Actual delta:
AutomationJobsDialog.tsx only, +12/−0. retireRowGesturePresentation uses the exact
existing refs/flag, is declared/destructured/passed through both JobRow compositions,
and runs first in Start Now and Pin/Unpin before pending/feedback/persistence work.
Visible health feedback, History query, durable calls, controls and factual retired
Review/Resume acknowledgments remain unchanged.

Independent architecture, adversarial/readers and matching UX actual-source reviews
all returned CLEAR. Root read the complete scoped product diff. No product design
deviation or mandatory reader migration was found. QR1/external helpers remain
binding; no reader/test/script/package/config change. CHANGELOG records the newer
gesture preserving focus. Cost remains one callback/private prop and its wiring,
without state/ref/receipt/import/storage/authority or resource-accounting changes.

All named held/native/typing/closure/emitted-fit/end-gate acceptance is unrun.
Only source/document and ordinary Git metadata reads ran; commit hooks remain
bypassed for the owner's deferral. This is source clearance, without runtime
qualification. Serial integration awaits engine ownership and remains local.

## Serial integration receipt — 2026-10-01

Isolated pre-edit fc1eaeee27caed779898c6d3c513d17a97c10e21 imports to engine
05e6117428db3e972d5c536f7306134fff25d69f; source
3a5c973762b6fd5291e9b3b04f586fe20c7ce5d6 imports to
8ea78da957819b7dd3635698a83c4f60d3301185 after explicit writer returns.
No integration conflict or product correction. Scoped pre-edit-record and product
comparisons are empty. Combined freeze 17605c4e2d08b2d6a34c996c8142326ce858b681
receives independent architecture/source CLEAR: four products +281/−33 against
c6e56e26, including this +12/−0. All executable/native/typing/closure/emitted-fit/
end-gate acceptance remains unrun; main stays fixed and publication remains local.
