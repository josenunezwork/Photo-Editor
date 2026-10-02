# UX176 — Fresh Put Back Stop Controls

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux104-series-stop-request-ownership.md. Date: 2026-10-01.
Baseline: clean engine 990a5fa2; primary main b2ddd3c1 stays fixed.
Owner defers all executable acceptance and new test material until the end.

## Evidence and goal

Stop during Series Keep can retain a confirmed saved target and stopped journal.
The runtime retains stopRequested:true after settling busy. The mounted saved target
then permits explicit Review Put Back; its owner admits settled/stopped journals.
preparePutBack starts fresh busy work without clearing the previous Stop flag.
Series Review consequently renders disabled Stopping and Activity omits Stop for
the new review/restore. UX104 resolves the corresponding fresh Keep boundary.

Initial emit synchronously notifies subscribers. Stop there cancels the owner before
prepare creates its new generation, so a flag-only correction is incomplete. Private
stopped describes the current request; durable stopped history is separate. Busy
excludes prior Keep/preparation work, whose accounting finishes before release.
Architecture, adversarial/readers and matching UX design are GO for the exact shape.

## Ownership and contract

One builder owns only src/automationRuntime/creativePartnerSeriesRuntime.ts in
the engine checkout. Root owns records/commits after explicit return; an isolated
provider writer uses another checkout. Final indexed three-role GO precedes the
writer; independent actual-source reviews follow return before serial integration.

1. Preserve preparePutBack's disposed/busy/journal admission gate. After it, set
   stopped=false before the initial notification and add stopRequested:false to
   the existing busy emission. Add no extra notification.
2. Inside try, return false on stopped || disposed before putBackOwner.prepare and
   immediately after its await, before refusal/token/review publication. Preserve
   unconditional finally busy release. Add no reset in execute, after await or finally.
3. Preserve exact review/token/generation cancellation, checked restore and actual
   outcomes. Stop during execution retains existing pre-dispatch/canonical fences.
   No extra cancellation call or optimistic restore. Keep stopped journal/preparation,
   confirmed versions, remaining work, artifacts, spent resources/provider allowance,
   budgets, consent, Undo and persisted records intact.
4. No API, copy, UI props, schema, imports, state allocation, subscription, native
   resource, provider authority or fixed-limit change. No mandatory reader migration
   is identified; existing Stop-retains-commit and separate Put Back readers remain.
5. No tests/checks/scanners/diff --check/type/lint/docs/build/browser/server/smoke/
   installs/gates or new cases/assertions/fixtures. Report falsification or mandatory
   migration before widening; dated DEVIATION precedes corrective reliance.

## Cost, rollback and deferred acceptance

Cost is one local assignment, one field in an existing emission and two guards.
Rollback reverts that transition without data repair. This permits a new explicit
review and preserves Stop on it; it does not cancel an already dispatched restore
or promise that every Stop timing prevents durable journal creation.

At owner-authorized end, review appropriate existing runtime/Workspace/controller/
owner readers, repository quick checks, one shared frozen combined-tree gate and
boot acceptance. Missing witnesses remain unwritten/unrun: stopped Keep retaining a
commit → held fresh review and restore; working Stop in Review/Activity; synchronous
initial-notification Stop and fulfilled held prepare Stop/disposal preventing late
token/stale-source refusal;
current successful/refused/uncertain outcomes, execution cancellation, accounting,
native focus/speech, typing and fixed emitted fit. Source clearance is local only.

## Final indexed design review

Indexed 47780fa6 receives architecture, adversarial/readers and matching UX GO.
No product correction or mandatory reader migration is required. The held prepare
witness above means fulfilled preparation: dependency rejection still reaches the
unchanged recovery-required catch. Retiring that exception feedback is outside
this bounded contract. No executable acceptance or new material is produced.

## Local implementation and source review

After indexed 47780fa6 GO and records-only 282a7588, the sole engine builder
explicitly returns runtime +3/−1. The exact admitted request clears local/snapshot
Stop before its initial notification, then guards before/after fulfilled owner
preparation. Independent architecture, adversarial/readers and matching UX
actual-source CLEAR and root full diff/owner reads find no correction or mandatory
migration. Execution, exception catch, durable outcomes and accounting stay intact.
No tests/checks/build/browser/install/gate or new acceptance material is produced.
Root resumes checkout ownership and commits this local slice; main remains fixed.
