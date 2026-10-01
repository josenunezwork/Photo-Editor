# UX106 — Provider Forget Acknowledgement Ownership

Read first: AGENTS.md, PLAN.md and ux105-review-controls-and-action-context.md.
Baseline: clean codex/agent-engine-ux at f3ed1b3b; main remains b2ddd3c1.
Date: 2026-10-01. One builder owns only run/AgentRunIntakeRegion.tsx,
then returns writer ownership to root for records and serial integration.
Independent GPT-6.1 Sol architecture and adversarial design are GO.
All executable acceptance remains deferred under the owner's
“also dont test until end”.

## Evidence and implementation

Intake's onForgetKey previously awaited exact-provider storage deletion and,
on confirmed success, unconditionally set the shared browser-provider armed
flag false. If a person switched provider and acknowledged it while deletion
was pending, the old settlement could clear that newer acknowledgement.
Deleting a nonselected provider could also clear the current acknowledgement.
Current-source equality alone cannot distinguish A → B → A or same-source
uncheck/recheck. The existing failed-Forget fixture requires zero disarm and
zero refresh on false, followed by one of each on a confirmed selected retry.
That fixture is read as source, not executed here.

Own only src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx and root records:

1. Add one private owner ref with generation, mounted, committed choice,
   draft source, armed state and current disarm/refresh callbacks. Lifecycle
   useLayoutEffect activates it; cleanup marks it unmounted and retires its
   generation. Strict replay reactivates without resetting that generation.
2. A separate unconditional committed layout observer retires actual choice,
   draft-source or armed changes and updates the current callbacks. Callback
   identity changes alone preserve acknowledgement ownership. Source-selection
   and arming gesture wrappers retire synchronously before every forward call,
   including same-value gestures and A → B → A before a prop commit.
3. Forget captures its generation and selected-provider ownership before the
   unchanged exact-provider storage await. Failed deletion publishes existing
   local failure only while mounted; it neither disarms nor refreshes. Confirmed
   deletion clears matching local failure only while mounted. Direct disarm
   requires captured and current selected ownership, matching generation and
   a live mount; retire synchronously before invoking the current setter.
4. Every confirmed deletion invokes the current retained refresh callback,
   including stale or unmounted old Intake settlement. The old owner retains
   its last committed callbacks after unmount; a new Intake has its own ref.
   Workspace's existing refresh publication is mount-guarded. Save is unchanged.

> **DEVIATION (implementation, 2026-10-01):** The design wording used the
> committed draft source for selected-provider equality; the builder uses
> explicit runSourceChoice and tracks draftRunSource changes for retirement.
> Browser providers require an explicit choice: resolveAgentRunSourceV1's auto
> path returns companion or local, and enabled Intake controls use the effective
> source. Architecture and adversarial source review confirm that the two sources
> agree on the supported enabled route; later effective-source fallback retires
> ownership. No supported automatic browser-provider case requires correction.

No UI, copy, control/store API, schema, transport or authority change. Preserve
user data, Undo, consent, Stop revocation, exact recipient/key deletion,
resource accounting and fixed limits. A refreshed inventory can independently
withdraw arming if the selected key is actually gone; ownership fencing must
not suppress that truthful availability change.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/run/AgentRunIntakeRegion.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
npm run verify:quick
npm run gate
```

At the authorized end, extend the existing Intake storage fixture with held
deletion and positive settlement. This meaningful acceptance remains
unwritten/unrun:

Use a stateful host or explicit committed rerenders for source/arming changes;
the current fixture has setter spies, which alone do not exercise the committed
observer. Hold entry through the real Forget control, change source through its
native radio, arm through its native checkbox, then replace the refresh callback
and settle deletion. Assert the newer selected/checked state and exactly one
current refresh with no late false arming call.

- Unchanged selected-provider confirmed deletion disarms exactly once and
  refreshes. Failed deletion preserves arming/listing and shows the existing
  failure; confirmed retry retires that failure and refreshes exactly once.
- Forget nonselected provider; keep current acknowledgement while refreshing
  actual inventory. Hold A's deletion, choose and acknowledge B, then settle A;
  the old direct disarm cannot clear B's acknowledgement.
- A → B → A, same-source uncheck/recheck and same-value forwarded gestures
  retire old ownership, including gestures batched before prop commits.
- Parent-driven committed choice, source and armed changes retire ownership.
  Callback-only replacement preserves it but settlement uses current callbacks.
- Unmount/remount and Strict replay retire old acknowledgement ownership.
  Old local failure writes stay quiet; confirmed old deletion still refreshes
  its retained Workspace owner. Multiple pending successes cannot reuse an
  acknowledgement after the first guarded disarm.
- Real listing refresh may remove a now-missing selected source and withdraw
  its arming independently. Preserve that existing fail-closed truth and the
  same provider key/storage and transport recipient boundaries.

Reuse the current agentic provider-key browser journey for actual storage
scheduling, controls, focus and speech. No tests, checks, builds, browser/server
work, installs or gates ran in UX106. Native/storage/lifecycle behavior,
typing/source/docs and combined emitted fit remain unverified. One shared
frozen-tree gate remains deferred to the authorized end, with the qualified
runtime and fixed bundle limits.

## Outcome and continuation

The one-file correction is written; GPT-6.1 Sol architecture, adversarial,
product/accessibility and existing reader compatibility actual-source reviews
are CLEAR, with no required correction. No reader migration is required by the current membership,
region, consent, Look or source-reader contracts. No test, fixture or reader has
been added or migrated. UX43–106 remain local/unqualified;
qualified main remains unchanged.

Provider-listing metadata remains queued. Independent source review confirms
that readStoredProviderListing reads recognized row IDs, while Workspace
eligibility validates actual keys through browserProviderKeyStoredV1. A future
presentation-only checking/listed/unreadable record must not feed the selector
or admission, or force validated eligibility empty merely because the separate
metadata read failed. Preserve confirmed display metadata during unreadable
refresh, existing validated eligibility policy and refresh lifetime ownership.
Old Planner keeps its current raw-ID eligibility policy. No listing correction
is implemented in UX106. UX107 implements separate provider listing status,
preserving this acknowledgement owner and validated eligibility policy; its
executable acceptance remains deferred. Expanded independent review continues.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
58167d50ae5249ee02242f3cb0eb4b199364140df2525179f595bcae03371785
(AgentRunIntakeRegion and CHANGELOG only). This is bookkeeping, not
qualification. Commit hooks are bypassed under the testing deferral; no main
integration, publication or acceptance is implied.
