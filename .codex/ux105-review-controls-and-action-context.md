# UX105 — Review Controls and Action Context

Read first: AGENTS.md, PLAN.md and ux104-series-stop-request-ownership.md.
Baseline: clean codex/agent-engine-ux at 36edd62b; main remains b2ddd3c1.
Date: 2026-10-01. One builder owns the product and existing reader migrations,
then returns writer ownership to root for records and serial integration.
All executable acceptance remains deferred under the owner's
“also dont test until end”. Independent GPT-6.1 Sol architecture, product and
adversarial lanes review the actual changes as source.

## Evidence and implementation

Series runtime review preparation emits snapshot.busy while its preparation
can be settled or stopped and its publication journal remains null. The
controller refuses target selection and inspection while busy. The corresponding
native checkbox and Inspect controls previously remained enabled. Existing
SeriesReviewPanel busy combines preparation state and publicationBusy; folding
every live busy state into it would also change unrelated review presentation.

Thread optional targetControlsDisabled from live SeriesWorkspace snapshot.busy
through SeriesReviewPanel and SeriesContactSheet into SeriesTargetCard. It
disables only the existing native checkbox and Inspect button. Direct saved
sheet/card callers default false; their current behavior remains. Preserve
mounted targets, checked values, target identity/order, canSelect/canInspect,
callbacks, comparison closure, filters, Return, Stop and publication controls.
The runtime refusal remains the enforcement boundary.

ActivityCard previously gave each Open Review and Stop action the same accessible
name across cards. One unconditional useId now supplies IDs for the existing
visible title and action spans. Each button references action then title with
aria-labelledby. Stop retains its existing assignment-versus-job/series label
selected by review.kind. Preserve visible copy, heading level, predicates,
handlers, hit targets, card order, review identity and layout. Repeated visible
titles can still produce repeated action names; IDs establish valid references,
not a new record identity.

Own five product files:

- creative/partner/series/SeriesWorkspace.tsx
- creative/partner/series/SeriesReviewPanel.tsx
- creative/partner/series/SeriesContactSheet.tsx
- creative/partner/series/SeriesTargetCard.tsx
- creative/partner/activity/ActivityCard.tsx

Migrate existing action-name readers in ActivityPanel.test.tsx,
SeriesWorkspace.test.tsx, CreativePartnerWorkspaceHost.test.tsx,
cp-host-series-mount.agent-run.browser.spec.ts and
cp-series-review.agent-run.browser.spec.ts. Preserve article scoping,
counts, callbacks and inert recovery assertions, including the negative
Stop assertion covering all four Activity fixtures. Add no test case or fixture.

There is no state, controller, copy, schema, storage or authority change.
Preserve user data, Undo, consent, Stop revocation, provider boundaries,
resource accounting and fixed bundle limits.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/creative/partner/activity/ActivityPanel.test.tsx src/ui/automation/agentRun/creative/partner/series/SeriesWorkspace.test.tsx src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.test.tsx
npm run verify:quick
npm run gate
```

At the authorized end, extend the existing controlled runtime/Workspace
fixture with held exact review. Witness the same target nodes, checked subset
and order throughout busy settlement; selection/Inspect are disabled and
cannot dispatch gestures, while Stop, Return, filters and comparison closure
keep their current availability. Success, refusal and Stop settlement unlock
target controls according to the live snapshot. Direct callers that omit the
new optional prop retain existing behavior. This meaningful held acceptance
remains unwritten/unrun.

Run the existing CP host and series browser journeys. Inspect full action names,
assignment/job/series Stop wording, voice targeting, native focus when a focused
Inspect control becomes disabled, long titles and responsive layout. Do not
assume automatic focus return. No tests, checks, builds, browser/server work,
installs or gates ran in UX105. Native/runtime/AT behavior, typing/source/docs
and fixed combined emitted fit remain unverified. One shared frozen-tree gate
is deferred to the authorized end, with the qualified runtime and fixed limits.

## Outcome and continuation

The five product files and five existing readers are written. GPT-6.1 Sol
architecture, combined adversarial, Activity product/accessibility and series
product/accessibility actual-source reviews are CLEAR, with no correction
required. Architecture agrees with the narrower target-only prop. Existing
regex readers use fixture titles with no metacharacters; the dynamic browser
title uses exact string matching. No runtime qualification is implied. UX43–105 remain
local/unqualified and qualified main remains unchanged. Delayed Forget
acknowledgement ownership and provider-listing metadata remain queued; expanded
parallel discovery and review continue with one writer per checkout.

UX106 implements delayed Forget ownership, with executable acceptance still
deferred. Provider-listing metadata remains separately queued.

## Local commit receipt

Staged product/reader/changelog binary-diff SHA-256:
564e1de1ee4b93855f2f72acfdd64a79cdf9a6ef620da0c7f506b3a8c69c3f04
(five product files, five existing readers and CHANGELOG only). This is
bookkeeping, not qualification. Commit hooks are bypassed under the testing
deferral; no main integration, publication or acceptance is implied.
