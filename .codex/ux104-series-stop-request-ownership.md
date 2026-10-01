# UX104 — Series Stop Request Ownership

Read first: AGENTS.md, PLAN.md and ux103-ask-decision-and-direction-context.md.
Baseline: clean codex/agent-engine-ux at b9d90832; main remains b2ddd3c1.
Date: 2026-10-01. Sole builder owns creativePartnerSeriesRuntime.ts, then
returns writer ownership to root for records and serial integration.
Independent GPT-6.1 Sol discovery, architecture and adversarial design support
the correction. All executable acceptance remains deferred under the owner's
“also dont test until end”.

## Evidence and implementation

runtime.stop sets the local stopped flag and snapshot.stopRequested while
cancelling pending review tokens. Stopped preparation deliberately retains
checked drafts for a fresh selected-draft review and Keep. The existing CP0
runtime fixture explicitly represents stopped preparation with nine ready
drafts followed by prepareKeep and Keep of two selected targets; it is read
as source, not executed here.

Fresh Keep previously cleared only the local stopped flag, after emitting
busy. The snapshot retained stopRequested. SeriesWorkspace derives canStop
from busy && !stopRequested and publicationStopping from busy && stopRequested;
SeriesReviewPanel rendered disabled Stopping, and Activity omitted Stop.
The new explicitly reviewed publication therefore lacked its working Stop
entry. Resetting after notification could also erase a synchronous Stop.

Own only src/automationRuntime/creativePartnerSeriesRuntime.ts and root records:

1. Fresh prepareKeep resets local stopped before its initial notification,
   and includes stopRequested:false in that busy emission. Entry admission
   gates remain unchanged. Check stopped/disposed before reviewOwner.prepare
   and immediately after its await, returning false before token exposure.
2. Keep consumes that fresh review without resetting local stopped again.
   closeSourceInspection emits, so recheck stopped/disposed/reviewToken after
   it before token consumption or the initial publication busy emission.
   That emission sets stopRequested:false for the admitted current request.
3. After claim revalidation, return false on stopped/disposed before creating
   or persisting a journal. Independently stale claims keep their refusal path.

Stop/dispose already cancel the review owner; no extra cancellation call is
needed. Never reset in generic emit, finally or after an await. Preserve the
old stopped preparation, retained drafts/artifacts, ordered exact selection,
owner generations, aborts, publication loops/transactions, spent resources,
provider allowance, capacity admission, completed versions and durable receipts.
This permits a new explicit review and preserves Stop on that new request.
No automatic continuation, authority, UI, API, copy, schema or persistence change.

## Deferred acceptance

```sh
npm test -- src/automationRuntime/creativePartnerSeriesRuntime.test.ts src/ui/automation/agentRun/creative/partner/series/SeriesWorkspace.test.tsx src/ui/automation/agentRun/creative/partner/series/seriesReviewController.test.ts
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun in the existing runtime/Workspace
fixtures. At the authorized end, witness:

- Stop preparation with retained ready drafts, freshly review the exact subset,
  then Keep. Stop is available in both Series Review and its live Activity card
  during the new review/publication; the old preparation/counters remain factual.
- Hold review preparation; Stop prevents token exposure and subsequent Keep.
  A subscriber Stop at the initial busy notification remains latched and no
  owner prepare or publication begins. Success/failure settlement balances busy.
- Keep while source inspection is open; a subscriber Stop at its close
  notification prevents token consumption and publication busy admission.
- Stop on Keep's initial busy notification or during held claim revalidation;
  no journal/version/publication begins. Ordinary stale claim keeps its refusal.
- Stop during an in-flight publication preserves any confirmed commit, records
  its actual outcome, prevents subsequent dispatch, and preserves unchanged
  resource accounting and durable results.

Stop during later journal verification or persistence retains its existing
behavior; this correction does not promise that every cancellation timing
prevents journal creation or cancels an already dispatched transaction.

Subscriber cases establish the runtime notification contract; native timing
requires separate browser/storage inspection. Reuse the current Series browser
journey and inspect actual Stop availability, wording, focus/speech, saved
subset and retained remaining work. No tests, checks, builds, browser/server
work, installs or gates ran in UX104. Native/storage/GPU behavior, typing/source/
docs and fixed combined emitted fit remain unverified. One shared frozen-tree
gate is deferred to the authorized end, with the qualified runtime/limits.

## Outcome and continuation

The one-file correction is written; GPT-6.1 Sol architecture, adversarial and
product/accessibility actual-source reviews are CLEAR, with no correction
required. The separate busy target
selection/inspection presentation, delayed Forget acknowledgement ownership,
key-listing metadata and Activity action naming remain queued in UX103.
No part of those follow-ups is included here. UX105 implements busy target
controls and Activity action context, with executable acceptance still deferred.
Delayed Forget ownership and listing metadata remain queued. UX43–104 remain
local/unqualified; qualified main remains unchanged and expanded parallel
continuation is active.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
4b123d64e55c56203d80394335ca55778f803fc0816f595f04d7ea7b1c6d0468
(creativePartnerSeriesRuntime and CHANGELOG only). This is bookkeeping, not
qualification. Commit hooks are bypassed under the testing deferral; no main
integration, publication or acceptance is implied.
