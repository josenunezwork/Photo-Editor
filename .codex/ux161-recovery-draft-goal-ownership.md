# UX161 — Recovery Draft Goal Ownership

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux125-jobs-recovery-focus-ownership.md, ax9-park-and-resume.md and
docs/adr/0068-deliberate-largeness.md. Date: 2026-10-01.
Engine heartbeat baseline 231f526f; source starts after UX162 import df7f75e7.
Qualified main b2ddd3c1 stays fixed. Owner says “also dont test until end”.

## Source evidence and goal

The idle composer remains editable while explicit recovery awaits
loadInteractiveRunForExplicitResume. Recovery currentness at
AgentRunWorkspace.tsx:12835–12842 observes mount, latest bridge request token
and common-run admission, but no accepted goal edits. Completion :12928–12936
clears goal/retained draft; later restoreParkedGoalDraft :12804–12833 awaits
the Assignment list/digest and publishes text through the unowned mailbox.
A newer accepted goal can therefore be cleared or replaced by older recovery.
This is a reachable source sequence, not an owner-data or runtime reproduction.

Let accepted changed-goal edits after the recovery gesture retire both async
phases, feedback and deferred focus. Preserve intentional pre-gesture clearing,
exact-digest restoration, active/editable recipient delivery and draft-only
preview/consent requirements. Report the boundary actually reached.

## Ownership and constraints

One sole builder owns only
src/ui/automation/agentRun/AgentRunWorkspace.tsx in the engine checkout.
Root owns records/commits after explicit writer return. Isolated UX162 is already
returned and serially imported; all other specialist lanes are read-only.

1. Preserve every existing ordinary goal-edit teardown, source claim, retained
   draft rule, Instant/refusal comparison, preview/consent and run reset.
   updateGoal stays the existing one-argument ordinary entry.
2. Keep the initial recovery clear manual: invoking full updateGoal there would
   erase the freshly hydrated redacted counters, bindings and checkpoint journal.
3. Preserve mount/latest request/common admission, live-run and pending-run
   refusals, raw-brief digest admission, null-run checks and stable recovery
   subscription. Add no subscription cleanup epoch or bridge replay protocol.
4. Preserve the ordinary external mailbox effect and exact dependencies
   [pendingGoalDraftSeq, goalLocked, recipientActive]. Keep the extraction region
   ending at const startContinuation intact; place the new drain after that
   function or elsewhere later. External consumption runs before private delivery.
5. No reader/test material, shared mailbox/bridge/store/database/helper/copy or
   exported type/prop/API changes. No source move, new module/loader/dependency,
   editor command/parity change, persisted record/backfill, execution/provider
   authority, pixel/Undo, Stop, consent, resource accounting or fixed-limit change.

## Suggested design — falsify and record deviations

Add a private accepted-text ref with an opaque generation, initialized from the
actual initial goal. Update only on accepted writes and the manual recovery
clear; never overwrite it during render. Ordinary changed text replaces the
generation synchronously before existing mutations, comparing eager accepted
text rather than render-mirrored goalRef. Unchanged text preserves generation;
A→B→A before commit still retires the old owner. Do not move existing goalRef
comparisons or overwrite it ahead of Instant/refusal/source rules.

The private goal-write implementation accepts an optional exact recovery
currentness check. Check it before any owned mutation; owned writes update
accepted text while preserving their generation and perform every existing
ordinary teardown. Keep updateGoal(nextGoal) as the ordinary wrapper.

Capture the generation at recovery entry and add equality to its existing
isCurrent. A new explicit recovery retires its predecessor's pending delivery.
Mirror the manual empty-goal clear into accepted text without advancing this
generation. All existing async/status/failure/focus checks now include ownership.

After the existing digest/null-run checks, normalize matching words by trim then
the existing AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP. Replace only recovery's global
mailbox publication with one private pending record: bounded text and exact
isCurrent predicate, no loaded checkpoint or Assignment list retained. Use a
ref for authoritative identity/consumption and state holding that same record
for a committed wakeup. Changed ordinary goals synchronously retire it.

A committed passive drain follows external mailbox consumption, using the
ordinary write implementation from that committed render. Require exact
ref/state identity and currentness; stale cleanup clears only that owner/state
object. State updater functions stay pure. Inactive or locked recipients retain
one pending record. Eligible delivery requires null run identity, consumes the
ref before the owned write, and clears matching state. This prevents stale
effect snapshots/Strict replay from applying twice or removing a successor.

Set checkpoint-resumed-with-goal only after successful current delivery.
Queued goalInput focus rechecks owner currentness AND latest committed
recipientActive/editable gates. Publish those small gates in a layout ref;
the shared focus resolver's typing/modal protection remains authoritative.
The redacted-status focus keeps its generation guard. No new focus helper or
cleanup retirement. A separate latest-writer ref is unnecessary if the committed
drain owns delivery; report if source falsifies this.

Update the AX9 source comment to describe private owned delivery through the
ordinary goal-edit path. Under ADR 0068 this corrects an existing shared-closure
seam: extraction would export goal ownership, run identity, consent invalidation
and recovery feedback/focus. No extraction or new closure ports are introduced;
root records actual added local state/ref cost and defers typing/emitted-fit proof.

> **DEVIATION (design, 2026-10-01):** goalRef at :940 mirrors render and misses
> accepted A→B→A before commit. Use a separate eager accepted-text generation.
> checkpointEpoch is unsuitable ownership because recovery itself advances it
> at :12896. Keep the initial clear manual to preserve redacted hydration.

