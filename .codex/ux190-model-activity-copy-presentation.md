# UX190 — Model Activity Copy Presentation

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX187 and UX126.
Date: 2026-10-01. Clean engine e1306d8210ff0422f548c6b524929158ba075d96;
Jobs source baseline remains 970829dc. Qualified main b2ddd3c1 stays fixed.
Owner defers every executable check/test and new acceptance material until the end.

## Evidence and goal

Native AI Treatment approval persists safe planner provenance (AiTreatmentWorkspace:
1102, projectAutomationModel:136/856); Model Activity projection admits running
jobs (automationJobsViewModel:777–824). JobRow.copyModelActivity:1160–1175 captures
safe handoff and awaits native clipboard with row-local pending/feedback, while
Dialog owns the shared clipboard lock. Real coordinator success and Provider refresh
publish terminal status. automationJobSections moves Running to a separate History
parent (Dialog:3176–3209/3404–3452). That remount loses spinner/aria-busy and later
feedback although native Copy and shared lock survive. Explicit row-lifetime comment
at :1836 acknowledges regroup remount. This is source-backed asynchronous native
reachability; held timing remains unrun.

Goal: current same-job Copy progress and factual result survive section remount,
preserving independent row diagnostics and all existing control gates.

## Ownership and suggested contract

One GPT-6.1 Sol writer solely owns src/ui/automation/jobs/AutomationJobsDialog.tsx
in /Users/josenunez/.codex/worktrees/agent-intake-clarity/Photo Editor, branched from
the explicit final indexed engine receipt. Root alone owns engine and records;
writer changes no docs/Git/tests and explicitly returns before root inspection,
records or commit. Final indexed architecture/adversarial/readers/matching UX GOs
precede writer; actual independent three-role review precedes local commit and
serial import. Writer is not alone; preserve all previous Jobs/UI/record work.

1. Dialog holds one pending job ID and a ReadonlyMap keyed by job ID of exact private
   `{ readonly text: string }` settled result objects. Replace per job, retaining A's
   factual result when B is copied. Native close unmounts Dialog; absent-job entries
   may remain inert until close, like existing presentation collections. No new
   effect, observer, epoch, pruning policy or cross-visit guarantee.
2. Four private JobRow props: Model pending boolean, Model result object/null,
   onCopyModelActivity(jobId, handoff):Promise<void>, and exact-result retirement
   (jobId, expectedObjectOrNull):void. Bind both ordinary and History compositions.
   Keep row handoff generation once, nonempty/shared-lock refusal, local feedback
   clear, then synchronous parent admission using captured ID and safe frozen text.
3. Parent rechecks and claims the existing synchronous clipboard lock before native
   write, sets pending ID, deletes only that job's old result, and uses unchanged
   success/failure sentences. Finally always clears pending/releases shared lock.
   No cancellation, retry, replay or new native attempt; retain captured bytes and
   existing report/CSV/planning-receipt/download locking and resource cleanup.
4. Rename local pending to rowPending while retaining its existing setter. Effective
   pending is Model pending ? 'copy-model-activity' : rowPending. Every existing
   pending control gate uses that projection, preserving Pin/Review/Resume/Cancel
   and other controls during remount. Do not hoist unrelated pending operations.
5. Keep generic feedback local. Its existing setter becomes a wrapper that retires
   only this job's supplied exact Model result before each local diagnostic write
   or clear. Parent deletion requires current.get(jobId) === expected, so an old
   async diagnostic closure cannot delete a newer completion. Parent admission
   separately removes that job's old result. Display localFeedback ?? Model result
   text in the existing single status paragraph. No new live region or announcement.
6. Preserve public Dialog/helper signatures, exact four-line safe handoff, copy,
   grouping/query/disclosure/focus behavior, canonical GC/retention/Pin, all durable
   control/lease/attempt semantics, provider consent/Stop/Undo, resources/accounting
   and fixed limits. No API/schema/persistence/data repair or authority changes.
7. No readers/tests/scripts/config/package edits, cases/assertions/fixtures, checks,
   scanners/diff-check/type/lint/docs/build/browser/server/install/gate execution.
   Falsified premise or mandatory migration stops writer; root records a dated
   DEVIATION and renewed independent review before corrective reliance.

