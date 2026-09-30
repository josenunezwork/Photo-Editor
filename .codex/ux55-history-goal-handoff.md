# UX55 — History Goal Handoff

Read AGENTS.md, PLAN.md and UX49–UX54. Reuse the attached agent-engine-ux
worktree at clean local b70f4544. Root is the sole writer; independent GPT-6.1
Sol specialists own read-only architecture, product and adversarial reviews.
The owner continues tasteful UI/UX until Stop and says not to test until the
end. Defer all tests, quick/type/lint/docs checks, builds, browsers, servers,
smoke, installs and gates. Keep qualified main b2ddd3c1 unchanged; this slice
remains local and unqualified.

## Source evidence and scope

AgentRunHistoryPanel.applyAsGoal awaits onUseAsGoal without a pending lock,
and its native detail button remains enabled. During a live run,
AgentRunHistoryRegion awaits two lazy brief imports before queueAgentBriefV1.
agentBriefInbox.enqueueAgentBriefV1 appends a fresh id and sequence for each
accepted call. Repeated native activation while the first handoff is pending
can therefore queue the same stored goal twice. The existing action generation
retires old feedback, but cannot prevent either callback admission. This is
source-supported; native reproduction remains deferred.

Suggested design: retain the pending goal's entry id in the mounted panel,
disable Use as New Goal while its callback is outstanding, and label whether
the pending handoff belongs to this entry or another one. Preserve the existing
immediate callback invocation and feedback ownership fence. Release the lock
on resolve or reject even after navigation, Refresh or a newer receipt action;
those gestures invalidate feedback, not an already-admitted handoff.

Keep idle wording and outcome copy in the existing goal copy module. Preserve
fresh intentional gestures after settlement, navigation, Downloads, Copy,
Replay, Compare, deletion and focus scheduling. Add no global deduplication,
operation cancellation, persistence, timers, execution authority or transport.
A panel-local lock cannot cover disclosure collapse and remount; retain that
limitation accurately. The panel is outside ADR 0068's large-file set. Data,
Undo, consent, Stop, provider boundaries, accounting and fixed bundles remain
unchanged. Any design deviation must be explained here.

## Ownership and deferred acceptance

Root owns the panel's goal handoff, existing goal copy module, related prepared
History fixtures and copy readers, changelog, this spec/index and PLAN. Children
are read-only and must not run checks. Prepare held success/rejection cases:
repeat activation calls the callback once; Back and another entry retain the
global mounted-panel lock with honest pending copy; returning to the original
entry restores its own pending label; a newer Download remains factual after
settlement; a fresh gesture invokes the current entry after release. Prepare
same-id Refresh with an observable returned-entry witness and stale-feedback
suppression. Preserve existing drafted/queued/refused and rejection coverage.

At the authorized end, run the focused History/HistoryRegion/Workspace seams
and the existing native stored-history case; inspect keyboard/touch repeat,
pending names, navigation, Refresh, focus and fresh handoff. Then run one shared
gate on the frozen combined tree: typecheck, build, units, both browser suites,
automation:check, automation:artifacts:check and docs:check under the qualified
runtime, with unchanged budgets. No acceptance is run now. Report exact scope,
source review findings, staged source hash and unrun acceptance. Last qualified
Agent Run headroom was 0.29 kB; current bundle fit is unknown.

## Discovery disposition

Independent architecture and adversarial reads reject the proposed native
Delete/Clear resurrection issue: older reads fail the existing generation fence,
and current loading hides removal controls. The injected-store removal concern
in UX53 remains conditional hardening. Production uses the default singleton
and explicitly documents store injection as a test seam. Dynamic replacement
would require ownership of the complete confirmation lifecycle, including
ConfirmDialog's independent completion and rejection callbacks.

## Local candidate and source reviews

The candidate adds one pending goal entry id. Its only write sites are admission
and mounted settlement; Back, Refresh and newer actions retain the lock. The
existing callback is still invoked immediately, and its feedback fence remains
unchanged. The native button uses disabled state and shared idle/own/another
copy. Outcome copy and the draft/queue caller are untouched. Workspace and the
stored-history browser fixture import the unchanged idle wording.

Prepared held fixtures cover double-click plus another attempted activation,
queued/refused/rejected settlement, own/other identity across A → B → A → B,
newer Download feedback, and same-id Refresh with visible changed goal text
and read-count witnesses. Fresh gestures pass exact current goal text after
settlement. All assertions remain unrun.

Independent architecture, product and adversarial source reviews are CLEAR.
They trace the two pending-state writes, native admission, immediate callback,
existing outcome fences, resolve/reject/synchronous-failure release, lightweight
dependency, correct copy-reader paths and meaningful held fixture witnesses.
No tests, checks, builds, browsers, servers, installs or gates ran. The coherent
local commit bypasses hooks under the owner's explicit testing deferral.
Native keyboard/touch, focus,
announcements, effect timing, typing and bundle fit remain unverified. The
candidate is unqualified.

The lock covers one mounted panel. Closing and reopening History can admit a
new callback while earlier work continues; cross-remount ownership remains a
separate source-supported follow-up. The disclosure's accessible local-storage
hint remains a lower-priority product follow-up. Neither changes this slice's
authority or qualification status.

> **Follow-up (2026-09-30):** the local UX56 candidate retains pending goal
> identity in the disclosure across panel collapse/reopen. Prepared acceptance
> and bundle fit remain unrun. Whole disclosure/workspace replacement remains
> outside that owner lifetime; no global duplicate prevention is claimed.

Product, prepared fixtures, copy-reader bindings and changelog staged diff SHA-256:
3ab86954d7e4a5614e5f54a06e85c44dae3a61e2d225c14933da552b0e72a61a.
