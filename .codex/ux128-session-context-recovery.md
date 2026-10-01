# UX128 — Session Context Recovery

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux109-acknowledged-start-fresh.md / ux114-start-fresh-refusal-clarity.md /
ux118-retired-context-reset.md / ux127-reviewed-preparation-retirement.md.
Baseline: clean d95a4cd6 in codex/agent-engine-ux. Qualified main stays
b2ddd3c1. Date: 2026-10-01. DESIGN ONLY: no implementation started yet.
Engine/architecture/product/adversarial source designs support the session
boundary. Final architecture, renewed product/adversarial and independent data
design reviews are GO for the amended completion-owned provenance contract.
Root owns records; one builder
will own the overlapping product/fixture seam serially. All executable acceptance
stays deferred under “also dont test until end”.

## Evidence and bounded goal

ProjectContextWorkspaceMount survives project selection, but its selected
controller is keyed by project ID. A deactivation withdraws installed context
from the private Canvas host and runtime; the replacement controller starts
without UX118's local reset flag. Empty selection, an empty project/no brief or
unreadable inventory can leave no explicit acknowledged null-reset route in that
surviving Canvas session. A full session remount starts current; do not claim
stale context survives across that different boundary.

A second seam prevents adding only an upper button: installSelection calls the
host inside withCurrentProjectContextV1, then awaits IDB completion before its
local manifest publication. An independent null reset could otherwise settle
between those phases. Hold one exact shared admission/reset owner throughout.

Keep one truthful, explicit Fresh choice above selected-project replacement,
with checked null acknowledgement and shared admission. No automatic reset.

## Suggested contracts

Falsify every seam before editing and record deviations here. Export the existing
installer signature as ProjectContextInstallV1, retaining both five-argument
tuple alternatives and existing boolean/refusal result. Add private composition:

```ts
interface ProjectContextOperationLeaseV1 {
  readonly port: Readonly<{
    installContext: ProjectContextInstallV1;
    invalidateContext: () => void;
  }>;
  readonly isCurrent: () => boolean;
  readonly release: (completion: 'included' | 'fresh' | null) => boolean;
}
interface ProjectContextAdmissionV1 {
  readonly begin: () => ProjectContextOperationLeaseV1 | null;
}
type ContextRetirementV1 = Readonly<{ projectId: string }>;
type ContextRecoveryViewV1 = Readonly<{
  retirement: ContextRetirementV1 | null;
  busy: boolean;
  failure: Exclude<ReturnType<ProjectContextInstallV1>, true> | null;
  notice: 'fresh' | null;
}>;
interface ContextRecoveryControlsV1 {
  readonly getView: () => ContextRecoveryViewV1;
  readonly subscribe: (listener: () => void) => () => void;
  readonly startFresh: (expected: ContextRetirementV1) => Promise<boolean>;
}
```

The host creates frozen exact retirement identities; they record historical
origin, expose no ticket/capability and never choose the currently selected
project. Recovery snapshots are stable immutable objects between publications.
Require session context.admission/context.recovery and production Mount channels;
controller factories may omit admission for legacy standalone compatibility.
Refused production begin never falls back to an unleased installer.

## Ordered implementation

1. **Shared host admission.** Claim the private owner and capture its bound port
   before publishing busy. A callback throw must retire/release that exact owner
   before propagation, without stranding a lease the caller never receives.
   Fence the caller immediately after begin. Keep direct unleased install from
   bypassing an occupied owner. No new runtime refusal reason: begin contention
   returns null. Preserve all existing canonical-null validation/refusal priority.
2. **Independent recovery publication.** Actual selected-context invalidation
   captures historical retirement before clearing selection and notifying
   runtime. Repeated invalidation retains provenance. Dedicated busy/refusal/
   completion listeners never call options.changed, which clears native review,
   regions, taste, progressive and provider resources. Existing actual context
   changes keep their resource-retirement callback.
3. **Acknowledgement fencing.** Lease-bound installation records exact accepted
   positive/null kind, adopted operation identity and epoch/selection before
   options.changed and rechecks disposal, exact operation
   and acknowledged identity afterward. Operation ownership alone cannot protect
   against automatic host invalidation advancing epoch. Positive unchanged keeps
   its existing ticket; canonical null still advances epoch even when runtime
   returns unchanged, retiring old null capturers. Completion tag alone proves
   nothing: included requires positive acknowledgement, fresh requires null.
   Successful release must match the recorded current acknowledgement kind,
   adopted identity and epoch/selection. Wrong/stale tags release only their own
   busy state without clearing provenance or producing success. Unchanged
   positive acknowledgement adopts its new exact operation identity while
   retaining the original selection/ticket/epoch.
