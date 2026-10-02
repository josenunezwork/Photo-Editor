# UX220 — Closed Recipe Handoff

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, ADR 0028,
Workspace/DecisionRegion/ApplyRunToProject and the exact addCurrentDocument path.
Date: 2026-10-02. Clean engine baseline fac9c8f880785237fb940487ba3379320fe47359.
Root owns records/import; a sole isolated GPT-6.1 Sol writer owns three products
after final indexed GOs. Qualified main b2ddd3c1 fixed. Every executable check
and new test material is owner-deferred; historical initial indexing granted no source approval.

## Evidence and goal

ApplyRunToProject.apply:864–895 saves the minted recipe, then awaits the native
onOpenAutomateProject callback and unconditionally announces that it opened.
Workspace.openAutomateProjectForMintedRecipe:10062–10091 creates/finds a project,
awaits exact document captures and final admitted Library append/linkage, then
globally opens Automate Project. Terminal shell Close remains available while
handoffBusy. closeWorkspace publishes open:false synchronously; AppShell:474–475
unmounts on its later render. Final append can settle in that gap, or after Close
and reopen, and old work globally changes navigation. A mount-only or current-
open-only test misses one route. These are source-established schedules, native unrun.

Goal: retire obsolete navigation after an observed Close or unmount, retaining
issued recipe/project/capture/append/linkage work and honest quiet caller feedback.
Do not add cancellation or a general same-mount run/surface ownership claim.

## Ownership and suggested contract

1. Sole isolated Sol writer owns callback-local lifetime logic and return type
   in src/ui/automation/agentRun/AgentRunWorkspace.tsx; forwarded callback type
   in run/AgentRunDecisionRegion.tsx; callback type and exact quiet-result branch
   in workspace/ApplyRunToProject.tsx. Root owns specs/index/PLAN/changelog/Git.
   Preserve all existing source, recipe persistence, rejection feedback, rollout/
   regional/QR1/CR9 grants and native addCurrentDocument capture contracts.
2. Retain callback preconditions and handoffBusy ordering. Before invoking
   createProject/addCurrentDocument or reaching the first await, initialize a
   callback-local monotonic closed flag from !useAgentWorkspaceStore.getState().open
   and install one temporary native full-state subscription. Mark closed when
   state.open === false OR previous.open === false. The previous-open clause
   retains a synchronous nested Close→reopen transition in Zustand's live listener
   iteration. Never reset the flag on reopen. Existing imported store suffices.
3. Keep project selection/creation, exact captures, final Library append and
   linkage in their existing order, without added retirement branches between
   these admitted operations. After await addCurrentDocument settles, return
   literal false before navigation if closed, !mountedRef.current or the fresh
   canonical store is closed. Otherwise keep the existing openProjectAutomation
   call and void success. No dropped writes, rollback, retry or swallowed error.
4. Unsubscribe in finally before the existing unconditional setHandoffBusy(false).
   No effect/ref/state/session registry/AbortController/timer. Each callback owns
   its own listener until settlement; a never-settling native operation retains
   it. No timeout is added. An earlier arbitrary throwing Zustand observer can
   interrupt notification delivery; this does not promise universal delivery.
   Existing native Brief pump catches its own errors. Current-open and mount
   guards remain necessary, and no wider tab/Hub/Zen/surface retirement is implied.
5. Workspace and DecisionRegion callback return Promise<void | false>.
   ApplyRunToProject prop supports Promise<void | false> | void | false. Capture
   the awaited outcome in apply and return only for outcome === false, before
   the existing opened-success sentence. Preserve recipe persistence, saved flag,
   legacy void success, native rejection catch and unconditional applying cleanup.
   Quiet retirement adds no failure/success sentence and mints no authority.
