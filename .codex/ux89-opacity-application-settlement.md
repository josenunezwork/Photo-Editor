# UX89 — Opacity Application Settlement

Read AGENTS.md, PLAN.md, UX87, UX88 and docs/agents/spec-authoring.md first.
Start at clean eb63781e in the attached agent-engine-ux worktree. Root is the
sole writer; independent GPT-6.1 Sol specialists read source. The owner defers
testing until the end: run no tests, quick/type/lint/docs/source checks,
builds, browsers/servers/smoke, installs or gates. Keep qualified main b2ddd3c1
unchanged and this resumed round local/unqualified.

## Evidence and goal

parameterCandidateCoordinator's applySelected claims the one-use session
before requesting its execution gate. executionGate.runWithWebLock can reject
before entering the callback or after it finishes. Successful generation
therefore does not prove that a later application request will resolve.
AgentCandidateContactSheet handles resolved result codes but has only finally
for a rejected promise: controls unlock without result or recovery feedback.
This is a reachable source path, not an observed browser failure.

UX87 supplies an honest commit-failed message: the result could not be
confirmed, check the layer and History, then explicitly Discard and Generate.
A rejection after the callback may follow publication, so a catch must retain
that uncertainty and must never promise no edit, retry or roll back.

The coordinator also holds activeToken locally after clearing the session's
token. Before callback entry, selectParameterCandidate has not retired the
core capability. The core uses a WeakMap; an unreachable token may become
garbage collectible. Explicit retirement is deterministic capability and
preview-byte release, not a measured heap improvement or permanent-leak claim.

Make application rejection settle through the existing result/recovery path
and explicitly revoke the spent token at settlement. Preserve exact outcomes,
publication, Undo and the one-use boundary.

## Suggested design, constraints and ownership

Wrap only applySelected's awaited gate request in try/catch/finally. Return
the unchanged gate callback result; normalize rejection to existing
commit-failed; finally revoke activeToken through the core's idempotent
revokeParameterCandidateSelection. Record justified deviations here.

1. Retain token = null and disposed = true before requesting the gate.
   A settled failure never restores the token or admits another application.
2. Preserve gate selection, callback, source identity/revision/generation,
   exact command, all resolved codes and receipts. Await settlement before
   revocation; do not revoke a queued application's token prematurely.
3. Catch coordinator execution only. Add no catch around onApplied, UI
   lifecycle behavior, timer, retry, rollback, provider or fallback gate.
4. Preserve current copy, controls, busy/radios, callbacks, object-URL cleanup,
   data/history, consent/Stop, accounting, resources and all fixed limits.
   Revocation after normal consumption is idempotent.
5. Root owns parameterCandidateCoordinator.ts, its existing fixture, the
   existing Panel/Sheet recovery case, CHANGELOG, this spec/index and appended
   PLAN. UI product/copy/hook/Workspace,
   executionGate and core capability modules are inspected seams, unchanged.

## Readers and prepared acceptance

The coordinator retains its source path and existing chunk-policy entry.
No new result code, export, dependency or command is proposed. Existing UI
result-code cases stay unchanged and unrun. Independent GPT-6.1 Sol
architecture, adversarial and product designs are GO; no reader/pin migration
is identified for the retained module path and result union.

Prepare a real AutomationExecutionGate with an injected typed lock manager
that allows generation, then rejects the application before callback entry
or after the callback completes. Use the existing simulated snapshot/revert
runtime and real editor store. Capture the actual core generation result
through a call-through spy to hold its real token; prove bytes readable before
application, inaccessible after rejection and revocation already complete.
Require exact commit-failed settlement, no second gate entry for the spent
session, unchanged document/history before entry, and retained published edit
plus functioning Undo after callback. No memory-size or native-lock claim.
Extend the existing actual Panel/Sheet composition to held no-op/commit-failed
rows: busy actions and radios stay inert, settlement releases controls and
shows exact existing feedback, and only explicit Discard enables a fresh
Generate gesture. The UI fixture has a mocked session; the coordinator fixture
supplies actual rejection normalization separately. Prepare net three added
cases in two existing files, with no new fixture file or dependency.

