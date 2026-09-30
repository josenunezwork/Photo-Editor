# UX62 — Milestone Confirmation Focus

Read AGENTS.md, PLAN.md and UX45/46/61 first. Start from clean local 01bbdaa4
in the attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol architecture, product and adversarial reviewers are read-only.
The owner says not to test until the end. Defer tests, quick/type/lint/docs
checks, builds, browsers, servers, smoke, installs and gates. Keep qualified
published main b2ddd3c1 unchanged. This remains a local, unqualified candidate.

## Source evidence and suggested correction

DeferredMilestoneReview replaces its focused batch Undo reveal when opening
confirmation and removes its focused Cancel when closing it. Neither gesture
supplies focus to the replacement control. AgentRunDecisionRegion mounts this
review for nonempty deferred results while no controller is active. UX45/46
cover RunRollbackControl and RunCheckpointList, leaving this distinct milestone
path untouched. This is a supported source path, not a browser reproduction.

Suggested design: mirror UX45 with local reveal/Cancel refs and a one-use
gesture request containing its origin and requested confirmation count.
Capture it only when the activating button owns focus, then use the existing
count setter. A layout effect consumes the request before all eligibility
checks. Require the requested count to match the rendered phase, a nonempty
current Undo suffix, and an entry count matching that suffix. Read active focus
after commit; recover origin, body, absent or disconnected focus at Cancel on
entry or the local reveal on explicit Cancel. Preserve a newer connected owner.
Include suffix length in dependencies so withdrawal declines entry before the
existing passive count reset. Record any deviation here.

Existing withdrawal compares suffix count; this slice does not change that
policy to full card identity. Keep the existing shrinking-list batch sequence,
refusal behavior and exact workspace document/revision/top-command fences.
Confirm, Keep, single Undo, automatic withdrawal and batch advancement create
no focus request. Unmount drops local intent; a consumed request cannot replay
on later renders or StrictMode effect repetition. Add no timer, mounted ref,
state, shared helper, port, execution authority, copy, label or visual control.

## Ownership and deferred acceptance

Root owns only DeferredMilestoneReview's gesture focus, meaningful unrun
assertions in its existing fixture, changelog, this spec/index and PLAN.
The component is outside ADR 0068's seven large files. Add unconditional hooks
without changing existing hooks' relative order. Touch-consent permits only
onClick attributes here and pins singleKeep(card), singleUndo(card),
keepAllPassed and confirmBatchUndo; preserve those exact bindings. Keep current
mount, classes, count grammar, labels and membership readers compatible.

Prepare native Enter/Space reveal to safe Cancel, explicit Cancel to that
component's reveal, then a fresh reveal and separate explicit confirmation
with the exact newest-card argument. Require zero Keep/Undo through review
and cancellation. Preserve existing newest-first, shrinking-list and refusal
assertions. Cover unowned activation, a newer connected focus owner before
commit, and zero/changed suffix withdrawal plus reavailability without replay.
Use one outer act for activation and intervening focus/rerender, with a
precommit DOM witness so preservation cannot pass after a handoff already ran.
Observe focus calls during withdrawal, including a nonempty changed suffix,
so a transient stale Cancel focus cannot disappear before the final assertion.
No fixture runs now.

At the authorized end observe focus visibility, native keyboard, announcements,
normal scrolling and narrow workspace behavior. Exercise StrictMode and
unmount/remount, run relevant milestone/workspace acceptance and npm run
verify:quick, then one npm run gate on the combined frozen tree under the
qualified runtime and unchanged budgets. All acceptance, typing and emitted
fit remain unverified. Report scope, reviews and staged source fingerprint.

## Separate retained discoveries

Milestone Keep/Undo action names, capability action context and the Review
plan pace label remain separate from this focus slice. They are retained by
UX61 for later selection. This slice makes no execution or naming decision.

## Design reconciliation

Product design suggested additionally capturing results-array identity.
Architecture traced the production publisher: execution appends while review
is hidden, Keep/Undo remove cards, and resets empty/unmount the review. Removing
a passed card below an unchanged Undo suffix legitimately changes array
identity. No visible same-count suffix replacement publisher was found.
Root selects the minimum count/phase guard so a valid explicit Cancel return
survives that immutable update. Reassess identity only if a future publisher
can replace the visible suffix at the same count; consent remains unchanged.

## Local candidate and source review

The candidate adds three local refs and an unconditional layout effect after
the existing hooks, preserving their relative order. Reveal and explicit
Cancel capture an origin/count request only when that button owns focus.
The effect consumes it before count/phase eligibility checks, then reads fresh
active focus and targets safe Cancel or the local reveal. Existing count
withdrawal, exact callbacks, batch sequencing, labels, classes and touch-consent
pins retain their behavior. No other transition creates a focus request.

Seven scenarios are prepared and remain unrun. Native Enter/Space variants
require safe entry, Cancel return, fresh reveal and a separate approval with
the exact newest card, with zero early Keep/Undo calls. Unowned gestures and
both newer-focus phases preserve an external owner. Outer-act connected-origin
witnesses prove focus/rerender occurs before commit. Zero and changed nonempty
suffixes inspect focus calls so transient stale Cancel focus cannot vanish
before an assertion; later availability causes no replay, and fresh native
reveal still works. Existing shrinking-list and refusal assertions remain.

Independent GPT-6.1 Sol architecture, product and adversarial source reviews
of the actual diff are CLEAR. Each confirmed gesture ownership, consumption,
count eligibility, fixture witnesses and reader compatibility. No tests,
checks, builds, browsers, servers, smoke, installs or gates ran. The local
commit bypasses hooks under the owner's testing deferral. Native visibility,
scrolling, announcements, touch/narrow behavior, StrictMode/unmount acceptance,
typing and combined emitted fit remain unverified. This candidate is unqualified.

Product, fixtures and changelog staged diff SHA-256:
88f68294b5cfbf12e292851b53bb9cf7b7799c2f3379aebb04bedcb709a7dda4.

## Follow-up selection

UX63 selects the retained milestone Keep/Undo naming finding as a separate
local candidate. It associates existing action words with their own Turn/title
and preserves this spec's gesture focus and consent behavior. Capability action
context and the Review plan pace label remain retained. UX63 is unqualified.
