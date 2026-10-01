# UX135 — Pending Instant Auditions

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux102-instant-admission-ownership.md / ux131-repair-settlement-ownership.md.
Date: 2026-10-01. Source baseline: clean combined 290369477 in agent-engine-ux.
Root writes records before yielding this checkout to one implementation worker.
An independent writer owns Jobs/sharing in agent-intake-clarity; integrate serially.
Primary main remains b2ddd3c1. Owner defers all testing until the end.

## Source evidence and goal

Real Instant frame descriptors call auditionInstantEdit. That caller creates
an AbortController for asynchronous History snapshot capture but never retains
or aborts it; completion checks only mounted state and a captured result.
Canvas admits the currently installed last-edit entry and awaits encoding.
Before an overlay is installed, release or before-window comparison changes
display without changing document/history. The capture witness still succeeds
and the old caller installs a History overlay over the newly chosen view.

References: AgentRunWorkspace Instant descriptors, auditionInstantEdit,
auditionInstantCheckpoint/releaseInstantComparison; CanvasView History snapshot
capture and History overlay. Architecture source discovery is GO; independent
adversarial and product source designs are GO before implementation.
This is a reachable display race, not an observed owner session or native mutation.

## Ownership and suggested design

One worker owns only src/ui/automation/agentRun/AgentRunWorkspace.tsx.
Retain one private exact pending AbortController. A stable retirement helper
clears its slot before aborting. Retire at entry to auditionInstantEdit
(including unavailable newer selection), auditionInstantCheckpoint,
releaseInstantComparison, releaseInstantWindow, stopOrClear,
clearRunForDocumentChange and existing main Workspace unmount cleanup.
Claim valid capture before invoking the captured Canvas actions. Publish only
while mounted, with the exact installed controller and a non-aborted signal;
finally clears only that controller. Falsify placement/dependencies against
source and record deviations before expanding scope.

Preserve nullable frame audition without a live grant. Foreign commit/Exit/
confirmed rewind already release the window or comparison. Canvas intentionally
refuses checkpoint comparison while an installed History scrub owns the view;
do not insert blanket previewHistorySnapshot(null) before checkpoint audition.
Retire pending capture only, retaining current display calls and completed
History priority. Abort suppresses publication; underlying encoding may finish.

No Canvas API, GPU checkpoint, native Undo/selection/rewind proof, provider,
consent/Stop, resource accounting, persistence, dependency or fixed-limit change.
No new feature satellite; this repairs existing callbacks. Ensure stable helper
declaration precedes dependency-array evaluation and add its dependencies where
read; executable closure/typing/fit checks remain deferred. No mandatory existing
reader migration identified; public callback names stay. No new cases/fixtures/
assertions. Root owns records/hook-bypassed commits after writer return. Source
rollback only; no stored-data schema/backfill/rollback.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
npm run verify:quick
npm run gate
```

At authorized end, hold actual last-edit capture then release, choose before-
window, request another frame, retire the window, Clear, switch document or
unmount. Late completion publishes nothing; exact current success remains.
Preserve installed manual History priority and nullable/no-live-grant frames;
no Undo/selection/approval callback runs. Strict cleanup/reentry, native focus/
speech, encoding timing, typing/closure/source/docs and emitted fit remain
unwritten/unrun. All tests/checks/scanners/type/lint/docs/build/browser/server/
smoke/installs/gates stay deferred. Local/unqualified; main unchanged until an
authorized shared gate passes on the combined frozen tree.

## Implementation outcome

One GPT-6.1 Sol worker implements UX135, UX138 and UX137 serially, then returns
ownership. This slice adds the private controller slot and stable silent retirement
helper before every dependent declaration. All seven entries retire first, before
unavailable returns/callbacks. Capture claims before invocation; mounted/exact/
non-aborted presence gates publication. An async try/finally clears only the exact
owner, including synchronous invocation failure and rejected/empty capture.
Affected callbacks and main cleanup include the stable helper dependency.

Independent GPT-6.1 Sol adversarial, product/accessibility and reader actual-source
reviews are CLEAR. No design deviation, required migration, new cases/fixtures/
assertions, API/dependency or native display-call change. Nullable frames and
installed History priority remain. Held encoding/retirement, native, Strict/reentry,
typing/closure/source/docs and fit stay unwritten/unrun. Root commits locally with
hooks bypassed; no executable acceptance or publication, primary main unchanged.
