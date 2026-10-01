# UX102 — Instant Admission Ownership

Read first: AGENTS.md, PLAN.md and ux101-run-tracking-and-cancellation.md.
Baseline: clean codex/agent-engine-ux at 3886a420; main remains b2ddd3c1.
Date: 2026-10-01. A sole builder owns AgentRunWorkspace; root resumes sole
writer ownership after its handoff. Independent GPT-6.1 Sol architecture,
adversarial and product lanes review the actual implementation. The owner's
“also dont test until end” continues to defer executable acceptance.

## Evidence and implementation

The real Instant admission coordinator awaits a capacity-safe Library version
write before checking the admission epoch and capturing its comparison
checkpoint. Closing the Workspace during that wait previously left its epoch
current. The separately mounted canvas could therefore capture after teardown;
the caller then returned before releasing the eligible grant. Goal/source
changes also left the coordinator reading the admission closure's old values.
The full editable goal can change beyond its bounded digest, or away and back.

After admission publishes a grant, its internal preview preparation has a
second wait. A retained terminal run ID bypasses ordinary idle source
invalidation. Checking only the admission busy flag misses that preparation
interval and can strand the old grant after a changed draft.

Own only AgentRunWorkspace.tsx and root records. The written correction:

1. Advances the admission epoch at teardown and every exact goal change.
   Same-value updates retain the epoch. Digest reads use the live goal ref;
   coordinator fence reads sample the live source and recompute the digest.
2. Retires a changed source while admission or its exact first preparation is
   pending, before the retained-run early return. Ordinary idle invalidation
   also advances the epoch. Active admitted-window source availability keeps
   its existing semantics; shared preview invalidation remains unchanged.
3. Checks mounted state, epoch and revocation before either admission result
   branch. Retired refusals are silent; retired eligible results release their
   exact handle through the captured action object. A completed Library
   version is preserved, including when its admission has become stale.
4. Tracks the admitted grant as the exact first-preparation owner before
   admission busy clears. Resolution and rejection retire only that owner,
   release its handle, and clear grant/restore/dispatch presentation only when
   the captured grant remains current. Teardown releases the held handle
   without state writes. Existing window release clears its matching owner.
5. Keeps admission busy cleanup in its original admission-only try/finally.
   A separate preparation try/finally cannot clear a newer admission's busy
   state. Unchanged success keeps one restore version, one checkpoint, internal
   exact preparation and the existing generation-bound arm. Genuine current
   refusal, same-owner null preparation and unexpected rejection semantics
   remain unchanged.

Preserve data/Undo, consent/Stop, provider fences, exact resources, capacity
admission and fixed budgets. No coordinator, Canvas, schema, command, provider
transport or public API changes. No test or reader migration is written here.

> **DEVIATION (implementation, 2026-10-01):** The builder initially placed the
> awaited preview inside the admission try/finally and manually cleared busy
> before it. Independent review showed that old preparation A could then clear
> newer admission B's busy state. Root restores the original admission-only
> scope and carries the exact grant into the separate preparation scope.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/AgentRunWorkspace.instant.test.tsx src/ui/automation/agentRun/run/agentInstantRestoreCoordinator.test.ts
npm run verify:quick
npm run gate
```

At the authorized end, add meaningful held-promise coverage through the real
Workspace/coordinator, rather than replacing the coordinator with a mock:

- Hold the capacity-safe Library write for A, close and reopen the Workspace,
  admit B, then settle A. Require no late A capture, B's usable exact handle,
  preserved completed Library version and unchanged document/history.
- Edit the goal, including suffix changes beyond 200 characters and A→B→A;
  change source, including with a retained terminal run ID. Resolve both
  eligible and refused old admission results. Require no old grant, arm,
  preview, consent, dispatch, mutation, refusal, pace, timeline or focus update.
  Busy settles with the real write and a fresh explicit attempt remains usable.
- Hold published A's first preparation, then edit goal/source or close; inspect
  resolution and rejection. Require exact release, no stranded window/adopted
  restore/dispatch, and preservation of a newer owner.
- Release A's window while A preparation is held, start B and hold B's mint,
  then resolve or reject A. B stays busy until its own mint settles.
- Preserve positive unchanged admission, genuine current refusal, same-value
  goal updates, same-owner null preparation and ordinary active-window source
  availability. Reuse instant-local.agent-run.browser.spec.ts and inspect real
  GPU checkpoint/storage lifetime, keyboard focus and speech at the end.

All runtime/native interleavings, typing/source/docs, persistence, emitted fit
and the shared frozen-tree gate remain unrun. Use the qualified runtime and
fixed limits for combined qualification. Source review is not qualification.

## Outcome and orchestration

Implementation is written; revised GPT-6.1 Sol architecture, adversarial and
product/accessibility actual-source reviews are CLEAR. The focused overlap
review also confirms the admission-only cleanup correction. The
six independent discovery lanes also identify queued Ask presentation work:
initial awaiting-choice assignments should say Needs a decision; named saved
directions should identify their actions and describe Delete using the existing
preview-ownership consequence. Cross-reviews support both bounded designs.
Repeated Activity action names remain separately queued. Header/status/budget
discovery and the unmounted Context sharing disclosure require no change.

The recurring loop retains the owner's broader parallel discovery/review
request, one writer per checkout and serial integration. Qualified main stays
unchanged; UX43–102 remain local/unqualified.

## Testing-deferral exception

The builder inadvertently ran git diff --check during final diff inspection;
it produced no output. This whitespace check is the sole executed check in
UX102. No tests, type/lint/docs/source scanners, builds, browser/server work,
installs or gates ran. Root stopped further checks and disclosed the exception
to the owner. Commit hooks remain bypassed; no qualification is implied.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
45b14fe83cde211198b54e913ffd0fa61df8e9deb275b0328fbb302cd7d32375
(AgentRunWorkspace and CHANGELOG only). This records the local diff; it does
not establish behavior, emitted fit, main integration or publication.

## Continuation

UX103 continues from 1ff55a9b with the independently reviewed initial Activity
decision label and named-direction action/description associations. UX102
held-promise acceptance and combined qualification remain deferred.
