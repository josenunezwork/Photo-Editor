import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ProjectContextManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { loadProjectContextV1, type ProjectContextRecordV1, type ProjectContextSnapshotV1 } from '@/lib/library/creativeContinuityDb';
import type { ProjectContextHandoffV1, ProjectContextSelectionV1 } from '@/lib/shell/projectContextHandoff';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { ProjectContextController, ProjectContextControllerSnapshot } from './projectContextController';
import { contextConsumptionIsCurrent, contextDependenciesContain } from './contextPresentationTypes';
import { CONTEXT_COPY as COPY } from './contextCopy';

type ReadyInventory = Extract<ProjectContextSnapshotV1, { code: 'ready' }>;
type ReviewLifetime = { readonly controller: ProjectContextController; readonly handoff: ProjectContextHandoffV1; live: boolean; generation: number; readFailed: boolean };
type ReviewReceipt = Readonly<{ generation: number; inventory: ReadyInventory }>;
type InclusionRequest = Readonly<{ kind: 'include'; lifetime: ReviewLifetime; selection: ProjectContextSelectionV1 }>;
type ReviewRequest = Readonly<{ kind: 'review'; lifetime: ReviewLifetime }>;
type FreshRequest = Readonly<{ kind: 'fresh'; lifetime: ReviewLifetime }>;
type PendingRequest = InclusionRequest | ReviewRequest | FreshRequest;
type SelectionReview = Readonly<{
  lifetime: ReviewLifetime | null;
  selection: ProjectContextSelectionV1 | null;
  receipt: ReviewReceipt | null;
  fresh: boolean;
  request: PendingRequest | null;
  acknowledgement: ProjectContextManifestV1 | null;
  completed: boolean;
  failure: string | null;
}>;
const REVIEW_CONTROL_CLASS = `${ASK_CONTROL_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`;
const REVIEW_INCLUDE_CLASS = `${ASK_PRIMARY_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`;
const EMPTY_REVIEW: SelectionReview = { lifetime: null, selection: null, receipt: null, fresh: false, request: null, acknowledgement: null, completed: false, failure: null };
const eligible = (record: ProjectContextRecordV1) => record.disposition === 'usable' || record.disposition === 'unresolved';

/** The transport allows larger lists; this review admits only the storage reader's bounded selection. */
function selectionIsBounded(selection: ProjectContextSelectionV1): boolean {
  const validId = (id: string) => /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id);
  return validId(selection.projectId) && Number.isSafeInteger(selection.projectRevision) && selection.projectRevision > 0
    && selection.records.length <= 24
    && selection.records.every(record => validId(record.id) && record.id !== 'state' && Number.isSafeInteger(record.revision) && record.revision > 0)
    && new Set(selection.records.map(record => record.id)).size === selection.records.length
    && (selection.briefRevision === null || Number.isSafeInteger(selection.briefRevision) && selection.briefRevision >= 0);
}

function selectionIsCurrent(selection: ProjectContextSelectionV1, inventory: ReadyInventory | null): boolean {
  return inventory !== null && !inventory.paused && selection.projectId === inventory.projectId
    && selection.projectRevision === inventory.projectRevision
    && selection.records.every(selected => inventory.records.some(record => record.id === selected.id && record.revision === selected.revision && eligible(record)))
    && (selection.briefRevision === null || selection.briefRevision === inventory.brief?.updatedAt);
}

function manifestMatchesSelection(selection: ProjectContextSelectionV1, state: ProjectContextControllerSnapshot): boolean {
  const manifest = state.includedManifest;
  if (!manifest || manifest.projectId !== selection.projectId || manifest.projectRevision !== selection.projectRevision
    || manifest.dependencies.length !== selection.records.length + (selection.briefRevision === null ? 0 : 1)) return false;
  return selection.records.every(record => {
    const dependency = state.dependencies[record.id];
    return dependency?.revision === record.revision && contextDependenciesContain(manifest.dependencies, dependency);
  }) && (selection.briefRevision === null || manifest.dependencies.some(dependency => dependency.kind === 'project-brief'
    && dependency.id === selection.projectId && dependency.revision === selection.briefRevision));
}

function updatedSelection(handoff: ProjectContextHandoffV1, inventory: ReadyInventory): ProjectContextSelectionV1 {
  return Object.freeze({ projectId: handoff.projectId, projectRevision: inventory.projectRevision,
    records: Object.freeze(handoff.records.flatMap(selected => {
      const record = inventory.records.find(value => value.id === selected.id && eligible(value));
      return record ? [Object.freeze({ id: record.id, revision: record.revision })] : [];
    })), briefRevision: handoff.briefRevision !== null ? inventory.brief?.updatedAt ?? null : null });
}

