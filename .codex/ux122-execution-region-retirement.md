# UX122 — Execution Region Retirement

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux119-region-preparation-retirement.md. Baseline: clean 7d9f2b11 in
codex/agent-engine-ux; qualified main stays b2ddd3c1. Date: 2026-10-01.
One builder owns one product plus necessary existing-reader migrations, then
returns ownership to root. Independent GPT-6.1 Sol discovery/architecture and
adversarial source designs are GO. All executable acceptance remains deferred
under “also dont test until end”.

## Evidence and bounded goal

executeProposal accepts a reviewed local-region-review proposal independently
of the common prelude's goal classification; request_agent_review/select_rect
review disposition can supply it for a non-spatial goal. Its private reviewed
helper and task spatial branch use the opener's default currentness. Stop can
abort the installed controller while Library creation/add remains held. Late
opening publishes regionPause.open and restores paused; the driver's final
stopped stage does not close that region view. UX119 protects only the common
prelude and already supplies the private predicate seam.

Retire execution-stage region presentation using existing exact execution
ownership. Return the existing stop outcome and preserve the driver's normal
Stop handling, including local review after an earlier confirmed mutation.

## Suggested implementation and ownership

Falsify each seam before editing; report deviations here. Own only
AgentRunWorkspace.tsx and the necessary existing argument/count migrations in
hooks/useRegionPause.test.tsx and hooks/useRegionPause.reviewedRun.test.ts.

1. Beside assertRunStillActive inside executeProposal define local
   regionPauseCurrent requiring mountedRef, that existing assertion and the live
   editor document object equal to observedDocument. Reuse the local name in
   this separate lexical scope. The existing assertion binds captured signal,
   exact current controller signal, Stop, shared execution owner, run and goal.
   Keep the assertion passed to mutation executors unchanged.
2. In pauseReviewedRunForLocalRegionReview extend its private return union with
   stop. Check currentness before the required-review timeline; pass it to the
   opener; recheck immediately after await before paused/positive outcome.
   Retired execution returns existing stop.
3. Pass the predicate at the execution-task spatial opener and recheck
   immediately after await before unavailable/unsupported or paused handling.
   Keep current task success/unsupported and current reviewed success/ordinary
   pause behavior. Do not change the driver, grant settlement or counter logic.
4. Migrate only the existing source readers' exact argument/count assertions.
   Retain four total named run calls, four guarded calls, one default pre-run
   call, three reviewed-helper routes, unsupported-before-paused ordering and
   existing positive outcome/timeline bindings. No new cases/fixtures now.

The pause sites precede native mutation execution in this call, so observedDocument
is its admitted source object, not a superseded local successor. The helper's
entry/post-target guards already fence Library completion; the caller guard
also fences helper-return/caller-resume retirement. No hook/target-helper/public
API or new outcome protocol. Preserve SECTION MAP and callback dependencies.
Previously issued Library work may retain records; no cancellation/rollback
claim. Preserve data/Undo, consent/Stop/provider boundaries, masks/grants,
request/resource accounting and fixed limits. This is a bounded correction of
existing preparation in the large file, not a new feature/subsystem.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/hooks/useRegionPause.test.tsx src/ui/automation/agentRun/hooks/useRegionPause.reviewedRun.test.ts src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

- Non-spatial reviewed goal receives region review, hold create/add, then Stop:
  no late region open/failure or paused restoration; preserve driver Stop cleanup.
- Held success/unavailable after document replacement/unmount; retirement
  between helper completion and caller resumption.
- Current reviewed/task successful region pause; reviewed unavailable ordinary
  pause and task unavailable unsupported. Keep counters/grant identity.
- Earlier confirmed mutation retains existing exact local review after Stop;
  completed Library records remain. Default pre-run Mark stays valid.
- Qualify typing/source/dependencies, native focus and combined fixed fit.

Pre-run Mark needs its own gesture ownership because it has no execution
controller. Already-open pause cancellation/settlement and broader foreground
lifetime remain separate. Do not promise quiet driver Stop or suppressed final
local review. No tests, quick/type/lint/docs/source checks, builds, browser/server
work, installs or gates run now. Main stays unchanged until one authorized
shared gate passes on the frozen combined tree.

## Outcome

Independent discovery, architecture and adversarial designs are GO for the
existing optional predicate and stop outcome. The implementation changes one
product and two existing source readers, adding thirteen lines and removing
six. Root restores the existing total-four call assertion alongside guarded-four
after adversarial review identifies its unintended removal. No new cases or
fixtures. Final independent GPT-6.1 Sol architecture, adversarial,
product/accessibility and reader actual-source reviews are CLEAR; no remaining
required correction or additional migration.
No executable qualification implied. UX43–122 remain local/unqualified.

## Local commit receipt

Staged product/readers/changelog binary-diff SHA-256:
a05705ce13dfb13a8bc738873809810cafec3cc5e43f88fb2bd34e42c67a9701
(one product, two existing readers and CHANGELOG only). This is bookkeeping,
not qualification. Hooks are bypassed under the owner's testing deferral; no
main integration, publication or executable acceptance is implied.
