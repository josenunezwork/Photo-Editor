# UX139 — First Sharing Limits

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux133-ask-refusal-events.md. Date: 2026-10-01.
Source baseline: clean 290369477 in agent-engine-ux. Implementation follows
UX136 serially in the isolated attached agent-intake-clarity checkout.
One writer; root integrates serially. Primary main remains b2ddd3c1.
Owner says “also dont test until end”.

## Source evidence and goal

Use a Model enters the real provider-sharing review. ProviderHost.refresh
always supplies coverage.getSnapshot. Before first approval this non-null
allowance has allowanceId null, status none and expiry null. SharingReview
tests object truthiness, selecting retained-agreement prose and omitting the
initial automatic-revision, active-time and start-on-send expiry disclosure.
The ledger receives its ID only through explicit approve.

References: CreativePartnerProviderControls route, creativePartnerCanvasHost
sharingNeeded, WorkspaceHost permission decision, creativePartnerProviderHost
refresh, providerCoverage.getSnapshot/approve and CreativePartnerSharingReview.
Independent UX discovery and adversarial design are GO. No runtime observation
or actual affected owner review is claimed.

## Ownership and suggested design

One builder owns only
src/ui/automation/agentRun/creative/partner/CreativePartnerSharingReview.tsx.
Select COPY.retainedLimits only for allowance !== null and allowance.allowanceId
!== null; otherwise select COPY.limits. Falsify this suggested condition against
coverage lifetimes and record any deviation before broadening scope.

Do not select by current status or expiry presence: revoked, expired and closed
agreements preserve identity, spent counts and original expiry. ID indicates a
retained ledger, never current transport authority or successful dispatch.
Keep remaining counts, expiry, recipient, images, actual ledger, status gating,
Send/Cancel callbacks, key handling, consent/Stop and focus unchanged. Reuse copy;
no new state, authority, API, dependency, schema/backfill/data rollback, accounting
or fixed-limit change. No mandatory reader migration identified; no new cases/
fixtures/assertions now. Root owns records/commits after writer return and
bypasses hooks under owner deferral. Source rollback restores the predicate only.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/creative/partner/CreativePartnerSharingReview.test.tsx
npm run verify:quick
npm run gate
```

At authorized end, witness the first real Host snapshot and cancelled first
review/reopen selecting full initial limits. Preserve revised reviews after
approved use, Stop and expiry with retained prose/counts/original expiry and
fail-closed approval. Longer first-review layout, native focus/speech, typing/
source/docs and emitted fit remain unwritten/unrun. All tests/checks/scanners/
type/lint/docs/build/browser/server/smoke/installs/gates stay deferred.
Local/unqualified; keep main unchanged until the authorized combined gate passes.

## Implementation outcome

The sole builder changes only the existing limits paragraph's predicate to require
a non-null allowance and ledger ID for retained prose. Initial snapshots select
full initial limits; status/expiry never imply a new allowance. Counts, expiry,
recipient, status gating and callbacks are unchanged. Independent GPT-6.1 Sol
adversarial and product actual-source reviews are CLEAR, including current-reader
compatibility. No required migration, new cases/fixtures/assertions, copy/API/
dependency change or design deviation. Writer ownership is returned to root.
Initial Host/cancel/reopen and retained agreement behavior, longer layout/native,
typing/source/docs and emitted fit remain unwritten/unrun. Root commits locally
after UX136, with hooks bypassed, then imports 2638b6b5 as ed2820d89 after UX136's
b186cde4 without further conflict. Original isolated commits remain retained.
No executable checks or publication; primary main is unchanged.
