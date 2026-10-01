# UX164 — Delayed Resume Presentation Ownership

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux125-jobs-recovery-focus-ownership.md and ux126-jobs-explicit-acknowledgements.md.
Date: 2026-10-01. Heartbeat baseline 99509376; UX163 source/import f8570946.
Primary main b2ddd3c1 stays fixed. Owner says “also dont test until end”;
this round stays local and all executable acceptance remains deferred.

## Evidence and bounded goal

AutomationJobCoordinatorProvider requestJobControl at :673 reaches
persistJobControlWithResumeLock at :320–327, whose Resume branch waits on the
shared execution lock. History Search remains enabled during ordinary Resume
(AutomationJobsDialog.tsx:3106–3108). The row waits at :1060–1080; a returned
updated job reaches handleResumedJob at :2611, clears History/health presentation,
then the passive effect at :2501–2527 retries focus without request ownership.
Search editing followed by focus returning to root/body can therefore lose its
newer text or presentation to the delayed response. This is source-reachable;
no owner-data, held-lock or native reproduction has been run.

Protect presentation initiated by the enabled Resume click, while keeping the
saved-request acknowledgment factual and the durable control unchanged.

## Ownership and invariant boundary

One sole builder owns only engine src/ui/automation/jobs/AutomationJobsDialog.tsx.
Root owns specs/index/PLAN/CHANGELOG/commits after explicit writer return; all
specialists are read-only. The isolated UX163 source is already serially imported.

- Keep exported AutomationJobResumeHandoff and automationJobResumeHandoff,
  public dialog props, store/coordinator/lock/control signatures and destinations.
- Keep labels, disabled gates, SECTION MAP, exact-target behavior, announcement
  copy/event identity/duration, ordinary Refresh effect/dependency readers and
  retry budget. No new control, public helper, module or dependency edge.
- Only private request ownership may guard History/health cleanup and focus.
  Never prevent durable Resume merely because no private request can be captured.
- Preserve user data, Undo, consent, Stop, provider/recipient boundaries, saved
  schema, resource/attempt accounting and fixed bundle limits. No new persisted
  state, lease, receipt ledger, generic execution or authority.
- No new cases/assertions/fixtures. Report mandatory existing reader migration
  before widening ownership. No executable checks, scanners or diff --check.

## Private design and ordered contract

Use a private request with exact captured committed visit object, connected
HTMLDivElement root and originating HTMLElement trigger, mutable phase
pending/ready/queued/retired and acknowledged boolean. One latest-request ref
owns focus presentation. Replace only private resumeHandoff state with a wrapper
holding that request and the unchanged exported returned-status handoff. Allocate
in handlers, never render or state-updater functions.

Private JobRow transport carries onBeginResume(trigger), onResumed(job, request),
onResumeSettled(request) and onRetireResumeFocus. Update both internal compositions.
There is no public caller/fixture-shape migration.

1. Pass the enabled Resume event.currentTarget into runControl. Before pending/
   feedback setters and control await, retire the prior Resume owner and capture
   current nonnull committed visit and exact connected content root containing
   that trigger. With a null exact-target token install the pending request as
   latest owner; otherwise return a retired receipt-only request and never claim
   ordinary focus. That retired request cannot become eligible when the token
   later clears. Retire ordinary Refresh ownership at the newer Resume gesture.
   Missing capture still executes the durable call without UI receipt scope.
2. handleResumedJob requires captured visit and exact connected root still current
   before publishing. Derive the same returned-record handoff. Only the exact
   latest pending request, ordinary exactTargetTokenRef null and fresh focus on
   its trigger/root/body may clear History/health presentation and become ready.
   Otherwise retire only that request's presentation claim, while preserving
   its factual acknowledgment wrapper in the same live scope. Closed/reopened
   results publish nothing into the next visit.
3. Preserve the passive !loading acknowledgment gate. Consume only the exact
   wrapper via a pure matching state clear; recheck live visit/root. Mark its
   acknowledged flag before announceDialog of the unchanged saved sentence.
   Acknowledgment is independent of phase/latest-owner/focus/exact-target state.
   Existing single-slot coalescing remains; no speech queue or durable ledger.