/** Handoff review is inert until a separate inclusion gesture reaches unchanged controller admission. */
export function ProjectContextHandoffReview({ controller, handoff, consumedManifest, consumedDependencies = [] }: Readonly<{
  controller: ProjectContextController;
  handoff: ProjectContextHandoffV1;
  consumedManifest: ProjectContextManifestV1 | null;
  consumedDependencies?: ProjectContextManifestV1['dependencies'];
}>) {
  if (handoff.mode !== 'preview') return <section className="space-y-2 rounded border border-border p-3">
    <p className="text-[12px] text-secondary">{handoff.mode === 'fresh' ? COPY.freshMeaning : COPY.reviewHandoff}</p>
  </section>;
  return <ReviewedHandoffSelection controller={controller} handoff={handoff} consumedManifest={consumedManifest} consumedDependencies={consumedDependencies} />;
}

function ReviewedHandoffSelection({ controller, handoff, consumedManifest, consumedDependencies }: Readonly<{
  controller: ProjectContextController; handoff: ProjectContextHandoffV1;
  consumedManifest: ProjectContextManifestV1 | null; consumedDependencies: ProjectContextManifestV1['dependencies'];
}>) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [review, setReview] = useState<SelectionReview>(EMPTY_REVIEW);
  const lifetimeRef = useRef<ReviewLifetime | null>(null);
  const requestRef = useRef<PendingRequest | null>(null);
  const statusId = useId();
  useLayoutEffect(() => {
    const lifetime: ReviewLifetime = { controller, handoff, live: true, generation: 0, readFailed: controller.getSnapshot().failure !== null };
    let previous = controller.getSnapshot();
    lifetimeRef.current = lifetime;
    setReview({ ...EMPTY_REVIEW, lifetime });
    const unsubscribe = controller.subscribe(() => {
      if (!lifetime.live) return;
      const next = controller.getSnapshot();
      // Inventory publications retire a read receipt; they never establish one.
      if (next.inventory !== previous.inventory || next.failure !== null) {
        lifetime.generation++;
        if (next.failure !== null) lifetime.readFailed = true;
        setReview(value => value.lifetime === lifetime ? { ...value } : value);
      }
      if (next.busy || next.notice !== 'fresh' || next.includedManifest !== null || next.needsContextReset) {
        setReview(value => value.lifetime === lifetime && value.fresh ? { ...value, fresh: false } : value);
      }
      previous = next;
    });
    return () => {
      lifetime.live = false;
      unsubscribe();
      if (lifetimeRef.current === lifetime) lifetimeRef.current = null;
      if (requestRef.current?.lifetime === lifetime) requestRef.current = null;
    };
  }, [controller, handoff]);
  const lifetime = lifetimeRef.current;
  const owned = review.lifetime === lifetime && lifetime?.controller === controller && lifetime.handoff === handoff ? review : EMPTY_REVIEW;
  const controllerInventory = state.inventory?.code === 'ready' && state.inventory.projectId === handoff.projectId ? state.inventory : null;
  const receiptCurrent = owned.receipt !== null && owned.receipt.generation === lifetime?.generation;
  const inventory = receiptCurrent && owned.receipt ? owned.receipt.inventory : controllerInventory;
  const bounded = handoff.recipient === 'creative-partner-ask-v1' && selectionIsBounded(handoff);
  const current = bounded && selectionIsCurrent(handoff, inventory);
  const selection = owned.selection ?? handoff;
  const selectionCurrent = bounded && selectionIsCurrent(selection, inventory) && selectionIsCurrent(selection, controllerInventory);
  const nonempty = selection.records.length > 0 || selection.briefRevision !== null;
  const acknowledged = owned.acknowledgement !== null && state.includedManifest === owned.acknowledgement
    && selectionCurrent && manifestMatchesSelection(selection, state);
  const freshAcknowledged = owned.fresh && state.notice === 'fresh' && state.includedManifest === null && !state.needsContextReset;
  const consumed = acknowledged && contextConsumptionIsCurrent(owned.acknowledgement, consumedManifest)
    && consumedDependencies.some(dependency => contextDependenciesContain(owned.acknowledgement?.dependencies ?? [], dependency));
  const pending = owned.request !== null;
  const unconfirmedRead = lifetime?.readFailed === true || owned.receipt !== null && !receiptCurrent;
  const needsReview = !current || unconfirmedRead || owned.completed || owned.failure !== null || owned.selection !== null && !selectionCurrent;
  const canInclude = bounded && nonempty && selectionCurrent && !unconfirmedRead && !state.busy && !pending && !acknowledged
    && !owned.completed && owned.failure === null && (owned.selection === null || receiptCurrent);
  const canFresh = bounded && owned.selection !== null && !nonempty && !state.busy && !pending && !freshAcknowledged;
  const status = pending ? owned.request?.kind === 'review' ? COPY.handoffReviewReading
    : owned.request?.kind === 'fresh' ? COPY.handoffFreshPending : COPY.handoffIncluding
    : freshAcknowledged ? COPY.freshConfirmed : acknowledged ? COPY.handoffIncluded
      : owned.failure ?? (unconfirmedRead && state.failure ? COPY.storageFailure[state.failure]
        : unconfirmedRead || owned.selection && !selectionCurrent ? COPY.handoffReviewStale
        : owned.completed ? COPY.handoffReplaced : !bounded ? COPY.handoffInvalid
          : !inventory ? state.failure ? COPY.storageFailure[state.failure] : COPY.returnLoading
            : inventory.paused ? COPY.storageFailure['context-paused']
              : !nonempty ? COPY.handoffSelectionEmpty : needsReview && !owned.selection ? COPY.handoffChanged : COPY.handoffReviewed);

  function stageReview() {
    const owner = lifetimeRef.current;
    if (!owner?.live || owner.controller !== controller || owner.handoff !== handoff || requestRef.current
      || controller.getSnapshot().busy || !bounded) return;
    const request: ReviewRequest = { kind: 'review', lifetime: owner };
    owner.generation++;
    requestRef.current = request;
    setReview({ ...owned, lifetime: owner, request, acknowledgement: null, fresh: false, failure: null });
    const isCurrent = () => owner.live && lifetimeRef.current === owner && requestRef.current === request;
    const read = async () => {
      // Refresh synchronizes native admission; only this request's inventory read supplies its review receipt.
      await controller.refresh();
      if (!isCurrent()) return;
      const generation = owner.generation;
      const result = await loadProjectContextV1(handoff.projectId);
      if (!isCurrent()) return;
      const latest = controller.getSnapshot();
      const candidate = result.code === 'ready' ? updatedSelection(handoff, result) : null;
      const ready = result.code === 'ready' && result.projectId === handoff.projectId && candidate !== null
        && !result.paused && generation === owner.generation
        && selectionIsCurrent(candidate, latest.inventory?.code === 'ready' ? latest.inventory : null);
      requestRef.current = null;
      if (ready) owner.readFailed = false;
      setReview({ lifetime: owner, selection: ready ? candidate : null,
        receipt: ready && result.code === 'ready' ? { generation, inventory: result } : null, request: null, fresh: false,
        acknowledgement: null, completed: false, failure: ready ? null : COPY.handoffReviewFailed });
    };
    void read().catch(() => {
      if (!isCurrent()) return;
      requestRef.current = null;
      owner.readFailed = true;
      setReview({ ...EMPTY_REVIEW, lifetime: owner, failure: COPY.handoffReviewFailed });
    });
  }

  function includeSelection() {
    const owner = lifetimeRef.current;
    const snapshot = controller.getSnapshot();
    if (!canInclude || !owner?.live || owner.controller !== controller || owner.handoff !== handoff || requestRef.current
      || snapshot.busy || owner.readFailed || owned.receipt !== null && owned.receipt.generation !== owner.generation
      || !selectionIsCurrent(selection, snapshot.inventory?.code === 'ready' ? snapshot.inventory : null)) return;
    const request: InclusionRequest = { kind: 'include', lifetime: owner, selection };
    requestRef.current = request;
    setReview({ ...owned, lifetime: owner, request, selection, failure: null });
    const finish = (accepted: boolean) => {
      if (!owner.live || lifetimeRef.current !== owner || requestRef.current !== request) return;
      requestRef.current = null;
      const installed = controller.getSnapshot();
      const confirmed = accepted && manifestMatchesSelection(request.selection, installed);
      setReview({ lifetime: owner, selection: request.selection, receipt: owned.receipt, fresh: false, request: null,
        acknowledgement: confirmed ? installed.includedManifest : null, completed: confirmed,
        failure: confirmed ? null : installed.failure ? COPY.storageFailure[installed.failure] : COPY.handoffIncludeFailed });
    };
    try { void controller.includeReviewed(request.selection).then(finish, () => finish(false)); }
    catch { finish(false); }
  }

  function startFresh() {
    const owner = lifetimeRef.current;
    if (!canFresh || !owner?.live || owner.controller !== controller || owner.handoff !== handoff
      || requestRef.current || controller.getSnapshot().busy) return;
    const request: FreshRequest = { kind: 'fresh', lifetime: owner };
    requestRef.current = request;
    setReview({ ...owned, lifetime: owner, request, acknowledgement: null, fresh: false, failure: null });
    const finish = (accepted: boolean) => {
      if (!owner.live || lifetimeRef.current !== owner || requestRef.current !== request) return;
      requestRef.current = null;
      const installed = controller.getSnapshot();
      const confirmed = accepted && installed.notice === 'fresh' && installed.includedManifest === null
        && !installed.needsContextReset && installed.selectedRecordIds.length === 0 && !installed.includeBrief;
      setReview({ ...owned, lifetime: owner, request: null, acknowledgement: null, fresh: confirmed,
        failure: confirmed ? null : installed.failure ? COPY.storageFailure[installed.failure] : COPY.storageFailure['fresh-unconfirmed'] });
    };
    try { void controller.startFresh().then(finish, () => finish(false)); }
    catch { finish(false); }
  }

  return <section aria-label={COPY.handoffReviewTitle} className="space-y-3 rounded border border-border bg-panel p-3">
    <h2 className="text-[13px] font-medium text-primary">{COPY.handoffReviewTitle}</h2>
    <p className="text-[12px] text-secondary">{COPY.reviewHandoff}</p>
    {bounded && inventory && <div className="space-y-2">
      {!current && <p className="text-[12px] text-secondary">{COPY.handoffProjectChanged}</p>}
      <h3 className="text-[12px] font-medium text-primary">{pending && owned.request?.kind === 'review' || unconfirmedRead ? COPY.historical : COPY.handoffCurrentContent}</h3>
      {handoff.records.map(selected => {
        const record = inventory.records.find(value => value.id === selected.id);
        return <div key={selected.id} className="space-y-1 border-l border-border pl-3 text-[12px] text-secondary">
          <p>{!record ? COPY.handoffRemovedRecord(selected.id) : !eligible(record) ? COPY.handoffUnavailableRecord(selected.id)
            : record.revision !== selected.revision ? COPY.handoffChangedRecord(selected.id) : COPY.handoffUnchangedRecord(selected.id)}</p>
          {record && <><p className="whitespace-pre-wrap break-words text-primary">
            {record.payload.kind === 'direction' ? record.payload.name : 'text' in record.payload ? record.payload.text : COPY.kind[record.payload.kind]}</p>
            {'property' in record.payload && <p>{COPY.temperature}{' · '}{COPY.supportedMeaning}</p>}
            {'origin' in record.payload && <p>{record.payload.origin === 'compared' ? COPY.comparedMeaning : COPY.writtenMeaning}</p>}
            {record.payload.kind === 'unresolved-choice' && <p>{record.payload.status === 'resolved' ? COPY.resolved : COPY.unresolved}</p>}
            <p>{COPY.disposition[record.disposition]}</p></>}
        </div>;
      })}
      {handoff.briefRevision !== null && handoff.briefRevision !== inventory.brief?.updatedAt
        && <p className="text-[12px] text-secondary">{inventory.brief ? COPY.handoffBriefChanged : COPY.handoffBriefRemoved}</p>}
      {inventory.brief && <div className="space-y-2 rounded border border-border p-3 text-[12px] text-secondary">
        <h3 className="font-medium text-primary">{COPY.kind['project-brief']}</h3>
        {handoff.briefRevision === null && <p>{COPY.handoffBriefExcluded}</p>}
        <p className="whitespace-pre-wrap break-words"><span className="text-primary">{COPY.briefObjective}{': '}</span>{inventory.brief.objective}</p>
        {([['keep', COPY.briefKeep], ['avoid', COPY.briefAvoid], ['successChecks', COPY.briefChecks]] as const).map(([field, label]) =>
          inventory.brief && inventory.brief[field].length > 0 && <div key={field}><p className="text-primary">{label}</p>
            <ul className="list-disc space-y-1 pl-4">{inventory.brief[field].map((line, index) => <li key={index} className="whitespace-pre-wrap break-words">{line}</li>)}</ul></div>)}
      </div>}
      <p className="text-[12px] text-secondary">{COPY.handoffUpdatedMeaning}</p>
    </div>}
    <div id={statusId} role="status" aria-live="polite" className="space-y-1 text-[12px] text-secondary">
      <p>{status}</p>{acknowledged && <p>{consumed ? COPY.handoffConsumed : COPY.handoffNotConsumed}</p>}
    </div>
    {/* Stable, guarded buttons preserve the invoking focus seat through request completion. */}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={REVIEW_CONTROL_CLASS} aria-describedby={statusId}
        aria-disabled={!bounded || state.busy || pending} onClick={stageReview}>{COPY.handoffUpdatedReview}</button>
      <button type="button" className={REVIEW_INCLUDE_CLASS} aria-describedby={statusId}
        aria-disabled={!canInclude} onClick={includeSelection}>
        {acknowledged ? COPY.handoffIncludedAction : owned.selection && owned.selection !== handoff ? COPY.handoffUpdatedInclude : COPY.includeReviewed}</button>
      {owned.selection !== null && !nonempty && <button type="button" className={REVIEW_CONTROL_CLASS}
        aria-describedby={statusId} aria-disabled={!canFresh} onClick={startFresh}>
        {freshAcknowledged ? COPY.handoffFreshAction : COPY.fresh}</button>}
    </div>
  </section>;
}