4. **Controller ownership.** InstallSelection and local Fresh claim an exact local
   operation before admission/invalidation/busy callbacks. Capture expected epoch
   before invalidation; never adopt a newer epoch after callback reentry. Fence
   local owner, epoch, disposal and captured lease after callback publication and
   each await. Use the captured port inside the checked transaction. Require
   action-ran, literal true and storage completed; hold through ticket assignment,
   local manifest publication and its post-callback fence. Own claim/begin/
   invalidation/busy publication under cleanup, including callback throws; no
   admitted path may escape its exact finalizer before the first await.
5. **Exact finalization.** Retire exact local busy owner before publishing local
   busy:false, while shared admission remains occupied. Exact shared release is
   the final callback-producing step, clearing owner before idle notification;
   no trailing old writes may clear a reentrant successor. Fence local disposal/
   epoch again after local busy:false callbacks before choosing completion.
   Shared release returns a checked boolean after idle callbacks: success also
   requires unchanged operation generation, acknowledged identity/epoch/selection
   and live session. Invalidation, disposal or successor admission during idle
   rejects old success. The caller only returns that checked result after
   release; it publishes no old UI writes. isCurrent remains the occupied exact
   operation fence; installer authority ends at release. Deactivate/dispose
   retire local operation/epoch/disposal before notification; finish invalidation
   and cleanup before shared release, with owning cleanup even when callbacks
   throw. Automatic invalidation may retire acceptance
   but must not strand exact busy release. Host disposal retires disposed/epoch/
   operation before callbacks and never performs null installation.
6. **Captured session port.** The hook must expose/capture concrete current port
   functions at operation start rather than retain wrappers that reread a later
   callbacks.current after awaits. Retain the admitted installed port for later
   invalidation/teardown; a replacement session cannot receive old cleanup.
   After release, retained invalidation is conditional on its exact adopted
   acknowledgement/operation identity, including kind/epoch/selection, so a
   predecessor cannot clear a same-host successor. Pointer/digest/epoch alone
   are insufficient for unchanged successors. Before adoption, the occupied
   lease may use its exact captured prior installation identity; it must not
   reread a newer selection. Automatic host invalidation remains unfenced.
7. **Upper Fresh.** Reject disposed, stale expected identity or occupied owner
   before mutation. Through exact admission call only install(null,null,[],null,
   null); accept literal true with existing post-callback fences. Refusal retains
   historical guidance. Distinguish upper-origin feedback from local completion:
   local Include/Fresh clears obsolete upper feedback without manufacturing a
   duplicate upper success message.
8. **Surviving presentation.** Subscribe above the keyed selected-project child,
   independent of selection, brief, project load and storage. Reuse an extracted
   Fresh action/instruction/saved-record-and-kept-edit meaning bundle from
   AskContextPanel. Default local visibility stays true for standalone callers.
   Suppress the local bundle while upper owns receipt or retained feedback; keep
   Edit Brief/Return and ordinary exact-manifest callbacks local. The upper click
   passes the rendered exact identity to the captured session channel, never the
   selected controller. Enable only with current receipt and idle admission.
   Keep unconditional useId, visible guidance and its description through busy/
   form states. Retain upper feedback container through acknowledged success.
9. **Copy.** Add neutral shared admission busy copy to contextCopy; do not say an
   edit is being kept while Include/local Fresh is held. Existing runtime Keep
   busy refusal retains its historical copy. Historical receipt/guidance must not
   claim runtime context is absent/current or that every request is blocked.

## Completion-owned provenance refinement

Keep the receipt through acknowledged positive installation while storage/local
publication remains pending. It describes historical uncompleted recovery
provenance; busy excludes Fresh during that interval. Release('included') clears
only after completed storage/current local publication and matching host ack;
release('fresh') clears after current literal-true null/local completion. Failed
or retired completion releases busy while retaining/replacing provenance. Clear
receipt and exact shared owner before dedicated success/idle notification.