4. Focus requires the exact latest ready owner with the same scope, ordinary
   exact-target token and fresh trigger/root/body focus. Mark queued before
   requestAnimationFrame. At every bounded retry recheck owner/phase/visit/root,
   root connection, exact-target absence and current focus. Keep exact returned
   row → returned section heading order and the existing two-retry budget.
   Do not require trigger connection: moved/unmounted rows may leave body focused.
   Consume/retire exact owner before scroll/focus or terminal refusal/exhaustion.
   Never cancel its valid frame just because one-shot wrapper state is cleared;
   phase prevents duplicate scheduling under Strict replay.
5. Row finally calls onResumeSettled. Retire only that exact still-pending request;
   preserve ready/queued success even after row unmount and never consume a
   successor. Stable private callbacks may support existing parent useCallback.

## Synchronous retirement seams

- History Search user callback retires before every set, including Clear and
  A→B→A; programmatic ordinary setHistoryQuery remains unchanged.
- Review's enabled markReviewed gesture retires before setters/markJobReviewed
  await. Do not retire unconditionally at late handleReviewedJob settlement.
- Refresh keeps its existing pending refusal first; admitted gestures retire
  before feedback setters/await.
- Parent interactive recovery retires after nonnull visit admission and before
  recovery token creation/database reads; preserve its existing currentness.
- New enabled Resume replaces the prior claim before awaiting.
- Cancel's admitted requestCancel gesture retires before opening ConfirmDialog.
  Move only that stable useCallback below initialized retireResumePresentation
  and depend on it, avoiding dependency evaluation before declaration. Keep
  dismissal, durable cancellation and attempt-owned notice semantics unchanged.
- Committed exact-target/open layout transitions retire before passive target
  resolution. Existing committed visit cleanup fences close/unmount/Strict.

An earlier Review result has its own pre-existing unowned presentation; this
slice does not generalize focus history or acknowledgment producer ownership.
Fresh focus allows only trigger/root/body; unrelated controls retain focus.
Pin/Unpin and Start Now have row feedback but no parent focus handoff; historic
gesture protection after returning to body remains outside this bounded slice.
Project navigation closes Jobs before destination focus; visit/root teardown
covers that existing production path.

## DEVIATIONS (2026-10-01) — design refinements before source

Focus-only admission misses Search edit → root/body before settlement. Retire
at each user setter before value changes, including Clear and ABA; no query
mirror or return-to-original exemption.

UX126 couples acknowledgment and focus in one passive effect. Keep its !loading
timing while separating captured live-scope acknowledgment from presentation
eligibility. The considered immediate-delivery acknowledgment is not built.

Exact-target visits still offer Resume. Capture their live receipt scope with
retired phase while admitting ordinary focus only with a null target token.
Dropping that request entirely would suppress the offered control's factual
saved acknowledgment; no targeted request can later acquire ordinary ownership.

Clearing one-shot handoff state cannot cancel its own positive frame. Keep a
private queued/retired phase outside that state and consume exact owner before
focus. Review retirement belongs at the enabled gesture, not its late result.

Architecture/adversarial/matching UX refined designs are GO. Final indexed spec
confirmation precedes the sole writer, then actual-source reviews. Any falsified
claim gains a dated deviation here before further source work. Rollback removes
only private presentation ownership; durable Resume requests stay unchanged.

Final indexed spec confirmations are GO from architecture, adversarial/readers
and matching UX roles. No additional correction or mandatory reader migration.

> **DEVIATION (implementation, 2026-10-01):** Initial named retirement seams omit
> requestCancel's parent-held ConfirmDialog. Its initialFocusRef explicitly
> transfers focus (Dialog.tsx:111–115), so opening/dismissing it during a held
> Resume can return root/body and revive older presentation. Freeze the initial
> source after writer return, amend the spec before the bounded correction, and
> retire at requestCancel before setCancelConfirmation. The existing callback
> precedes the new retirement declaration, so move only its definition below
> that initialized stable callback and add the correct dependency. No other
> gesture, cancellation/storage/notice behavior or authority changes. Architecture
> is GO; adversarial/UX amendment confirmation precedes this source correction.

