import type { CreativeLocalReferenceV1, CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { createCreativeReferenceResourcesV1 } from '@/lib/automation/agent/creative/referenceResources';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { ContextDependencyV1, ProjectContextManifestV1, ProjectContextMaterialV1, ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { digestProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { forgetProjectContextV1, loadProjectContextV1, readProjectContextV1, resolveProjectContextMaterialV1, subscribeProjectContextChangedV1,
  withCurrentProjectContextV1, saveProjectContextRecordV1,
  saveProjectDirectionWithExampleV1, deleteProjectContextRecordV1, type ProjectContextForgetCountsV1, type ProjectContextSnapshotV1,
  type ProjectContextTicketV1, type ProjectContextRecordV1, type ProjectContextWriteResultV1, type ProjectContextRefusalV1 } from '@/lib/library/creativeContinuityDb';
import { readCreativeExamplePreviewV1, deleteCreativeExampleV1 } from '@/lib/library/creativeExampleDb';
import { clearCreativeExampleDataV1, loadProjectStrict, MAX_PROJECT_BRIEF_LINE_CHARS, MAX_PROJECT_BRIEF_LINES } from '@/lib/library/libraryDb';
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
type ProjectContextUiFailureV1 = ProjectContextRefusalV1
  | 'fresh-busy'
  | 'fresh-publication-uncertain'
  | 'fresh-superseded'
  | 'fresh-unconfirmed';

export interface ProjectContextControllerOptions {
  readonly projectId: string;
  readonly assignmentId: string | null;
  /** Synchronous private composition only; must not dispatch or publish from the IDB callback. */
  readonly installContext: (...args:
    | readonly [ProjectContextManifestV1, ProjectContextTicketV1, readonly ProjectContextRecordV1[], LibraryProjectBriefV1 | null, ProjectContextMaterialV1]
    | readonly [null, null, readonly [], null, null]) => ProjectContextInstallationResultV1;
  readonly invalidateContext: () => void;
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
  readonly inspectedRecordId: string | null;
  readonly direction: Extract<ProjectContextPayloadV1, { kind: 'direction' }> | null;
  readonly directionPreviewUrl: string | null;
  readonly localReference: CreativeLocalReferenceV1 | null;
  readonly localReferenceUrl: string | null;
}

/** One mounted project owner. Persistence and private admission use the real Library APIs. */
export function createProjectContextController(options: ProjectContextControllerOptions) {
  const projectId = options.projectId;
  let disposed = false, epoch = 0, refreshEpoch = 0;
  let privateTicket: ProjectContextTicketV1 | null = null;
  let hostInstalled = false;
  let freshBusyOwner: object | null = null;
  let directionCapture: Readonly<{ example: CreativeProjectExampleV1; preview: Blob; isCurrent: () => boolean }> | null = null;
  let referenceAbort = new AbortController();
  const listeners = new Set<() => void>();
  let snapshot: ProjectContextControllerSnapshot = Object.freeze({ project: null, inventory: null, dependencies: {}, previewUrls: {},
    includedManifest: null, selectedRecordIds: [], includeBrief: false, needsContextReset: false, busy: false, failure: null, outcome: null, notice: null,
    forgotten: null, inspectedRecordId: null, direction: null, directionPreviewUrl: null, localReference: null, localReferenceUrl: null });
  const update = (patch: Partial<ProjectContextControllerSnapshot>) => {
    if (disposed) return;
    snapshot = Object.freeze({ ...snapshot, ...patch });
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
  const invalidate = () => {
    epoch++;
    const hadContext = hostInstalled || privateTicket !== null || snapshot.includedManifest !== null;
    const needsContextReset = snapshot.needsContextReset || hadContext;
    privateTicket = null; hostInstalled = false;
    update({ includedManifest: null, selectedRecordIds: [], includeBrief: false, needsContextReset });
    if (hadContext) options.invalidateContext();
  };
  const referenceResources = createCreativeReferenceResourcesV1({
    inspect: blob => probeAiExampleEncodedDimensions(blob, blob.type), digest: sha256Blob,
    decode: async blob => { const image = await createImageBitmap(blob, { imageOrientation: 'none' });
      return { width: image.width, height: image.height, release: () => image.close() }; },
  });

  async function refresh(): Promise<void> {
    const currentRefresh = ++refreshEpoch;
    const urls: Record<string, string> = {};
    try {
      const [inventory, project] = await Promise.all([loadProjectContextV1(options.projectId), loadProjectStrict(options.projectId)]);
      if (disposed || currentRefresh !== refreshEpoch) return;
      if (inventory.code !== 'ready') { invalidate(); update({ inventory, project, failure: inventory.reason }); return; }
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
        selectedRecordIds: snapshot.selectedRecordIds.filter(id => inventory.records.some(record => record.id === id)) });
      for (const url of Object.values(previousUrls)) revokeUrl(url);
      for (const id of Object.keys(urls)) delete urls[id];
    } catch { if (!disposed && currentRefresh === refreshEpoch) { invalidate(); update({ failure: 'storage-unavailable' }); } }
    finally { for (const url of Object.values(urls)) revokeUrl(url); }
  }

  async function installSelection(ids: readonly string[], includeBrief: boolean): Promise<boolean> {
    if (disposed || snapshot.busy || snapshot.inventory?.code !== 'ready') return false;
    const inventory = snapshot.inventory;
    invalidate(); const currentEpoch = epoch;
    update({ busy: true, failure: null, outcome: null, notice: null });
    try {
      const selected = inventory.records.filter(record => ids.includes(record.id));
      if (selected.length !== ids.length) { update({ failure: 'stale' }); return false; }
      const result = await readProjectContextV1({ projectId: options.projectId, expectedProjectRevision: inventory.projectRevision,
        records: selected.map(record => ({ id: record.id, revision: record.revision })), briefRevision: includeBrief ? inventory.brief?.updatedAt ?? null : null });
      if (disposed || epoch !== currentEpoch) return false;
      if (result.status !== 'current') { update({ failure: result.reason }); return false; }
      const resolved = await resolveProjectContextMaterialV1(result.ticket, result.manifest.manifestDigest);
      if (disposed || epoch !== currentEpoch) return false;
      if (resolved.status !== 'current') { update({ failure: resolved.reason }); return false; }
      const installed = await withCurrentProjectContextV1(result.ticket, result.manifest.manifestDigest, () => {
        if (disposed || epoch !== currentEpoch) return false;
        // The host can be disposed before IDB completion delivers its result.
        hostInstalled = true;
        return options.installContext(result.manifest, result.ticket, selected, includeBrief ? inventory.brief : null, resolved.material);
      });
      if (disposed || epoch !== currentEpoch) return false;
      if (installed.status !== 'action-ran' || installed.value !== true || installed.storage !== 'completed') {
        invalidate(); update({ failure: 'stale' }); return false;
      }
      privateTicket = result.ticket;
      update({ includedManifest: result.manifest, selectedRecordIds: Object.freeze([...ids]), includeBrief, needsContextReset: false });
      return true;
    } finally { update({ busy: false }); }
  }

  async function write(action: () => Promise<ProjectContextWriteResultV1 | null>): Promise<boolean> {
    if (disposed || snapshot.busy) return false;
    invalidate(); const currentEpoch = epoch;
    update({ busy: true, failure: null, outcome: null, notice: null, forgotten: null });
    try {
      const outcome = await action();
      if (disposed || epoch !== currentEpoch) return false;
      update({ outcome, failure: outcome?.code === 'refused' ? outcome.reason : null });
      await refresh();
      return outcome?.code !== 'refused';
    } catch { update({ failure: 'storage-unavailable' }); return false; }
    finally { update({ busy: false }); }
  }

  return Object.freeze({
    getSnapshot: () => snapshot,
    getProjectId: () => projectId,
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
    async startFresh(): Promise<boolean> {
      if (disposed || snapshot.busy) return false;
      const currentEpoch = ++epoch;
      const busyOwner = {};
      freshBusyOwner = busyOwner;
      let accepted = false;
      update({ busy: true, failure: null, outcome: null, notice: null });
      try {
        if (disposed || epoch !== currentEpoch) return false;
        const installed = await options.installContext(null, null, [], null, null);
        if (disposed || epoch !== currentEpoch) return false;
        if (installed !== true) {
          update({ failure: freshFailure(installed) });
          return false;
        }
        privateTicket = null;
        hostInstalled = false;
        update({
          includedManifest: null,
          selectedRecordIds: [],
          includeBrief: false,
          needsContextReset: false,
          notice: 'fresh',
          failure: null,
        });
        if (disposed || epoch !== currentEpoch) return false;
        accepted = true;
      } finally {
        if (!disposed && freshBusyOwner === busyOwner) {
          freshBusyOwner = null;
          update({ busy: false });
        }
      }
      return accepted && !disposed && epoch === currentEpoch;
    },
    inspect(id: string | null) { update({ inspectedRecordId: id }); },
    async save(payload: ProjectContextPayloadV1, id = `context-${crypto.randomUUID()}`) {
      if (snapshot.inventory?.code !== 'ready') return false;
      const inventory = snapshot.inventory;
      const old = inventory.records.find(record => record.id === id);
      return write(() => saveProjectContextRecordV1({ projectId: options.projectId, assignmentId: options.assignmentId, id,
        expectedProjectRevision: inventory.projectRevision, expectedRevision: old?.revision ?? null, payload }));
    },
    async renameDirection(dependency: ContextDependencyV1, name: string) {
      const inventory = snapshot.inventory, current = snapshot.dependencies[dependency.id];
      if (inventory?.code !== 'ready' || !current || current.digest !== dependency.digest || current.revision !== dependency.revision) {
        update({ failure: 'stale' }); return false;
      }
      const record = inventory.records.find(item => item.id === dependency.id);
      if (record?.payload.kind !== 'direction') return false;
      const payload = { ...record.payload, name };
      return write(() => saveProjectContextRecordV1({ projectId: options.projectId, assignmentId: record.assignmentId, id: record.id,
        expectedProjectRevision: inventory.projectRevision, expectedRevision: record.revision, payload }));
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
      if (disposed || snapshot.busy || !options.captureDirection) return false;
      const currentEpoch = ++epoch;
      update({ busy: true, failure: null, outcome: null, notice: null });
      try {
        const captured = await options.captureDirection();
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
      const brief = inventory.brief;
      const fields = { objective: brief?.objective ?? '', keep: [...(brief?.keep ?? [])],
        avoid: [...(brief?.avoid ?? [])], successChecks: [...(brief?.successChecks ?? [])] };
      if (fields[list].includes(line)) return 'unchanged';
      if (fields[list].length >= MAX_PROJECT_BRIEF_LINES) return 'full';
      fields[list] = [...fields[list], line];
      update({ busy: true, failure: null, outcome: null, notice: null, forgotten: null });
      try {
        await useLibraryStore.getState().setProjectBrief(options.projectId, fields);
      } catch { update({ busy: false, failure: 'storage-unavailable' }); return 'failed'; }
      update({ busy: false });
      await refresh();
      const after = snapshot.inventory;
      if (after?.code !== 'ready' || !after.brief?.[list].includes(line)) { update({ failure: 'storage-unavailable' }); return 'failed'; }
      update({ notice: 'instruction-saved' });
      return 'saved';
    },
    async eraseAllCompanionContext() {
      return write(async () => {
        if (!await clearCreativeExampleDataV1()) return { code: 'refused', reason: 'storage-unavailable' };
        update({ selectedRecordIds: [], includeBrief: false, notice: 'erased' });
        return null;
      });
    },
    async selectLocalReference(blob: Blob) {
      if (disposed || snapshot.busy) return false;
      referenceAbort.abort(); referenceAbort = new AbortController();
      const requestEpoch = epoch;
      update({ busy: true, failure: null });
      try {
        const result = await referenceResources.select({ referenceId: `reference-${crypto.randomUUID()}`, generation: requestEpoch,
          blob, signal: referenceAbort.signal, isCurrent: () => !disposed && epoch === requestEpoch });
        if (result.code !== 'admitted') { update({ failure: 'reference-unavailable' }); return false; }
        revokeUrl(snapshot.localReferenceUrl);
        update({ localReference: result.reference, localReferenceUrl: URL.createObjectURL(blob) }); return true;
      } finally { update({ busy: false }); }
    },
    removeLocalReference() { referenceAbort.abort(); referenceResources.clear(); revokeUrl(snapshot.localReferenceUrl); update({ localReference: null, localReferenceUrl: null }); },
    deactivate() { freshBusyOwner = null; invalidate(); refreshEpoch++; referenceAbort.abort(); update({ busy: false }); },
    dispose() {
      if (disposed) return;
      freshBusyOwner = null; invalidate(); disposed = true; refreshEpoch++; referenceAbort.abort(); referenceResources.clear(); directionCapture = null;
      for (const url of Object.values(snapshot.previewUrls)) revokeUrl(url);
      revokeUrl(snapshot.directionPreviewUrl); revokeUrl(snapshot.localReferenceUrl); listeners.clear();
    },
  });
}

export type ProjectContextController = ReturnType<typeof createProjectContextController>;
