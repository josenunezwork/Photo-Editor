# UX127 — Reviewed Preparation Retirement

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux124-pre-run-region-retirement.md / ux126-jobs-explicit-acknowledgements.md.
Baseline: clean e7e35112 in codex/agent-engine-ux. Qualified main stays
b2ddd3c1. Date: 2026-10-01. One builder owns Workspace only, then returns
ownership to root. Independent GPT-6.1 Sol engine discovery, architecture and
adversarial source designs are GO. All executable acceptance stays deferred
under “also dont test until end”.

## Evidence and bounded goal

Pre-run Mark waits in Library create/add while canPrepare and oneIntake.canMakeIt
omit handoffBusy. Native Prepare and reviewed Make It can accept and publish a
new exact preview on the same document object, then old Mark can open its region
surface. UX124's document/Stop/teardown boundaries do not retire that gesture.

Retire the originating exact pending Mark only when reviewed preparation passes
its existing synchronous capture refusals. Preserve ignored/refused preparation
and automatic capture behavior. This is narrower than all foreground ownership.

## Suggested implementation and ownership

Falsify each seam before editing; record deviations here. Own only
src/ui/automation/agentRun/AgentRunWorkspace.tsx. No necessary existing-reader
migration is identified; report any actual binding change before touching it.
No new cases/fixtures, exported helper, authority or API changes.

1. Add one private nullable option to prepareExactPreview carrying the exact
   pending pre-run record. Reuse its existing type/shape. Omitted and explicit
   null must leave the latest slot alone.
2. Immediately after existing preview-busy, throwing status, visual-budget,
   missing API/actions/status document and exact document ID/revision refusals,
   before pending post-commit setup, preparing stage or capture, retire only
   the supplied non-null record while it is the exact pending ref. Set only
   retired; retain slot and handoffBusy until Mark's existing owning finally.
   Accepted capture retirement remains valid if that capture later fails.
   Do not put retirement in invalidatePreviewAuthority or all preview calls.
3. Move the existing Prepare body into a private helper taking the originating
   record. Keep public prepareFromButton zero-argument: native Intake directly
   supplies it to onClick, so adding an optional record there could accidentally
   interpret a React event as the record. The wrapper captures the pending slot
   at the explicit gesture before any existing callback-bearing Prepare work,
   then forwards it. The private helper passes it to prepareExactPreview.
4. In tryCreativeRequest, capture the exact record after existing entry refusals
   and before invoking createCreativeSession/first await. Both delayed null and
   rejected/throw fallbacks call the private helper with that original record,
   including explicit null. They never reread latest Mark at settlement. A
   successful creative session keeps its existing behavior.
5. All automatic callers leave the private option unset: execution/recovery,
   post-commit/run-loop, Instant internal and Autopilot initial captures. Reviewed
   Make It already uses the public Prepare wrapper and needs no new branch.

Preserve public/native/keyboard callback wiring, four guarded run openers and
one default pre-run call, settlement callbacks, SECTION MAP/dependencies,
current accepted preview/Mark and unavailable feedback, issued Library records,
data/Undo, consent/Stop/provider, grants/counters/accounting and fixed limits.
This corrects the existing Workspace preparation seam; no new subsystem.

## Limits

Task, Instant, goal changes, ordinary Run, successful creative-session admission
and already-open pauses remain separate. An original-null fallback cannot retire
a later Mark, and original A cannot retire B after A settles. This does not claim
global gesture ordering or cancel/roll back Library writes.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/hooks/useRegionPause.preRunMark.test.ts src/ui/automation/agentRun/hooks/useRegionPause.reviewedRun.test.ts src/ui/automation/agentRun/run/AgentRunIntakeRegion.test.tsx src/ui/automation/shared/qr1ExhaustiveDeps.behavior.test.ts
npm run verify:quick
npm run gate
```

No command is run now. Meaningful extensions remain
unwritten/unrun until authorized end acceptance:

- Hold Library create/add separately, accept native Prepare/reviewed Make It,
  require a genuine new preview, then no late Mark open/advice/failure.
- Exercise every existing capture refusal followed by normal Mark completion.
  An accepted capture failure still retires the old Mark.
- Exercise both creative fallbacks with original null and A-settle/B-start;
  later B survives, including a fallback that itself passes preview admission.
- Automatic capture leaves valid Mark intact. Retired slot remains occupied
  until owning finally; fresh Mark works after settlement and saved records stay.
- Native interaction, typing/source/docs, held promises, transient documents,
  callback bindings and combined fixed fit remain unqualified.

No tests, quick/type/lint/docs/source checks, builds, browser/server work,
installs or gates now. Main stays unchanged until one authorized shared gate
passes on the frozen combined tree.

## Outcome

One builder implements Workspace only and returns ownership to root. The delta
adds 22 lines and removes three: private nullable preview origin, exact-ref
retirement after synchronous refusals, private Prepare helper, zero-argument
native wrapper, and original record across both creative fallbacks. Automatic
captures omit the option. Final independent GPT-6.1 Sol architecture,
adversarial, product/accessibility and reader actual-source reviews are CLEAR;
no required correction or existing-reader migration, no new cases/fixtures.
Existing imports, hook/dependency/source pins, settlement and accounting remain.
All executable acceptance is deferred. UX43–127 remain local/unqualified and
main unchanged.

## Continuation

Complete Context recovery has a consolidated ten-product source design and
seven necessary existing fixture shapes. Shared admission/reset ownership is
narrow to positive Include and both Fresh paths. Retain the lease through
storage completion and local manifest publication; capture the actual bound
port and fence callback reentry. Dedicated recovery listeners cannot clear
native/provider resources. Disposal/epoch/operation retire before notifications;
exact release clears ownership before idle notification with no later old writes.
Upper subscription and reused Fresh bundle survive project replacement while
other saved-record work retains local busy exclusions.

The proposed completion-tag provenance boundary refines the earlier host-ack
projection: a historical receipt stays while acknowledged installation awaits
storage/local completion, then clears only for a matching successful outcome.
It asserts historical recovery provenance, not runtime currentness.
[UX128](ux128-session-context-recovery.md) records final architecture, product,
adversarial and data-contract design GO, including matching acknowledgement
kind, exact adoption for unchanged successors and checked success after idle
callbacks. Context implementation and actual-source review remain planned;
no Context products changed here. Task/Instant/goal/ordinary Run/successful
creative and already-open region ordering remain separate from UX127.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
4a4fa130642be3a2ced36f4adb72b5792738d898d49dc8057aad3432462372b0
(Workspace and CHANGELOG only). This is bookkeeping, not qualification.
Hooks are bypassed under the owner's testing deferral; no main integration,
publication or executable acceptance is implied.