Cancel-only amendment confirmations are GO from all three roles. Root resumes
the sole writer for this tightly coupled callback correction after committed
amendment; actual corrected source reviews remain pending.

## Readers and unrun acceptance

No mandatory reader migration identified. Preserve exported helper shape and
returned-status routing in AutomationJobsDialog.test.ts:448–475. Preserve QR1
Refresh extraction markers, feedback semantics and exact dependencies in
src/ui/automation/shared/qr1abExhaustiveDeps.behavior.test.ts:21–44. Preserve
existing cancel/focus/announcement readers; none proves this held-lock behavior.

At owner-authorized end: relevant Jobs dialog/QR1 readers, npm run verify:quick,
one frozen combined npm run gate and repository boot acceptance. Witness actual
held lock + Search then root/body, ABA/Clear, every competing Review/Refresh/
recovery/Resume/Cancel confirmation, each bounded retry, row-unmount→body positive, failure finally,
closed/reopened visits/root replacement, Strict one-time scheduling/acknowledgment
and native keyboard/pointer/speech. Typing/closure/emitted fit remain unmeasured.

All tests/quick checks/scanners/type/lint/docs/whitespace/build/browser/server/
smoke/installs/landing gates are unrun. No new test material, qualification,
main integration, push or deployment. UX161's earlier mechanical-check exception
stays documented there; it did not recur in this heartbeat. Record actual delta,
private local cost, reader status and source-review limits after writer return.

## Source outcome (2026-10-01)

Initial sole writer returns JobsDialog +191/−27. Root records and commits the
Cancel-only deviation at 23ef415a before authorizing that correction; corrected
writer returns the same single product +198/−33 against d4589a11. Architecture,
adversarial/readers and matching UX actual corrected-source reviews are CLEAR.
No mandatory reader migration, new cases/assertions/fixtures or other deviation.

Private capture precedes the control await and the row's presentation setters;
targeted requests retain permanently retired receipt scope. The passive effect
preserves !loading, exact matching-wrapper consumption and per-request once
acknowledgment independently of focus. Latest pending/ready/queued ownership
guards cleanup/scheduling/every existing retry, consumes before focus and survives
one-shot state clear and source-row unmount. Search/competing gestures and
committed visit/root/target transitions retire at the specified boundaries.
Cancel callback relocation follows initialized stable retirement with its correct
dependency; no cancellation transaction, notice or dismissal semantics change.

Cost: one added private owner ref, two private types, a wrapper replacing existing
state and one small captured record per existing Resume invocation. Existing
control-await closures/queued frames may retain their request until settlement;
there is no new ledger or concurrency cap. Private callback transport updates
both internal rows; existing layout effects gain retirement and remain bounded
to their declared transitions. No import/module/public API, persistence, resource,
authority or fixed-limit change. Typing/closure/emitted fit remains unmeasured.

Root commits only after explicit writer return. Runtime/native/held-lock/Strict/
retry/speech and shared frozen-tree gate acceptance remain unrun. Single-slot
coalescing, earlier Review's separate unowned presentation and historic Pin/
Start Now gestures after returning to body remain the explicit bounded residuals.

## Combined source receipt (2026-10-01)

Pre-edit d4589a11 → Cancel-only spec amendment 23ef415a → source ee447cd4.
Independent architecture review of ee447cd4 against heartbeat baseline 99509376
is CLEAR: three products +214/−38 (UX163 +16/−5; UX164 +198/−33), no reader or
new test material. No composition blocker, module/dependency edge, public API,
authority, resource or fixed-limit change. Only closing records follow source
freeze. This receipt adds no runtime/native/typing/closure/emitted-fit or shared
landing-gate qualification. Local main stays b2ddd3c1; nothing is published.
