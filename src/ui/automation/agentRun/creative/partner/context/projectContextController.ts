import type { CreativeLocalReferenceV1, CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { createCreativeReferenceResourcesV1 } from '@/lib/automation/agent/creative/referenceResources';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { ContextDependencyV1, ProjectContextManifestV1, ProjectContextMaterialV1, ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { digestProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { forgetProjectContextV1, loadProjectContextV1, readProjectContextV1, resolveProjectContextMaterialV1, subscribeProjectContextChangedV1,
  withCurrentProjectContextV1, saveProjectContextRecordV1,
  saveProjectDirectionWithExampleV1, deleteProjectContextRecordV1, type ProjectContextForgetCountsV1, type ProjectContextForgetScopeV1, type ProjectContextSnapshotV1,
  type ProjectContextTicketV1, type ProjectContextRecordV1, type ProjectContextWriteResultV1, type ProjectContextRefusalV1 } from '@/lib/library/creativeContinuityDb';
import { readCreativeExamplePreviewV1, deleteCreativeExampleV1 } from '@/lib/library/creativeExampleDb';
import { clearCreativeExampleDataV1, loadProjectStrict, MAX_PROJECT_BRIEF_LINE_CHARS } from '@/lib/library/libraryDb';
import { useLibraryStore } from '@/state/libraryStore';
import type { LibraryProject, LibraryProjectBriefV1 } from '@/lib/library/types';
import type { ProjectContextSelectionV1 } from '@/lib/shell/projectContextHandoff';
import type { CreativeAssignmentContextInstallationRefusalV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';

type ProjectContextFreshInstallationRefusalV1 =
  | CreativeAssignmentContextInstallationRefusalV1
  | 'publication-uncertain'
  | 'acknowledgement-unavailable';
type ProjectContextInstallationResultV1 = boolean | Readonly<{
  code: 'refused';
  reason: ProjectContextFreshInstallationRefusalV1;
}>;
export type ProjectContextInstallV1 = (...args:
  | [ProjectContextManifestV1, ProjectContextTicketV1, readonly ProjectContextRecordV1[], LibraryProjectBriefV1 | null, ProjectContextMaterialV1]
  | [null, null, readonly [], null, null]) => ProjectContextInstallationResultV1;
export type ContextRetirementV1 = Readonly<{ projectId: string }>;
export interface ProjectContextOperationLeaseV1 {
  readonly port: Readonly<{ installContext: ProjectContextInstallV1; invalidateContext: () => void }>;
  readonly isCurrent: () => boolean;
  readonly release: (completion: 'included' | 'fresh' | null) => boolean;
}
export interface ProjectContextAdmissionV1 { readonly begin: () => ProjectContextOperationLeaseV1 | null; }
export interface ContextRecoveryViewV1 {
  readonly retirement: ContextRetirementV1 | null;
  readonly busy: boolean;
  readonly failure: Exclude<ProjectContextInstallationResultV1, true> | null;
  readonly notice: 'fresh' | null;
}
export interface ContextRecoveryControlsV1 {
  readonly getView: () => ContextRecoveryViewV1;
  readonly subscribe: (listener: () => void) => () => void;
  readonly startFresh: (expected: ContextRetirementV1) => Promise<boolean>;
}
type ProjectContextUiFailureV1 = ProjectContextRefusalV1
  | 'context-busy'
  | 'fresh-busy'
  | 'fresh-publication-uncertain'
  | 'fresh-superseded'
  | 'fresh-unconfirmed';

export interface ProjectContextControllerOptions {
  readonly projectId: string;
  readonly assignmentId: string | null;
  /** Synchronous private composition only; must not dispatch or publish from the IDB callback. */
  readonly installContext: ProjectContextInstallV1;
  readonly invalidateContext: () => void;
  readonly admission?: ProjectContextAdmissionV1;
  /** The Canvas owner supplies a current inspected candidate; this adapter fabricates no proof. */
  readonly captureDirection?: () => Promise<Readonly<{ example: CreativeProjectExampleV1; preview: Blob; isCurrent: () => boolean }> | null>;
}

export interface ProjectContextControllerSnapshot {
  readonly project: LibraryProject | null;
  readonly inventory: ProjectContextSnapshotV1 | null;
  readonly dependencies: Readonly<Record<string, ContextDependencyV1>>;
  readonly previewUrls: Readonly<Record<string, string>>;
  readonly includedManifest: ProjectContextManifestV1 | null;
  readonly selectedRecordIds: readonly string[];
  readonly includeBrief: boolean;
  readonly needsContextReset: boolean;
  readonly busy: boolean;
  readonly failure: ProjectContextUiFailureV1 | null;
  readonly outcome: ProjectContextWriteResultV1 | null;
  readonly notice: 'fresh' | 'erased' | 'reference-deleted' | 'forgotten' | 'instruction-saved' | null;
  /** Factual counts from the last Forget; never a claim about what remains elsewhere. */
  readonly forgotten: ProjectContextForgetCountsV1 | null;
  /** Record ids in this project whose stored shape this version cannot read. */
  readonly unreadableRecordIds: readonly string[];
  /** Counts of this project's saved looks, Recently Deleted looks, and photo sets Forget also deletes. */
  readonly forgetScope: ProjectContextForgetScopeV1 | null;
  readonly inspectedRecordId: string | null;
  readonly direction: Extract<ProjectContextPayloadV1, { kind: 'direction' }> | null;
  readonly directionPreviewUrl: string | null;
  readonly localReference: CreativeLocalReferenceV1 | null;
  readonly localReferenceUrl: string | null;
  readonly localReferencePending: boolean;
  readonly localReferenceFailure: 'capacity-refused' | 'invalid-input' | 'unavailable' | null;
}

export interface ProjectContextSubmittedDraftReceiptV1 {
  readonly assignmentId: string | null;
  readonly id: string;
  readonly projectId: string;
  readonly projectRevision: number;
  readonly recordRevision: number;
}

export interface ProjectContextSubmittedRenameReceiptV1 {
  readonly recordAssignmentId: string | null;
  readonly id: string;
  readonly projectId: string;
  readonly projectRevision: number;
  readonly recordRevision: number;
}

export type SavedContextWordsPayloadV1 = Extract<ProjectContextPayloadV1,
  { kind: 'unresolved-choice' } | { kind: 'veto'; origin: 'written' }>;

/** Detached scalar preimage; no inventory, preview or native execution owner is retained. */
export interface SavedContextWordsBasisV1 {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly projectRevision: number;
  readonly fenceEpoch: string | null;
  readonly fenceRevision: number | null;
  readonly id: string;
  readonly assignmentId: string | null;
  readonly createdAt: number;
  readonly revision: number;
  readonly digest: string;
  readonly kind: SavedContextWordsPayloadV1['kind'];
  readonly status: 'unresolved' | 'resolved' | null;
  readonly referenceId: string | null;
  readonly referenceDigest: string | null;
  readonly originalText: string;
}

export interface SavedContextWordsAcknowledgementV1 {
  readonly dispatched: boolean;
  readonly contextWithdrawn: boolean;
  readonly outcome: ProjectContextWriteResultV1 | null;
}

/** The dependency digest and every written payload field must still name this exact preimage. */
export function savedContextWordsBasisIsCurrent(basis: SavedContextWordsBasisV1, state: ProjectContextControllerSnapshot): boolean {
  const inventory = state.inventory, dependency = state.dependencies[basis.id];
  const record = inventory?.code === 'ready' ? inventory.records.find(item => item.id === basis.id) : null;
  const payload = record?.payload;
  return state.project?.id === basis.projectId && state.project.createdAt === basis.projectCreatedAt
    && inventory?.code === 'ready' && inventory.projectId === basis.projectId && inventory.projectRevision === basis.projectRevision
    && !inventory.paused && (inventory.fence?.epoch ?? null) === basis.fenceEpoch && (inventory.fence?.revision ?? null) === basis.fenceRevision
    && state.inspectedRecordId === basis.id && dependency?.id === basis.id && dependency.kind === basis.kind
    && dependency.revision === basis.revision && dependency.digest === basis.digest
    && record?.projectId === basis.projectId && record.assignmentId === basis.assignmentId && record.createdAt === basis.createdAt
    && record.revision === basis.revision && (record.disposition === 'usable' || record.disposition === 'unresolved')
    && payload !== undefined && (payload.kind === 'unresolved-choice' || payload.kind === 'veto' && payload.origin === 'written')
    && payload.version === 'project-context-payload-v1' && payload.scope === 'project' && payload.kind === basis.kind
    && payload.text === basis.originalText && (payload.kind === 'unresolved-choice' ? payload.status : null) === basis.status
    && (payload.reference?.exampleId ?? null) === basis.referenceId && (payload.reference?.previewDigest ?? null) === basis.referenceDigest;
}

/** One mounted project owner. Persistence and private admission use the real Library APIs. */
export function createProjectContextController(options: ProjectContextControllerOptions) {
  const projectId = options.projectId;
  let disposed = false, active = true, epoch = 0, refreshEpoch = 0;
  let privateTicket: ProjectContextTicketV1 | null = null;
  let hostInstalled = false;
  type ContextPort = ProjectContextOperationLeaseV1['port'];
  type LocalOwner = { epoch: number; port: ContextPort; lease: ProjectContextOperationLeaseV1 | null };
  let localOwner: LocalOwner | null = null;
  let installedPort: ContextPort | null = null;
  const admittedPorts = new WeakSet<ContextPort>();
  const capturePort = (): ContextPort => Object.freeze({ installContext: options.installContext, invalidateContext: options.invalidateContext });
  const ownerCurrent = (owner: LocalOwner) => !disposed && active && localOwner === owner && epoch === owner.epoch
    && (owner.lease === null || owner.lease.isCurrent());
  const finalize = (owner: LocalOwner, completion: 'included' | 'fresh' | null): boolean => {
    let checked = false;
    try {
      checked = completion !== null && ownerCurrent(owner);
      if (localOwner === owner) {
        localOwner = null;
        update({ busy: false });
        checked = checked && !disposed && active && epoch === owner.epoch && localOwner === null;
      } else checked = false;
    } catch (error) { checked = false; throw error; }
    finally {
      if (owner.lease) {
        const released = owner.lease.release(checked ? completion : null);
        checked = checked && released;
      }
    }
    return checked && !disposed && active && epoch === owner.epoch && localOwner === null;
  };
  let directionCapture: Readonly<{ example: CreativeProjectExampleV1; preview: Blob; isCurrent: () => boolean }> | null = null;
  type ReferenceOwner = { epoch: number; abort: AbortController; pending: boolean };
  let referenceOwner: ReferenceOwner | null = null;
  let ordinaryBusy = false;
  const listeners = new Set<() => void>();
  let snapshot: ProjectContextControllerSnapshot = Object.freeze({ project: null, inventory: null, dependencies: {}, previewUrls: {},
    includedManifest: null, selectedRecordIds: [], includeBrief: false, needsContextReset: false, busy: false, failure: null, outcome: null, notice: null,
    forgotten: null, unreadableRecordIds: Object.freeze([]), forgetScope: null, inspectedRecordId: null, direction: null, directionPreviewUrl: null, localReference: null, localReferenceUrl: null,
    localReferencePending: false, localReferenceFailure: null });
  const update = (patch: Partial<ProjectContextControllerSnapshot>) => {
    if (disposed) return;
    if (patch.busy !== undefined) ordinaryBusy = patch.busy;
    snapshot = Object.freeze({ ...snapshot, ...patch, busy: ordinaryBusy || referenceOwner?.pending === true,
      localReferencePending: referenceOwner?.pending === true });
    for (const listener of listeners) listener();
  };
  const revokeUrl = (url: string | null) => { if (url) URL.revokeObjectURL(url); };
  const freshFailure = (installed: Exclude<ProjectContextInstallationResultV1, true>): ProjectContextUiFailureV1 => {
    if (installed === false) return 'fresh-unconfirmed';
    if (installed.reason === 'busy') return 'fresh-busy';
    if (installed.reason === 'publication-uncertain') return 'fresh-publication-uncertain';
    if (installed.reason === 'stale-context') return 'fresh-superseded';
    return 'fresh-unconfirmed';
  };
  const invalidate = (advanceEpoch = true, capturedPort = installedPort) => {
    if (advanceEpoch) epoch++;
    const hadContext = hostInstalled || privateTicket !== null || snapshot.includedManifest !== null;
    const needsContextReset = snapshot.needsContextReset || hadContext;
    const invalidator = capturedPort ?? (hadContext ? capturePort() : null);
    privateTicket = null; hostInstalled = false; installedPort = null;
    try { update({ includedManifest: null, selectedRecordIds: [], includeBrief: false, needsContextReset }); }
    finally { if (hadContext || (invalidator && admittedPorts.has(invalidator))) invalidator?.invalidateContext(); }
  };
  const referenceResources = createCreativeReferenceResourcesV1({
    inspect: blob => probeAiExampleEncodedDimensions(blob, blob.type), digest: sha256Blob,
    decode: async blob => { const image = await createImageBitmap(blob, { imageOrientation: 'none' });
      return { width: image.width, height: image.height, release: () => image.close() }; },
  });
  const referenceCurrent = (owner: ReferenceOwner) => !disposed && active && referenceOwner === owner
    && epoch === owner.epoch && !owner.abort.signal.aborted;
  const referencePublished = (owner: ReferenceOwner, reference: CreativeLocalReferenceV1 | null, url: string | null) =>
    referenceCurrent(owner) && reference !== null && url !== null && referenceResources.read() === reference
    && snapshot.localReference === reference && snapshot.localReferenceUrl === url;
  // Detach before external cleanup; any reentrant notification sees only live values.
  const setReferenceSnapshot = (reference: CreativeLocalReferenceV1 | null, url: string | null) => {
    snapshot = Object.freeze({ ...snapshot, localReference: reference, localReferenceUrl: url,
      busy: ordinaryBusy || referenceOwner?.pending === true, localReferencePending: referenceOwner?.pending === true,
      localReferenceFailure: null });
  };
  const releaseReferenceValues = (reference: CreativeLocalReferenceV1 | null, url: string | null) => {
    try { if (reference !== null && referenceResources.read() === reference) referenceResources.clear(); }
    finally { revokeUrl(url); }
  };
  const discardOwnedReference = (owner: ReferenceOwner, reference: CreativeLocalReferenceV1 | null, url: string | null) => {
    // Deactivation preserves a settled snapshot after retiring its operation owner.
    if (referenceOwner !== owner && !owner.pending && reference !== null && url !== null
      && snapshot.localReference === reference && snapshot.localReferenceUrl === url) return;
    const ownsUrl = referenceOwner === owner && url !== null
      && snapshot.localReference === reference && snapshot.localReferenceUrl === url;
    if (ownsUrl) setReferenceSnapshot(null, null);
    releaseReferenceValues(reference, ownsUrl ? url : null);
  };
  const reportReferenceFailure = (owner: ReferenceOwner, reference: CreativeLocalReferenceV1 | null, url: string | null) => {
    try { discardOwnedReference(owner, reference, url); } catch { /* Cleanup still detaches the published view. */ }
    if (referenceCurrent(owner)) {
      try { update({ localReferenceFailure: 'unavailable' }); } catch { /* The failure snapshot precedes notification. */ }
    }
  };
  const retireReference = (preserveSettled = false) => {
    const owner = referenceOwner, reference = referenceResources.read(), url = snapshot.localReferenceUrl;
    const preserve = preserveSettled && owner?.pending !== true;
    referenceOwner = null;
    setReferenceSnapshot(preserve ? snapshot.localReference : null, preserve ? url : null);
    try { owner?.abort.abort(); }
    finally { if (!preserve) releaseReferenceValues(reference, url); }
  };

  async function refresh(): Promise<void> {
    if (disposed) return;
    active = true;
    const currentRefresh = ++refreshEpoch;
    const urls: Record<string, string> = {};
    try {
      const [inventory, project] = await Promise.all([loadProjectContextV1(options.projectId), loadProjectStrict(options.projectId)]);
      if (disposed || currentRefresh !== refreshEpoch) return;
      if (inventory.code !== 'ready') { invalidate(); update({ inventory, project, unreadableRecordIds: Object.freeze([]), forgetScope: null, failure: inventory.reason }); return; }
      const dependencies: Record<string, ContextDependencyV1> = {};
      for (const record of inventory.records) {
        const digest = await digestProjectContextPayloadV1(record.payload);
        if (disposed || currentRefresh !== refreshEpoch) return;
        if (digest) dependencies[record.id] = { kind: record.payload.kind, id: record.id, revision: record.revision, digest };
        const reference = record.payload.reference;
        if (reference && !(reference.exampleId in urls)) {
          const blob = await readCreativeExamplePreviewV1(options.projectId, reference.exampleId);
          if (disposed || currentRefresh !== refreshEpoch) return;
          if (blob && await sha256Blob(blob) === reference.previewDigest) urls[reference.exampleId] = URL.createObjectURL(blob);
        }
      }
      if (privateTicket && snapshot.includedManifest) {
        const ticket = privateTicket, manifest = snapshot.includedManifest;
        const result = await withCurrentProjectContextV1(ticket, manifest.manifestDigest, () => true);
        if (disposed || currentRefresh !== refreshEpoch) return;
        if (
          (result.status !== 'action-ran' || result.storage !== 'completed') &&
          privateTicket === ticket &&
          snapshot.includedManifest === manifest
        ) {
          invalidate();
          update({ failure: 'stale' });
        }
      }
      if (disposed || currentRefresh !== refreshEpoch) return;
      const previousUrls = snapshot.previewUrls;
      update({ inventory, project, dependencies, previewUrls: Object.freeze({ ...urls }),
        unreadableRecordIds: Object.freeze([...(inventory.unreadableRecordIds ?? [])]),
        forgetScope: inventory.forgetScope ?? null,
        selectedRecordIds: snapshot.selectedRecordIds.filter(id => inventory.records.some(record => record.id === id)) });
      for (const url of Object.values(previousUrls)) revokeUrl(url);
      for (const id of Object.keys(urls)) delete urls[id];
    } catch { if (!disposed && currentRefresh === refreshEpoch) { invalidate(); update({ failure: 'storage-unavailable' }); } }
    finally { for (const url of Object.values(urls)) revokeUrl(url); }
  }

  async function installSelection(ids: readonly string[], includeBrief: boolean): Promise<boolean> {
    if (disposed || !active || snapshot.busy || localOwner || snapshot.inventory?.code !== 'ready') return false;
    const inventory = snapshot.inventory;
    const port = capturePort(), admission = options.admission;
    const owner: LocalOwner = { epoch: ++epoch, port, lease: null };
    localOwner = owner;
    let completion: 'included' | null = null;
    let accepted = false;
    try {
      update({ busy: true, failure: null, outcome: null, notice: null });
      if (!ownerCurrent(owner)) return false;
      if (admission) {
        owner.lease = admission.begin();
        if (!owner.lease) {
          if (ownerCurrent(owner)) update({ failure: 'context-busy' });
          return false;
        }
        owner.port = owner.lease.port;
        admittedPorts.add(owner.port);
      }
      if (!ownerCurrent(owner)) return false;
      invalidate(false, owner.port);
      if (!ownerCurrent(owner)) return false;
      const selected = inventory.records.filter(record => ids.includes(record.id));
      if (selected.length !== ids.length) { update({ failure: 'stale' }); return false; }
      const result = await readProjectContextV1({ projectId: options.projectId, expectedProjectRevision: inventory.projectRevision,
        records: selected.map(record => ({ id: record.id, revision: record.revision })), briefRevision: includeBrief ? inventory.brief?.updatedAt ?? null : null });
      if (!ownerCurrent(owner)) return false;
      if (result.status !== 'current') { update({ failure: result.reason }); return false; }
      const resolved = await resolveProjectContextMaterialV1(result.ticket, result.manifest.manifestDigest);
      if (!ownerCurrent(owner)) return false;
      if (resolved.status !== 'current') { update({ failure: resolved.reason }); return false; }
      const installed = await withCurrentProjectContextV1(result.ticket, result.manifest.manifestDigest, () => {
        if (!ownerCurrent(owner)) return false;
        hostInstalled = true;
        installedPort = owner.port;
        return owner.port.installContext(result.manifest, result.ticket, selected, includeBrief ? inventory.brief : null, resolved.material);
      });
      if (!ownerCurrent(owner)) return false;
      if (installed.status !== 'action-ran' || installed.value !== true || installed.storage !== 'completed') {
        invalidate(false, owner.port);
        if (ownerCurrent(owner)) update({ failure: 'stale' });
        return false;
      }
      privateTicket = result.ticket;
      update({ includedManifest: result.manifest, selectedRecordIds: Object.freeze([...ids]), includeBrief, needsContextReset: false });
      if (!ownerCurrent(owner)) return false;
      completion = 'included';
    } catch (error) {
      if (!disposed && localOwner === owner && epoch === owner.epoch) {
        const cleanupPort = owner.lease?.port ?? (admission ? null : owner.port);
        if (cleanupPort) invalidate(false, cleanupPort);
      }
      throw error;
    } finally { accepted = finalize(owner, completion); }
    return accepted;
  }

  async function startFresh(): Promise<boolean> {
    if (disposed || !active || snapshot.busy || localOwner) return false;
    const port = capturePort(), admission = options.admission;
    const owner: LocalOwner = { epoch: ++epoch, port, lease: null };
    localOwner = owner;
    let completion: 'fresh' | null = null;
    let accepted = false;
    try {
      update({ busy: true, failure: null, outcome: null, notice: null });
      if (!ownerCurrent(owner)) return false;
      if (admission) {
        owner.lease = admission.begin();
        if (!owner.lease) {
          if (ownerCurrent(owner)) update({ failure: 'context-busy' });
          return false;
        }
        owner.port = owner.lease.port;
        admittedPorts.add(owner.port);
      }
      if (!ownerCurrent(owner)) return false;
      const installed = await owner.port.installContext(null, null, [], null, null);
      if (!ownerCurrent(owner)) return false;
      if (installed !== true) { update({ failure: freshFailure(installed) }); return false; }
      privateTicket = null;
      hostInstalled = false;
      installedPort = owner.port;
      update({ includedManifest: null, selectedRecordIds: [], includeBrief: false, needsContextReset: false, notice: 'fresh', failure: null });
      if (!ownerCurrent(owner)) return false;
      completion = 'fresh';
    } catch (error) {
      if (!disposed && localOwner === owner && epoch === owner.epoch) {
        const cleanupPort = owner.lease?.port ?? (admission ? null : owner.port);
        if (cleanupPort) invalidate(false, cleanupPort);
      }
      throw error;
    } finally { accepted = finalize(owner, completion); }
    return accepted;
  }

  async function write(
    action: () => Promise<ProjectContextWriteResultV1 | null>,
    acknowledge?: (outcome: ProjectContextWriteResultV1 | null) => void,
  ): Promise<boolean> {
    if (disposed || snapshot.busy) {
      acknowledge?.(null);
      return false;
    }
    invalidate(); const currentEpoch = epoch;
    update({ busy: true, failure: null, outcome: null, notice: null, forgotten: null });
    try {
      const outcome = await action();
      acknowledge?.(outcome);
      if (disposed || epoch !== currentEpoch) return false;
      update({ outcome, failure: outcome?.code === 'refused' ? outcome.reason : null });
      await refresh();
      return outcome?.code !== 'refused';
    } catch { acknowledge?.(null); update({ failure: 'storage-unavailable' }); return false; }
    finally { update({ busy: false }); }
  }

  async function saveRecord(
    payload: ProjectContextPayloadV1,
    id: string,
    acknowledge?: (outcome: ProjectContextWriteResultV1 | null) => void,
  ): Promise<boolean> {
    if (snapshot.inventory?.code !== 'ready') {
      acknowledge?.(null);
      return false;
    }
    const inventory = snapshot.inventory;
    const old = inventory.records.find(record => record.id === id);
    return write(() => saveProjectContextRecordV1({ projectId: options.projectId, assignmentId: options.assignmentId, id,
      expectedProjectRevision: inventory.projectRevision, expectedRevision: old?.revision ?? null, payload }), acknowledge);
  }

  async function renameRecord(
    dependency: ContextDependencyV1,
    name: string,
    acknowledge?: (outcome: ProjectContextWriteResultV1 | null, record: ProjectContextRecordV1 | null) => void,
  ): Promise<boolean> {
    const inventory = snapshot.inventory, current = snapshot.dependencies[dependency.id];
    if (inventory?.code !== 'ready' || !current || current.digest !== dependency.digest || current.revision !== dependency.revision) {
      acknowledge?.(null, null);
      update({ failure: 'stale' }); return false;
    }
    const record = inventory.records.find(item => item.id === dependency.id);
    if (record?.payload.kind !== 'direction') { acknowledge?.(null, null); return false; }
    const payload = { ...record.payload, name };
    return write(() => saveProjectContextRecordV1({ projectId: options.projectId, assignmentId: record.assignmentId, id: record.id,
      expectedProjectRevision: inventory.projectRevision, expectedRevision: record.revision, payload }),
    acknowledge ? outcome => acknowledge(outcome, record) : undefined);
  }

  return Object.freeze({
    getSnapshot: () => snapshot,
    getProjectId: () => projectId,
    getAssignmentId: () => options.assignmentId,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh,
    /**
     * Observe another tab's context writes. The hint is advisory and carries no
     * state: this owner re-reads the authoritative revision through `refresh`,
     * which is the same check that runs on focus, and only that read may retire
     * an installed selection. Polling is deliberately absent — a missed hint
     * still cannot publish, because publication revalidates in its own
     * transaction.
     */
    observeContextChanges(): () => void {
      return subscribeProjectContextChangedV1(projectId => {
        if (disposed || projectId !== options.projectId) return;
        void refresh();
      });
    },
    async setIncluded(dependency: ContextDependencyV1, included: boolean) {
      const current = snapshot.dependencies[dependency.id];
      if (!current || current.revision !== dependency.revision || current.digest !== dependency.digest || current.kind !== dependency.kind) return false;
      const ids = snapshot.selectedRecordIds.filter(id => id !== dependency.id);
      if (included) ids.push(dependency.id);
      return installSelection(ids, snapshot.includeBrief);
    },
    setBriefIncluded: (included: boolean) => installSelection(snapshot.selectedRecordIds, included),
    includeReviewed(selection: ProjectContextSelectionV1) {
      const inventory = snapshot.inventory;
      if (selection.projectId !== options.projectId || inventory?.code !== 'ready' || selection.projectRevision !== inventory.projectRevision
        || selection.records.some(selected => !inventory.records.some(record => record.id === selected.id && record.revision === selected.revision))
        || (selection.briefRevision !== null && inventory.brief?.updatedAt !== selection.briefRevision)) {
        update({ failure: 'stale' }); return Promise.resolve(false);
      }
      return installSelection(selection.records.map(record => record.id), selection.briefRevision !== null);
    },
    includeAll: () => installSelection(snapshot.inventory?.code === 'ready'
      ? snapshot.inventory.records.filter(record => record.disposition === 'usable' || record.disposition === 'unresolved').map(record => record.id) : [], true),
    startFresh,
    inspect(id: string | null) { update({ inspectedRecordId: id }); },
    async save(payload: ProjectContextPayloadV1, id = `context-${crypto.randomUUID()}`) {
      return saveRecord(payload, id);
    },
    saveSubmittedDraft(
      payload: Extract<ProjectContextPayloadV1, { kind: 'unresolved-choice' } | { kind: 'veto'; origin: 'written' }>,
      suppliedId?: string,
    ) {
      let resolveAcknowledgement!: (receipt: ProjectContextSubmittedDraftReceiptV1 | null) => void;
      const acknowledgement = new Promise<ProjectContextSubmittedDraftReceiptV1 | null>((resolve) => {
        resolveAcknowledgement = resolve;
      });
      let acknowledged = false;
      let id: string | null = null;
      const confirm = (outcome: ProjectContextWriteResultV1 | null) => {
        if (acknowledged) return;
        acknowledged = true;
        resolveAcknowledgement(
          (outcome?.code === 'saved' || outcome?.code === 'unchanged') && id !== null
            ? {
                assignmentId: options.assignmentId,
                id,
                projectId: options.projectId,
                projectRevision: outcome.projectRevision,
                recordRevision: outcome.revision,
              }
            : null,
        );
      };
      const settled = (async () => {
        let generatedId: string;
        try {
          generatedId = suppliedId ?? `context-${crypto.randomUUID()}`;
          id = generatedId;
        } catch {
          confirm(null);
          return false;
        }
        try {
          return await saveRecord(payload, generatedId, confirm);
        } catch {
          confirm(null);
          return false;
        }
      })();
      void settled.then(() => confirm(null), () => confirm(null));
      return Object.freeze({ acknowledgement, settled });
    },
    async renameDirection(dependency: ContextDependencyV1, name: string) {
      return renameRecord(dependency, name);
    },
    renameSubmittedDraft(dependency: ContextDependencyV1, name: string) {
      let resolveAcknowledgement!: (receipt: ProjectContextSubmittedRenameReceiptV1 | null) => void;
      const acknowledgement = new Promise<ProjectContextSubmittedRenameReceiptV1 | null>(resolve => { resolveAcknowledgement = resolve; });
      let acknowledged = false;
      const confirm = (outcome: ProjectContextWriteResultV1 | null, record: ProjectContextRecordV1 | null) => {
        if (acknowledged) return;
        acknowledged = true;
        resolveAcknowledgement(
          (outcome?.code === 'saved' || outcome?.code === 'unchanged') && record !== null
            ? { recordAssignmentId: record.assignmentId, id: record.id, projectId: record.projectId,
                projectRevision: outcome.projectRevision, recordRevision: outcome.revision }
            : null,
        );
      };
      const settled = (async () => {
        try { return await renameRecord(dependency, name, confirm); }
        catch { confirm(null, null); return false; }
      })();
      void settled.then(() => confirm(null, null), () => confirm(null, null));
      return Object.freeze({ acknowledgement, settled });
    },
    updateSavedWords(basis: SavedContextWordsBasisV1, text: string, isCurrent: () => boolean) {
      let resolveAcknowledgement!: (value: SavedContextWordsAcknowledgementV1) => void;
      const acknowledgement = new Promise<SavedContextWordsAcknowledgementV1>(resolve => { resolveAcknowledgement = resolve; });
      let acknowledged = false, dispatched = false, writing = false;
      const confirm = (outcome: ProjectContextWriteResultV1 | null) => {
        if (acknowledged) return;
        acknowledged = true;
        resolveAcknowledgement({ dispatched, contextWithdrawn: writing && snapshot.needsContextReset, outcome });
      };
      const settled = (async () => {
        try {
          if (disposed || !active || snapshot.busy || localOwner || snapshot.direction !== null || basis.projectId !== projectId || !isCurrent()
            || !savedContextWordsBasisIsCurrent(basis, snapshot)) {
            confirm({ code: 'refused', reason: 'stale' }); return false;
          }
          if (!text.trim() || text.length > 240) { confirm({ code: 'refused', reason: 'invalid' }); return false; }
          if (text === basis.originalText) {
            confirm({ code: 'unchanged', projectRevision: basis.projectRevision, revision: basis.revision }); return true;
          }
          const record = snapshot.inventory?.code === 'ready' ? snapshot.inventory.records.find(item => item.id === basis.id) : null;
          if (!record || !(record.payload.kind === 'unresolved-choice' || record.payload.kind === 'veto' && record.payload.origin === 'written')) {
            confirm({ code: 'refused', reason: 'stale' }); return false;
          }
          const payload: SavedContextWordsPayloadV1 = { ...record.payload, text };
          writing = true;
          return await write(() => {
            if (disposed || !active || localOwner || snapshot.direction !== null || !isCurrent()
              || !savedContextWordsBasisIsCurrent(basis, snapshot)) return Promise.resolve({ code: 'refused', reason: 'stale' } as const);
            dispatched = true;
            return saveProjectContextRecordV1({ projectId, assignmentId: basis.assignmentId, id: basis.id,
              expectedProjectRevision: basis.projectRevision, expectedRevision: basis.revision, payload });
          }, confirm);
        } catch { confirm(null); return false; }
      })();
      void settled.then(() => confirm(null), () => confirm(null));
      return Object.freeze({ acknowledgement, settled });
    },
    async delete(dependency: ContextDependencyV1) {
      if (snapshot.inventory?.code !== 'ready') return false;
      const current = snapshot.dependencies[dependency.id];
      if (!current || current.revision !== dependency.revision || current.digest !== dependency.digest) return false;
      const expectedProjectRevision = snapshot.inventory.projectRevision;
      return write(() => deleteProjectContextRecordV1({ projectId: options.projectId, id: dependency.id, expectedProjectRevision, expectedRevision: dependency.revision }));
    },
    async deleteReference(exampleId: string) {
      return write(async () => {
        const result = await deleteCreativeExampleV1(options.projectId, exampleId);
        if (result.code === 'refused') return { code: 'refused', reason: 'reference-unavailable' };
        update({ notice: 'reference-deleted' });
        return null;
      });
    },
    async prepareDirection() {
      const captureDirection = options.captureDirection;
      if (disposed || snapshot.busy || !captureDirection) return false;
      const currentEpoch = ++epoch;
      update({ busy: true, failure: null, outcome: null, notice: null });
      try {
        const captured = await captureDirection();
        if (disposed || epoch !== currentEpoch) return false;
        if (!captured || !captured.isCurrent() || captured.example.projectId !== options.projectId || captured.example.assignmentId !== options.assignmentId
          || captured.example.treatment.templateId !== 'temperature-v1' || await sha256Blob(captured.preview) !== captured.example.previewDigest) {
          update({ failure: 'reference-unavailable' }); return false;
        }
        if (disposed || epoch !== currentEpoch || !captured.isCurrent()) return false;
        directionCapture = captured; revokeUrl(snapshot.directionPreviewUrl);
        update({ direction: { version: 'project-context-payload-v1', kind: 'direction', scope: 'project', name: '', property: 'temperature',
          reference: { exampleId: captured.example.id, previewDigest: captured.example.previewDigest } }, directionPreviewUrl: URL.createObjectURL(captured.preview) });
        return true;
      } catch { update({ failure: 'reference-unavailable' }); return false; }
      finally { update({ busy: false }); }
    },
    isDirectionCaptureCurrent: () => !disposed && snapshot.direction !== null && directionCapture?.isCurrent() === true,
    setDirectionName(name: string) { if (snapshot.direction && !snapshot.busy) update({ direction: { ...snapshot.direction, name } }); },
    cancelDirection() { if (snapshot.busy) return; directionCapture = null; revokeUrl(snapshot.directionPreviewUrl); update({ direction: null, directionPreviewUrl: null }); },
    async saveDirection(payload: Extract<ProjectContextPayloadV1, { kind: 'direction' }>) {
      if (!directionCapture || !directionCapture.isCurrent() || snapshot.inventory?.code !== 'ready' || snapshot.direction?.reference.exampleId !== payload.reference.exampleId
        || snapshot.direction.reference.previewDigest !== payload.reference.previewDigest) { update({ failure: 'stale' }); return false; }
      const captured = directionCapture, inventory = snapshot.inventory;
      const saved = await write(() => saveProjectDirectionWithExampleV1({ projectId: options.projectId, assignmentId: options.assignmentId,
        id: `direction-${crypto.randomUUID()}`, expectedProjectRevision: inventory.projectRevision, expectedRevision: null, payload }, captured.example, captured.preview));
      if (saved) { directionCapture = null; revokeUrl(snapshot.directionPreviewUrl); update({ direction: null, directionPreviewUrl: null }); }
      return saved;
    },
    /**
     * Forget this project's companion context. Photos, saved versions, the project
     * and its brief are untouched here; the storage layer keeps a content-free fence.
     */
    async forgetProjectContext() {
      if (snapshot.inventory?.code !== 'ready') return false;
      const expectedProjectRevision = snapshot.inventory.projectRevision;
      let counts: ProjectContextForgetCountsV1 | null = null;
      const done = await write(async () => {
        const result = await forgetProjectContextV1({ projectId: options.projectId, expectedProjectRevision });
        if (result.code === 'refused') return { code: 'refused', reason: result.reason };
        counts = result.removed;
        return null;
      });
      if (done && counts) update({ selectedRecordIds: [], includeBrief: false, notice: 'forgotten', forgotten: counts });
      return done;
    },
    /** Marks an explicitly saved unresolved choice resolved; it never becomes a rule. */
    async resolveUnresolvedChoice(dependency: ContextDependencyV1) {
      const inventory = snapshot.inventory, current = snapshot.dependencies[dependency.id];
      if (inventory?.code !== 'ready' || !current || current.digest !== dependency.digest || current.revision !== dependency.revision) {
        update({ failure: 'stale' }); return false;
      }
      const record = inventory.records.find(item => item.id === dependency.id);
      if (record?.payload.kind !== 'unresolved-choice' || record.payload.status === 'resolved') return false;
      const payload = { ...record.payload, status: 'resolved' as const };
      return write(() => saveProjectContextRecordV1({ projectId: options.projectId, assignmentId: record.assignmentId, id: record.id,
        expectedProjectRevision: inventory.projectRevision, expectedRevision: record.revision, payload }));
    },
    /**
     * The reviewed Use as Project Instruction… shortcut. It writes through the same
     * canonical Library brief path the brief editor uses; the brief stays canonical
     * and saved context is not changed by it.
     */
    async saveProjectInstruction(list: 'keep' | 'avoid', text: string): Promise<'saved' | 'unchanged' | 'too-long' | 'full' | 'failed'> {
      const inventory = snapshot.inventory;
      if (disposed || snapshot.busy || inventory?.code !== 'ready') return 'failed';
      const line = text.trim();
      if (!line || line.length > MAX_PROJECT_BRIEF_LINE_CHARS) return 'too-long';
      update({ busy: true, failure: null, outcome: null, notice: null, forgotten: null });
      let result: 'saved' | 'unchanged' | 'too-long' | 'full' | 'failed';
      try {
        result = await useLibraryStore.getState().appendProjectBriefInstruction(options.projectId, list, line);
      } catch { update({ busy: false, failure: 'storage-unavailable' }); return 'failed'; }
      update({ busy: false });
      if (result === 'failed') { update({ failure: 'storage-unavailable' }); return result; }
      if (result !== 'saved' && result !== 'unchanged') return result;
      await refresh();
      if (result === 'saved') update({ notice: 'instruction-saved' });
      return result;
    },
    async eraseAllCompanionContext() {
      return write(async () => {
        if (!await clearCreativeExampleDataV1()) return { code: 'refused', reason: 'storage-unavailable' };
        update({ selectedRecordIds: [], includeBrief: false, notice: 'erased' });
        return null;
      });
    },
    async selectLocalReference(blob: Blob) {
      if (disposed || !active || snapshot.busy) return false;
      let owner: ReferenceOwner | null = null;
      let reference: CreativeLocalReferenceV1 | null = null, url: string | null = null, provisionalUrl: string | null = null;
      let accepted = false;
      try {
        owner = { epoch, abort: new AbortController(), pending: true };
        const previousOwner = referenceOwner, previousReference = referenceResources.read(), previousUrl = snapshot.localReferenceUrl;
        referenceOwner = owner;
        setReferenceSnapshot(null, null);
        try { previousOwner?.abort.abort(); }
        finally { releaseReferenceValues(previousReference, previousUrl); }
        if (!referenceCurrent(owner)) return false;
        update({ localReferenceFailure: null });
        if (!referenceCurrent(owner)) return false;
        const admittedOwner = owner;
        const result = await referenceResources.select({ referenceId: `reference-${crypto.randomUUID()}`, generation: owner.epoch,
          blob, signal: owner.abort.signal, isCurrent: () => referenceCurrent(admittedOwner) });
        if (result.code === 'admitted') reference = result.reference;
        if (!referenceCurrent(owner)) return false;
        if (result.code !== 'admitted') {
          update({ localReferenceFailure: result.reason === 'capacity-refused' || result.reason === 'invalid-input' ? result.reason : 'unavailable' }); return false;
        }
        provisionalUrl = URL.createObjectURL(blob);
        if (!referenceCurrent(owner) || referenceResources.read() !== reference) return false;
        url = provisionalUrl; provisionalUrl = null;
        update({ localReference: reference, localReferenceUrl: url });
        accepted = referencePublished(owner, reference, url);
      } catch {
        if (owner) reportReferenceFailure(owner, reference, url);
      } finally {
        try { revokeUrl(provisionalUrl); }
        catch { accepted = false; if (owner) reportReferenceFailure(owner, reference, url); }
        if (owner) {
          if (!accepted) {
            try { discardOwnedReference(owner, reference, url); }
            catch { reportReferenceFailure(owner, reference, url); }
          }
          if (referenceOwner === owner) {
            owner.pending = false;
            try { update({}); }
            catch { accepted = false; reportReferenceFailure(owner, reference, url); }
          }
          if (accepted && !referencePublished(owner, reference, url)) {
            accepted = false;
            try {
              discardOwnedReference(owner, reference, url);
              if (referenceOwner === owner) update({});
            } catch { reportReferenceFailure(owner, reference, url); }
          }
        }
      }
      return accepted && owner !== null && referencePublished(owner, reference, url);
    },
    removeLocalReference() {
      try { retireReference(); }
      finally { update({}); }
    },
    deactivate() {
      active = false;
      const retiredEpoch = ++epoch;
      refreshEpoch++;
      const owner = localOwner, port = owner?.lease ? owner.port : installedPort;
      localOwner = null;
      try {
        try { retireReference(true); }
        finally {
          try { invalidate(false, port); }
          finally { if (!disposed && !active && epoch === retiredEpoch && localOwner === null) update({ busy: false }); }
        }
      } finally { owner?.lease?.release(null); }
    },
    dispose() {
      if (disposed) return;
      active = false; disposed = true;
      epoch++; refreshEpoch++;
      const owner = localOwner, port = owner?.lease ? owner.port : installedPort;
      const hadContext = hostInstalled || privateTicket !== null || snapshot.includedManifest !== null;
      localOwner = null; installedPort = null; privateTicket = null; hostInstalled = false;
      ordinaryBusy = false;
      snapshot = Object.freeze({ ...snapshot, busy: false, includedManifest: null, selectedRecordIds: [], includeBrief: false,
        localReferencePending: referenceOwner?.pending === true });
      listeners.clear();
      try {
        try { retireReference(); }
        finally {
          try { if (hadContext || (port && admittedPorts.has(port))) (port ?? capturePort()).invalidateContext(); }
          finally {
            directionCapture = null;
            for (const url of Object.values(snapshot.previewUrls)) revokeUrl(url);
            revokeUrl(snapshot.directionPreviewUrl);
          }
        }
      } finally { owner?.lease?.release(null); }
    },
  });
}

export type ProjectContextController = ReturnType<typeof createProjectContextController>;