Suggested names/design may vary only with recorded evidence. Cost: one pending ID,
one small result per distinct copied job per open Dialog, four private props, parent
copy/retirement callbacks and local feedback wrapper; no pixels/credential retention
or new effect/native resource. Emitted cost unmeasured. Existing Model Copy positives
(automation-jobs.home-library.spec.ts:1517–1732) keep names/bytes/advice/invariants.
No mandatory reader migration identified beyond private composition wiring; no
storage migration/backfill. Rollback reverts presentation-only ownership.

## Deferred acceptance and report

Unwritten/unrun: held Copy → canonical Running-to-History finish → remounted exact
job spinner/aria-busy/all control gates → success/rejection; A/B historical result
independence; local Report/control write/clear retirement and late old closure;
History filtering/disclosure, global lock release, unchanged safe text/Jobs/Library,
native close/Strict/focus/speech/typing/emitted fit. No focus-preservation promise.
Owner-authorized frozen end gate includes typecheck/build/vitest/both Playwright
suites/automation:check/automation:artifacts:check/docs:check and current AGENTS.

Report complete scoped diff/cost, ownership return, indexed/actual dispositions,
deviations/migration, local commit/import parity and all unrun limits. Source review
is not native/runtime/typing/bundle/landing qualification or main publication.

## Final indexed design review

Architecture, adversarial/readers and matching UX return final indexed GO at
a842ccc2 with no correction or mandatory reader migration. Both private compositions,
every effective pending gate (including the Cancel exception), exact result-object
retirement and independent per-job historical results are required. Root records
all three confirmations before assigning the sole isolated GPT-6.1 Sol writer.

## Actual source checkpoint

Writer returns the isolated checkout explicitly with only Jobs +78/−15 over
3f3b46b573328a15ed6365c73efb6e5501c39de3. Root reads the complete frozen diff.
Independent actual architecture, adversarial/readers and matching UX return CLEAR
with no correction, premise deviation or mandatory migration. Equivalent private
names use ModelActivityCopyResult/modelActivityPending/modelActivityResults;
all seven indexed constraints hold. Every gate reads effective pending and both
compositions receive the four props. Exact functional retirement preserves newer
results; other-job entries/local priority, safe text/native attempt/shared lock and
finally remain unchanged. No imports, effects, refs or public/durable contracts.

Cost: two Dialog state hooks, two stable callbacks, four private props, local
feedback wrapper and small per-job map copies. No additional native resource,
authority/schema/provider/accounting/fixed-limit change; emitted cost unmeasured.
After return and actual reviews, root commits only the isolated Jobs product as
611a0a3108c3f3ba817044e90ec142f8563d4abc. Root records these receipts in engine
before serial source import. All native/executable acceptance remains unwritten/
unrun, including held-copy regroup/late closures/disclosure/Strict/speech/typing/fit.

## Serial combined checkpoint

Root imports isolated source 611a0a3108c3f3ba817044e90ec142f8563d4abc into
engine cleanly as 7614be80f27e7ef74b4c75390b109d5cc9fcdef7. Exact Jobs source
comparison against the isolated commit is empty. Frozen combined source versus
970829dcdfe963f257f815f1bd7b32fe161f3e50 is three products +93/−16: Ask +1/−1,
Workspace +14/−0, Jobs +78/−15. Six record files accompany them (nine total).
Two state hooks, two stable callbacks, four private row props, a local feedback
wrapper/result type, one render operand and one proof-guarded shallow eligibility
copy add no imports, refs, effects, public execution API, durable schema/data repair,
authority/provider transport/native resource owner/accounting/fixed-limit change.
Emitted fit is unmeasured. All indexed/actual three-role dispositions are recorded;
no source premise fails or mandatory reader migration occurs. Independent combined
architecture returns SOURCE CLEAR at exact frozen 7614be80f27e7ef74b4c75390b109d5cc9fcdef7,
including separate execution/clipboard locks, repair successor/receipt ownership and
approved internal continuation/Stop. No correction or mandatory migration. This
supplies no executable landing gate; all native/timing/typing/fit remains deferred.
