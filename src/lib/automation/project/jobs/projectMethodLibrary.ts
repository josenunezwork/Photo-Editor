import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { projectMethodPublicationId, projectMethodSource } from './projectMethodTypes';
import type { Compositor } from '@/engine/Compositor';
import type { ReadbackPixels } from '@/engine/CompositorReadback';
import type { Command, HistoryState } from '@/state/history';
import { deferProjectPhotoKeepHistory } from '@/state/projectPhotoKeepHistory';
import { STORAGE_FULL_OPERATION, storageFullErrorFor } from '@/lib/platform/storageFullCopy';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { linkedWitnessFileSize, projectMethodFolderSource, sameProjectMethodFolderWitness } from './projectMethodSourceReader';
import { MAX_DOCUMENT_VERSIONS, libraryThumbnailDataUrl, mutateProjectTileReferences, projectMetadataBytes, type FreshTileAttachment } from '@/lib/library/libraryDb';
import { isValidImportedSnapshotProvenance, matchesProjectPhotoHead, photoReplacementEpoch } from '@/lib/library/projectPhotoHead';
import { isVersionShelfFull, planCapacitySafeProjectDocumentVersionV1 } from '@/lib/library/libraryVersionActions';
import { discardFreshProjectDocumentSnapshotV1, freshProjectSnapshotProvisioning, ProjectSnapshotCapacityError, savePreparedLinkedProjectDocumentSnapshots, savePreparedProjectDocumentSnapshot,
  type AuthoritativeSavedProjectDocumentSnapshot, type PreparedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { Document } from '@/model/Document';
import { documentMatchesHistoryCheckpoint, documentStandsAtCommandResult, hasPendingRasterCommit, liveRasterGestureSettled, matchesDocumentResourceRedo, useEditorStore, type DocumentIsolationToken } from '@/state/editorStore';
import type { AutomationJobsDatabase } from './database';
import type { ProjectMethodExecutionPorts } from './projectMethodExecutor';
import type { PreparedProjectMethodKeep, ProjectMethodKeepRefusal, ProjectMethodPreparedPublication, ProjectMethodPublicationAuthority, ProjectMethodPublicationRequest, ProjectMethodStagedSnapshot, ProjectMethodUndoRefusal, ProjectMethodUndoRequest, StartPreparedProjectMethodKeep } from './projectMethodKeep';
import { applyProjectMethodCandidate, type ProjectMethodResourcePort } from './projectMethodResources';
import { readDrawingBeforeAveraging } from './projectMethodEarlierDrawing';
import { sameVisibleProjectMethodPixels } from './projectMethodResultResources';
import { methodJobJson } from './projectMethodPlan';
import { ProjectMethodNotPublishedError, type ProjectMethodPublicationReceipt, type ProjectMethodRekeepEditorRefusal } from './projectMethodTypes';
import { captureFittingLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { measureProjectMethodTiming, startProjectMethodTiming } from './projectMethodTiming';

export interface ProjectMethodPublicationData {
  readonly id: string;
  readonly jobId: string;
  readonly ordinal: number;
  readonly projectId: string;
  readonly operationId: string;
  readonly commandId: string;
  readonly priorRef: LibraryDocumentRef;
  /** 'folder' (a desktop folder link) is the twin of 'handle'; rows main wrote hold only the other two. */
  readonly priorSourceKind: 'snapshot' | 'handle' | 'folder';
  readonly nextTileDocumentId: string;
  readonly nextRevision: number;
}
export type ProjectMethodRekeepEditorState = 'redone' | ProjectMethodRekeepEditorRefusal | null;

interface LiveMethodCommand {
  readonly command: Command;
  readonly before: Document;
}

export interface ProjectMethodPhotoContext {
  readonly document: Document;
  readonly renderer: ProjectMethodResourcePort & Pick<Compositor, 'readCompositePixelsSrgb' | 'readEarlierCompositePixelsSrgb'> & {
    /** The photo drawn from its layers in the 8 bits a save stores; with a tile id, that stored version drawn from its own layers. */
    readonly readStoredPicture?: (document: Document, tileDocumentId?: string) => Promise<ReadbackPixels | null>;
  };
  /** A transient photo already has its own strict lock, released by the host. */
  readonly isolationToken?: DocumentIsolationToken;
  readonly revisionAtOpen?: number;
  readonly assertActive: () => boolean;
  readonly captureSnapshot: (document: Document) => Promise<AuthoritativeSavedProjectDocumentSnapshot>;
  /** The grid shows the kept result; Undo restores the prior thumbnail with the prior row. */
  readonly captureThumbnail?: (document: Document) => Promise<string | null>;
}
/** The canvas owner supplies the existing named-photo lease; the Job owns publication and resources. */
export interface ProjectMethodLibraryHost extends ProjectMethodExecutionPorts {
  readonly database: AutomationJobsDatabase;
  readonly getProject: (projectId: string) => Promise<LibraryProject | null>;
  readonly withPhoto: <T>(projectId: string, documentRefId: string, run: (context: ProjectMethodPhotoContext) => Promise<T>) => Promise<T>;
  readonly openPhotoHistory: (projectId: string, documentRefId: string) => { document: Document; history: HistoryState } | null;
  readonly onProjectChanged: (project: LibraryProject, document: Document | undefined, refId: string, kind: 'capture' | 'restore',
    queueProjectView?: (project: LibraryProject) => void) => void;
  readonly cloudBackupEnabled: (projectId: string) => boolean;
}

/**
 * A photo painted on holds half-floats, which its stored 8-bit layers do not. Its picture is therefore compared once more
 * as a save would store it. Pictures stored before 29 December 2026 were drawn from the half-floats and are up to one
 * level off: for those the photo must equal its stored version, drawn anew, to the bit. One level alone proves nothing.
 * Highlights drew light above white another way until then: a picture with it may be any number of levels off.
 */
async function matchesStoredLayers(renderer: ProjectMethodPhotoContext['renderer'], document: Document, tileDocumentId: string | null, picture: Uint8Array): Promise<boolean> {
  const photo = await renderer.readStoredPicture?.(document);
  if (!photo) return false;
  if (sameVisibleProjectMethodPixels(photo.data, picture)) return true;
  if (tileDocumentId === null || !isWithinLevels(photo.data, picture, hasHighlights(document) ? 255 : 1)) return false;
  const stored = await renderer.readStoredPicture?.(document, tileDocumentId);
  return !!stored && sameVisibleProjectMethodPixels(photo.data, stored.data);
}

const hasHighlights = (document: Document): boolean => document.layers.some(layer => layer.effects.some(node =>
  node.type === 'shadows-highlights' && node.enabled && node.params.highlights !== 0));

/** The same transparency, and no visible color further off than `levels`. */
function isWithinLevels(actual: Uint8Array, stored: Uint8Array, levels: number): boolean {
  if (actual.length !== stored.length) return false;
  for (let i = 0; i < actual.length; i += 4) {
    if (actual[i + 3] !== stored[i + 3]) return false;
    if (actual[i + 3] === 0) continue;
    for (let c = i; c < i + 3; c += 1) if (Math.abs(actual[c]! - stored[c]!) > levels) return false;
  }
  return true;
}

/** Older rows can share a ref ID; a Keep or Undo must address exactly one photo or none. */
function uniqueRef(project: LibraryProject | null, id: string): LibraryDocumentRef | undefined {
  const matches = project?.documents.filter(row => row.id === id) ?? [];
  return matches.length === 1 ? matches[0] : undefined;
}
// Opening a photo updates only its open-tracking stats, which are never a change to the photo or its metadata. Nor is
// what the app notes about its linked file, which an old photo can get at any time.
const rowJson = (ref: LibraryDocumentRef) => {
  const { originalHandle: _handle, lastOpenedAt: _lastOpenedAt, openCount: _openCount, linkedFile: _linkedFile, ...row } = ref;
  return methodJobJson(JSON.parse(JSON.stringify(row)));
};
function keepNotPublished(error: unknown, markerWritten = false, requiredBytes?: number) {
  const quota = storageFullErrorFor(error, STORAGE_FULL_OPERATION.keep, requiredBytes);
  return new ProjectMethodNotPublishedError(quota?.message ?? (error instanceof Error ? error.message : COPY.keepRefused),
    markerWritten, false, quota !== null || error instanceof ProjectSnapshotCapacityError, false, undefined, quota ?? undefined);
}

interface KeepPublicationState {
  markerWritten: boolean;
  publicationAttempted: boolean;
}

/** Staged tiles have a repairable reservation until the photo publisher takes ownership. */
export function stageProjectMethodSnapshot(snapshot: PreparedProjectDocumentSnapshot,
  checkCapacity: () => Promise<ProjectMethodKeepRefusal | null>, signal?: AbortSignal,
  originalSnapshot?: PreparedProjectDocumentSnapshot, ordinal?: number): ProjectMethodStagedSnapshot {
  const capacity = measureProjectMethodTiming('keep.capacity', checkCapacity, ordinal);
  let taken = false;
  let discarded = false;
  const discardSnapshot = (receipt: AuthoritativeSavedProjectDocumentSnapshot) =>
    discardFreshProjectDocumentSnapshotV1(receipt).catch(() => undefined);
  const canContinue = () => !discarded && !signal?.aborted;
  const saved = capacity.then(async refusal => {
    if (refusal || !canContinue()) return null;
    return measureProjectMethodTiming('keep.editable-snapshot', async () => originalSnapshot
      ? savePreparedLinkedProjectDocumentSnapshots(originalSnapshot, snapshot, canContinue)
      : { result: await savePreparedProjectDocumentSnapshot(snapshot), original: null }, ordinal);
  });
  // The publisher can arrive after a rejected write. Its normal error path still receives the rejection.
  void saved.catch(() => undefined);
  return {
    capacity,
    take() {
      if (taken || discarded) return Promise.resolve(null);
      taken = true;
      return saved;
    },
    async discard() {
      if (taken || discarded) return;
      discarded = true;
      const receipt = await saved.catch(() => null);
      if (receipt) {
        await discardSnapshot(receipt.result);
        if (receipt.original) await discardSnapshot(receipt.original);
      }
    },
  };
}

async function publishLibraryHead(
  host: ProjectMethodLibraryHost,
  request: ProjectMethodPublicationAuthority,
  source: { readonly jobId: string; readonly ordinal: number; readonly ref: LibraryDocumentRef; readonly revision: number },
  after: Document,
  saved: AuthoritativeSavedProjectDocumentSnapshot,
  originalSnapshot: AuthoritativeSavedProjectDocumentSnapshot | null,
  thumbnail: string | null,
  priorThumbnail: string | null,
  isCurrent: () => boolean,
  state: KeepPublicationState,
  freshAttachments?: readonly FreshTileAttachment[],
  recordPublication?: (data: ProjectMethodPublicationData) => Promise<boolean>,
) {
  const { ref } = source;
  const priorHeadTileDocumentId = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : originalSnapshot?.tileDocumentId;
  if (!priorHeadTileDocumentId) throw new Error(COPY.captureRefused);
  const { originalHandle: _originalHandle, originalFolder: _originalFolder, ...priorRef } = { ...ref, thumbnail: priorThumbnail };
  const data: ProjectMethodPublicationData = { id: projectMethodPublicationId(request.operationId),
    jobId: source.jobId, ordinal: source.ordinal, projectId: request.projectId, operationId: request.operationId, commandId: request.operationId,
    priorRef: ref.source.kind === 'snapshot' ? structuredClone(priorRef) : { ...structuredClone(priorRef), source: { kind: 'snapshot', tileDocumentId: priorHeadTileDocumentId, fidelity: 'editable' } },
    priorSourceKind: ref.source.kind === 'handle' ? 'handle' : ref.source.kind === 'folder' ? 'folder' : 'snapshot', nextTileDocumentId: saved.tileDocumentId, nextRevision: after.revision };
  const recorded = recordPublication ? await recordPublication(data)
    : await measureProjectMethodTiming('keep.publication-marker', () => host.database.writeMethodPublicationData(data), source.ordinal);
  if (!recorded) throw new Error(COPY.publicationStorage);
  state.markerWritten = true;
  const preimage = rowJson(ref);
  const now = Date.now();
  const receipt: ProjectMethodPublicationReceipt = { operationId: request.operationId, commandId: request.operationId, versionId: request.operationId,
    headTileDocumentId: saved.tileDocumentId, priorHeadTileDocumentId, documentRevision: after.revision, replacementEpoch: photoReplacementEpoch(ref),
    ...(request.rasterPayloadDigest ? { rasterPayloadDigest: request.rasterPayloadDigest } : {}) };
  state.publicationAttempted = true;
  const changed = await measureProjectMethodTiming('keep.library-commit', () => mutateProjectTileReferences(request.projectId, fresh => {
    if (!isCurrent() || host.cloudBackupEnabled(request.projectId)
      || !request.assertCurrent(fresh)) return null;
    // The receipt above records this exact row; any other change since (a rename, a new thumbnail) refuses.
    const currentRef = uniqueRef(fresh, ref.id);
    if (!currentRef || rowJson(currentRef) !== preimage) return null;
    if ((currentRef.source.kind === 'handle' || currentRef.source.kind === 'folder') && originalSnapshot) {
      if (isVersionShelfFull(currentRef, MAX_DOCUMENT_VERSIONS)) return null;
      const { sourceByteHash: _priorSourceByteHash, importedSnapshot: _priorImportedSnapshot, headPinned: _priorHeadPinned, ...currentBase } = currentRef;
      // A folder link moves into `originalFolder`, the twin of `originalHandle`.
      const original = currentRef.source.kind === 'handle' ? { originalHandle: currentRef.source.handle }
        : { originalFolder: { grantId: currentRef.source.grantId, path: currentRef.source.path } };
      const nextRef: LibraryDocumentRef = { ...currentBase, ...(thumbnail ? { thumbnail } : {}), ...original,
        source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, fidelity: 'editable' },
        storageBytes: saved.estimatedBytes, width: after.width, height: after.height,
        layerCount: after.layers.length, revisionAtAdd: after.revision,
        versions: [...(currentRef.versions ?? []), { id: request.operationId, tileDocumentId: priorHeadTileDocumentId, savedAt: now,
          estimatedBytes: originalSnapshot.estimatedBytes, fidelity: 'editable', revisionAtSave: source.revision,
          title: currentRef.title, width: currentRef.width, height: currentRef.height, layerCount: currentRef.layerCount,
          ...(currentRef.sourceByteHash !== undefined ? { sourceByteHash: currentRef.sourceByteHash } : {}) }] };
      return { ...fresh, updatedAt: Math.max(now, fresh.updatedAt + 1), documents: fresh.documents.map(row => row.id === ref.id ? nextRef : row) };
    }
    const planned = planCapacitySafeProjectDocumentVersionV1(fresh, ref.id, { ...saved, title: ref.title, width: after.width,
      height: after.height, layerCount: after.layers.length, revision: after.revision }, request.operationId, now,
    MAX_DOCUMENT_VERSIONS, { mode: 'archive-head', expectedHeadTileDocumentId: priorHeadTileDocumentId,
      expectedHeadRevisionAtAdd: request.target.revisionAtAdd, expectedVersionCount: request.target.versionCount }).project;
    return planned && thumbnail ? { ...planned, documents: planned.documents.map(row => row.id === ref.id ? { ...row, thumbnail } : row) } : planned;
  }, 'version-eviction', now, undefined, undefined, committed => { state.publicationAttempted = committed; }, freshAttachments, {
    jobId: source.jobId, ordinal: source.ordinal, projectCreatedAt: request.projectCreatedAt, documentRefId: ref.id,
    journal: { operationId: request.operationId, state: 'kept', publication: receipt },
  }), source.ordinal);
  if (changed.status !== 'changed') { state.publicationAttempted = false; throw new Error(COPY.changedDuringKeep); }
  return { project: changed.project, receipt };
}

/**
 * Undo relinks a kept photo only when its link still holds the exact bytes Keep archived: the same size and SHA-256
 * as the run's witness. The read is query-only (never a permission prompt) and nothing is written to the file or folder.
 * Any other answer (missing, denied, unavailable, changed, or a read error) keeps the archived original as the head.
 */
async function linkStillHoldsKeptOriginal(link: LibraryDocumentRef['source'] | null, target: ProjectMethodUndoRequest['target']): Promise<boolean> {
  if (!link || !target) return false;
  try {
    const witness = projectMethodSource(target);
    const read = await readLinkedFile(link, { mustBe: 'whatever-is-there', prompt: false });
    if (!read.ok || `${read.file.size}` !== linkedWitnessFileSize(witness.revision)) return false;
    return await sha256Bytes(new Uint8Array(await read.file.arrayBuffer())) === witness.originalByteDigest;
  } catch {
    return false;
  }
}

/** No implicit capture or head advancement: this adapter is handed only to explicit Keep. */
export function createProjectMethodLibraryPorts(host: ProjectMethodLibraryHost) {
  const liveCommands = new Map<string, LiveMethodCommand>();
  const undoneCommands = new WeakMap<Command, LiveMethodCommand & { readonly operationId: string }>();
  const repeatHistory = ({ document, history }: { document: Document; history: HistoryState }, operationId: string, ref: LibraryDocumentRef) => {
    const undo = history.undoStack.at(-1);
    const redone = undo && undoneCommands.get(undo);
    if (redone?.operationId === operationId) {
      // With a handle the original still needs a snapshot, which requires it to be the live document.
      return matchesDocumentResourceRedo(redone.command, redone.before, document) && ref.source.kind === 'snapshot' && !redone.command.spill?.needsHydration()
        ? { state: 'redone' as const, live: redone }
        : { state: 'redone-undo-first' as const };
    }
    const redo = history.redoStack.at(-1);
    const undone = redo && undoneCommands.get(redo);
    if (undone?.operationId === operationId && undone.before === document && !undone.command.spill?.needsHydration()) {
      return { state: null, live: undone };
    }
    return { state: redo ? 'rekeep-fresh' as const : null };
  };
  const undoRefusal = (request: ProjectMethodUndoRequest, open: ReturnType<ProjectMethodLibraryHost['openPhotoHistory']>,
    isolation?: DocumentIsolationToken): ProjectMethodUndoRefusal | null => {
    if (host.cloudBackupEnabled(request.projectId)) return 'unavailable';
    if (!open) return null;
    const live = liveCommands.get(request.receipt.operationId);
    const state = useEditorStore.getState();
    if (!live || open.document.id !== live.before.id) return 'close-editor';
    if (state.automationDocumentIsolationActive && !isolation
      || open.document === state.document && (state.opacityDraft || state.effectDraft || hasPendingRasterCommit())) return 'editor-busy';
    // Layers shown or hidden since Keep are no later step, so nothing in History could be undone to let this Undo through.
    if (documentMatchesHistoryCheckpoint(open.document, live.before) && open.history.redoStack.at(-1) === live.command) return 'editor-check';
    if (open.history.undoStack.at(-1) !== live.command
      || open.document.revision !== request.receipt.documentRevision && !documentStandsAtCommandResult(open.document, live.command)) return 'edited';
    return live.command.spill?.needsHydration() ? 'unavailable' : null;
  };
  return {
    database: host.database, readSource: host.readSource, getProject: host.getProject,
    durableLibraryJournal: true as const,
    rekeepEditorState(projectId: string, documentRefId: string, operationId: string, ref: LibraryDocumentRef): ProjectMethodRekeepEditorState {
      const open = host.openPhotoHistory(projectId, documentRefId);
      return open ? repeatHistory(open, operationId, ref).state : null;
    },
    async publishPrepared(request: ProjectMethodPublicationAuthority, project: LibraryProject,
      prepared: PreparedProjectMethodKeep, start: StartPreparedProjectMethodKeep,
      enterPublication?: () => Promise<boolean>,
      queueProjectView?: (project: LibraryProject) => void): Promise<ProjectMethodPreparedPublication | null> {
      if (host.openPhotoHistory(request.projectId, request.target.documentRefId)) return null;
      if (host.cloudBackupEnabled(request.projectId)) throw new ProjectMethodNotPublishedError(COPY.cloudBackup);
      const ref = uniqueRef(project, request.target.documentRefId);
      const capturedSource = prepared.ref.source;
      // A desktop folder link is the twin of a handle: its original is archived in the project and its bytes rechecked.
      const linked = ref?.source.kind === 'handle' || ref?.source.kind === 'folder' ? ref.source : null;
      const changedSource = () => new ProjectMethodNotPublishedError(COPY.changedDuringKeep, false, false, false, true);
      if (!ref || ref.source.kind === 'placeholder' || !request.assertCurrent(project) || rowJson(ref) !== rowJson(prepared.ref)) throw changedSource();
      if (linked?.kind === 'handle' && (capturedSource.kind !== 'handle' || !prepared.originalSnapshot || !await linked.handle.isSameEntry(capturedSource.handle))) throw changedSource();
      if (linked?.kind === 'folder' && (capturedSource.kind !== 'folder' || !prepared.originalSnapshot
        || capturedSource.grantId !== linked.grantId || capturedSource.path !== linked.path)) throw changedSource();
      if (isVersionShelfFull(ref, MAX_DOCUMENT_VERSIONS)) throw new ProjectMethodNotPublishedError(COPY.versionSlotsFull);
      const isClosed = () => host.openPhotoHistory(request.projectId, request.target.documentRefId) === null
        && !useEditorStore.getState().automationDocumentIsolationActive;
      const state: KeepPublicationState = { markerWritten: false, publicationAttempted: false };
      const staged: AuthoritativeSavedProjectDocumentSnapshot[] = [];
      try {
        const takeStaged = async () => {
          const prefetched = await prepared.staged?.take();
          if (prefetched) {
            staged.push(prefetched.result);
            if (prefetched.original) staged.push(prefetched.original);
          }
          return prefetched;
        };
        const thumbnails = measureProjectMethodTiming('keep.prepared-thumbnails', () => Promise.all([
          captureFittingLibraryThumbnail(async () => prepared.thumbnail), prepared.priorThumbnail ?? libraryThumbnailDataUrl(ref.thumbnail),
        ]), prepared.ordinal);
        // Even a failed thumbnail read must wait for the reservation receipt so cleanup owns it.
        void thumbnails.catch(() => undefined);
        const prefetched = await measureProjectMethodTiming('keep.snapshot-wait', takeStaged, prepared.ordinal);
        const [thumbnail, priorThumbnail] = await thumbnails;
        if (enterPublication && !await enterPublication()) throw new ProjectMethodNotPublishedError(COPY.keepRefused);
        if (useEditorStore.getState().automationDocumentIsolationActive) throw new ProjectMethodNotPublishedError(COPY.keepRefused, false, true);
        if (!isClosed()) return null;
        if (!prefetched && !await start()) throw new Error(COPY.publicationStorage);
        const output = prefetched ?? await measureProjectMethodTiming('keep.snapshot-wait',
          () => measureProjectMethodTiming('keep.editable-snapshot', async () => {
            const captured = linked && prepared.originalSnapshot
              ? await savePreparedLinkedProjectDocumentSnapshots(prepared.originalSnapshot, prepared.snapshot, isClosed)
              : { original: null, result: await savePreparedProjectDocumentSnapshot(prepared.snapshot) };
            if (captured?.original) staged.push(captured.original);
            if (captured) staged.push(captured.result);
            return captured;
          }, prepared.ordinal), prepared.ordinal);
        if (!output) throw new Error(COPY.captureRefused);
        const { result: saved, original } = output;
        const freshAttachments = staged.map(freshProjectSnapshotProvisioning);
        if (!!original !== !!linked || !isClosed() || staged.some(snapshot => snapshot.fidelity !== 'editable')
          || !freshAttachments.every(attachment => attachment !== null)) throw new Error(COPY.captureRefused);
        if (linked) {
          // The original file is mutable even while the Library's photo lock is held.
          // Recheck its bytes before the head can advance, without decoding it a second time.
          await measureProjectMethodTiming('keep.linked-source-recheck', async () => {
            const witness = projectMethodSource(request.target);
            if (linked.kind === 'handle') {
              const file = await linked.handle.getFile();
              if (witness.revision !== `file:${file.lastModified}:${file.size}`
                || await sha256Bytes(new Uint8Array(await file.arrayBuffer())) !== witness.originalByteDigest) throw changedSource();
              return;
            }
            // A folder File's lastModified is the read time, so only its size and bytes can match the witness.
            const read = await readLinkedFile(linked, { mustBe: 'whatever-is-there', prompt: false });
            if (!read.ok || `${read.file.size}` !== linkedWitnessFileSize(witness.revision)
              || await sha256Bytes(new Uint8Array(await read.file.arrayBuffer())) !== witness.originalByteDigest) throw changedSource();
          }, prepared.ordinal);
        }
        const revision = prepared.originalSnapshot?.document.revision ?? request.target.revisionAtAdd ?? 0;
        const changed = await publishLibraryHead(host, request, { jobId: prepared.jobId, ordinal: prepared.ordinal, ref, revision },
          prepared.snapshot.document, saved, original, thumbnail, priorThumbnail, isClosed, state, freshAttachments, prefetched ? start : undefined);
        host.onProjectChanged(changed.project, undefined, ref.id, 'capture', queueProjectView);
        return changed;
      } catch (error) {
        if (state.publicationAttempted || error instanceof ProjectMethodNotPublishedError) throw error;
        throw keepNotPublished(error, state.markerWritten, projectMetadataBytes(project));
      } finally {
        if (!state.publicationAttempted) {
          for (const snapshot of staged) await discardFreshProjectDocumentSnapshotV1(snapshot).catch(() => undefined);
        }
      }
    },
    async publish(request: ProjectMethodPublicationRequest, start: () => Promise<boolean>,
      queueProjectView?: (project: LibraryProject) => void) {
      if (host.cloudBackupEnabled(request.projectId)) throw new ProjectMethodNotPublishedError(COPY.cloudBackup);
      if (useEditorStore.getState().automationDocumentIsolationActive) throw new ProjectMethodNotPublishedError(COPY.keepRefused, false, true);
      let applying = false;
      const publicationState: KeepPublicationState = { markerWritten: false, publicationAttempted: false };
      const staged: AuthoritativeSavedProjectDocumentSnapshot[] = [];
      const finishBorrow = startProjectMethodTiming('keep.renderer-borrow');
      try {
      return await host.withPhoto(request.projectId, request.target.documentRefId, async context => {
        finishBorrow();
        // Keep lands on its own schedule: a stroke in progress on the open photo finishes first, and the checks below judge the photo as it then is.
        await liveRasterGestureSettled();
        const project = await measureProjectMethodTiming('keep.head-read', () => host.getProject(request.projectId));
        const ref = uniqueRef(project, request.target.documentRefId);
        const changedSource = () => new ProjectMethodNotPublishedError(COPY.changedDuringKeep, false, false, false, !!request.undoneOperationId);
        if (!project || !ref || !request.assertCurrent(project) || !context.assertActive()
          || useEditorStore.getState().document !== context.document) throw changedSource();
        const editor = useEditorStore.getState();
        const repeat = request.undoneOperationId && repeatHistory({ document: context.document, history: editor.history }, request.undoneOperationId, ref);
        if (repeat && (repeat.state === 'rekeep-fresh' || repeat.state === 'redone-undo-first')) {
          throw new ProjectMethodNotPublishedError(COPY.redoPending, false, false, false, false, repeat.state);
        }
        const live = repeat ? repeat.live : undefined;
        const redone = repeat && repeat.state === 'redone';
        const before = live?.before ?? context.document;
        const source = projectMethodSource(request.target);
        const sourceRevision = request.target.revisionAtAdd ?? (request.undoneOperationId ? context.revisionAtOpen : undefined);
        if (sourceRevision !== undefined && before.revision !== sourceRevision) throw changedSource();
        if (!redone) {
          const finish = startProjectMethodTiming('keep.renderer-source-read');
          const pixels = context.renderer.readCompositePixelsSrgb(before);
          finish();
          if (pixels.width !== source.width || pixels.height !== source.height) throw changedSource();
          const storedPixels = request.candidate.candidate.source.rgba;
          // A photo saved before small layers were averaged still matches the way it was drawn then.
          const earlier = sameVisibleProjectMethodPixels(pixels.data, storedPixels) ? null : context.renderer.readEarlierCompositePixelsSrgb(before);
          const oldest = earlier && !sameVisibleProjectMethodPixels(earlier.data, storedPixels)
            ? await readDrawingBeforeAveraging(context.renderer, before,
              () => host.database.loadItemWithJob(request.candidate.jobId, request.candidate.ordinal)) : null;
          if (await sha256Bytes(pixels.data) !== source.pixelDigest
            && !((sameVisibleProjectMethodPixels(pixels.data, storedPixels)
              || earlier && sameVisibleProjectMethodPixels(earlier.data, storedPixels)
              || oldest && sameVisibleProjectMethodPixels(oldest, storedPixels)
              || await matchesStoredLayers(context.renderer, before, request.target.headTileDocumentId, storedPixels))
              && await sha256Bytes(storedPixels) === source.pixelDigest)) throw changedSource();
        }
        if (!context.assertActive() || useEditorStore.getState().document !== context.document) throw changedSource();
        if (isVersionShelfFull(ref, MAX_DOCUMENT_VERSIONS)) throw new Error(COPY.versionSlotsFull);
        // A new command would retire the person's Redo steps before Keep is known to succeed.
        const current = useEditorStore.getState();
        if (current.history !== editor.history) throw changedSource();
        if (!live && current.history.redoStack.length) throw new Error(COPY.redoPending);
        if (current.opacityDraft || current.effectDraft || hasPendingRasterCommit()) throw new Error(COPY.changedDuringKeep);
        let isolation: DocumentIsolationToken;
        try {
          isolation = context.isolationToken ?? editor.acquireDocumentIsolation(context.document.id);
        } catch { throw new ProjectMethodNotPublishedError(COPY.keepRefused, false, true); }
        let expectedDocument = context.document;
        const tentative = deferProjectPhotoKeepHistory(isolation);
        try {
          if (!await start()) throw new Error(COPY.publicationStorage);
          if (!context.assertActive() || useEditorStore.getState().document !== context.document) throw changedSource();
          const capture = async (document: Document) => {
            const snapshot = await measureProjectMethodTiming('keep.editable-snapshot', () => context.captureSnapshot(document));
            staged.push(snapshot);
            return snapshot;
          };
          const originalSnapshot = ref.source.kind === 'handle' || ref.source.kind === 'folder' ? await capture(context.document) : null;
          if (originalSnapshot && originalSnapshot.fidelity !== 'editable' || !context.assertActive() || useEditorStore.getState().document !== context.document) throw new Error(COPY.captureRefused);
          applying = true;
          // Project Undo identifies this command; History verifies the exact documents it replays.
          const finishHistory = startProjectMethodTiming('keep.history');
          if (live && !redone) editor.redo({ token: isolation, command: live.command, deferHistoryCleanup: tentative.options.deferHistoryCleanup });
          const applied = live ? { after: useEditorStore.getState().document!, command: live.command }
            : applyProjectMethodCandidate(request.candidate.candidate, context.document, context.renderer, tentative.options, request.candidate.nativePixels ?? undefined);
          finishHistory();
          if (!applied || applied.after === before || useEditorStore.getState().document !== applied.after
            || live && !matchesDocumentResourceRedo(live.command, before, applied.after)
            || useEditorStore.getState().history.undoStack.at(-1) !== applied.command) {
            if (useEditorStore.getState().document === context.document) applying = false;
            throw new Error(COPY.keepRefused);
          }
          expectedDocument = applied.after;
          const isCurrent = () => {
            const state = useEditorStore.getState();
            return context.assertActive() && state.document === applied.after && state.history.undoStack.at(-1) === applied.command
              && !state.opacityDraft && !state.effectDraft && !hasPendingRasterCommit();
          };
          try {
            const saved = await capture(applied.after);
            if (saved.fidelity !== 'editable' || !isCurrent()) throw new Error(COPY.captureRefused);
            const thumbnail = await measureProjectMethodTiming('keep.thumbnail', async () => context.captureThumbnail?.(applied.after)) ?? null;
            if (!isCurrent()) throw new Error(COPY.captureRefused);
            // Undo writes the prior row back, so it must carry the prior thumbnail's bytes: the stored record is replaced by Keep.
            const priorThumbnail = await libraryThumbnailDataUrl(ref.thumbnail);
            const sourceProject = await measureProjectMethodTiming('keep.head-read', () => host.getProject(request.projectId));
            if (!sourceProject || !request.assertCurrent(sourceProject)) throw new Error(COPY.changedDuringKeep);
            const currentWitness = await measureProjectMethodTiming('keep.source-revalidation',
              async () => methodSampleWitness(source.id, await host.readSource(sourceProject, ref.id)));
            // A folder File's lastModified is the read time: the link, size, bytes and pixels must match instead.
            const sourceMatches = ref.source.kind === 'folder'
              ? sameProjectMethodFolderWitness(source, currentWitness, ref.source, projectMethodFolderSource(sourceProject, ref.id))
              : methodJobJson(currentWitness) === methodJobJson(source);
            if (!sourceMatches || !isCurrent()) throw new Error(COPY.changedDuringKeep);
            const changed = await publishLibraryHead(host, request, { jobId: request.candidate.jobId, ordinal: request.candidate.ordinal,
              ref, revision: context.document.revision }, applied.after, saved, originalSnapshot, thumbnail, priorThumbnail, isCurrent, publicationState);
            liveCommands.set(request.operationId, { command: applied.command, before });
            undoneCommands.delete(applied.command);
            const finishNotify = startProjectMethodTiming('keep.library-notify');
            host.onProjectChanged(changed.project, applied.after, ref.id, 'capture', context.isolationToken ? queueProjectView : undefined);
            finishNotify();
            return changed.receipt;
          } catch (error) {
            // Compensate only a proven non-publication, and only our exact top command. Ambiguous writes require review.
            if (!publicationState.publicationAttempted && useEditorStore.getState().document === applied.after
              && useEditorStore.getState().history.undoStack.at(-1) === applied.command) {
              if (!redone) {
                expectedDocument = context.document;
                tentative.rollback(applied.command);
              }
              throw keepNotPublished(error, publicationState.markerWritten, projectMetadataBytes(project!));
            }
            throw error;
          }
        } finally {
          try { tentative.finish(); }
          finally {
            if (!context.isolationToken) useEditorStore.getState().releaseDocumentIsolation(isolation, () => useEditorStore.getState().document === expectedDocument);
          }
        }
      });
      } catch (error) {
        // Before the candidate is applied nothing can have changed: the photo could not be borrowed or was not current.
        if (!applying && !(error instanceof ProjectMethodNotPublishedError)) throw keepNotPublished(error);
        throw error;
      } finally {
        if (!publicationState.publicationAttempted) {
          // Only discard snapshots created by this attempt. The repair queue can retry a failed discard.
          for (const snapshot of staged) await discardFreshProjectDocumentSnapshotV1(snapshot).catch(() => undefined);
        }
      }
    },
    async undo(request: ProjectMethodUndoRequest, start: () => Promise<boolean>, queueProjectView?: (project: LibraryProject) => void): Promise<boolean | ProjectMethodUndoRefusal> {
      const data = await host.database.readMethodPublicationData(request.receipt.operationId);
      if (!data || data.projectId !== request.projectId || data.nextTileDocumentId !== request.receipt.headTileDocumentId || data.priorRef.id !== request.documentRefId
        || data.commandId !== request.receipt.commandId || host.cloudBackupEnabled(request.projectId)) return 'unavailable';
      const live = liveCommands.get(request.receipt.operationId);
      const open = () => host.openPhotoHistory(request.projectId, request.documentRefId);
      const original = open();
      const preflight = undoRefusal(request, original);
      if (preflight) return preflight;
      // The kept-from link, read from the row as it is just before the Library transaction. Any failure reads as no link,
      // so Undo keeps the archived original rather than relinking on trust.
      const keptLink = async (): Promise<LibraryDocumentRef['source'] | null> => {
        try {
          const kept = uniqueRef(await host.getProject(request.projectId), request.documentRefId);
          return data.priorSourceKind === 'handle' ? kept?.originalHandle ? { kind: 'handle', handle: kept.originalHandle } : null
            : kept?.originalFolder ? { kind: 'folder', grantId: kept.originalFolder.grantId, path: kept.originalFolder.path } : null;
        } catch { return null; }
      };
      const restore = async (context?: ProjectMethodPhotoContext): Promise<boolean | ProjectMethodUndoRefusal> => {
        const current = open();
        const editor = useEditorStore.getState();
        const blocked = undoRefusal(request, current);
        if (blocked) return blocked;
        let isolation: DocumentIsolationToken | undefined;
        let expectedDocument = editor.document;
        if (original) {
          if (!current || current.document !== editor.document || context && !context.assertActive()) return 'editor-busy';
          try {
            isolation = editor.acquireDocumentIsolation(current.document.id);
          } catch { return 'editor-busy'; }
        } else if (current) return 'editor-busy';
        const tentative = isolation ? deferProjectPhotoKeepHistory(isolation) : undefined;
        const release = () => {
          if (!isolation) return;
          const token = isolation;
          isolation = undefined;
          useEditorStore.getState().releaseDocumentIsolation(token, () => useEditorStore.getState().document === expectedDocument);
        };
        let undone = false;
        let committed: boolean | undefined;
        try {
          if (!await start()) return false;
          // Check the bytes after the intent write and the photo borrow, as late as the async boundary allows: the
          // Library transaction cannot await a file read, so this is the last point a read can run before it.
          const link = data.priorSourceKind === 'snapshot' ? null : await keptLink();
          const relink = link !== null && await linkStillHoldsKeptOriginal(link, request.target);
          const now = Date.now();
          let refusal: ProjectMethodUndoRefusal = 'unavailable';
          const changed = await mutateProjectTileReferences(request.projectId, project => {
            const ref = uniqueRef(project, request.documentRefId);
            if (project.createdAt !== request.projectCreatedAt || ref?.source.kind !== 'snapshot'
              || !matchesProjectPhotoHead(ref, { tileDocumentId: data.nextTileDocumentId, revisionAtAdd: data.nextRevision })
              || ref.versions?.length !== (data.priorRef.versions?.length ?? 0) + 1
              || !ref.versions.some(v => v.id === data.operationId && v.tileDocumentId === request.receipt.priorHeadTileDocumentId)
              || host.cloudBackupEnabled(request.projectId)) return null;
            // Any metadata change after Keep requires review; restoring an old row must not erase a later rating or note.
            // Opening a photo (`lastOpenedAt`/`openCount`) and noting facts of its file (`linkedFile`) are no edits; carry both onto the restored row.
            // Keep clears import provenance when installing a new head, so the post-Keep row must not carry it.
            const { lastOpenedAt: _priorLastOpenedAt, openCount: _priorOpenCount, linkedFile: _priorLinkedFile, ...priorWithoutOpenStats } = data.priorRef;
            const { sourceByteHash: _priorSourceByteHash, importedSnapshot: _priorImportedSnapshot, headPinned: _priorHeadPinned, ...priorWithoutProvenance } = priorWithoutOpenStats;
            const openStats = {
              ...(ref.lastOpenedAt !== undefined ? { lastOpenedAt: ref.lastOpenedAt } : {}),
              ...(ref.openCount !== undefined ? { openCount: ref.openCount } : {}),
              ...(ref.linkedFile !== undefined ? { linkedFile: ref.linkedFile } : {}),
            };
            const expectedCurrent = { ...priorWithoutProvenance, ...openStats, ...(ref.originalHandle ? { originalHandle: ref.originalHandle } : {}),
              ...(ref.originalFolder ? { originalFolder: ref.originalFolder } : {}), thumbnail: ref.thumbnail, source: ref.source, width: ref.width, height: ref.height, layerCount: ref.layerCount,
              storageBytes: ref.storageBytes, revisionAtAdd: ref.revisionAtAdd, versions: ref.versions };
            if (methodJobJson(JSON.parse(JSON.stringify(ref))) !== methodJobJson(JSON.parse(JSON.stringify(expectedCurrent)))) return null;
            if (data.priorSourceKind === 'handle' && !ref.originalHandle) return null;
            if (data.priorSourceKind === 'folder' && !ref.originalFolder) return null;
            const keepsImportedSnapshot = data.priorSourceKind === 'snapshot'
              && data.priorRef.source.kind === 'snapshot'
              && isValidImportedSnapshotProvenance(data.priorRef.importedSnapshot)
              && data.priorRef.importedSnapshot.tileDocumentId === data.priorRef.source.tileDocumentId
              && data.priorRef.importedSnapshot.revision === data.priorRef.revisionAtAdd
              && (data.priorRef.versions === undefined || data.priorRef.versions.length === 0)
              && data.priorRef.replacedSource === undefined
              && data.priorRef.layerCount === 1
              && ref.originalHandle === undefined
              && ref.originalFolder === undefined;
            const { importedSnapshot: _droppedImportedSnapshot, ...priorWithoutImportedSnapshot } = priorWithoutOpenStats;
            const restoredBase = { ...(keepsImportedSnapshot ? priorWithoutOpenStats : priorWithoutImportedSnapshot), ...openStats };
            // The link verified above must still be the one on the row; a changed link refuses rather than guessing.
            if (relink && data.priorSourceKind === 'folder' && (link?.kind !== 'folder'
              || ref.originalFolder!.grantId !== link.grantId || ref.originalFolder!.path !== link.path)) return null;
            // isSameEntry is async, so the handle twin checks the synchronous identity it can: the same kind and name.
            if (relink && data.priorSourceKind === 'handle' && (link?.kind !== 'handle'
              || ref.originalHandle!.kind !== link.handle.kind || ref.originalHandle!.name !== link.handle.name)) return null;
            const archived = ref.versions?.find(v => v.id === data.operationId && v.tileDocumentId === request.receipt.priorHeadTileDocumentId);
            if (!archived || data.priorRef.source.kind !== 'snapshot' || data.priorRef.source.tileDocumentId !== archived.tileDocumentId) return null;
            const restoredRef: LibraryDocumentRef = relink && data.priorSourceKind === 'handle' ? { ...restoredBase, source: { kind: 'handle', handle: ref.originalHandle! } }
              : relink && data.priorSourceKind === 'folder' ? { ...restoredBase, source: { kind: 'folder', grantId: ref.originalFolder!.grantId, path: ref.originalFolder!.path } }
                // A linked photo whose file no longer holds the kept-from bytes keeps the archived original as its head,
                // and its link stays in originalHandle/originalFolder for export-original paths.
                : data.priorSourceKind !== 'snapshot' ? { ...restoredBase, source: data.priorRef.source, storageBytes: archived.estimatedBytes,
                  revisionAtAdd: archived.revisionAtSave, ...(ref.originalHandle ? { originalHandle: ref.originalHandle } : {}),
                  ...(ref.originalFolder ? { originalFolder: ref.originalFolder } : {}) }
                  : { ...restoredBase, ...(ref.originalHandle ? { originalHandle: ref.originalHandle } : {}),
                    ...(ref.originalFolder ? { originalFolder: ref.originalFolder } : {}) };
            const photo = open();
            const denied = undoRefusal(request, photo, isolation);
            if (denied) { refusal = denied; return null; }
            const state = useEditorStore.getState();
            if (current ? photo?.document !== state.document || state.document !== expectedDocument : photo !== null) {
              refusal = 'editor-busy';
              return null;
            }
            if (isolation && live) {
              state.undo({ token: isolation, command: live.command });
              const after = useEditorStore.getState();
              if (after.document !== live.before || after.history.redoStack.at(-1) !== live.command) return null;
              expectedDocument = live.before;
              undone = true;
            }
            return { ...project, updatedAt: Math.max(now, project.updatedAt + 1), documents: project.documents.map(row => row.id === ref.id ? restoredRef : row) };
          }, 'version-eviction', now, undefined, undefined, saved => {
            committed = saved;
            if (!saved && undone && isolation && live) {
              // Keep the lock through the compensating Redo so it cannot consume a person's later edit.
              tentative!.rollbackUndo(live.command);
              expectedDocument = editor.document;
              undone = false;
            }
            release();
          }, undefined, {
            jobId: data.jobId, ordinal: data.ordinal, projectCreatedAt: request.projectCreatedAt, documentRefId: request.documentRefId,
            journal: { operationId: request.receipt.operationId, state: 'undone', publication: request.receipt },
          });
          if (changed.status !== 'changed') return refusal;
          host.onProjectChanged(changed.project, undone ? expectedDocument ?? undefined : undefined, request.documentRefId, 'restore', undone ? undefined : queueProjectView);
        } catch (error) {
          if (undone && committed === false) return 'editor-check';
          if (committed === undefined) throw error;
          if (!committed) {
            const quota = storageFullErrorFor(error, STORAGE_FULL_OPERATION.undo, new Blob([rowJson(data.priorRef)]).size);
            if (quota) {
              request.reportStorageRefusal?.(quota.message);
              return 'undo-storage';
            }
            return 'storage-refused';
          }
        } finally {
          release();
        }
        if (undone && live) undoneCommands.set(live.command, { ...live, operationId: request.receipt.operationId });
        liveCommands.delete(request.receipt.operationId);
        return true;
      };
      if (!original || useEditorStore.getState().document === original.document) return restore();
      let entered = false;
      try {
        return await host.withPhoto(request.projectId, request.documentRefId, context => {
          entered = true;
          return restore(context);
        });
      } catch (error) {
        if (entered) throw error;
        return 'editor-busy';
      }
    },
  };
}
