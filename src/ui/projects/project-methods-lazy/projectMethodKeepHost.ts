import { projectPhotoConflictOrigin } from '@/ui/projects/projectDocumentLinkState';
import { recordProjectDocumentCommit, projectPhotoIsStale } from '@/ui/projects/projectDocumentLinkage';
import type { GeneralImageMethodRecipeArtifact } from '@/lib/automation/generalImage/methodRecipeTypes';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { createProjectMethodLibraryPorts, stageProjectMethodSnapshot, type ProjectMethodPhotoContext, type ProjectMethodRekeepEditorState } from '@/lib/automation/project/jobs/projectMethodLibrary';
import { projectMethodTargetCurrent, type readProjectMethodPlan } from '@/lib/automation/project/jobs/projectMethodPlan';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { measureProjectMethodTiming } from '@/lib/automation/project/jobs/projectMethodTiming';
import type { ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { checkUndoneProjectMethodSource, type ProjectMethodKeepPorts, type ProjectMethodKeepRefusal, type ProjectMethodStagedSnapshot } from '@/lib/automation/project/jobs/projectMethodKeep';
import { PROJECT_METHOD_APPLY_CHUNK_SIZE, ProjectMethodEditorConflictError, ProjectMethodNotPublishedError, projectMethodSource, type ProjectMethodCandidateRecord, type ProjectMethodScope, type ProjectMethodTarget } from '@/lib/automation/project/jobs/projectMethodTypes';
import { PROJECT_METHOD_COPY as COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import { createCurrentProjectReader } from '@/lib/library/currentProjectReader';
import { loadProjectStrict, MAX_DOCUMENT_VERSIONS, readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import { isVersionShelfFull } from '@/lib/library/libraryVersionActions';
import { parseLibraryThumbnailReference, storedThumbnailDataUrl } from '@/lib/library/documentThumbnailStore';
import { estimateProjectSnapshotBytes, loadProjectDocumentSnapshotHeader, loadProjectDocumentSnapshotHeaders,
  projectSnapshotStorageHeadroom, type ProjectSnapshotReadMode } from '@/lib/library/projectDocuments';
import { maxEditableSnapshotTransientBytes } from '@/lib/library/projectSnapshotHostLimits';
import { projectMethodResultDocument } from '@/lib/automation/project/jobs/projectMethodResources';
import { askToKeepProjectsAfterSave } from '@/lib/library/storagePersistence';
import { STORED_PICTURE_EDGE } from '@/lib/library/thumbnailBudget';
import { captureFittingLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { documentTextureLimitError } from '@/lib/platform/gpuTextureLimits';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type DocumentIsolationToken } from '@/state/editorStore';
import { projectSyncAuthorityProjection, useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { projectEditorSession, projectSessionHasUnsavedEdit } from '@/ui/projects/projectEditorSession';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createProjectMethodKeepPool, createProjectMethodKeepWorker, projectMethodKeepPoolLimits, projectMethodKeepWorkingBytes } from './projectMethodKeepPool';
import type { ProjectMethodKeepWork, ProjectMethodKeepWorkResult } from './projectMethodKeep.worker';

export type ProjectMethodKeepEstimate = number | ProjectMethodKeepRefusal | null;

/** One result Keep's full-size pass has measured, before Keep decides. Told to the project record; never awaited. */
export interface ProjectMethodFullSizeResult {
  readonly jobId: string;
  readonly ordinal: number;
  readonly receipt: ProjectMethodCandidateRecord['receipt'];
  readonly reviewOverride?: ProjectMethodCandidateRecord['reviewOverride'];
}
let fullSizeListener: ((result: ProjectMethodFullSizeResult) => void) | null = null;
/** Sets the one listener (the project page's record) and returns its removal. The listener must not block. */
export function onFullSizeResult(listener: (result: ProjectMethodFullSizeResult) => void): () => void {
  fullSizeListener = listener;
  return () => { if (fullSizeListener === listener) fullSizeListener = null; };
}
function tellFullSizeResult(result: ProjectMethodFullSizeResult): void {
  try { fullSizeListener?.(result); } catch { /* A record write never reaches Keep. */ }
}
export type ProjectMethodRekeepRefusal = 'stale-source' | 'storage-refused' | 'unavailable';

let ports: (ReturnType<typeof createProjectMethodLibraryPorts> & Pick<ProjectMethodKeepPorts, 'refusePublication'>
  & { estimatePublication: typeof estimatePublication; estimatePublications: typeof estimatePublications; checkRekeepSource: typeof checkRekeepSource;
    prepareKeep: NonNullable<ProjectMethodKeepPorts['prepareKeep']> }) | null = null;
let probedLimit: number | null | undefined;
/** Before the editor's renderer exists, the same WebGL2 limit is read from a throwaway context. */
function probedTextureLimit(): number | null {
  if (probedLimit !== undefined) return probedLimit;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    probedLimit = gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) as number : null;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { probedLimit = null; }
  return probedLimit;
}
let liveActions: CanvasActions | null = null;
function actions(): CanvasActions {
  if (!liveActions) throw new Error('The renderer is unavailable.');
  return liveActions;
}

export function projectMethodSourceHasUnsavedEdit(projectId: string, ref: LibraryDocumentRef): boolean {
  const tabs = useDocumentTabsStore.getState();
  const open = projectEditorSession(projectId, ref.id, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document);
  return projectSessionHasUnsavedEdit(ref, open);
}

async function checkRekeepSource(projectId: string, scope: ProjectMethodScope, target: ProjectMethodTarget): Promise<ProjectMethodRekeepRefusal | null> {
  const project = await loadProjectStrict(projectId);
  if (projectSyncAuthorityProjection(useLibraryStore.getState(), projectId) !== 'local-only') return 'unavailable';
  return checkUndoneProjectMethodSource(project, scope, target, readProjectMethodSource);
}

export function projectMethodRepeatEditorState(projectId: string, ref: LibraryDocumentRef, operationId: string): ProjectMethodRekeepEditorState {
  return ports?.rekeepEditorState(projectId, ref.id, operationId, ref) ?? null;
}

export function projectMethodRekeepCardState(project: LibraryProject, scope: ProjectMethodScope, target: ProjectMethodTarget,
  operationId: string): ProjectMethodRekeepEditorState | 'stale-source' {
  const ref = project.documents.find(row => row.id === target.documentRefId);
  if (!ref) return 'stale-source';
  const history = projectMethodRepeatEditorState(project.id, ref, operationId);
  if (!projectMethodTargetCurrent(project, scope, target)) {
    return history === 'redone' || history === 'redone-undo-first' ? 'redone-undo-first' : 'stale-source';
  }
  if (history) return history;
  return projectMethodSourceHasUnsavedEdit(project.id, ref) ? 'stale-source' : null;
}

type ProjectMethodTargetProfile = GeneralImageMethodRecipeArtifact['targetProfile'];
type ProjectMethodOpenSession = ReturnType<typeof projectEditorSession>;
type ProjectMethodSnapshotHeader = Awaited<ReturnType<typeof loadProjectDocumentSnapshotHeader>>;

function projectMethodTextureLimit(): number | null {
  return actions().projectMethodRenderer?.()?.maxTextureSize ?? probedTextureLimit();
}

function openProjectMethodSession(projectId: string, documentRefId: string): ProjectMethodOpenSession {
  const tabs = useDocumentTabsStore.getState();
  return projectEditorSession(projectId, documentRefId, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document);
}

/** The one estimate arithmetic; the single and batch callers differ only in how they read tabs and headers. */
async function estimateWithContext(target: ProjectMethodTarget, profile: ProjectMethodTargetProfile, limit: number | null,
  openSession: () => ProjectMethodOpenSession, readHeader: (tileDocumentId: string) => Promise<ProjectMethodSnapshotHeader>,
  ref?: LibraryDocumentRef): Promise<ProjectMethodKeepEstimate> {
  const source = projectMethodSource(target);
  if (limit && Math.max(source.width, source.height, profile.width, profile.height) > limit) return 'cannot-open';
  if (ref ? isVersionShelfFull(ref, MAX_DOCUMENT_VERSIONS) : target.versionCount >= MAX_DOCUMENT_VERSIONS) return 'versions-full';
  if (!limit) return null;
  const open = openSession();
  const original = (open && open.document.revision === (target.revisionAtAdd ?? open.revisionAtOpen) ? open.document : null) ?? (target.headTileDocumentId
    ? (await readHeader(target.headTileDocumentId))?.document
    : createDocument({ name: target.documentRefId, width: source.width, height: source.height,
      layers: [createRasterLayer({ name: target.documentRefId, width: source.width, height: source.height })] }));
  if (!original) return null;
  if (documentTextureLimitError(original, limit)) return 'cannot-open';
  const { document } = projectMethodResultDocument(original, { ...profile, source, hasShadow: profile.shadow === 'keep', shadowOnOutput: true });
  const resultBytes = estimateProjectSnapshotBytes(document, 'editable');
  const originalBytes = target.headTileDocumentId ? 0 : estimateProjectSnapshotBytes(original, 'editable');
  if (Math.max(resultBytes, originalBytes) > maxEditableSnapshotTransientBytes()) return 'keep-storage';
  // A file handle has no saved original to archive, so Keep captures it before saving the result.
  return resultBytes + originalBytes;
}

async function estimatePublication(projectId: string, target: ProjectMethodTarget,
  profile: ProjectMethodTargetProfile, snapshotReadMode?: ProjectSnapshotReadMode, ref?: LibraryDocumentRef): Promise<ProjectMethodKeepEstimate> {
  try {
    const liveRef = ref ?? useLibraryStore.getState().projects.find(project => project.id === projectId)?.documents.find(row => row.id === target.documentRefId);
    return await estimateWithContext(target, profile, projectMethodTextureLimit(),
      () => openProjectMethodSession(projectId, target.documentRefId),
      tileDocumentId => loadProjectDocumentSnapshotHeader(tileDocumentId, snapshotReadMode), liveRef);
  } catch {
    return null;
  }
}

export interface ProjectMethodKeepEstimateEntry {
  readonly ordinal: number;
  readonly target: ProjectMethodTarget;
  readonly profile: ProjectMethodTargetProfile;
}

/**
 * Review-wide capacity preview: {@link estimatePublication}'s answer for every entry, with the texture limit and open
 * tabs read once and every saved header read in one transaction. It only informs the screen; Keep still calls
 * `refusePublication`, so a batch estimate never authorises a write.
 */
async function estimatePublications(projectId: string, entries: readonly ProjectMethodKeepEstimateEntry[],
  snapshotReadMode?: ProjectSnapshotReadMode): Promise<Map<number, ProjectMethodKeepEstimate>> {
  const estimates = new Map<number, ProjectMethodKeepEstimate>();
  if (entries.length === 0) return estimates;
  let limit = null as number | null;
  try {
    limit = projectMethodTextureLimit();
  } catch {
    for (const entry of entries) estimates.set(entry.ordinal, null);
    return estimates;
  }
  const tabs = useDocumentTabsStore.getState();
  const editorDocument = useEditorStore.getState().document;
  const headerIds = limit ? entries.flatMap(entry => entry.target.headTileDocumentId ? [entry.target.headTileDocumentId] : []) : [];
  const headers = headerIds.length > 0
    ? await loadProjectDocumentSnapshotHeaders(headerIds, snapshotReadMode).catch(() => new Map<string, ProjectMethodSnapshotHeader>())
    : new Map<string, ProjectMethodSnapshotHeader>();
  const project = useLibraryStore.getState().projects.find(item => item.id === projectId);
  for (const { ordinal, target, profile } of entries) {
    try {
      estimates.set(ordinal, await estimateWithContext(target, profile, limit,
        () => projectEditorSession(projectId, target.documentRefId, tabs.tabs, tabs.activeTabId, editorDocument),
        async tileDocumentId => headers.get(tileDocumentId) ?? null,
        project?.documents.find(row => row.id === target.documentRefId)));
    } catch {
      estimates.set(ordinal, null);
    }
  }
  return estimates;
}

async function refusePublication(project: LibraryProject, target: ProjectMethodTarget,
  profile: GeneralImageMethodRecipeArtifact['targetProfile'], requireKnownCapacity: boolean,
  snapshotReadMode?: ProjectSnapshotReadMode): Promise<ProjectMethodKeepRefusal | null> {
  const required = await estimatePublication(project.id, target, profile, snapshotReadMode,
    project.documents.find(row => row.id === target.documentRefId));
  if (typeof required !== 'number') return required ?? (requireKnownCapacity ? 'keep-check-unavailable' : null);
  const free = await projectSnapshotStorageHeadroom(snapshotReadMode);
  if (free === null && requireKnownCapacity) return 'keep-check-unavailable';
  return free !== null && required > free ? 'keep-storage' : null;
}

function showCommittedProject(project: LibraryProject): void {
  useLibraryStore.setState(state => ({ projects: state.projects.map(item =>
    item.id === project.id && item.createdAt === project.createdAt && item.updatedAt <= project.updatedAt ? project : item) }));
}

async function refreshKeptProjectView(projectId: string, createdAt: number): Promise<void> {
  const cached = () => useLibraryStore.getState().projects.find(project => project.id === projectId);
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = cached();
    if (before?.createdAt !== createdAt) return;
    const latest = await loadProjectStrict(projectId).catch(() => null);
    if (latest?.createdAt !== createdAt) return;
    // An intervening cache update can include a peer edit with an earlier clock value.
    if (cached() !== before) continue;
    useLibraryStore.setState(state => ({ projects: state.projects.map(project => project === before ? latest : project) }));
    return;
  }
}

export async function withBulkProjectMethodKeepPorts<T>(current: CanvasActions, run: (ports: ProjectMethodKeepPorts) => Promise<T>,
  takeWarmWorker?: () => Worker | undefined): Promise<T> {
  const immediate = projectMethodKeepPorts(current);
  const projectReaders = new Map<string, ReturnType<typeof createCurrentProjectReader>>();
  let pending: Pick<LibraryProject, 'id' | 'createdAt'> | undefined;
  // Each closed photo already has a durable head. Show the latest project once when the loop stops.
  const queueProject = (project: LibraryProject) => {
    projectReaders.get(project.id)?.acceptCommitted(project);
    pending = { id: project.id, createdAt: project.createdAt };
  };
  try {
    return await run({
      ...immediate,
      getProject(projectId) {
        // Undo's postimage is also the next photo's preimage when the durable row is still current.
        let read = projectReaders.get(projectId);
        if (!read) {
          read = createCurrentProjectReader(projectId);
          projectReaders.set(projectId, read);
        }
        return read();
      },
      prepareKeep: (jobId, ordinals, project, plan, signal, reviewRasters) =>
        prepareKeep(jobId, ordinals, project, plan, signal, () => takeWarmWorker?.() ?? createProjectMethodKeepWorker(), true, reviewRasters),
      publish: (request, start) => immediate.publish(request, start, queueProject),
      publishPrepared: (request, project, prepared, start, enter) => immediate.publishPrepared(request, project, prepared, start, enter, queueProject),
      undo: (request, start) => immediate.undo(request, start, queueProject),
    });
  } finally {
    if (pending) await refreshKeptProjectView(pending.id, pending.createdAt);
  }
}

type LibraryThumbnailRecordMap = Awaited<ReturnType<typeof readLibraryThumbnailRecords>>;

async function readLibraryThumbnailRecordsChunked(values: readonly (string | null | undefined)[]): Promise<LibraryThumbnailRecordMap> {
  if (values.length <= PROJECT_METHOD_APPLY_CHUNK_SIZE) return readLibraryThumbnailRecords(values);
  const merged: LibraryThumbnailRecordMap = new Map();
  for (let start = 0; start < values.length; start += PROJECT_METHOD_APPLY_CHUNK_SIZE) {
    const chunk = await readLibraryThumbnailRecords(values.slice(start, start + PROJECT_METHOD_APPLY_CHUNK_SIZE));
    for (const [key, value] of chunk) merged.set(key, value);
  }
  return merged;
}

function prepareKeep(jobId: string, ordinals: readonly number[], project: LibraryProject,
  plan: Awaited<ReturnType<typeof readProjectMethodPlan>>, signal?: AbortSignal, makeWorker?: () => Worker,
  stageSnapshots = false, reviewRasters?: ProjectMethodReviewRasters) {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined'
    || plan.version.definition.schema !== 'general-image-method-v6'
    || projectSyncAuthorityProjection(useLibraryStore.getState(), project.id) !== 'local-only') return null;
  const profile = plan.version.definition.artifact.targetProfile;
  const refs = new Map<number, LibraryDocumentRef>();
  const work = ordinals.map((ordinal): ProjectMethodKeepWork | null => {
    const target = plan.scope.targets[ordinal];
    if (!target || !projectMethodTargetCurrent(project, plan.scope, target)) return null;
    const ref = project.documents.find(row => row.id === target.documentRefId);
    if (!ref || ref.source.kind === 'placeholder') return null;
    const tabs = useDocumentTabsStore.getState();
    if (projectEditorSession(project.id, ref.id, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document)) return null;
    refs.set(ordinal, ref);
    const source = projectMethodSource(target);
    const workingBytes = projectMethodKeepWorkingBytes(Math.max(profile.width * profile.height, source.width * source.height));
    return { jobId, ordinal, target, title: ref.title, workingBytes,
      ...(ref.source.kind === 'handle' ? { sourceHandle: ref.source.handle } : ref.source.kind === 'folder' ? { sourceFolder: true as const } : {}) };
  });
  if (!refs.size) return null;
  const priorThumbnails = stageSnapshots ? measureProjectMethodTiming('keep.prior-thumbnails',
    () => readLibraryThumbnailRecordsChunked([...refs.values()].map(ref => ref.thumbnail))).catch(() => null) : null;
  const memory = (performance as Performance & { memory?: { jsHeapSizeLimit: number; usedJSHeapSize: number } }).memory;
  const limits = projectMethodKeepPoolLimits(refs.size, {
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    heapLimit: memory?.jsHeapSizeLimit,
    heapUsed: memory?.usedJSHeapSize,
  });
  const stages = new Map<number, ProjectMethodStagedSnapshot>();
  const ready = new Map<number, ProjectMethodKeepWorkResult>();
  const stageReady = () => {
    if (signal?.aborted) return;
    for (const [index, result] of ready) {
      // The worker window charges these bundles until the publisher releases them.
      if (stages.size >= limits.workers) return;
      ready.delete(index);
      const request = work[index]!;
      // Prepared renders can write only reserved, unattached snapshots. Publication checks both fences.
      const { width, height } = result.snapshot.document;
      stages.set(index, stageProjectMethodSnapshot(result.snapshot,
        () => refusePublication(project, request.target, { ...profile, width, height }, false, 'committed-only'), signal, result.originalSnapshot, result.ordinal));
    }
  };
  const reviewItems = reviewRasters && measureProjectMethodTiming('keep.review-bind-items',
    () => automationJobsDatabase.loadItemsWithJob(jobId, ordinals)).catch(() => null);
  const getReviewRaster = reviewRasters && (async ({ ordinal }: ProjectMethodKeepWork) => {
    const read = await reviewItems;
    const job = read?.job;
    const draftDigest = read?.items.get(ordinal)?.methodResult?.payloadDigest;
    if (!job || !draftDigest || signal?.aborted) return undefined;
    const prepared = await reviewRasters.take(job.plan, { jobId, ordinal, payloadDigest: draftDigest });
    if (prepared?.kind === 'full') tellFullSizeResult({ jobId, ordinal, receipt: prepared.record.receipt, reviewOverride: prepared.record.reviewOverride });
    return prepared?.kind === 'full' ? { draftDigest, plan: job.plan, record: prepared.record } : undefined;
  });
  // Query-only: a background Keep never asks; a refused, missing or host-less read keeps the photo on the editor path.
  const readFolderSourceFile = async ({ ordinal }: ProjectMethodKeepWork) => {
    const ref = refs.get(ordinal);
    if (!ref || ref.source.kind !== 'folder' || signal?.aborted) return null;
    const read = await readLinkedFile(ref.source, { prompt: false });
    return read.ok ? read.file : null;
  };
  const pool = createProjectMethodKeepPool(work, limits, signal, makeWorker, stageSnapshots ? (index, result) => {
    const request = work[index];
    if (request?.jobId !== result.jobId || request.ordinal !== result.ordinal
      || !!(request.sourceHandle || request.sourceFolder) !== !!result.originalSnapshot) return;
    ready.set(index, result);
    stageReady();
  } : undefined, getReviewRaster, work.some(request => request?.sourceFolder) ? readFolderSourceFile : undefined);
  return {
    takeNext: (remaining: ReadonlySet<number>) => measureProjectMethodTiming('keep.host-take', async () => {
      stageReady();
      const { index, result: taken } = await pool.takeNext(remaining);
      ready.delete(index);
      const ref = taken && refs.get(ordinals[index]!);
      if (!taken || !ref) return { index, result: null };
      // The record hears of a full-size result the worker made itself; Keep gets the result without that field.
      const { fullSize, ...result } = taken;
      if (fullSize && result.jobId === jobId && result.ordinal === ordinals[index]) tellFullSizeResult({ jobId, ordinal: result.ordinal, ...fullSize });
      const record = ref.thumbnail ? (await priorThumbnails)?.get(ref.thumbnail) : null;
      const reference = parseLibraryThumbnailReference(ref.thumbnail);
      // The fresh Library row must still name this exact revision before publishing.
      const priorThumbnail = record && reference?.rev === record.rev ? storedThumbnailDataUrl(record) : undefined;
      return { index, result: { ...result, ref, priorThumbnail, staged: stages.get(index) } };
    }),
    ...(stageSnapshots ? { lookahead: limits.workers } : {}),
    async release(index: number) {
      await stages.get(index)?.discard();
      stages.delete(index);
      pool.release(index);
      stageReady();
    },
    async dispose() {
      pool.dispose();
      ready.clear();
      await Promise.all([...stages.values()].map(stage => stage.discard()));
      stages.clear();
    },
  };
}

