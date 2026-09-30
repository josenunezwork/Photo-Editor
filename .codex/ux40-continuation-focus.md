# UX40 — Continuation Focus

## Closeout status — 2026-09-29

The shared gate on 58a42fee passes the continuation fixture and native Space activation with retained goal focus/in-view and unchanged requests, revision and undo. Additional bespoke newer-focus/VoiceOver cases are not claimed.
See [UX42](ux42-agent-closeout.md) for the frozen gate, evidence and scope limits.
The owner authorized main publication; the improvement heartbeat is PAUSED.
The original implementation record follows.

Read AGENTS.md, PLAN.md and UX39 first. Baseline: clean agent-engine-ux at
4d6bf682; primary main remains clean at qualified 5a941a46. No scoped processes
are active. The owner's testing deferral continues: no tests, quick checks,
builds, type/lint/docs checks, browsers, servers, installs or gates. Keep local
commits, source review and explicit unrun acceptance; no main integration.

## Evidence and scope

RunContinuationCard owns the focused Continue in a New Run button. Its handler
startContinuation calls updateGoal, which returns to idle and removes that card,
but schedules no successor focus. Existing review-focus effects only handle
proposal, plan and preview arrivals. The editable retained goal is the intended
next input; preview preparation and consent still require separate gestures.

After existing continuation state changes, use the current focus registry to
focus goalInput on the next frame. Capture the gesture's active element and
preserve a newer connected focused control before that frame. Follow the existing
proposal-revision focus guard's mechanism. Do not change run state, selection,
provider context, consent, budgets, history, Stop or shared focus policy.

One builder owns AgentRunWorkspace.tsx, its existing segmentTrain test and
CHANGELOG.md. Root owns this spec, index and PLAN; reviewers are read-only.
Prepare at most a small assertion in the existing continuation fixture. No new
test harness or browser case is needed during the owner's testing deferral.

## Deferred acceptance

Once authorized: keyboard Continue for needs-input and budget-exhausted outcomes
retains the editable goal and focuses it, removes the terminal card, and makes
no new request or mutation. Move focus to another connected control before the
scheduled frame and require it to remain; verify open focus layers and unmount
retain the registry's protection. Check visible focus at desktop and narrow
width, then qualify the combined frozen tree with unchanged bundle limits.

## Implemented candidate

startContinuation captures the active element, performs its existing state
updates, then schedules the goal handoff. The callback declines if a different
connected element has focus. Existing registry safeguards handle typing, nested
focus layers and unmount. Its default nearest scrolling keeps the goal visible.
The existing segment fixture now establishes focus on Continue and awaits goal
focus; it is prepared source only, not executed keyboard or native evidence.

Product/test/changelog diff SHA-256:
03ac234f6c8a8ef6c697c24df5cfc9e32f9bbc87c615132792e631690679a16b.
Only source and whitespace inspection have run. No dynamic qualification or
bundle result is claimed; main stays at 5a941a46.
Independent final source review is clear at this hash. Deliberate newer-focus,
budget-exhausted, portal/unmount and native cases remain deferred acceptance.

## Next bounded engine candidate

Architect source discovery traces a revoked prepareExactPreview capture through
its unconditional catch: changing source during a fresh capture publishes idle
and source-changed-recapture-required, but late rejection overwrites them with
stopped and exact-preview-unavailable. Existing generation and source fences
still prevent stale preview/consent publication. Native reproduction is unrun.
The repair must also rerender after releasing previewPreparationRef, because
canPrepare currently reads that ref and silent stale cleanup alone could leave
Prepare disabled. Retain synchronous exclusion until the old work settles;
never let an old finally clear a newer preparation lock. Genuine current capture
failures and local/post-commit recovery must retain their existing behavior.
This engine candidate is recorded for a separate pass; no preparation code is
changed here. Reassess its exact lifecycle before implementation.