> **DEVIATION (design, 2026-10-01):** Generation alone plus the text-only mailbox
> can retire its own restoration and leave queued unowned words. Immediate local
> writing bypasses the active/editable gate at :10411. Amend AX9 §1E/§3C's shared
> mailbox and immediate success feedback with one private owned pending delivery,
> applying the same ordinary edit only after eligibility, then feedback/focus.
> Keep cold/Strict one-use recovery behavior; do not add cleanup epochs.

Architecture, adversarial and matching UX designs are GO subject to these exact
pending identity, recipient and focus conditions. Obtain final spec confirmation
before assignment and actual-source review after writer return.

Final spec confirmations are GO from all three independent roles. The committed
drain avoids a cold-queue captured writer; its layout ref publishes only focus
gates. No additional design correction or mandatory reader migration identified.

## Readers, deferred acceptance and report

No mandatory existing reader migration identified. Preserve
AgentRunWorkspace.park.test.tsx:486–537 matching restore/idle/no preview or consent,
:539–609 digest mismatch and :612–634 pre-gesture draft retirement;
AgentRunWorkspace.goalComposer.test.tsx:546–573 ordinary/inactive mailbox delivery;
src/ui/automation/shared/qr1ExhaustiveDeps.behavior.test.ts:21–38 source markers/deps.
Report any additional necessary migration before widening ownership.

At owner-authorized end: npm test -- src/ui/automation/agentRun/AgentRunWorkspace.park.test.tsx
src/ui/automation/agentRun/AgentRunWorkspace.goalComposer.test.tsx
src/ui/automation/shared/qr1ExhaustiveDeps.behavior.test.ts; npm run verify:quick;
one frozen combined npm run gate and repository boot acceptance. Hold checkpoint
load and parked list/digest separately while typing and release; preserve newer
text, retained draft, status and focus, including A→B→A. Cover unchanged goal,
pre-gesture clear, exact successful restoration, mismatch/refusal/failure,
inactive→active delivery, pending external draft precedence, successor/stale state,
Strict once-only delivery, cold/latest explicit recovery, native caret/IME/focus/
speech and closure/emitted fit. Keep all checkpoint/consent/Stop/provider fences.

Defer every test/quick check/scanner/type/lint/docs/whitespace check/build/browser/
server/smoke/install/gate by owner direction. No new cases/assertions/fixtures.
Source review does not qualify runtime, native accessibility, typing or fixed fit.
This boundary covers accepted ordinary goal changes, not every unpublished or
unconsumed external draft, Prepare/source transition or other foreground event.
Rollback reverts the private ownership/delivery; durable data remains unchanged.
Report actual delta/local cost, deviations/readers, reviews and remaining limits;
local coherent commits only, primary main unchanged.

## Source outcome (2026-10-01)

Sole builder returns Workspace +106/−10 against pre-edit e2f2e613. Architecture,
adversarial behavior/readers and matching UX actual source reviews are CLEAR,
subject only to the dependency-comment correction below. Independent reader
inventory identifies no mandatory migration: ordinary publishers/cap exports,
QR1 region/deps, region membership, checkpoint copy, rollback, consent, grant,
Look and spatial/steps source readers retain their affected contracts.

Actual local price: four refs, one state value, one layout effect, one passive
effect and a private writer around the unchanged ordinary updater interface.
The extra recoveryGoalOwnerRef provides distinct per-invocation retirement in
addition to the eager accepted-goal generation and existing bridge/admission
fences. Pending ref/state share one capped string/currentness record; its
predicate holds ownership identities/refs, not checkpoint or Assignment data.
The existing shell import exchanges publisher for cap; no new dependency edge,
exported port, authority, resource or budget change. Manual redacted clearing,
ordinary teardown, external consumer order and stable subscription remain intact.

> **DEVIATION (implementation, 2026-10-01):** The new drain comment claimed
> writer dependency changes could replay delivery. Exact authoritative-ref
> consumption at :10519 and ref/state identity at :10509 prevent that replay.
> Root corrects the comment to describe pending identity/recipient triggers and
> the committed render's writer. Behavior and reader contracts do not change.

**Process exception:** The independent reader-inventory lane reports accidentally
running `git status --short --branch && git diff --check -- src/ui/automation/agentRun/AgentRunWorkspace.tsx`
in the engine checkout despite the explicit prohibition. The check reports no
diagnostics; no rerun follows. Root corrects the lane instruction and records
this exception. No runtime or
landing qualification follows from that mechanical command. All tests, quick
checks, scanners, typing/lint/docs, builds, browser/server/smoke, installs and
gates remain unrun; all behavioral/native/closure/emitted-fit acceptance remains
deferred. No new test material or product reader edits. Final independent
comment-correction confirmation is CLEAR with no behavior change or migration;
root commits this local slice after the writer return and final receipt.

Local source commit 3b486472a8ea37e908325339cdea9613d44d7994 follows the committed
pre-edit spec e2f2e613. This is the combined product freeze for UX161–UX162
against heartbeat 231f526f; later root edits are records only.

Independent combined architecture review is CLEAR at that freeze: no composition
blocker, additional migration or source correction. External consumer/bridge,
manual hydration, accepted-edit retirement and exact pending delivery compose
with UX162's presentation change. Source clearance qualifies none of the deferred
runtime/native/typing/closure/fixed-fit or shared landing acceptance.
