# UX137 — Pause During Explicit Review

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux131-repair-settlement-ownership.md. Date: 2026-10-01.
Source baseline: clean combined 290369477 in agent-engine-ux.
Implementation follows UX135/UX138 serially in the engine checkout; one worker.
Other isolated Jobs/sharing changes integrate afterward. Main remains b2ddd3c1.
Owner defers all testing until the end.

## Source evidence and goal

The real run loop publishes plan-review-ready/proposal-review-ready and stage
paused before awaiting the corresponding explicit decision. The controller stays
live. StreamRegion still enables Pause because it excludes only pausePending and
Stop. pause sets pauseRequested and addTimeline also replaces live status with
“Pausing. The action already running will finish first.” The promise still waits
for approval/decline/Stop; that new feedback misstates the current review wait.

References: AgentRunWorkspace awaitPlanReview/awaitProposalReview and pause,
AgentRunStreamRegion Pause, AgentRunStatusPanel and workspace status copy.
UX discovery and independent architecture/product source designs are GO before
implementation. This is source-backed, not an observed owner interaction.

## Ownership and suggested design

One worker owns AgentRunWorkspace.tsx and run/AgentRunStreamRegion.tsx under
src/ui/automation/agentRun. Add either exact pending review to the existing
Pause disabled predicate. In pause, return before flag/timeline changes when
either current pending-review ref is nonnull, covering the pre-render gesture.
Preserve button/name/order/classes/touch target; associate the existing
agent-run-run-detail review guidance only where its paragraph actually mounts:
pending review, no continuation seed, no failure story and no renderer recovery.
Falsify refs, props and description lifetime; record deviations before expansion.

Do not use stage === paused as a blanket gate. Do not clear an earlier requested
Pause: a held provider turn can reach review in an already-started iteration.
Plan approval reaches continue/next loop fence; proposal approval can execute the
explicitly approved action before executeProposal observes Pause.
No new timing promise or label is introduced. Preserve review identity, Go to
Review, approve/decline/Start Over, Stop, ordinary work Pause and continuation.

No native document/data/Undo, consent/provider/grants/accounting, API/dependency,
schema/backfill or fixed-limit change. No new feature satellite; existing refs
and supplied props suffice. No required reader migration identified; no new
cases/fixtures/assertions. Root owns records and hook-bypassed commits after
worker return; source rollback only. Native disabled-control descriptions and
existing pause-requested focus settlement need end acceptance.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
npm run verify:quick
npm run gate
```

At authorized end, Plan/Proposal waits reject a new Pause without replacing
review-ready feedback. Hold provider reply with Pause previously queued and
require that flag to survive explicit review. Preserve Stop resolving the wait,
ordinary working Pause, settled continuation, exact actions and review routing.
Native keyboard/focus/speech/descriptions, held timing, typing/source/docs/closure
and emitted fit remain unwritten/unrun. All tests/checks/scanners/type/lint/docs/
build/browser/server/smoke/installs/gates stay deferred. Local/unqualified; main
unchanged until one authorized shared gate passes on the combined frozen tree.

## Implementation outcome

One GPT-6.1 Sol worker implements the current-ref Pause guard and Stream's
derived exact pendingReview, disabled predicate and full existing-description
mount condition after UX135/UX138, then returns ownership. The handler returns
before flag/timeline writes; no earlier queued Pause is cleared. Button node,
name/styles/order, Stop, review navigation and decisions are unchanged.

Final independent GPT-6.1 Sol architecture, product/accessibility and reader
actual-source reviews are CLEAR. No required migration, new cases/fixtures/
assertions, design deviation or API/copy/dependency change. Explicit review/prior
Pause held timing, native disabled-control focus/descriptions/speech, typing/
closure/source/docs and fit remain unwritten/unrun. Root commits locally with
hooks bypassed; no executable acceptance or publication, primary main unchanged.
