# UX113 — Recovery Gesture Ownership

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux112-retained-series-review-availability.md. Baseline: clean
codex/agent-engine-ux at 3b77954a; qualified main remains b2ddd3c1.
Date: 2026-10-01. One builder owns four product files, then returns ownership
to root for records and a coherent local commit. Independent GPT-6.1 Sol
architecture, adversarial, product/accessibility and reader lanes review source.
All executable acceptance is deferred under “also dont test until end”.

## Evidence and bounded goal

JobsDialog.continueInteractiveAgentRun awaits two exact database reads, then
unconditionally focuses, hands off and closes. A newer row can finish before
the older read. The bridge holds one plain queued locator, so queued A survives
a newer B that fails before enqueue. Workspace's resume reread and parked-goal
lookup also lack a newer-gesture fence. Delayed A can hydrate, draft words,
announce success or move focus after B starts. A current non-loaded or rejected
Workspace read has no visible failure after Jobs closes.

Bind the in-memory handoff and its async presentation to the latest explicit
recovery gesture. Preserve successful lazy A delivery after its own Jobs close,
the exact redacted locator, independent digest reads and existing positive
recovery over a settled preview or pre-gesture idle draft. No new execution,
consent, storage, provider, file/export or document authority.

## Suggested implementation and ownership

Falsify the proposed seams by source inspection before editing; record any
deviation here. Own only these product files and necessary existing-reader
migrations. Do not add new cases or fixtures during the deferral.

1. automationRuntime/interactiveAgentRunRecoveryBridge.ts: maintain an exact
   private request identity in memory. A begin API retires the previous identity
   and unconsumed queue synchronously. Expose current identity/currentness to
   the host. Conditional enqueue accepts only its current identity; direct
   tokenless enqueue starts a fresh explicit request. Keep identity alongside
   the queued locator, one-argument listener, frozen exact locator fields and
   one-use drain. Test cleanup clears the private identity too. Unsubscribe and
   successful Jobs close do not retire gesture ownership.
2. jobs/AutomationJobsDialog.tsx: own unfinished recovery through a committed
   open-visit identity and exact latest request. Begin bridge ownership before
   validation, either read or focus. Check currentness after each await and
   in rejection; obsolete completions resolve quietly so row finally still
   releases pending. Standalone open helpers begin ownership before panel focus.
   Guard before/after focus, conditional enqueue, after a mounted listener and
   compatibility event, and before close. Preserve payload key order and exact
   job/digest/authorityGranted:false; no private token enters event detail.
3. agentRun/AgentRunWorkspace.tsx: capture the bridge identity immediately on
   listener entry. Combine its currentness with existing mounted/runId guards.
   Recheck before hydration and across synchronous external/store callbacks,
   each parked-goal await/publication/status boundary, and inside the existing
   deferred focus thunk. Retired failure is quiet; current non-loaded/rejected
   read uses the existing checkpointStatus surface. Keep read rejection
   separate from later hydration exceptions. Exact digest, redaction,
   quarantine, empty accepted-mutation ledger and conservative accounting stay.
4. agentRun/workspace/copy.ts: add one reachable current-read failure code:
   “The recovery checkpoint could not be opened. Refresh Jobs and try again.”
   Existing blocked/redacted/with-goal copy and destinations remain.

This is a bounded correction to existing recovery paths in the deliberately
large files; no new feature/subsystem, dependency, hook module or authority.
Preserve existing focus-helper typing/nested-layer protection, source imports,
SECTION MAP readers, data/Undo, consent/Stop/provider fences and fixed budgets.

## Strict replay and separate follow-up

Source review finds that subscribe clears the queued entry before delivering
it. Adding new effect-local retirement would make Strict setup drain A, cleanup
retire A's read, and replay find no queued A. Preserve the existing one-use
drain and mountedRef behavior in this slice; add no new effect epoch, local
cleanup invalidation or replay/ack protocol. Its original pending A may settle
after replay only while its exact bridge identity is still latest.

The broader foreground/source/run-admission/mailbox findings in UX111/112
remain separate. Latest-gesture ownership does not establish that every newer
edit, Prepare, run start, Stop, source change or foreign mailbox entry retires
recovery. Later effect-generation retirement must preserve exact pending replay
or acknowledgement so a cold positive handoff is not lost. Do not claim those
boundaries solved by this slice.

## Deferred acceptance

