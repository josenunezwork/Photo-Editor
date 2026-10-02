# UX175 — Cleared Run Preparation Presentation

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux115-run-admission-recovery-ownership.md, ux117-browser-grant-admission-cleanup.md
and the existing common-run and region admission contracts.
Date: 2026-10-01. Engine discovery baseline 8355b0fab; main b2ddd3c1.
Owner defers all executable checks and new acceptance material until the end.
This resumed round stays local; qualified main stays fixed.

## Evidence and bounded goal

Reviewed Run claims commonRunAdmission and installs its run ID before awaiting
the real WebCrypto binding digests. The controller is acquired later. During that
wait, the mounted Stream Clear control is enabled by the run ID or rendered preview.
Clear removes identity/bindings, advances checkpoint and preview generations and
publishes run-cleared. The composer becomes editable and accepts a newer goal.

The old digest continuation currently assigns pendingBindings and resets journal/
counters/presentation. Its later exact-preview refusal publishes stopped and
document-changed-during-action over the newer idle presentation and invalidates
newer preview state. It does not overwrite the newer goal words. Execution still
fails closed. UX115 admission occupancy, UX117 local-grant cleanup, UX119 region
ownership and UX161 recovery goal/focus guards remain distinct and unchanged.

No separate asynchronous plan-edit candidate is established: mounted plan controls
omit optional editors, and share-preview change is synchronous. Start Over and
recovery already have their exact eligibility/ownership guards. Restrict the new
slice to current common-run preparation publication. Held digest/transport/native
chronology remains unrun.

## Sole ownership and contract

After the engine Activity writer explicitly returns, one builder owns only
src/ui/automation/agentRun/AgentRunWorkspace.tsx in the engine checkout. Root owns
records and commits after writer return. The isolated Host writer remains in its
own checkout; integration is serial. Final indexed architecture, adversarial/readers
and matching UX GO precedes assignment; independent actual-source reviews follow.

1. Immediately after capturing the common admission, add one run-local predicate
   requiring mountedRef.current, commonRunAdmissionRef.current === the captured
   admission, and previewGenerationRef.current === reviewedPreview.generation.
   Use the existing recorded generation; add no general gesture epoch or ref.
2. Return quietly when retired at four publication boundaries inside the owning try:
   after the hydrated digest group before binding mismatch feedback/identity writes;
   after the fresh pendingBindings digest group before binding assignment/resets;
   after browser transport resolution and locallyResolvedBrowserTransport capture,
   before null-transport feedback or shared grant/transport publication; immediately
   before telemetry/final preview rejection, covering preceding callback retirement.
3. Capture locally minted grant before transport await and local transport before
   the new guard. Keep all existing Autopilot epoch checks and UX117 exact local
   grant cleanup/transfer rules. A retired return still executes owning finally.
4. Keep pending admission occupied until its exact owning finally. Clear must not
   release it early; newer work must not acquire a concurrent common-run owner.
5. Keep current-owner genuine binding/transport/document/consent refusal visible.
   Do not fold document or consent checks into the quiet-retirement predicate.
   Preserve full exact-preview checks, region call order, native admission and dispatch.
6. No goal writes, UI copy, control, public API, import, module, ref/state, storage,
   schema, provider transport/network authority, consent, Stop, Undo, pixel, resource
   accounting or fixed budget changes. No unrelated reformat/comment sweep.
7. No tests/checks/scanners/diff --check/type/lint/docs/build/browser/server/smoke/
   installs/gates or new cases/assertions/fixtures. Report a mandatory existing reader
   migration or falsified premise before widening; dated DEVIATION precedes correction.

## Readers, seam, cost and rollback

Independent architecture, adversarial/readers and matching UX design are GO.
Existing source readers of region calls and ordering must retain their literal
contracts. No mandatory reader migration is identified by source inspection.

This is a bounded retirement fence in the existing orchestration closure, not a new
feature or extraction under ADR 0068. The local predicate reads the existing mounted,
admission and preview-generation refs plus two captured locals (admission and preview).
Estimated cost is that predicate and four guards, without new state/subscriptions or
dependencies. No closure scanner or emitted measurement is claimed; their evidence
stays deferred. Rollback removes the predicate/guards without data repair.

Thrown prelude promises and broader foreground changes without recorded preview
retirement are outside this slice. Existing release and exact execution fences remain
authoritative. The browser resolver reads a local key/constructs bounded closures;
no provider turn or network dispatch is authorized by preparation.

## Deferred acceptance and required result

At owner-authorized end, review appropriate existing Workspace/common-admission/
region/browser-grant readers, repository quick checks, one shared gate on the frozen
combined tree and boot acceptance. Required witnesses stay unwritten/unrun:

- Hold real fresh/hydrated binding digests, Clear, type/prepare newer work, then
  settle success or mismatch: preserve newer words, stage/status/journal and preview.
- Hold browser preparation separately, retire via Clear and settle transport/null:
  preserve presentation, exact local grant cleanup, no dispatch and occupied admission
  until the original finally; subsequent current admission remains usable.
- Current positives and genuine binding/transport/document/consent refusals,
  Autopilot retirement, region pause and publication/Undo/resource accounting.
- Native focus/speech, Strict replay, typing, closure and fixed emitted fit.

Report exact guard placement/delta, preserved readers and cleanup, independent
actual-source review, deviations and deferred risks. Source clearance is local and
does not qualify runtime or landing.

## Implementation receipt — 2026-10-01

Final indexed 144245d2 receives architecture, adversarial/readers and matching UX
GO before assignment. After UX173 returns/reviews/commits, the sole engine builder
starts from e0e4339a and explicitly returns Workspace +8/−0. Root reads the complete
diff and owning cleanup. One local three-check predicate and four guards occupy
exactly the indexed boundaries; every early return remains inside the owning try.

Independent architecture, adversarial/readers and matching UX actual-source CLEAR
find no correction or mandatory migration. Current refusals, local grant/transport
capture and cleanup, pending occupancy until exact finally, Autopilot/native gates
and region literals/order remain unchanged. No goal writes, imports, refs/state,
copy, APIs or authority/resource changes. Cost and source rollback match the spec.
CHANGELOG records newer Clear presentation preservation.

No executable checks/hooks or new acceptance material run. Held fresh/hydrated
digest/transport cleanup/current refusals/native/Strict/typing/closure/fit/end
qualification remains unrun. Root records/commits after explicit return, then imports
the separately reviewed isolated UX174 slice serially. Main remains fixed and local
source clearance does not qualify runtime or landing.

## Local combined checkpoint — 2026-10-01

Source 210defe4 is included in frozen combined
e19a8f53cc91dde49168f1c56873f8c357e99658. One independent combined architecture/
source review is CLEAR: three products +23/−3 versus 8355b0fab, including this
+8/−0; six records and no reader/test/script/config/package changes. Existing exact
cleanup, pending release, positive transfer/native/Autopilot/region/refusal contracts
remain intact. This Workspace slice adds no import, API, ref or render state; the
combined tree preserves provider, native resource and budget authority.

The read-only existing acceptance inventory distinguishes execution/terminal Clear,
recovery and transport identity readers from the missing held digest/transport
prelude witnesses. Current positives/refusals, cleanup/subsequent admission, native/
Strict/typing/closure/fit and one shared owner-authorized frozen end gate remain
unwritten/unrun. Thrown promises and changes without recorded preview retirement
remain outside this bounded slice; source clearance stays local with main fixed.
