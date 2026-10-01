# UX145 — Checkpoint Write Admission

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux140-current-park-save.md. Date: 2026-10-01.
Source baseline: clean 9a490651 in agent-engine-ux. Primary main b2ddd3c1.
Owner says “also dont test until end”; all executable acceptance stays deferred.

## Evidence and goal

Workspace.saveInteractiveCheckpoint captures epoch/bindings then awaits native
journal/checkpoint digests. Ordinary Clear at 9543–9549 retires them and clears
the prior link while saving. The old writer resumes at 12328, selects null prior
and can create a second recovery checkpoint before its post-database owner guard.
The prior durable checkpoint remains. Architecture and adversarial discovery are
GO for preventing this retired invocation; runtime timing is not observed.

## Ownership and suggested design

One engine worker owns only src/ui/automation/agentRun/AgentRunWorkspace.tsx.
Immediately after checkpoint construction/validation, before prior-link selection,
return false unless mounted, captured checkpoint epoch current and exact captured
bindings current. There must be no await between this guard, link selection and
database method invocation. Retain post-database owner/digest checks, boolean
receipt, catch feedback, journal-prefix accounting and finally lock release.
The lock stays held through retirement: only this writer sets it true/false;
scope resets do not release it. No early prior capture or new identity needed.
Falsify suggested design and record justified deviations.

Root owns records/commits and serial integration, bypassing hooks. No database/
schema/backfill/API/copy/dependency/authority, provider/resource, consent/Stop,
data/Undo or fixed-limit change. No mandatory reader migration identified.
Source rollback restores admission only; old durable checkpoints are untouched.
This fences invocation, not cancellation of an already admitted transaction.

## Deferred acceptance

`npm test -- src/ui/automation/agentRun/AgentRunWorkspace.park.test.tsx`
and the one frozen combined `npm run gate` are deferred until owner authorization.
Hold journal/checkpoint construction through Clear, scope replacement, unmount
and new-run/resume ownership; require zero retired database calls/adoption, false
and eventual lock release. Preserve positive create/update, mismatched digest,
rejection and retirement after database admission. No new cases/assertions/
fixtures now. Every test/check/scanner/type/lint/docs/build/browser/server/smoke/
install/gate remains unrun; native/typing/closure/emitted fit unqualified.
Report concrete source outcome/readers/deviations and remaining witnesses.
Keep this round local and qualified main unchanged.

## Implementation outcome

The sole engine worker adds the six-line mounted/epoch/exact-bindings guard
after built-checkpoint validation and before prior-link selection/invocation.
No intervening await; post-call owner/digest adoption, boolean receipts,
catch/journal accounting and finally lock release are unchanged.
Adversarial and matching product actual-source reviews are CLEAR. No required
reader migration or design deviation; no new cases/assertions/fixtures.
Writer ownership returned; root commits locally with hooks bypassed.
Held retirement, already-admitted completion and native/typing/fit remain unrun.