```sh
npm test -- src/automationRuntime/parameterCandidateCoordinator.test.ts src/ui/automation/agentRun/AgentCandidateContactSheet.test.tsx src/lib/automation/recipe/executionGate.test.ts
npm run verify:quick
npm run gate
```

At the authorized end, inspect native Web Locks rejection, visible recovery,
busy release, explicit Discard/Generate, retained application/Undo, keyboard/
focus/speech, touch/narrow/zoom and document/run retirement. Use UX42's
qualified runtime and one shared gate on the frozen combined tree, covering
verify/build/unit/default and Agent Run browser/census/budgets. Prior Agent
Run headroom was 0.29 kB; combined emitted fit remains unknown. Increase no
budget. Record source reviews, unrun acceptance and product/changelog staged
fingerprint; commit locally with hooks bypassed under the owner's deferral.

## Limits and retained discovery

This does not fence replacement/remounted UI sessions or catch consumer
callback exceptions. Native locks, UI recovery, fixture execution, typing/
source/docs and fixed emitted fit remain unverified. UX43–89 stay unqualified.

Independent product discovery retains a separate policy opener mismatch:
AgentRunReferenceDisclosures names unreadable policy by fallback counts while
its visible detail says “Unreadable · reviewing everything”. A fresh bounded
slice should review the name branch and existing readers; no policy UI change
is included here. Automatic source fallback prose is also retained for fresh
evidence review, with no chosen design.

## Implemented outcome and source review

applySelected keeps its spent state before admission and now awaits the same
gate callback inside try. Every resolved code/receipt is preserved. Rejection
settles as existing commit-failed; finally revokes the captured token only
after the request settles. The UI/copy, generation path, gate/core, exact
execution and Undo stay unchanged. There is no new retry, rollback, focus,
consumer-callback catch, result code, dependency or authority. No design
deviation or reader/pin migration is needed. UX87's rejected-application
follow-up is selected; its product stays unchanged.

The existing coordinator fixture adds two held real-gate rows, using an
injected typed manager and call-through actual core result. Assertions
positively witness original bytes, pending settlement, retained bytes before
entry, zero/one application callback, exact result and completed token
retirement before cleanup, inert replay, unchanged source/history before entry,
and a retained actual edit/one history command plus functioning Undo after
callback. Cleanup releases and drains held work, retires any token and
restores spies. The snapshot/revert ports remain simulated. The after-callback
rejection is an adversarial contract witness, not a native failure observation.

The existing actual Panel/Sheet composition becomes held no-op/commit-failed
rows: busy actions/radios remain inert, current feedback and control release
follow settlement, no automatic applied/discard/generation callback occurs,
and explicit Discard enables only a later Generate gesture. Its session is
mocked; normalization is witnessed separately by the coordinator fixture.
Net three cases are prepared in two existing files, with no new fixture file.
All acceptance remains unrun.

Independent GPT-6.1 Sol architecture, adversarial and product/accessibility
actual-diff source reviews are CLEAR, with no necessary correction. Each reads
source only and changes no files. This is source clearance, not execution or
qualification. Native Web Locks rejection, visible recovery/busy/Discard/
Generate, retained edit/Undo, keyboard/focus/speech, touch/narrow/zoom,
Workspace retirement, typing/source/docs and fixed combined emitted fit remain
unverified. A gate with rejected availability may refuse fresh generation;
the recovery path does not promise success. Qualified main stays b2ddd3c1;
UX43–89 stay local/unqualified. No test, check, build, browser, install or
gate ran. The separately retained policy/source findings remain unchanged.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
282e436ab619853f959bc74710810523c2194ddc29062c21b6fe9d344fb4f925
(parameterCandidateCoordinator.ts and CHANGELOG.md only; prepared fixtures
and planning records excluded). This is bookkeeping, not qualification.
Commit with hooks bypassed for this invocation under the owner's deferral.

## Follow-up disposition (2026-09-30)

UX90 selects the retained unreadable policy opener name mismatch. This slice's
coordinator and acceptance remain unchanged. Automatic source fallback prose
and replacement/remount lifetime fencing remain for fresh evidence review.
UX90 acceptance stays unrun; this is no qualification update.