/**
 * One adapter for the tab: its live History receipts must survive between a Keep and its Undo, even when a rerender
 * replaces the canvas actions object. Open photos are edited in their own tab.
 */
export function projectMethodKeepPorts(current: CanvasActions) {
  liveActions = current;
  if (ports) return ports;
  const capture = (document: Document) => actions().captureLibrarySnapshot('editable', { documentId: document.id, expectedDocument: document,
    expectedRevision: document.revision, ownedFresh: true });
  const thumbnail = (document: Document) => captureFittingLibraryThumbnail(async () => (await actions().snapshotComposite({ maxEdge: STORED_PICTURE_EDGE, documentId: document.id,
    expectedDocument: document, expectedRevision: document.revision }))?.dataUrl ?? null);
  const context = (assertActive: () => boolean, isolationToken?: DocumentIsolationToken): ProjectMethodPhotoContext => {
    const renderer = actions().projectMethodRenderer?.();
    const document = useEditorStore.getState().document;
    if (!renderer || !document) throw new Error('The renderer is unavailable.');
    return { document, renderer, assertActive, isolationToken, captureSnapshot: capture, captureThumbnail: thumbnail };
  };
  const leaseActive = (lease: { assertActive: () => void }) => () => { try { lease.assertActive(); return true; } catch { return false; } };
  const created = createProjectMethodLibraryPorts({
    database: automationJobsDatabase,
    readSource: (project, id) => readProjectMethodSource(project, id, { ensureReadPermission }),
    getProject: loadProjectStrict,
    async withPhoto(projectId, documentRefId, run) {
      const project = await loadProjectStrict(projectId);
      const ref = project?.documents.find(row => row.id === documentRefId);
      if (!project || !ref || ref.source.kind === 'placeholder') throw new Error('The photo is no longer in this project.');
      const tabs = useDocumentTabsStore.getState();
      const open = projectEditorSession(projectId, documentRefId, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document);
      if (open) {
        if (projectPhotoIsStale(open.document, project, ref)) throw new ProjectMethodEditorConflictError(projectPhotoConflictOrigin(project, ref, open.document));
        await actions().switchDocumentTab(open.tabId);
        if (useEditorStore.getState().document !== open.document) throw new Error('The photo changed before Keep finished.');
        return run({ ...context(() => useDocumentTabsStore.getState().activeTabId === open.tabId), revisionAtOpen: open.revisionAtOpen });
      }
      if (ref.source.kind === 'snapshot') {
        return actions().withTransientLibrarySnapshotDocument({ tileDocumentId: ref.source.tileDocumentId, title: ref.title },
          lease => run(context(leaseActive(lease), lease.mutationAuthority.isolationToken)), { isolateDocument: true, preserveHubOnOpen: true });
      }
      throw new ProjectMethodNotPublishedError(COPY.keepRefused);
    },
    openPhotoHistory(projectId, documentRefId) {
      const tabs = useDocumentTabsStore.getState();
      const editor = useEditorStore.getState();
      const open = projectEditorSession(projectId, documentRefId, tabs.tabs, tabs.activeTabId, editor.document);
      if (!open) return null;
      const session = open.tabId === tabs.activeTabId ? editor : tabs.tabs.find(tab => tab.id === open.tabId)?.session;
      return session ? { document: open.document, history: session.history } : null;
    },
    onProjectChanged(project: LibraryProject, document, refId, kind, queueProjectView) {
      const ref = project.documents.find(item => item.id === refId);
      if (document && ref) recordProjectDocumentCommit(document, project, ref, kind);
      (queueProjectView ?? showCommittedProject)(project);
      askToKeepProjectsAfterSave();
    },
    cloudBackupEnabled: projectId => projectSyncAuthorityProjection(useLibraryStore.getState(), projectId) !== 'local-only',
  });
  ports = { ...created, estimatePublication, estimatePublications, checkRekeepSource, refusePublication,
    prepareKeep: (jobId, ordinals, project, plan, signal, reviewRasters) =>
      prepareKeep(jobId, ordinals, project, plan, signal, undefined, false, reviewRasters) };
  return ports;
}