6. No copy/markup/focus/layout/store/schema/provider/execution/Stop/budget/resource
   changes. Comments explain only mechanism. Cost one callback-local Boolean,
   one subscription/unsubscribe per pending handoff and bounded final guards,
   one caller local result. No retained owner beyond pending operation. Workspace
   closure reads two additional existing values (mountedRef/store); source
   inventory remains below 12, with measurement deferred. Emitted bytes unknown;
   fixed bundle limits/residency unchanged. Rollback the types/latch/quiet branch
   together; no data migration. Pixels/math/History/Undo/consent/Cloud exact.
7. Readers: ApplyRunToProject legacy void mint/save/refusal, UX86 bridges,
   DecisionRegion rollout/consent, region/QR1 and addCurrentDocument exact capture,
   ADR 0028 source readers. No mandatory migration found in author/independent
   architecture; final reviewers confirm. No reader/assertion/fixture/config/
   generated or new acceptance material. No editor command changes/parity promotion.
8. Independent final indexed architecture/adversarial-readers/matching UX GOs
   precede isolated branch/grant. Explicit sole-writer return and actual frozen
   three-role CLEAR precede root source commit/serial import/combined review.
   Falsified premises need dated DEVIATION in this spec and renewed GOs before
   reliance. Root serializes Git with hooks disabled; one writer per checkout.

## Deferred acceptance and report

Unwritten/unrun: held create/thumbnail/durable capture/final append, Close before
React cleanup, Close→reopen/nested notification, mount retirement, same-open
ordinary success, exact-false quiet result/legacy void/rejection, preserved
issued writes/linkage, final listener release, speech/focus/type/emitted cost.
At the authorized end run frozen AGENTS shared gate: typecheck/build/vitest/both
Playwright suites, automation:check, automation:artifacts:check/docs:check and
native acceptance. No quick/test/type/lint/docs/whitespace/build/browser/server/
smoke/install/gate or new test material now. Report costs/captures/reader inventory,
deviations/receipts/ownership/local commits/unrun limits. Source-only review grants
no runtime/main/publication qualification; broader loop ACTIVE.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
for the unchanged contract at index 90854b62, retained at corrected 5b98392e.
No correction or mandatory migration. Root records before isolated sole GPT-6.1
Sol branch/grant. The previous-open latch, final mount/fresh-open guard, admitted
write order, exact-false quiet result, legacy void and finally unsubscribe remain
binding. Source-inspected closure dependency inventory stays below 12; measurement
and native listener/Close schedules/type/emitted/end acceptance stay deferred.
Explicit writer return and actual frozen three-role CLEAR precede root commit/import.

## Actual source receipts (2026-10-02)

The sole isolated GPT-6.1 Sol writer explicitly returns intake ownership with
exactly three products +17/−4 frozen against c5904a3b. Architecture, adversarial/
readers and matching UX each return SOURCE CLEAR. No correction, premise deviation
or mandatory migration. Local latch/current+previous-open observer precedes issued
work; project/capture/append/linkage order remains exact. Final latch/mount/fresh-open
returns literal false before navigation; finally unsubscribes before busy cleanup.
Caller retains recipe/saved flag, exact-false quiet handling, legacy void and errors.
One Boolean, pending listener/disposer and result local; eight outer source bindings,
including the two added store/mount values. No measured closure/emitted qualification.
Root records these receipts before isolated source commit and serial engine import.
Native Close timing, nested reopen, issued writes, listener disposal, speech/focus/
type/emitted/end acceptance stay deferred. No cancellation or same-mount grant.

Root commits isolated source as 3cfd0292 and imports serially as f53e4cb2e; exact
three-product comparison is empty. Both checkouts return to root ownership with
source frozen for combined architecture and final records review. Combined current
batch is seven products +53/−11 and manuals +13/−11 versus fac9c8f8; main fixed.

Independent combined architecture returns SOURCE CLEAR at immutable f53e4cb2e
for exact issued captures/linkage, Close latch and literal-false caller, without
authority/resource/import changes or reader migration. Final records review
follows with source frozen; all native/type/emitted/end acceptance stays deferred.
