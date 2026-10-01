# UX149 — Provider Final-Review Scope

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
autopilot1-one-prompt-mode.md, ux131-repair-settlement-ownership.md and
docs/adr/0087-agent-autopilot-task.md. Date: 2026-10-01.
Baseline: clean a4a8db70 in agent-engine-ux; primary main clean b2ddd3c1.
Owner says “also dont test until end”; keep this resumed round local.

## Evidence and goal

Workspace.prepareLocalFinalReviewAfterConfirmedMutation:5336 validates a confirmed
mutation, installs its exact recovery witness, then awaits local capture. Document
replacement retires checkpointEpoch and recovery; capture returns null, but the
helper at 5396 and provider catch/finally at 8382–8404 can publish the old run's
recovery/failure/stopped feedback into the new scope. Architecture, adversarial
and matching UX discovery/design are GO for private scope guards; no runtime race
is observed. Keep current-scope recovery and already-started same-document Stop
review while retiring old presentation.

## Ownership and suggested design

One GPT-6.1 Sol engine worker owns only
src/ui/automation/agentRun/AgentRunWorkspace.tsx. Other lanes are read-only until
an isolated writer is assigned. Root owns records/commits and serial imports;
preserve unrelated edits and old isolated branches. Falsify this design and record
dated deviations with source evidence before relying on an assumption.

1. Shared final-review helper captures existing checkpointEpoch and the validated
   exact confirmed-mutation document. Require mount/epoch/document admission
   before installing recovery and immediately after capture before either
   failure or positive preview/journal/recovery writes. Retired scope returns
   false quietly. Retain real capture failure on the current scope.
2. Capture admitted non-null run ID and exact bindings before provider ownership
   publication. Catch uses that narrower current run/document predicate before
   all failure feedback, including companion degradation, and again after the
   helper await. Keep cleanup independent of these presentation requirements.
3. Capture execution epoch and admitted observedDocument BEFORE executeProposal.
   executeProposal can settle Autopilot and clear IDs/runDocument on an unchanged
   proof refusal. On next-stop, reject unmount/changed epoch first, then select
   the retained checked successor runDocument ref or captured observedDocument
   for deliberately cleared unchanged/refused Stop. Require exact live identity
   and retain that validated terminal scope before the caller settles Autopilot.
   Use that explicit witness for rememberLatestConfirmedMutationDocument.
4. Preserve revoke → helper → stopped ordering. The captured current terminal
   scope permits stopped after helper even with deliberately cleared IDs and
   no new mutation/false helper result. Do not reconstruct ownership from a late
   live-store document read or require provider generation/abort to remain live.
5. Carry proven execution/catch/terminal document witnesses through finally.
   Exact-controller cleanup and releaseProviderExecution remain unconditional;
   only timeline/stage/terminal presentation is gated. Do not return from finally
   before release. Cover normal success/refusal/abort/early Autopilot settlement
   and checked successors, with no late document adopted merely to pass a guard.

Concrete placement: after common admission and before Gemini ownership, use a
private readonly scope {epoch, document}, capture exact run ID/bindings/epoch and
initialize retained scope only from admitted preview/run-document equality.
providerRunCurrent checks mounted/captured ID/exact bindings/epoch and non-null
authoritative runDocument equal to the live document. Refresh retained scope
per turn only under that predicate and observedDocument equality. After execution,
retain validated input/checked successor before downstream awaits or settlement.
Finally may present through providerRunCurrent OR retained scopeCurrent. The
live route covers existing checked repair successor/proven predecessor adoption;
the retained route covers deliberate terminal nulling. Last-confirmed-mutation
alone is insufficient after a repair revert. Taste durability changes no document.
Architecture, adversarial and matching UX pre-edit designs are GO for these
private witnesses; actual-source review follows writer return.

The non-null run document inside executeProposal is adopted only by its existing
checked successor seam; failed successor/grant verification advances checkpoint
epoch. Same-document Stop and intentional Autopilot settlement leave that epoch
unchanged; Clear/document replacement/new-run/hydration advance it. Existing
controller/execution-owner admission excludes successor Gemini ownership until
finally releases. Inspect all actual return and settlement paths to prove this.

Keep exact provider/grant revocation synchronous, retained output/History/Undo,
preview focus, journals, resource accounting and fixed budgets. No new transport,
grant, generic execution, command, loader, copy, API/result, schema/backfill,
database rewrite or dependency. Source rollback restores presentation admission;
no stored-data migration. No mandatory reader migration identified at design.
Do not add cases/assertions/fixtures while acceptance is deferred.

> **DEVIATION (design review, 2026-10-01):** A global non-null run-ID/bindings
> helper guard would discard the terminal Autopilot preview after intentional
> revocation. A later proposed next-stop witness captured only after execution
> is also too late: proof refusal at executeProposal:4456 can already settle and
> clear runDocument. Retain admitted input/epoch before execution and accept only
> its proven checked successor or unchanged fallback. Shared capture and catch
> admission remain distinct; no behavior is removed to simplify ownership.

## Deferred acceptance and report

`npm test -- src/ui/automation/agentRun/AgentRunWorkspace.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.hostedSource.test.tsx`
and one frozen combined `npm run gate` remain deferred until owner authorization.
Preserve existing Stop-retained capture/focus and exact-object replacement readers.
Witness confirmed mutation → provider failure → held capture → document switch/
Clear/unmount; same-document Stop during held capture; proof-refused/unchanged
Stop after early settlement; checked successor plus Stop; current capture failure;
and unconditional owning-controller/provider release after scope retirement.
Report concrete source outcome, all owner witnesses/return paths, changed files,
necessary reader migrations/deviations and remaining boundaries. All tests/quick
checks/scanners/type/lint/docs/build/browser/server/smoke/installs/gates remain
unrun; native, typing, closure and emitted fit unqualified. Source reviews are
independent of runtime/release qualification; qualified main stays unchanged.
