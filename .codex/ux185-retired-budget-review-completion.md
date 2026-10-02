# UX185 — Retired Budget Review Completion

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux149-provider-final-review-scope.md. Date: 2026-10-01. Engine e28cc586; qualified
main b2ddd3c1 stays fixed. All executable acceptance/new test material owner-deferred.

## Evidence and goal

Workspace executeProposal.requireVisualReview (:4021–4059) awaits prepareExactPreview
then appends journal and final-turn timeline/finished state before the provider's
UX149 scope check (:7557–7568). Ordinary 19 approved inspect_image turns then an
approved visual-check at the default 20-turn cap reaches this await. Canvas snapshot
uses real bounded PNG/FileReader work and Workspace Blob/WebCrypto digest. Native
Stop remains enabled, aborts/invalidate previews and sets stopped; that unlocks goal
editing. writeGoal (:10433–10475) advances checkpoint epoch, clears old run/journal
and returns the new draft to idle. Old capture returns null but its helper can then
overwrite idle with finished and old budget/failure receipt. This is a source-backed
chronology, without held native reproduction or timing/fit measurement.

Two direct final-budget capture awaits (:6555/:8490) also lack a post-await scope
fence. A checked repair Undo appends a mutation after prior visual evidence, making
the final capture reachable after later inspection turns. Budget preflight refusal
alone has sideEffect none and does not establish that route. Existing provider/plan
settlement fences cover the separately suspected planning result; no other fix found.

## Ownership and suggested contract

Root alone owns src/ui/automation/agentRun/AgentRunWorkspace.tsx in engine. The
isolated UX184 Host writer owns its separate checkout; no Workspace overlap. Final
indexed architecture/adversarial/readers/matching UX GOs precede root source; actual
independent review precedes coherent local commit and serial Host integration.

1. Capture the existing checkpoint epoch at executeProposal entry, before its first
   await. Never adopt a late live epoch/document to make an old continuation current.
2. Immediately after requireVisualReview awaits prepareExactPreview, and before any
   journal/timeline/preview/Autopilot/stage completion write, require mounted state,
   unchanged captured epoch and exact live document equal to admitted observedDocument.
   A retired presentation returns existing private finish quietly; the caller's
   original provider scope rejects it before downstream settlement and finally runs.
3. Immediately after BOTH direct budget capture awaits, reuse existing
   scopeCurrent(retainedReviewScope) and return quietly when retired, before either
   positive capture writes or null-result finished/Autopilot settlement.
4. Preserve same-document Stop and deliberate terminal identity nulling: these keep
   epoch/document current. Do not require signal/unaborted provider generation/non-null
   run IDs. Current capture success/failure and cause-before-consequence narration
   retain their existing behavior. Exact preview generation already owns capture.
5. Preparation and owning controller/provider cleanup remain unconditional. No return
   from finally before release; no native capture cancellation/allocation/accounting/
   budget change or rollback of committed History. Only stale completion publication
   is fenced; pre-await factual timeline entries remain in their original scope.
6. No new state/ref/epoch/API/result union/copy/import/resource/schema/transport/
   authority/dependency/limit. No tests/readers/config edits or new cases/assertions/
   fixtures. No tests/checks/scanners/diff-check/type/lint/docs/build/browser/server/
   installs/gates. A falsified premise or required migration stops work; dated
   DEVIATION precedes corrective reliance and renewed review.

Suggested design may vary only with recorded source evidence. Cost is one scalar
capture, one bounded three-part completion check, two calls to an existing predicate
and a mechanism comment. Emitted cost is unmeasured. Rollback removes presentation
fences with no stored-data repair. Existing turn-cap success/failure/final-visual
readers retain outcomes/order by source; no mandatory reader migration identified.

## Deferred acceptance and report

Unwritten/unrun: real held PNG/FileReader/digest capture at turn20 → Stop → goal edit
→ old null completion, preserving new idle/journal/timeline; both direct capture
routes after repair Undo; unchanged-document Stop and current success/failure;
intentional Autopilot terminal ref clearing; changed/same-object document replacement,
Clear/unmount; unconditional cleanup, preview focus/speech/receipt/typing and emitted
fit. All prior UX149 lifetime witnesses and shared frozen end gate remain deferred.

End gate includes typecheck/build/vitest/both Playwright suites/automation/artifact/
docs checks and current AGENTS requirements after owner authorization. Report exact
diff/commit, indexed and actual dispositions, deviations/migration, preserved scope
semantics/cost/cleanup, outstanding native witnesses and local source completion.

## Final indexed design review

Indexed fe34cd71 receives independent architecture, adversarial/readers and matching
UX GO without correction or mandatory migration. All agree entry epoch capture and
quiet existing finish fit the sole caller's immediate original-scope checks; same-
document Stop/current failures/terminal nulling and unconditional cleanup remain
admitted. Root records the three confirmations before source.

## Actual source checkpoint

Root source over ce15926d is exactly Workspace +8/−0: entry epoch capture/comment,
inner post-capture mount/epoch/exact-document check before journal, and two immediate
existing retained-scope checks. Root reads the complete scoped diff. Independent
architecture, adversarial/readers and matching UX actual-source reviews are CLEAR
with no correction, deviation or mandatory migration. All five inner helper routes
and the sole caller's early rejection preserve the existing private finish outcome.
Current null/success, same-document Stop, terminal nulling and unconditional owning
cleanup retain their source paths. No new state/ref/import/API/resource/accounting/
limit or test material. Root records/commits locally; all deferred native/executable
acceptance above remains unrun.
