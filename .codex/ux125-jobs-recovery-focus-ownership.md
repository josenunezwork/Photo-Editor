# UX125 — Jobs Recovery Focus Ownership

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux123-exact-job-refresh-recovery.md. Baseline: clean 1c38042e in
codex/agent-engine-ux. Qualified main stays b2ddd3c1. Date: 2026-10-01.
One builder owns AutomationJobsDialog and its necessary existing dependency
reader, then returns ownership to root. Independent GPT-6.1 Sol Jobs discovery,
architecture and adversarial source designs are GO. All executable acceptance
stays deferred under “also dont test until end”.

## Evidence and bounded goal

The ordinary refresh effect queues a generic heading focus frame after true
admission. A newer exact Review can focus and consume its request before that
frame, returning the current token to null. Checking only current null cannot
distinguish this sequence. A user can also move into Search, another control or
a nested modal before the frame. The captured feedback and latest health checks
do not protect either newer intent. A held read is not always admitted after a
new request; the concrete witness starts after true admission/frame queuing.
Production close unmounts Jobs, so do not claim cross-instance reopen theft.

Own ordinary feedback and its queued focus by an exact attempt and dialog visit.
Retire older presentation on committed exact transitions, explicit newer
Refresh, Review/Resume and feedback withdrawal. Protect all newer focus claims.

## Suggested implementation and ownership

Falsify each seam before editing; record deviations here. Own only
src/ui/automation/jobs/AutomationJobsDialog.tsx and the necessary existing
src/ui/automation/shared/qr1abExhaustiveDeps.behavior.test.ts string migration.
No new exported helper, Host/store/copy/API change, cases or fixtures.

1. Add a private ordinary attempt ref containing the existing open visit,
   original trigger and nullable feedback object. Add a latest feedback ref for
   queued frames. A committed layout effect on open/exactTargetRequestToken
   retires the ordinary owner before passive exact resolution. No cleanup on
   that retirement effect; existing visit teardown fences unmount/replay.
2. Preserve the existing healthRefreshPending refusal. Every admitted explicit
   Refresh retires the preceding ordinary owner and clears its queued flag.
   Capture target token and visit before await; install an ordinary record only
   for captured null token with a current non-null visit. Exact Retry retains
   the existing verification path. Preserve pending false before stale returns.
3. An ordinary settlement may publish only for its exact record, same visit
   and current null exact token. Associate the emitted feedback with that record
   before setting state. Obsolete completion cannot publish or arm a successor.
   Exact settlement behavior remains unchanged; generic focus queues only for
   a current ordinary record with status feedback.
4. Resume and Review handlers synchronously retire ordinary ownership before
   clearing health feedback. Visibility withdrawal retires only the record
   whose feedback is the withdrawn object; it must not retire a new pending
   record whose feedback is null.
5. Before scheduling and again inside the frame, require exact record identity,
   same live visit, matching latest feedback, live null exact token and the
   existing feedback/latest-health eligibility. Current root must be connected.
   Active focus may be only the original trigger, current root or document.body;
   other inputs, buttons, radios and nested modal/portal focus are protected.
   Do not reuse the more permissive exact-target focus allowance.
6. Keep the captured owner alive across clearing the one-shot flag. Consume
   only that exact owner at the frame decision before focus, or on definitive
   effect refusal for its matching feedback. Never clear a successor record
   or a pending feedback-null record due to an older flag/frame. Do not cancel
   the frame in effect cleanup: the flag dependency changes on successful queue.
   Preserve semantic dependency exclusions and their existing rationale;
   migrate only necessary existing reader strings.

Preserve exact-request verification/Retry allowance/one-use resolution, health
priority, current ordinary recovery, row routing, search and dialog-wide pending
lifetime. No durable mutation, execution authority, data/Undo, consent/Stop,
provider, resource accounting or fixed-limit change. This corrects an existing
presentation seam in the large dialog; it adds no subsystem.

## Deferred acceptance

```sh
npm test -- src/ui/automation/jobs/AutomationJobsDialog.test.ts src/ui/automation/jobs/AutomationJobsDialog.focus.test.tsx src/ui/automation/jobs/AutomationJobsDialog.cancel.test.tsx src/ui/automation/shared/qr1abExhaustiveDeps.behavior.test.ts
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

- Hold an admitted ordinary frame, deliver and consume exact Review, then
  release: old heading focus is absent. Assert the frame was queued first.
- Move focus to Search, a non-text control or nested portal; queued ordinary
  focus preserves it. Current trigger/root/body success still focuses once.
- Supersede with explicit Refresh, Review/Resume or feedback replacement and
  degradation; old settlement/frame cannot publish, clear or focus a successor.
- Same-instance controlled close/reopen and Strict replay retire old visits;
  production unmount remains fenced. Exact Retry/current row rules remain.
- Native speech/focus, timing, typing/source/docs and combined fixed fit remain
  unqualified. Publication-time admission is not continuing snapshot freshness.

No tests, quick/type/lint/docs/source checks, builds, browser/server work,
installs or gates now. Main stays unchanged until one authorized shared gate
passes on the frozen combined tree.

## Outcome

One builder implements the product and reader, then returns sole ownership to
root. Root's source read identifies nullable-owner typing, protected focus at
both scheduling/frame decisions, declined-frame consumption, matching
visibility cleanup and null-token/no-visit fallback details; the builder
addresses them before final review. The final product adds 120 lines and removes
nine. Reader review identifies loss of the prior captured-null-token restriction
in its migrated arm. Root preserves that condition and the revised owned arm
within the same existing regex assertion: two lines added, five removed. No new
cases/fixtures/assertions. Final independent GPT-6.1 Sol architecture,
adversarial, product/accessibility and revised reader actual-source reviews are
CLEAR; no remaining required correction or migration. All executable acceptance
is deferred. UX43–125 remain local/unqualified and main unchanged.

## Continuation

Historical Resume feedback and private explicit announcement events have
independent durable-state, architecture, product/accessibility and adversarial
design clearance; UX126 implements them with final independent actual-source
clearance. Event identity is
not request ownership or a speech queue, and native repetition is unqualified.

Full Context recovery has source design clearance for a surviving Canvas-session
retirement identity and dedicated subscription above project replacement. A
shared exact admission lease must span Include through checked IDB completion
and local manifest publication. Claim/capture before callback publication and
retire disposal/epoch/operation before notification or release. Exact release
clears ownership before idle notification. Busy/refusal subscriptions must not
invoke resource-clearing options.changed. Reuse the Fresh action/meaning bundle,
avoid duplicate choices and distinguish context-operation busy from publication
busy. Concrete port/lifecycle synthesis and a separate implementation spec are
pending; no Context products changed here.

Engine discovery confirms same-document explicit Prepare/reviewed Make It can
supersede held pre-run Mark before its document boundary changes. Retire only
at accepted preparation after existing refusals, carrying the originating exact
record through delayed fallback callers. Generic invalidation/automatic capture
must not become retirement boundaries. Task admission, Instant cheap refusals
and goal-text edits remain distinct design questions; no implementation here.

## Local commit receipt

Staged product/reader/changelog binary-diff SHA-256:
3941085fec06dc9e902b1163ed3820c58a8225570199cf405ecf6dccc9dddb86
(JobsDialog, qr1ab reader and CHANGELOG only). This is bookkeeping, not
qualification. Hooks are bypassed under the owner's testing deferral; no main
integration, publication or executable acceptance is implied.