```sh
npm test -- src/automationRuntime/interactiveAgentRunRecoveryBridge.test.ts src/ui/automation/jobs/AutomationJobsDialog.test.ts src/ui/automation/agentRun/AgentRunWorkspace.park.test.tsx src/ui/automation/agentRun/workspace/copy.checkpoint.policy.test.ts
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

- Hold A's first or second read, choose B, and settle A/B in both orders.
  Cover B succeeding, failing validation/read or being blocked by the existing
  host guard; old A neither closes the newer Jobs visit nor reports failure.
- Queue A before lazy mounting, begin failing B, then mount. A does not drain.
  Successful A remains deliverable after its own intentional Jobs close.
- Deliver A and hold host checkpoint or parked-goal reads. Begin B, including
  failed B; A neither hydrates nor drafts/announces/focuses after retirement.
  Completed A's already truthful receipt is not blanket-erased.
- Reenter synchronously during panel focus, mounted listener, compatibility
  event, composer/draft publication and the focus frame. New B keeps ownership.
- Current host non-loaded/rejected read explains failure with a usable next
  step; retired failures stay quiet. Preserve frozen three-field event order,
  tokenless helpers/enqueue, single delivery and positive settled-preview/
  pre-gesture idle-draft/goal-digest recovery.
- Include positive queued cold handoff through Strict setup/cleanup/setup;
  close/reopen/unmount of the dialog; native focus, keyboard and status speech.

No tests, checks, source scanners, builds, browser/server work, installs or
gates run now. Type/source/docs policy, native scheduling and combined emitted
fit remain unverified. Keep main unchanged until one authorized shared gate
passes on the frozen combined tree.

## Outcome

Architecture, adversarial and product design agree on the narrow latest-gesture
boundary. Reader inventory identifies no required migration if exact locator,
one-argument listener, tokenless helpers and baseline drain remain. Actual
four-file implementation is written. Root corrects the two review findings
below; final independent architecture, adversarial, product/accessibility and
reader actual-source reviews are CLEAR. No reader migration is required.
Product diff: four files, 167 insertions and 35 deletions. UX43–113 remain
local/unqualified; main stays unchanged.

> **DEVIATION (source review, 2026-10-01):** The first written dialog visit
> effect handled committed `open=false` but omitted unmount cleanup. Production
> AutomationWorkspaceHost conditionally mounts Jobs with `open=true`, so closing
> removes it without that false commit. Architecture, adversarial and product
> review independently identify a held old read surviving close/reopen. Root
> adds identity-owned layout cleanup and non-null admission before beginning
> bridge ownership. Only the dialog-local visit retires; a successful queued
> handoff retains its bridge token for the lazy host. Final source review must
> inspect this correction before local commit.

> **DEVIATION (source review, 2026-10-01):** A current read can reject the
> parent callback while B begins before JobRow's later catch runs. Checking
> ownership only before throwing still permits obsolete row failure feedback.
> Adversarial review identifies that microtask boundary. Root carries the
> captured currentness predicate in a private recovery failure and checks it
> at the row's existing feedback publication. Existing unrelated callback
> failures retain their feedback; finally still releases pending. No external
> callback signature, fixture or authority change is needed.

## Context continuation design — not implemented

Separate architecture, adversarial, product and reader lanes inspect precise
Start Fresh refusal. The production Canvas host conflates committing,
uncertainty, missing acknowledgement and supersession into false; Fresh then
publishes storage stale copy, which cannot establish the actual refusal cause.

The next bounded candidate owns projectContextController.ts,
creativePartnerContextHost.ts and contextCopy.ts. Keep positive host boolean
returns; emit structured refusals only for the canonical null Fresh tuple.
Widen the private result to boolean or a refused runtime reason, adding only
publication-uncertain and acknowledgement-unavailable. Both positive IDB
installation and Fresh must accept exact true so a refusal object never
establishes inclusion. Preserve null accepted/unchanged epoch retirement,
positive same-digest/unchanged private ticket, ordinary invalidation, exact
refresh ticket/manifest identity and Fresh busy-owner finalization.

Map Fresh busy → fresh-busy, publication-uncertain →
fresh-publication-uncertain, stale-context → fresh-superseded, and legacy false/
cancelled/invalid-input/missing acknowledgement → fresh-unconfirmed. These
are UI-local keys in the existing failure field/copy map; Library results and
runtime event/result schema remain. Ordinary positive boolean-false storage
stale feedback remains unchanged. Existing adapters already display the map.

Recommended complete sentences:

- An edit is being kept. Wait for it to finish, then try Start Fresh again.
- Start Fresh could not be confirmed. Review the last edit’s outcome before
  trying again.
- The assignment changed before Start Fresh could be confirmed. Review the
  current assignment before trying again.
- Start Fresh could not be confirmed. Review the current assignment before
  trying again.

Outcome review remains visible while Context is open, so uncertainty needs
no extra navigation instruction. Do not claim an unchanged inclusion after
post-acknowledgement retirement. Retired controller attempts remain quiet.
Existing positive host readers retain booleans; source inventory finds no
necessary migration for this refined shape. Any actual contradiction must
be recorded before implementation; new witnesses remain unwritten/unrun.
Deferred acceptance includes publication-held/uncertain/missing-channel/
superseded/legacy Fresh refusals, positive exact admission, null unchanged
capture retirement, refusal settlement with stale refresh or deactivation,
real context-free continuation, keyboard/status speech and fixed combined fit.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
40e5c971b9834c3dfbc829f9050827a8ace24f1f1a02bf547fb89a2c78cb4279
(four product files and CHANGELOG only). This is bookkeeping, not
qualification. Hooks are bypassed under the owner's testing deferral.
No main integration, publication or executable acceptance is implied.

## Continuation note (2026-10-01)

UX114 writes the refined Fresh-only refusal/copy path. Positive booleans and
ordinary stale feedback stay intact; both consumers accept exact true. Source
review corrects post-acknowledgement retirement priority before runtime refusal.
The broader recovery foreground/source/admission/mailbox/effect-generation
work remains separate from UX113's latest-gesture correction.