This deliberately refines the earlier host-ack projection choice. Once the full
lease exists, early clearing is also technically viable if failure recreates
provenance before release. Completion-owned clearing better matches controller
acceptance and avoids temporary bundle disappearance. It is a proposed design
choice, not a proven defect in the unimplemented early-clear alternative.
Renewed adversarial review requires ack-kind matching, exact adopted-identity
teardown and post-idle checked success; the suggested contract above records
these corrections using boolean release, without widening admission scope.

The lease is narrow to positive Include and both Fresh paths. Saved-record
writes, direction capture, brief saves and local-reference work retain existing
local snapshot.busy exclusions. Upper recovery contends with admission/reset,
not every local saved-context operation. Do not expand to those four operations
without new evidence and a separate scope decision.

## Ownership and necessary reader migration

One builder owns these ten product files:

- ui/canvas/agent/partner/creativePartnerContextHost.ts
- ui/canvas/agent/partner/creativePartnerCanvasTypes.ts
- ui/canvas/agent/partner/creativePartnerCanvasHost.ts
- ui/automation/agentRun/creative/partner/context/projectContextController.ts
- ui/automation/agentRun/creative/partner/context/useProjectContextController.ts
- ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx
- ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.tsx
- ui/automation/agentRun/creative/partner/context/AskContextPanel.tsx
- ui/automation/agentRun/creative/partner/context/contextPresentationTypes.ts
- ui/automation/agentRun/creative/partner/context/contextCopy.ts

All paths are under src/. No source move or generic execution/provider contract.
Migrate only required fields in the two existing typed Host session fixtures and
five existing Mount fixtures in their respective .test.tsx files. Optional direct
controller admission/default-visible panel props preserve other existing
factories. No new cases/fixtures/assertions during deferral. Root owns records.

Preserve data/Undo, saved records/photos, consent/Stop/provider/publication,
checked installation/storage semantics, ticket identity, resource accounting
and fixed limits. No schema/backfill/data rollback. Source rollback is a coherent
revert of this slice and its necessary existing fixture shapes.

## Deferred acceptance

```sh
npm test -- src/ui/canvas/agent/partner/creativePartnerContextHost.test.ts src/ui/automation/agentRun/creative/partner/context/projectContextController.test.ts src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx src/ui/automation/agentRun/creative/partner/context/AskContextPanel.test.tsx src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.test.tsx
npm run verify:quick
npm run gate
```

Meaningful held/native extensions remain unwritten/unrun until authorized end:

- Same session A→B, removed/no project, empty/no brief and unreadable storage
  retain explicit recovery; full remount remains a different boundary.
- Hold each Include read/material/host/IDB/local-publication phase versus Fresh;
  failed-after-action storage, unchanged positive and canonical null remain exact.
- Reenter busy/invalidation/publication/idle callbacks, throw, dispose and admit
  successors; no old release/write/port clears the new owner or leaks busy.
- One Fresh bundle retains feedback/description/focus through busy and success;
  current local Include/Fresh clears obsolete upper feedback without duplication.
- No cleanup reset, automatic dispatch, consent/Stop revival or extra provider/
  resource invalidation. Native focus/speech, typing/source/docs and fit unqualified.

No tests/checks/builds/browser/server/installs/gates now. Main stays unchanged
until an authorized shared gate passes on the combined frozen tree.

## Design outcome

Consolidated architecture design recorded. Renewed product design is GO for
completion-owned historical guidance, one stable bundle and neutral busy copy.
Renewed adversarial design identifies the three recorded ack-kind/adopted-
teardown/post-idle corrections and returns GO on the amended written contract.
Independent data-contract design returns GO after an initial capacity failure
and one same-model retry. It preserves action-ran/literal-true/storage-completed
acceptance, failed-after-action handling and checked ticket publication. The
completion tag is private caller evidence; the host cannot reconstruct the IDB
result, so actual review must prove only the successful branch chooses included.
It provides no continuing storage freshness. No schema/backfill/data rollback.
Final architecture delta review returns GO: checked boolean release preserves
occupied-operation currentness, acknowledgement adoption protects unchanged
successors, and pre-await cleanup/post-local-busy fencing preserve the narrow
lease. These are written-contract reviews; actual-source review must establish
the implementation's behavior. No Context product/fixture implementation or
qualification; ten-product scope remains planned.
