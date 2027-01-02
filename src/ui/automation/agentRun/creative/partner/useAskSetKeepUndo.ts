import { uprightImageSource } from '@/lib/image/uprightImageSource';
import type { StoredAskSavedPhoto } from '@/lib/library/askPhotoConversations';
import { acquireHubAskTransientLease, beginHubKeep } from '@/lib/shell/agentWorkspaceLayout';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { useCallback } from 'react';
import { reserveSetFollowUpSeq } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import { intentForPhoto } from '@/lib/automation/agent/creativePartner/setPhotoIntent';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import {
  MAX_DOCUMENT_VERSIONS,
  libraryThumbnailDataUrl,
  loadProjectStrict,
  mutateProjectTileReferences,
  projectMetadataBytes,
} from '@/lib/library/libraryDb';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import type { LibraryDocumentRef, SnapshotFidelity, LibraryProject } from '@/lib/library/types';
import { METHOD_CLIPPED_CONTACT } from '@/lib/automation/generalImage/methodLocalFraming';
import { TextureLimitError } from '@/lib/platform/gpuTextureLimits';
import { LayersLeftOutError } from '@/lib/project/layersLeftOut';
import {
  OPEN_PROJECTS_FOR_STORAGE,
  StorageFullError,
  STORAGE_FULL_OPERATION,
  storageFullErrorFor,
} from '@/lib/platform/storageFullCopy';
import { openProjectsForStorage } from '@/lib/shell/projectHub';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import {
  commandPublishedForDocument,
  newestCommandForDocument,
  documentCommandHasUndoPreimage,
  hasPendingRasterCommit,
  liveRasterGestureSettled,
  useEditorStore,
} from '@/state/editorStore';
import type { DocumentMutationOptions } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { deferProjectPhotoKeepHistory } from '@/state/projectPhotoKeepHistory';
import type { ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import { useLibraryStore } from '@/state/libraryStore';
import { recordProjectDocumentCommit } from '@/ui/projects/projectDocumentLinkage';
import { followProjectPhotos } from '@/ui/projects/openPhotoFollowsProject';
import { rememberOpenPhotoKeep } from '@/ui/projects/openPhotoOwnWork';
import { projectEditorSession, projectUnsavedPhotoIds } from '@/ui/projects/projectEditorSession';
import { isUnreadableProjectRefusal, PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { refreshProjectPhotoCache, saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import { askSetStorageFit } from './askSetStorage';
import { undoAskSetHeldFix, readAskSetHeldRun, recordAskSetHeldFix } from './askSetHeldFix';
import {
  ASK_SET_UNDO_ALL_COPY as UNDO_ALL_COPY,
  askSetKeepAllSnapshot,
  entryMatchesProjectPhoto,
  isPermanentUndoRefusal,
  readAskSetKeepBatch,
  recordAskSetKeepBatch,
  removeAskSetKeepBatch,
  removeAskSetKeepBatchEntry,
  setStoredUndoAllProgress,
  type AskSetUndoOutcome,
  type StoredAskSetKeepBatch,
  type StoredAskSetKeepEntry,
  type UndoAllLeftAlone,
  type UndoAllRefusalReason,
} from './askSetKeepAllBatch';
import { beginAskSetKeepStep, wordsKept, type AskSetKeptPhoto } from './askSetKeepStep';
import { askProjectConversationKey, readAskProjectConversation, writeAskProjectConversation } from './host/askProjectConversations';
import { retainAskSetActionReply, type AskSetReplyHandler } from './askSetReplies';
import { canKeepSetTile, canKeepSetTileInBatch } from './askSetProgress';
import { ASK_SET_COPY } from './askSetCopy';
import { askSetInstructionsBlockKeep } from './askSetInstructions';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import { hasSetGeometry } from '@/lib/automation/agent/creativePartner/setPhotoGeometry';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { askSetProjectLookSettings } from './askSetToProjectLook';
import type { AskSetUndoReceipt, InternalTileData, AskSetTileView, PreservedKeptRecord } from './askSetTypes';
import type { AskSetRememberedScope } from './askSetTargets';
import { askSetGeometrySize, photoWriteRefusalNote, isPhotoWriteRefusalNote, hasRegionalTone, photoRecordKey } from './askSetTilePure';
import type { AskActiveScope } from './askSetProjectScope';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { GeneralImageTaskController } from '@/lib/automation/generalImage/types';
import type { SetFollowUpConversationState, SetFollowUpLog } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';

/** Reasons Keep gives in full on the photo; anything else thrown reads as a failed save. */
const KEEP_REFUSALS: ReadonlySet<string> = new Set([COPY.noteCropRefused, COPY.noteAlreadyShape, ASK_PROJECT_COPY.briefBlocked, ASK_PROJECT_COPY.whiteBlocked]);

interface AskSetKeepUndoNeeds {
  readonly transientLeaseDepthRef: MutableRefObject<number>;
  readonly tilesRef: MutableRefObject<readonly AskSetTileView[]>;
  readonly reviewRevisionRef: MutableRefObject<number>;
  readonly preparingRef: MutableRefObject<boolean>;
  readonly keptRecordsRef: MutableRefObject<Map<string, PreservedKeptRecord>>;
  readonly internalMapRef: MutableRefObject<Map<string, InternalTileData>>;
  readonly actionsRef: MutableRefObject<CanvasActions | null>;
  readonly retire: () => void;
  readonly resolveLiveTileSource: (entry: { readonly projectId: string | null; readonly projectRefId: string | null; readonly tabId: string | null; }, projectSnapshot?: LibraryProject | null | undefined) => Promise<{ readonly kind: 'document'; readonly stamp: string; readonly doc: Document; } | { readonly kind: 'snapshot'; readonly stamp: string; readonly project: LibraryProject; readonly ref: LibraryDocumentRef; readonly tileDocumentId: string; } | { readonly kind: 'handle'; readonly stamp: string; readonly project: LibraryProject; readonly ref: LibraryDocumentRef; readonly file: File; readonly byteHash: string | null; }>;
  readonly oldSetWritable: (reviewRevision: number) => boolean;
  readonly commitTiles: (nextOrUpdater: readonly AskSetTileView[] | ((prev: readonly AskSetTileView[]) => readonly AskSetTileView[])) => readonly AskSetTileView[];
  readonly boundSetStays: (reader: 'unshown' | 'action') => boolean;
  readonly boundProjectId: () => string | null;
  readonly engineControllersRef: MutableRefObject<Set<GeneralImageTaskController>>;
  readonly withEngineSourceGate: <T>(action: () => Promise<T>) => Promise<T>;
  readonly followUpStateRef: MutableRefObject<SetFollowUpConversationState>;
  readonly followUpLogRef: MutableRefObject<SetFollowUpLog>;
  readonly refuseWhileBusy: (engineKeep?: boolean) => boolean;
  readonly intent: AskSetCompiledIntent | null;
  readonly fidelity: SnapshotFidelity;
  readonly clearPendingEngineReply: () => void;
  readonly captureReply: () => AskSetReplyHandler | undefined;
  readonly setStorageNotice: Dispatch<SetStateAction<string | null>>;
  readonly setKeepingAll: Dispatch<SetStateAction<boolean>>;
  readonly setKeepProgress: Dispatch<SetStateAction<{ readonly done: number; readonly total: number; } | null>>;
  readonly setUndoingAll: Dispatch<SetStateAction<boolean>>;
  readonly setUndoingActionId: Dispatch<SetStateAction<string | null>>;
  readonly setUndoProgress: Dispatch<SetStateAction<{ readonly done: number; readonly total: number; } | null>>;
  readonly setKeepAllActionId: Dispatch<SetStateAction<string | null>>;
  readonly chosenScopeRef: MutableRefObject<AskSetRememberedScope | null>;
  readonly scopeRef: MutableRefObject<AskActiveScope>;
  readonly newSetPendingRef: MutableRefObject<object | null>;
  readonly keepAbortRef: MutableRefObject<AbortController | null>;
  readonly undoAbortRef: MutableRefObject<AbortController | null>;
  readonly keepingAll: boolean;
  readonly undoingAll: boolean;
  readonly pendingTileOpsRef: MutableRefObject<number>;
  readonly isSettled: () => boolean;
}

function storedKeepEntryOf(
  receipt: NonNullable<AskSetUndoReceipt['projectRestore']>,
  title: string,
): StoredAskSetKeepEntry {
  if (receipt.kind === 'version') {
    return {
      refId: receipt.refId,
      title,
      keptTileDocumentId: receipt.keptTileDocumentId,
      kind: 'version',
      archivedVersionId: receipt.archivedVersionId,
      ...(receipt.beforeImportedSnapshot ? { beforeImportedSnapshot: receipt.beforeImportedSnapshot } : {}),
    };
  }
  return {
    refId: receipt.refId,
    title,
    keptTileDocumentId: receipt.keptTileDocumentId,
    kind: receipt.kind,
    ...(receipt.kind === 'folder' ? { folder: receipt.folder } : {}),
    ...(receipt.keptFidelity ? { keptFidelity: receipt.keptFidelity } : {}),
    ...(receipt.keptStorageBytes !== undefined ? { keptStorageBytes: receipt.keptStorageBytes } : {}),
    keptRevision: receipt.keptRevision,
    beforeWidth: receipt.beforeWidth,
    beforeHeight: receipt.beforeHeight,
    beforeLayerCount: receipt.beforeLayerCount,
    ...(receipt.beforeRevisionAtAdd !== undefined ? { beforeRevisionAtAdd: receipt.beforeRevisionAtAdd } : {}),
    ...(receipt.beforeStorageBytes !== undefined ? { beforeStorageBytes: receipt.beforeStorageBytes } : {}),
    ...(receipt.beforeSourceByteHash !== undefined ? { beforeSourceByteHash: receipt.beforeSourceByteHash } : {}),
    ...(receipt.beforeFileSize !== undefined ? { beforeFileSize: receipt.beforeFileSize } : {}),
    ...(receipt.keepReadFailed ? { keepReadFailed: true as const } : {}),
  };
}

export type UndoSingleTileResult =
  | { readonly undone: true }
  | { readonly undone: false; readonly reason: UndoAllRefusalReason; readonly note?: string };

async function linkedFileToLibraryThumbnail(file: File): Promise<string | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(await uprightImageSource(file), { colorSpaceConversion: 'default', imageOrientation: 'from-image', premultiplyAlpha: 'none' });
    const maxEdge = Math.max(bitmap.width, bitmap.height);
    if (maxEdge <= 0) return null;
    const scale = Math.min(1, 256 / maxEdge);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    const imageData = context.getImageData(0, 0, width, height);
    const { pixelsToLibraryThumbnail } = await import('@/lib/library/thumbnailSizing');
    return pixelsToLibraryThumbnail({
      width,
      height,
      data: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength),
    });
  } catch {
    return null;
  } finally {
    bitmap?.close?.();
  }
}

function keptPhotoOf(internal: InternalTileData, title: string): readonly AskSetKeptPhoto[] {
  const restore = internal.undoReceipt?.projectRestore;
  return internal.projectRefId ? [{ refId: internal.projectRefId, title, entry: restore ? storedKeepEntryOf(restore, title) : null }] : [];
}

/** Whether this photo of the set can still take back one of these kept versions. */
export function holdsKeptTile(internal: InternalTileData | undefined, kept: ReadonlySet<string>): boolean {
  const tile = internal?.undoReceipt?.projectRestore?.keptTileDocumentId;
  return tile !== undefined && kept.has(tile);
}

function newestKeepAllActionId(
  tiles: readonly AskSetTileView[],
  internalMap: ReadonlyMap<string, InternalTileData>,
): string | null {
  let actionId: string | null = null;
  let newestSeq = -1;
  for (const tile of tiles) {
    if (tile.status !== 'kept' || !tile.canUndo) continue;
    const internal = internalMap.get(tile.id);
    if (internal?.keepAllActionId && (internal.keptSeq ?? -1) > newestSeq) {
      newestSeq = internal.keptSeq ?? -1;
      actionId = internal.keepAllActionId;
    }
  }
  return actionId;
}

let activeStoredUndoAbort: AbortController | null = null;

/** One line of the project's conversation, also while its set is not open. Said again with the same id, it takes the place of the words before. */
export function tellAskProject({ projectCreatedAt, projectId }: Pick<StoredAskSetKeepBatch, 'projectId' | 'projectCreatedAt'>, words: string, id = createId('ask-set')): void {
  const key = askProjectConversationKey(projectId, projectCreatedAt);
  writeAskProjectConversation(key, retainAskSetActionReply(readAskProjectConversation(key), id, words));
}
/** A new photo of a Keep goes out of the project again, unless somebody worked on it since. Undo of a Keep has no Redo, so nothing holds its pixels for one. */
async function takeOutAdded({ projectCreatedAt: createdAt, projectId }: StoredAskSetKeepBatch, { addedMark, refId }: StoredAskSetKeepEntry): Promise<ProjectChangeUndo> {
  const out = await useLibraryStore.getState().undoProjectChange({ projectId, createdAt, field: 'added', changes: [{ id: refId, before: null, after: addedMark ?? '' }] });
  out.step?.takenOut?.letGo();
  return out;
}
/** Reads the stored project for a batch: never trusts a stale store cache when IndexedDB exists. */
async function readStoredBatchProject(
  batch: Pick<StoredAskSetKeepBatch, 'projectId' | 'projectCreatedAt'>,
): Promise<{ readonly status: 'ok'; readonly project: LibraryProject } | { readonly status: 'gone' } | { readonly status: 'unavailable' }> {
  if (typeof indexedDB !== 'undefined') {
    let loaded: LibraryProject | null;
    try {
      loaded = await loadProjectStrict(batch.projectId);
    } catch {
      return { status: 'unavailable' };
    }
    if (loaded === null || loaded.createdAt !== batch.projectCreatedAt) return { status: 'gone' };
    if (loaded.deletedAt !== undefined) return { status: 'unavailable' };
    return { status: 'ok', project: loaded };
  }
  const cached = useLibraryStore.getState().projects.find(
    item => item.id === batch.projectId && item.createdAt === batch.projectCreatedAt && item.deletedAt === undefined,
  );
  return cached ? { status: 'ok', project: cached } : { status: 'unavailable' };
}
/**
 * Undoes a persisted Keep All batch after the live set (or project) was closed and reopened.
 * Uses the exact same project revert path (`planAskSetProjectRevert`) as live Undo; any photo edited since
 * is left untouched and named in the conversation reply.
 */
export async function undoStoredAskSetKeepBatch(batch: StoredAskSetKeepBatch): Promise<AskSetUndoOutcome | null> {
  if (activeStoredUndoAbort) return null;
  const live = askSetKeepAllSnapshot().live;
  if (live) {
    if (live.batches.some(item => item.actionId === batch.actionId) || live.undoingActionId === batch.actionId) {
      if (!live.busy) live.undoAll(batch.actionId);
      return null;
    }
    if (live.projectId === batch.projectId) {
      if (live.busy) return null;
      live.retire();
    }
  }
  const controller = new AbortController();
  activeStoredUndoAbort = controller;
  let endHubKeep: (() => void) | null = null;
  try {
    const stored = await readStoredBatchProject(batch);
    if (stored.status !== 'ok') {
      if (stored.status === 'gone') removeAskSetKeepBatch(batch.actionId);
      return null;
    }
    const { project } = stored;
    // Partition up front so progress matches the button's count and edited-since photos never decode archived thumbnails.
    const matchingEntries: StoredAskSetKeepEntry[] = [];
    const alreadyChanged: { readonly entry: StoredAskSetKeepEntry; readonly name: string }[] = [];
    for (const entry of batch.entries) {
      const ref = project.documents.find(item => item.id === entry.refId);
      const name = ref?.title ?? entry.title;
      if (entryMatchesProjectPhoto(entry, ref)) {
        matchingEntries.push(entry);
      } else {
        alreadyChanged.push({ entry, name });
      }
    }
    if (matchingEntries.length === 0) {
      for (const item of alreadyChanged) {
        removeAskSetKeepBatchEntry(batch.projectId, item.entry.refId, item.entry.keptTileDocumentId, 'changed');
      }
      if (alreadyChanged.length > 0) {
        const replyText = UNDO_ALL_COPY.replyUndoneSome(0, alreadyChanged.map(item => ({ name: item.name, reason: 'changed' as const })));
        tellAskProject(batch, replyText);
      }
      return { undone: 0, stopped: false, storageFull: false, leftAlone: alreadyChanged.map(({ name }) => ({ name, reason: 'changed' })) };
    }
    const stop = () => controller.abort();
    const total = matchingEntries.length;
    setStoredUndoAllProgress({ actionId: batch.actionId, done: 0, total, stop });
    endHubKeep = useEditorStore.getState().hubOpen ? beginHubKeep() : null;
    let undoneCount = 0;
    const undonePhotoIds = new Set<string>();
    let stoppedByStorage = false;
    let stoppedByProject = false;
    const leftAlone: UndoAllLeftAlone[] = [];

    const [revert, projectDocs, thumbSizing] = await Promise.all([
      import('./askSetProjectRevert'),
      loadProjectDocuments(),
      import('@/lib/library/thumbnailSizing'),
    ]);
    for (let i = 0; i < matchingEntries.length; i += 1) {
      if (controller.signal.aborted) break;
      const entry = matchingEntries[i]!;
      const freshState = await readStoredBatchProject(batch);
      if (freshState.status !== 'ok') {
        stoppedByProject = true;
        break;
      }
      const freshProject = freshState.project;
      const freshRef = freshProject.documents.find(item => item.id === entry.refId);
      const name = freshRef?.title ?? entry.title;
      const tabsState = useDocumentTabsStore.getState();
      const editorState = useEditorStore.getState();
      const unsaved = projectUnsavedPhotoIds(freshProject, tabsState.tabs, tabsState.activeTabId, editorState.document, editorState.dirty);

      if (!entryMatchesProjectPhoto(entry, freshRef)) {
        leftAlone.push({ name, reason: 'changed' });
        removeAskSetKeepBatchEntry(batch.projectId, entry.refId, entry.keptTileDocumentId, 'changed');
      } else if (unsaved.has(entry.refId)) {
        leftAlone.push({ name, reason: 'unsaved-open' });
      } else if (entry.kind === 'added') {
        const out = await takeOutAdded(batch, entry).catch(() => null);
        if (out?.restored) {
          undoneCount += 1;
          removeAskSetKeepBatchEntry(batch.projectId, entry.refId, entry.keptTileDocumentId, 'undone');
        } else if (out?.status === 'deleted') {
          stoppedByProject = true;
          break;
        } else {
          leftAlone.push({ name, reason: !out ? 'failed' : out.staysNewest ? 'busy' : 'changed' });
          if (out && !out.staysNewest) {
            removeAskSetKeepBatchEntry(batch.projectId, entry.refId, entry.keptTileDocumentId, 'changed');
          }
        }
      } else {
        let receipt: NonNullable<AskSetUndoReceipt['projectRestore']> | null = null;
        if (entry.kind === 'version' && entry.archivedVersionId) {
          const archived = freshRef!.versions?.find(version => version.id === entry.archivedVersionId);
          const beforeThumbnail = archived
            ? thumbSizing.pixelsToLibraryThumbnail(
                (await projectDocs.loadProjectDocumentFittedComposite(archived.tileDocumentId, 192).catch(() => null))?.pixels ?? null,
              )
            : null;
          if (controller.signal.aborted) break;
          receipt = {
            kind: 'version',
            projectId: batch.projectId,
            refId: entry.refId,
            keptTileDocumentId: entry.keptTileDocumentId,
            archivedVersionId: entry.archivedVersionId,
            beforeThumbnail: beforeThumbnail ?? undefined,
            beforeImportedSnapshot: entry.beforeImportedSnapshot,
          };
        } else if (
          (entry.kind === 'handle' && freshRef!.originalHandle)
          || (entry.kind === 'folder' && (entry.folder ?? freshRef!.originalFolder))
        ) {
          const linkedBase = {
            projectId: batch.projectId,
            refId: entry.refId,
            keptTileDocumentId: entry.keptTileDocumentId,
            keptFidelity: entry.keptFidelity,
            keptStorageBytes: entry.keptStorageBytes,
            keptRevision: entry.keptRevision ?? 1,
            beforeThumbnail: undefined,
            beforeWidth: entry.beforeWidth ?? freshRef!.width,
            beforeHeight: entry.beforeHeight ?? freshRef!.height,
            beforeLayerCount: entry.beforeLayerCount ?? freshRef!.layerCount,
            beforeRevisionAtAdd: entry.beforeRevisionAtAdd,
            beforeStorageBytes: entry.beforeStorageBytes,
            beforeSourceByteHash: entry.beforeSourceByteHash,
            beforeFileSize: entry.beforeFileSize,
            ...(entry.keepReadFailed ? { keepReadFailed: true as const } : {}),
          };
          receipt = entry.kind === 'handle'
            ? { kind: 'handle', handle: freshRef!.originalHandle!, ...linkedBase }
            : { kind: 'folder', folder: (entry.folder ?? freshRef!.originalFolder)!, ...linkedBase };
        }

        if (!receipt) {
          leftAlone.push({ name, reason: 'changed' });
          removeAskSetKeepBatchEntry(batch.projectId, entry.refId, entry.keptTileDocumentId, 'changed');
        } else {
          const verified = await revert.askSetRevertLinkVerifiedFile(receipt);
          if (controller.signal.aborted) break;
          if (!verified.ok) {
            leftAlone.push({ name, reason: 'changed' });
            removeAskSetKeepBatchEntry(batch.projectId, entry.refId, entry.keptTileDocumentId, 'changed');
          } else {
            let finalReceipt = receipt;
            if (verified.file && receipt.kind !== 'version') {
              const linkedThumb = await linkedFileToLibraryThumbnail(verified.file);
              if (controller.signal.aborted) break;
              if (linkedThumb) finalReceipt = { ...receipt, beforeThumbnail: linkedThumb };
            }
            if (controller.signal.aborted) break;
            const now = Date.now();
            const archivedHeadId = createId('library-doc-version');
            let refusal: string | null = null;
            try {
              const locked = await withProjectPhotoWrite(batch.projectId, entry.refId, () =>
                mutateProjectTileReferences(batch.projectId, fresh => {
                  if (controller.signal.aborted) {
                    refusal = 'aborted';
                    return null;
                  }
                  if (fresh.deletedAt !== undefined) {
                    refusal = 'project-deleted';
                    return null;
                  }
                  if (fresh.createdAt !== batch.projectCreatedAt) {
                    refusal = 'project-replaced';
                    return null;
                  }
                  const plan = revert.planAskSetProjectRevert(fresh, finalReceipt, archivedHeadId, now, MAX_DOCUMENT_VERSIONS);
                  refusal = plan.refusal;
                  return plan.project;
                }, 'version-eviction', now),
              );
              if (refusal === 'aborted') break;
              if (refusal === 'project-deleted') {
                stoppedByProject = true;
                break;
              }
              if (typeof locked === 'string') {
                leftAlone.push({ name, reason: 'busy' });
              } else if (refusal === null && locked.status === 'changed') {
                refreshProjectPhotoCache(locked.project);
                removeAskSetKeepBatchEntry(batch.projectId, entry.refId, entry.keptTileDocumentId, 'undone');
                undoneCount += 1;
                undonePhotoIds.add(entry.refId);
              } else if (refusal === 'version-slots-full') {
                leftAlone.push({ name, reason: 'slots-full' });
              } else if (refusal === 'head-moved' || refusal === 'ref-missing' || refusal === 'version-missing' || refusal === 'project-replaced') {
                leftAlone.push({ name, reason: 'changed' });
                removeAskSetKeepBatchEntry(batch.projectId, entry.refId, entry.keptTileDocumentId, 'changed');
              } else {
                leftAlone.push({ name, reason: 'failed' });
              }
            } catch (error) {
              if (error instanceof StorageFullError || storageFullErrorFor(error, STORAGE_FULL_OPERATION.undo)) {
                stoppedByStorage = true;
                break;
              }
              leftAlone.push({ name, reason: 'failed' });
            }
          }
        }
      }

      if (controller.signal.aborted) break;
      setStoredUndoAllProgress({ actionId: batch.actionId, done: i + 1, total, stop });
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }

    if (!controller.signal.aborted && !stoppedByStorage && !stoppedByProject) {
      for (const item of alreadyChanged) {
        leftAlone.push({ name: item.name, reason: 'changed' });
        removeAskSetKeepBatchEntry(batch.projectId, item.entry.refId, item.entry.keptTileDocumentId, 'changed');
      }
    }
    if (undonePhotoIds.size > 0) await followProjectPhotos(batch.projectId, undonePhotoIds);
    if (stoppedByProject && undoneCount === 0 && leftAlone.length === 0) return null;
    let replyText: string;
    if (controller.signal.aborted || stoppedByProject) {
      replyText = UNDO_ALL_COPY.replyUndoAllStopped(undoneCount, total, leftAlone);
    } else if (stoppedByStorage) {
      const latest = readAskSetKeepBatch(batch.actionId);
      const remaining = latest ? latest.entries.filter(item => !alreadyChanged.some(changed => changed.entry.refId === item.refId)).length : Math.max(0, total - undoneCount);
      replyText = UNDO_ALL_COPY.replyUndoAllStorageFull(undoneCount, remaining, leftAlone);
    } else {
      replyText = leftAlone.length > 0
        ? UNDO_ALL_COPY.replyUndoneSome(undoneCount, leftAlone)
        : UNDO_ALL_COPY.replyUndoneAll(undoneCount);
    }
    tellAskProject(batch, replyText);
    return { undone: undoneCount, stopped: controller.signal.aborted || stoppedByProject, storageFull: stoppedByStorage, leftAlone };
  } finally {
    endHubKeep?.();
    if (activeStoredUndoAbort === controller) activeStoredUndoAbort = null;
    setStoredUndoAllProgress(null);
  }
}

export function useAskSetKeepUndo(needs: AskSetKeepUndoNeeds) {
  const { transientLeaseDepthRef, tilesRef, reviewRevisionRef, preparingRef, keptRecordsRef, internalMapRef, actionsRef, retire, resolveLiveTileSource, oldSetWritable, commitTiles, boundSetStays, boundProjectId, engineControllersRef, withEngineSourceGate, followUpStateRef, followUpLogRef, refuseWhileBusy, intent, fidelity, clearPendingEngineReply, captureReply, setStorageNotice, setKeepingAll, setKeepProgress, setUndoingAll, setUndoingActionId, setUndoProgress, setKeepAllActionId, chosenScopeRef, scopeRef, newSetPendingRef, keepAbortRef, undoAbortRef, keepingAll, undoingAll, pendingTileOpsRef, isSettled } = needs;
  const keepSingleTileInternal = useCallback(
    async (
      tileId: string,
      setIntent: AskSetCompiledIntent,
      currentFidelity: SnapshotFidelity,
      allowSmallerVersion = false,
      expected?: {
        readonly reviewRevision: number;
        readonly internal: InternalTileData;
        readonly tileRevision: number;
      },
      onRefused?: (note: string) => void,
    ): Promise<boolean> => {
      const actions = actionsRef.current;
      const targetReviewRevision = expected?.reviewRevision ?? reviewRevisionRef.current;
      const liveInternal = internalMapRef.current.get(tileId);
      const internal = expected?.internal ?? liveInternal;
      const activeIntent = intentForPhoto(setIntent, internal?.projectRefId);
      const tileView = tilesRef.current.find(t => t.id === tileId);
      // Refused while preparing or when the review or tile draft moved since this Keep was requested.
      if (
        preparingRef.current
        || reviewRevisionRef.current !== targetReviewRevision
        || !actions?.applyAskSetFullSize
        || !internal
        || liveInternal !== internal
        || (expected !== undefined && internal.revision !== expected.tileRevision)
        || !tileView
        || !canKeepSetTile(tileView)
        // An engine result with no way left to publish it must never fall through to the device draft's Keep.
        || Boolean(tileView.engineDraft) && !internal.engineController && !internal.engineKept
        || internal.engineController && (internal.engineController.getSnapshot().selectedCandidateId !== internal.enginePresentedCandidateId
          || internal.engineController.getSnapshot().candidates.find(candidate => candidate.id === internal.enginePresentedCandidateId)?.pixels.rgbaBase64 !== internal.enginePresentedPixels)
      ) {
        return false;
      }
      if (internal.projectId && internal.projectRefId) {
        const bound = boundProjectId();
        if (!bound || internal.projectId !== bound || !boundSetStays('action')) {
          retire();
          return false;
        }
      }
      if (internal.toneAdjustment?.regional && !activeIntent.backgroundFill && !internal.operations.length
        && !hasRegionalTone(internal.toneAdjustment)) return false;

      commitTiles(current =>
        current.map(item => (item.id === tileId ? { ...item, busyAction: 'keeping', keepNote: undefined } : item)),
      );
      const keptRevision = ++internal.revision;

      /** The Keep still belongs to the set on screen: its outcome (kept, or its error) is shown on the photo. */
      const isStillCurrent = () =>
        reviewRevisionRef.current === targetReviewRevision && internalMapRef.current.get(tileId) === internal;
      /** The Keep may write: it is current and no new set is pending. */
      const mayWrite = () => isStillCurrent() && oldSetWritable(targetReviewRevision);

      const originTabId = useDocumentTabsStore.getState().activeTabId;
      const wasHubOpen = useEditorStore.getState().hubOpen;
      const releaseHubLease = wasHubOpen ? acquireHubAskTransientLease() : null;
      const endHubKeep = wasHubOpen ? beginHubKeep() : null;
      // From a project page the photo opens behind it: showing the editor for the save took the page, and focus, away.
      const stayOnHub = wasHubOpen ? { preserveHubOnOpen: true } as const : {};
      transientLeaseDepthRef.current += 1;
      const subjectNote = tileView.productChosen ? COPY.chosenProductBadge : null;
      const deliveredLabel = activeIntent.backgroundFill && activeIntent.toneMatch !== 'none'
        ? COPY.noteBackgroundReplaced(activeIntent.backgroundFill.label) : activeIntent.summaryLabel;
      const applyRequest = {
        label: COPY.noteWithSubject(deliveredLabel, subjectNote),
        operations: internal.operations,
        geometrySize: askSetGeometrySize(internal),
        backgroundFill: activeIntent.backgroundFill,
        toneAdjustment: internal.toneAdjustment?.regional || (activeIntent.backgroundFill && internal.cutout) ? internal.toneAdjustment : null,
        cutout: internal.cutout,
      };
      const engineResult = Boolean(internal.engineController || internal.engineKept);
      let engineUndoCommand: Command | null = null;
      /** The engine published onto the target tab, but its History step could not be confirmed afterwards. */
      let engineKeptUnconfirmed = false as boolean;
      let snapshotEstimate: number | undefined;
      const applyDraft = async (expectedDocument = useEditorStore.getState().document,
        expectedDocumentId = expectedDocument?.id ?? null, mutation?: DocumentMutationOptions,
        persist?: (document: Document, signal?: AbortSignal) => Promise<void>) => {
        engineKeptUnconfirmed = false;
        if (!mayWrite() || internal.revision !== keptRevision) throw new Error(ASK_SET_COPY.changed);
        if (!engineResult) {
          const applied = await actions.applyAskSetFullSize!({
            ...applyRequest,
            expectedDocument: expectedDocument ?? undefined,
            ...(mutation ? { mutation } : {}),
          });
          // A crop that leaves the photo whole pushed no History command: recording the Keep would give its Undo whatever step was on top before.
          if (applied && applied === expectedDocument && hasSetGeometry(applyRequest.operations)) throw new Error(COPY.noteAlreadyShape);
          return applied;
        }
        const engine = internal.engineController, engineKept = internal.engineKept;
        const task = engine?.getSnapshot();
        const selected = task?.candidates.find(candidate => candidate.id === task.selectedCandidateId);
        const target = useEditorStore.getState().document;
        if (engine && (!selected || selected.id !== internal.enginePresentedCandidateId
          || selected.pixels.rgbaBase64 !== internal.enginePresentedPixels)
          || !target || target !== expectedDocument || target.id !== expectedDocumentId
          || internal.engineDocumentId && target.id !== internal.engineDocumentId) return null;
        const previousHistory = useEditorStore.getState().history.undoStack;
        internal.engineExpectedTarget = { documentId: target.id, revision: target.revision };
        const write: InternalTileData['engineKeepWrite'] = persist ? { mutation, persist } : undefined;
        internal.engineKeepWrite = write;
        // The one source of truth about the published step: the History command the publication pushed onto the
        // target (the first new History top while the target sits at its next revision). Revision and Redo tell nothing
        // once the person undoes, redoes or edits in the Keep window.
        let publishedCommand = null as Command | null;
        const stopWatching = useEditorStore.subscribe(next => {
          if (publishedCommand || next.document?.id !== target.id || next.document.revision !== target.revision + 1) return;
          const top = next.history.undoStack.at(-1);
          if (top && !previousHistory.includes(top)) publishedCommand = top;
        });
        try {
          const publication = engine ? await engine.keep('human')
            : await engineKept!.republish.publish(new AbortController().signal);
          stopWatching();
          if (write?.failure) throw write.failure.error;
          const state = useEditorStore.getState();
          if (publication.status !== 'published' || publication.binding.documentId !== target.id || state.document?.id !== target.id) return null;
          // "Kept in the tab" needs the published command itself still in this tab's History; every other case keeps
          // main's "could not be saved" (an undone Keep, later edits on top of an undone Keep, a restored session).
          const onTab = publishedCommand !== null && state.history.undoStack.includes(publishedCommand);
          const command = commandPublishedForDocument(state.document);
          if (state.document.revision !== publication.binding.revision + 1
            || !command || command !== publishedCommand || command !== state.history.undoStack.at(-1) || previousHistory.includes(command)) {
            engineKeptUnconfirmed = onTab;
            return null;
          }
          engineUndoCommand = command;
          return state.document;
        } finally { stopWatching(); internal.engineExpectedTarget = undefined; internal.engineKeepWrite = undefined; }
      };

      const reviewedSource = async () => {
        const source = await resolveLiveTileSource(internal);
        if (!mayWrite() || !internal.sourceStamp || source.stamp !== internal.sourceStamp) {
          throw new Error(ASK_SET_COPY.changed);
        }
        return source;
      };
      try {
        if (!internal.projectId || !internal.projectRefId) {
          // Open-tab Keep: one History command on that tab.
          if (!internal.tabId) throw new Error('Tab unavailable.');
          await actions.switchDocumentTab(internal.tabId);
          const source = await reviewedSource();
          if (source.kind !== 'document') throw new Error(ASK_SET_COPY.changed);
          const published = await applyDraft(source.doc);
          if (!published && engineKeptUnconfirmed) {
            // The edit is on this tab, but its History step cannot be confirmed: never offer an Undo that could
            // revert another step, and never leave the draft keepable, which would apply it a second time.
            internal.undoReceipt = null;
            if (isStillCurrent()) {
              const nextTiles = commitTiles(current =>
                current.map(item =>
                  item.id === tileId
                    ? {
                        ...item,
                        status: 'kept',
                        checked: false,
                        busyAction: null,
                        canUndo: false,
                        note: COPY.noteWithSubject(COPY.noteKeptTabUnconfirmed, subjectNote),
                        keepNote: undefined,
                      }
                    : item,
                ),
              );
              const keptView = nextTiles.find(item => item.id === tileId);
              if (keptView) keptRecordsRef.current.set(photoRecordKey(internal), { internal, view: keptView });
            }
            return true;
          }
          if (!published) throw new Error(COPY.noteSaveFailed);
          internal.undoReceipt = {
            tabUndo: { tabId: internal.tabId, command: engineResult ? engineUndoCommand : useEditorStore.getState().history.undoStack.at(-1) ?? null },
          };
          if (isStillCurrent()) {
            const nextTiles = commitTiles(current =>
              current.map(item =>
                item.id === tileId
                  ? {
                      ...item,
                      status: 'kept',
                      checked: false,
                      busyAction: null,
                      canUndo: true,
                      note: COPY.noteWithSubject(COPY.noteKeptTab, subjectNote),
                      keepNote: undefined,
                    }
                  : item,
              ),
            );
            const keptView = nextTiles.find(item => item.id === tileId);
            if (keptView) keptRecordsRef.current.set(photoRecordKey(internal), { internal, view: keptView });
          }
          return true;
        }

        if (
          boundProjectId() === null
          || internal.projectId !== boundProjectId()
          || !boundSetStays('action')
        ) {
          retire();
          return false;
        }

        const project = useLibraryStore.getState().projects.find(p => p.id === internal.projectId);
        const beforeRef: LibraryDocumentRef | undefined = project?.documents.find(d => d.id === internal.projectRefId);
        if (!project || !beforeRef || beforeRef.source.kind === 'placeholder') {
          throw new Error(COPY.noteSaveFailed);
        }
        const instructed = engineResult ? null : askSetInstructionsBlockKeep(project.brief, { operations: applyRequest.operations,
          backgroundFill: applyRequest.backgroundFill, toned: activeIntent.toneMatch !== 'none' || Boolean(applyRequest.toneAdjustment) });
        if (instructed) throw new Error(instructed);
        snapshotEstimate = beforeRef.width * beforeRef.height * 4;

        const tabsState = useDocumentTabsStore.getState();
        const existingOpen = projectEditorSession(
          project.id,
          beforeRef.id,
          tabsState.tabs,
          tabsState.activeTabId,
          useEditorStore.getState().document,
        );

        // Undo writes this thumbnail back after the save below has replaced its stored record, so keep its bytes.
        const beforeThumbnail = await libraryThumbnailDataUrl(beforeRef.thumbnail);
        const boundSource = await reviewedSource();
        // Undo relinks only the bytes Keep read: a linked file edited after ingest is checked against what was kept
        // from, not the ingest digest. An open-tab Keep did not read the file, so it falls back to the ref's digest.
        // Read before the Library write, so nothing that can throw runs between the write and the undo receipt; a
        // failed read falls back to the ingest digest, and Undo refuses when there is none.
        let keptFromFile: { beforeSourceByteHash: string | undefined; beforeFileSize: number | undefined; keepReadFailed?: true } = {
          beforeSourceByteHash: beforeRef.sourceByteHash, beforeFileSize: undefined,
        };
        if (boundSource.kind === 'handle') {
          let byteHash: string | undefined = boundSource.byteHash ?? undefined;
          let readFailed = false;
          if (!byteHash) {
            try {
              byteHash = await (await import('@/lib/automation/core/digest')).sha256Bytes(new Uint8Array(await boundSource.file.arrayBuffer()));
            } catch {
              byteHash = beforeRef.sourceByteHash;
              readFailed = true;
            }
          }
          keptFromFile = { beforeSourceByteHash: byteHash, beforeFileSize: boundSource.file.size, ...(readFailed ? { keepReadFailed: true } : {}) };
        }
        // Loaded before the Library write: a failed chunk load after it would drop the undo receipt of a committed Keep.
        const revert = beforeRef.source.kind === 'snapshot' ? await import('./askSetProjectRevert') : null;
        // Read before the Library write too: the run's recorded head is the photo's head now, not after the Keep.
        const heldRun = await readAskSetHeldRun(project, beforeRef.id);
        let savedRef: LibraryDocumentRef;
        let tabUndoReceipt: AskSetUndoReceipt['tabUndo'] | undefined;
        /** Set once the Library write committed: a later check or cleanup that throws must still record the Keep. */
        let committedRef = undefined as LibraryDocumentRef | undefined;
        const persistProjectDraft = async (beforePhoto: Document | null, expectedDocumentId: string | null, open: boolean) => {
          // Keep lands after awaits: a stroke in progress on the open photo finishes before the check and commit below.
          if (open) await liveRasterGestureSettled();
          const editor = useEditorStore.getState();
          if (editor.document !== beforePhoto || open && (!beforePhoto || hasPendingRasterCommit())) throw new Error(ASK_SET_COPY.changed);
          const token = open && beforePhoto ? editor.acquireDocumentIsolation(beforePhoto.id) : undefined;
          const tentative = token ? deferProjectPhotoKeepHistory(token) : undefined;
          let expectedPhoto = beforePhoto;
          let saved: LibraryDocumentRef | undefined;
          const persist = async (published: Document, signal?: AbortSignal) => {
            expectedPhoto = published;
            const command = commandPublishedForDocument(published);
            try {
              const current = () => !signal?.aborted && mayWrite() && internal.revision === keptRevision;
              if (!current()) throw new Error(ASK_SET_COPY.changed);
              // Same rule as a Method Keep: never install a head under an editor open in another tab.
              const locked = await withProjectPhotoWrite(project.id, beforeRef.id,
                () => saveProjectEdit(project.id, beforeRef, published, actions, currentFidelity, { assertMaySave: current }));
              if (typeof locked === 'string') throw new Error(photoWriteRefusalNote(locked, COPY.noteSaveFailed));
              saved = locked;
              committedRef = locked;
            } catch (error) {
              if (tentative && published !== beforePhoto) {
                expectedPhoto = beforePhoto;
                if (command && useEditorStore.getState().document === published) tentative.rollback(command);
              }
              throw storageFullErrorFor(error, STORAGE_FULL_OPERATION.keep, published.width * published.height * 4) ?? error;
            }
          };
          try {
            const published = await applyDraft(beforePhoto, expectedDocumentId, tentative?.options, persist);
            if (!published) throw new Error(COPY.noteSaveFailed);
            if (!engineResult) await persist(published);
            if (!saved) throw new Error(COPY.noteSaveFailed);
            return saved;
          } finally {
            if (token) {
              editor.releaseDocumentIsolation(token, () => useEditorStore.getState().document === expectedPhoto
                && (expectedPhoto !== beforePhoto || useEditorStore.getState().history === editor.history), tentative?.finish);
            }
          }
        };

        try {
          if (existingOpen) {
            await liveRasterGestureSettled();
            await actions.switchDocumentTab(existingOpen.tabId);
            const source = await reviewedSource();
            const beforePhoto = source.kind === 'document' ? source.doc : existingOpen.document;
            savedRef = await persistProjectDraft(beforePhoto, existingOpen.document.id, true);
            tabUndoReceipt = { tabId: existingOpen.tabId, command: engineResult ? engineUndoCommand : useEditorStore.getState().history.undoStack.at(-1) ?? null };
          } else if (beforeRef.source.kind === 'snapshot' && tileView.smallerVersionAvailable && allowSmallerVersion) {
            const { projectDocumentToFile } = await loadProjectDocuments();
            const file = await projectDocumentToFile(beforeRef);
            if (!file) throw new Error(COPY.noteSaveFailed);
            savedRef = await actions.withTransientImageDocument(file, async lease => {
              if (engineResult) lease?.assertActive();
              return persistProjectDraft(useEditorStore.getState().document, lease?.documentId ?? null, false);
            }, { allowTextureLimitResize: true, ...stayOnHub });
          } else if (beforeRef.source.kind === 'snapshot') {
            const snapshotSource = beforeRef.source;
            savedRef = await actions.withTransientLibrarySnapshotDocument(
              { tileDocumentId: snapshotSource.tileDocumentId, title: beforeRef.title },
              async lease => {
                if (engineResult) lease?.assertActive();
                return persistProjectDraft(useEditorStore.getState().document, lease?.documentId ?? null, false);
              },
              stayOnHub,
            );
          } else {
            if (boundSource.kind !== 'handle') throw new Error(ASK_SET_COPY.changed);
            const file = boundSource.file;
            savedRef = await actions.withTransientImageDocument(
              file,
              async lease => {
                if (engineResult) lease?.assertActive();
                return persistProjectDraft(useEditorStore.getState().document, lease?.documentId ?? null, false);
              },
              { allowTextureLimitResize: Boolean(tileView.smallerVersionAvailable && allowSmallerVersion), ...stayOnHub },
            );
          }
        } catch (error) {
          // The Library holds the kept head: record it as kept with its Undo. An open tab's Keep command could not be
          // confirmed, so its tab Undo refuses rather than leave the editor and the Library apart.
          if (!committedRef) throw error;
          savedRef = committedRef;
          if (existingOpen) tabUndoReceipt = { tabId: existingOpen.tabId, command: null };
        }

        let projectRestore: AskSetUndoReceipt['projectRestore'];
        if (beforeRef.source.kind === 'snapshot' && savedRef.source.kind === 'snapshot') {
          // Versions are kept oldest first: find the one holding the previous head, never assume an index.
          const archived = revert?.findArchivedHeadVersion(beforeRef, savedRef);
          if (archived) {
            projectRestore = {
              kind: 'version',
              projectId: project.id,
              refId: beforeRef.id,
              keptTileDocumentId: savedRef.source.tileDocumentId,
              archivedVersionId: archived.id,
              beforeThumbnail,
              beforeImportedSnapshot: beforeRef.importedSnapshot,
            };
          }
        } else if (beforeRef.source.kind === 'handle' && savedRef.source.kind === 'snapshot') {
          projectRestore = {
            kind: 'handle',
            projectId: project.id,
            refId: beforeRef.id,
            handle: beforeRef.source.handle,
            keptTileDocumentId: savedRef.source.tileDocumentId,
            keptFidelity: savedRef.source.fidelity,
            keptStorageBytes: savedRef.storageBytes,
            keptRevision: savedRef.revisionAtAdd ?? 1,
            beforeThumbnail,
            beforeWidth: beforeRef.width,
            beforeHeight: beforeRef.height,
            beforeLayerCount: beforeRef.layerCount,
            beforeRevisionAtAdd: beforeRef.revisionAtAdd,
            beforeStorageBytes: beforeRef.storageBytes,
            ...keptFromFile,
          };
        } else if (beforeRef.source.kind === 'folder' && savedRef.source.kind === 'snapshot') {
          projectRestore = {
            kind: 'folder',
            projectId: project.id,
            refId: beforeRef.id,
            folder: { grantId: beforeRef.source.grantId, path: beforeRef.source.path },
            keptTileDocumentId: savedRef.source.tileDocumentId,
            keptFidelity: savedRef.source.fidelity,
            keptStorageBytes: savedRef.storageBytes,
            keptRevision: savedRef.revisionAtAdd ?? 1,
            beforeThumbnail,
            beforeWidth: beforeRef.width,
            beforeHeight: beforeRef.height,
            beforeLayerCount: beforeRef.layerCount,
            beforeRevisionAtAdd: beforeRef.revisionAtAdd,
            beforeStorageBytes: beforeRef.storageBytes,
            ...keptFromFile,
          };
        }

        if (tabUndoReceipt) rememberOpenPhotoKeep(tabUndoReceipt.command, savedRef);
        internal.undoReceipt = {
          ...(tabUndoReceipt ? { tabUndo: tabUndoReceipt } : {}),
          ...(projectRestore ? { projectRestore } : {}),
        };
        // The head this Keep installed, never the store's: a write of the photo since must not be marked fixed.
        internal.heldFix = heldRun ? recordAskSetHeldFix(project, heldRun, savedRef) ?? undefined : undefined;

        if (isStillCurrent()) {
          internal.originalProjectPhoto = { photo: beforeRef, ...(boundSource.kind === 'handle' ? { file: boundSource.file } : {}) };
          const mask = applyRequest.cutout;
          const lookSettings = mask?.matteConfidence === 'high' && !mask.hasFace && mask.sourceBorderContact <= METHOD_CLIPPED_CONTACT
            && !tileView.productChosen && !tileView.smallerVersionAvailable && !engineResult
            && !applyRequest.operations.length && !internal.steerWords.length && !hasRegionalTone(applyRequest.toneAdjustment)
            ? askSetProjectLookSettings(activeIntent, savedRef) : null;
          internal.keptProjectLook = lookSettings ?? undefined;
          const nextTiles = commitTiles(current =>
            current.map(item =>
              item.id === tileId
                ? {
                    ...item,
                    status: 'kept',
                    checked: false,
                    busyAction: null,
                    canUndo: Boolean(projectRestore || tabUndoReceipt),
                    note: COPY.noteWithSubject(COPY.noteKeptProject, subjectNote),
                    keepNote: undefined,
                  }
                : item,
            ),
          );
          const keptView = nextTiles.find(item => item.id === tileId);
          if (keptView) keptRecordsRef.current.set(photoRecordKey(internal), { internal, view: keptView });
        }
        return true;
      } catch (error) {
        const quota = error instanceof StorageFullError ? error : storageFullErrorFor(error, STORAGE_FULL_OPERATION.keep, snapshotEstimate);
        const sizeLimited = error instanceof TextureLimitError || error instanceof Error && (/texture limit/i.test(error.message) || /device supports up to [\d,]+ px per side/i.test(error.message));
        const message = quota?.message ?? (error instanceof Error && error.message === PROJECT_LINKED_COPY.full
          ? COPY.noteCapacityFull
          : error instanceof Error && (error.message === ASK_SET_COPY.changed || KEEP_REFUSALS.has(error.message) || error instanceof LayersLeftOutError || isUnreadableProjectRefusal(error) || isPhotoWriteRefusalNote(error.message)) ? error.message
            : sizeLimited ? COPY.smallerVersionMeaning(COPY.deviceSizeLimit) : COPY.noteSaveFailed);
        if (isStillCurrent()) {
          if (quota) actions.showToast?.(quota.message, 'error', {
            label: OPEN_PROJECTS_FOR_STORAGE, run: openProjectsForStorage,
          });
          // A Keep again whose result could not be confirmed is never offered a third time: it may already be on the photo.
          const spent = internal.engineKept !== undefined && !internal.engineKept.republish.available();
          const smallerVersionAvailable = sizeLimited && internal.projectId !== null;
          const note = spent && !quota ? COPY.noteKeepUnconfirmed : message;
          onRefused?.(note);
          if (spent) internal.errorNote = note;
          commitTiles(current =>
            current.map(item =>
              item.id === tileId
                ? {
                    ...item,
                    busyAction: null,
                    note,
                    keepNote: note,
                    ...(spent ? { status: 'error' as const, checked: false } : {}),
                    smallerVersionAvailable,
                    ...(smallerVersionAvailable ? { checked: false } : {}),
                  }
                : item,
            ),
          );
          if (internal.revision !== keptRevision) internal.refreshEngineTile?.();
        }
        return false;
      } finally {
        if (!wasHubOpen && useEditorStore.getState().hubOpen) {
          useEditorStore.getState().leaveHubForAsk();
        } else if (wasHubOpen && !useEditorStore.getState().hubOpen) {
          useEditorStore.getState().setHubOpen(true);
        }
        if (
          originTabId
          && useDocumentTabsStore.getState().activeTabId !== originTabId
          && useDocumentTabsStore.getState().tabs.some(t => t.id === originTabId)
        ) {
          try {
            await actions.switchDocumentTab(originTabId);
          } catch {
            // Original tab remains accessible in the tab bar.
          }
        }
        releaseHubLease?.();
        endHubKeep?.();
        transientLeaseDepthRef.current = Math.max(0, transientLeaseDepthRef.current - 1);
      }
    },
    [boundProjectId, boundSetStays, commitTiles, oldSetWritable, resolveLiveTileSource, retire, actionsRef, internalMapRef, keptRecordsRef, preparingRef, reviewRevisionRef, tilesRef, transientLeaseDepthRef],
  );

  const undoSingleTileInternal = useCallback(async (tileId: string, reviewRevision = reviewRevisionRef.current): Promise<UndoSingleTileResult> => withEngineSourceGate(async (): Promise<UndoSingleTileResult> => {
    if (!oldSetWritable(reviewRevision)) return { undone: false, reason: 'busy' };
    const actions = actionsRef.current;
    const internal = internalMapRef.current.get(tileId);
    const receipt = internal?.undoReceipt;
    if (!internal || !receipt) return { undone: false, reason: 'changed' };
    if (receipt.tabUndo && openTextEditRefusesUndo()) return { undone: false, reason: 'text-edit' };
    if (!receipt.tabUndo && !receipt.projectRestore) {
      // Nothing recorded to revert: saying "undone" would turn the kept photo back into a draft that a
      // second Keep would apply on top of the first.
      internal.keepAllActionId = undefined;
      commitTiles(current => current.map(item => (item.id === tileId ? { ...item, note: COPY.noteUndoUnavailable } : item)));
      return { undone: false, reason: 'changed', note: COPY.noteUndoUnavailable };
    }

    commitTiles(current =>
      current.map(item => (item.id === tileId ? { ...item, busyAction: 'undoing' } : item)),
    );

    const originTabId = useDocumentTabsStore.getState().activeTabId;
    let linkChangedNote = null as string | null;
    let failureReason: UndoAllRefusalReason | null = null;
    const fail: (reason: UndoAllRefusalReason, message: string) => never = (reason, message) => {
      failureReason = reason;
      throw new Error(message);
    };
    try {
      let restoredDocument: ReturnType<typeof useEditorStore.getState>['document'] = null;
      let liveUndo: Readonly<{ apply: () => void; release: (commit: boolean) => void }> | undefined;
      const revert = receipt.projectRestore ? await import('./askSetProjectRevert') : null;
      if (receipt.tabUndo) {
        // Undo only the Keep's own command; a later edit on that photo makes this Undo refuse.
        const tabUndo = receipt.tabUndo;
        if (!actions || !useDocumentTabsStore.getState().tabs.some(t => t.id === tabUndo.tabId)) fail('changed', COPY.noteUndoRefused);
        // As with Keep: a stroke in progress finishes before the tab leaves it and before the Undo below.
        await liveRasterGestureSettled();
        await actions.switchDocumentTab(tabUndo.tabId);
        await liveRasterGestureSettled();
        if (!oldSetWritable(reviewRevision)) fail('busy', COPY.noteUndoRefused);
        const command = tabUndo.command;
        const state = useEditorStore.getState();
        if (hasPendingRasterCommit() || state.opacityDraft || state.effectDraft) fail('busy', COPY.noteUndoRefused);
        if (!command || !state.document || state.history.undoStack.at(-1) !== command
          || newestCommandForDocument(state.document) !== command) fail('changed', COPY.noteUndoRefused);
        if (receipt.projectRestore) {
          // Load the exact replay before the project transaction, whose callback must run synchronously.
          if (command.spill?.needsHydration() && !await command.spill.hydrate()) fail('failed', COPY.noteUndoFailed);
          const current = useEditorStore.getState();
          if (hasPendingRasterCommit() || current.opacityDraft || current.effectDraft) fail('busy', COPY.noteUndoRefused);
          if (current.document !== state.document || current.history !== state.history
            || current.documentReplacementEpoch !== state.documentReplacementEpoch) fail('changed', COPY.noteUndoRefused);
          const token = state.acquireDocumentIsolation(state.document.id);
          const transaction = deferProjectPhotoKeepHistory(token);
          liveUndo = {
            apply() {
              const cached = useEditorStore.getState();
              if (cached.document !== state.document || cached.history !== state.history) fail('changed', COPY.noteUndoRefused);
              cached.undo({ token, command });
              const undone = useEditorStore.getState();
              if (!undone.document || undone.history.redoStack.at(-1) !== command || !documentCommandHasUndoPreimage(command, undone.document)) fail('changed', COPY.noteUndoRefused);
              restoredDocument = undone.document;
            },
            release(commit) {
              try {
                if (!commit && useEditorStore.getState().history.redoStack.at(-1) === command) transaction.rollbackUndo(command);
              } finally {
                state.releaseDocumentIsolation(token, () => commit
                  ? restoredDocument !== null && useEditorStore.getState().document === restoredDocument
                  : useEditorStore.getState().document === state.document && useEditorStore.getState().history === state.history);
              }
            },
          };
        } else {
          const replay = state.undoExpectedCommand(command, { refusePendingEdits: true });
          const settled = replay.code === 'hydrating' ? await replay.settled : replay;
          if (settled.code !== 'undone') fail('changed', COPY.noteUndoRefused);
        }
      }

      if (receipt.projectRestore && revert) {
        const pr = receipt.projectRestore;
        const now = Date.now();
        const archivedHeadId = createId('library-doc-version');
        let refusal: string | null = null;
        let bytes: number | undefined;
        let committed = false;
        let result: Awaited<ReturnType<typeof mutateProjectTileReferences>>;
        try {
          // A linked photo goes back to its file only while that file still holds the bytes it was kept from.
          if (!await revert.askSetRevertLinkHoldsOriginal(pr)) fail('changed', linkChangedNote = revert.ASK_SET_REVERT_LINK_CHANGED_NOTE);
          // Undo moves the head too, so it is refused under an editor open in another tab like Keep.
          const locked = await withProjectPhotoWrite(pr.projectId, pr.refId, () => mutateProjectTileReferences(pr.projectId, fresh => {
            // The write point: a new set pending or committed since the Undo began refuses it, the stored photo untouched.
            if (!oldSetWritable(reviewRevision)) {
              refusal = 'superseded';
              return null;
            }
            if (fresh.deletedAt !== undefined) {
              refusal = 'project-deleted';
              return null;
            }
            const plan = revert.planAskSetProjectRevert(fresh, pr, archivedHeadId, now, MAX_DOCUMENT_VERSIONS);
            refusal = plan.refusal;
            if (plan.project) {
              bytes = projectMetadataBytes(plan.project);
              liveUndo?.apply();
            }
            return plan.project;
          }, 'version-eviction', now, undefined, undefined, saved => { committed = saved; }));
          if (typeof locked === 'string') fail('busy', photoWriteRefusalNote(locked, COPY.noteUndoRefused));
          result = locked;
        } catch (error) {
          throw storageFullErrorFor(error, STORAGE_FULL_OPERATION.undo, bytes) ?? error;
        } finally { liveUndo?.release(committed); }
        if (refusal === 'version-slots-full') fail('slots-full', COPY.noteUndoNoSlot);
        if (refusal === 'superseded') fail('busy', COPY.noteUndoRefused);
        if (refusal === 'project-deleted') fail('failed', COPY.noteUndoFailed);
        if (refusal !== null || result.status !== 'changed') fail('changed', COPY.noteUndoRefused);
        const ref = result.project.documents.find(item => item.id === pr.refId);
        if (restoredDocument && ref) recordProjectDocumentCommit(restoredDocument, result.project, ref, 'restore');
        useLibraryStore.setState(state => ({
          projects: state.projects.map(item =>
            item.id === pr.projectId && item.updatedAt <= result.project.updatedAt ? result.project : item,
          ),
        }));
      }

      const priorProjectRestore = receipt.projectRestore;
      internal.undoReceipt = null;
      if (internal.heldFix) undoAskSetHeldFix(internal.heldFix);
      internal.heldFix = undefined;
      internal.keptSeq = undefined;
      internal.keepAllActionId = undefined;
      internal.originalProjectPhoto = undefined;
      internal.keptProjectLook = undefined;
      if (priorProjectRestore) {
        removeAskSetKeepBatchEntry(priorProjectRestore.projectId, priorProjectRestore.refId, priorProjectRestore.keptTileDocumentId, 'undone');
      }
      if (internal.engineController) {
        const task = internal.engineController.getSnapshot();
        const keptCandidate = task.candidates.find(candidate => candidate.id === task.selectedCandidateId);
        // The task ends here, so nothing more can be sent; the result it already returned stays keepable.
        internal.engineKept = keptCandidate && internal.engineRepublish
          ? { pixels: keptCandidate.pixels, source: task.source, republish: internal.engineRepublish } : undefined;
        internal.engineRepublish = undefined;
        internal.engineController.dispose();
        engineControllersRef.current.delete(internal.engineController);
        internal.engineController = undefined;
        internal.engineAbort = undefined;
        internal.refreshEngineTile = undefined;
        internal.engineDispatchCurrent = undefined;
        internal.enginePresentedCandidateId = undefined;
        internal.enginePreviewPixels = undefined;
        internal.enginePresentedPixels = undefined;
      }
      internal.revision += 1;
      keptRecordsRef.current.delete(photoRecordKey(internal));
      try {
        const live = await resolveLiveTileSource(internal);
        internal.sourceStamp = live.stamp;
        await internal.engineKept?.republish.refreshSource(live);
      } catch {
        // Retain prior stamp when the reverted target cannot be re-queried immediately.
      }
      if (internalMapRef.current.get(tileId) === internal) {
        const keepable = internal.engineKept?.republish.available() === true;
        commitTiles(current =>
          current.map(item =>
            item.id === tileId
              ? {
                  ...item,
                  status: item.engineDraft && !keepable ? 'undone' : 'ready',
                  checked: !item.engineDraft && !item.smallerVersionAvailable && item.matteConfidence !== 'low' && !item.skipped,
                  busyAction: null,
                  canUndo: false,
                  // Its task ended above, so a correction can only be made from the start; left open, Send Correction would do nothing.
                  ...(item.engineResult ? { engineResult: { ...item.engineResult, correctUntil: null } } : {}),
                  note: item.engineDraft && !keepable ? COPY.noteUndoneEngine : COPY.noteUndone,
                  keepNote: undefined,
                }
              : item,
          ),
        );
      }
      return { undone: true };
    } catch (error) {
      const reason: UndoAllRefusalReason = error instanceof StorageFullError
        ? 'storage-full'
        : failureReason ?? 'failed';
      const note = error instanceof StorageFullError ? error.message
        : error instanceof Error && (error.message === COPY.noteUndoRefused || error.message === COPY.noteUndoNoSlot
          || error.message === linkChangedNote || isPhotoWriteRefusalNote(error.message))
          ? error.message : COPY.noteUndoFailed;
      if (internalMapRef.current.get(tileId) === internal) {
        if (isPermanentUndoRefusal(reason)) {
          internal.keepAllActionId = undefined;
          if (receipt.projectRestore) {
            removeAskSetKeepBatchEntry(receipt.projectRestore.projectId, receipt.projectRestore.refId, receipt.projectRestore.keptTileDocumentId, 'changed');
          }
        }
        if (error instanceof StorageFullError) actions?.showToast?.(note, 'error', {
          label: OPEN_PROJECTS_FOR_STORAGE, run: openProjectsForStorage,
        });
        commitTiles(current =>
          current.map(item => (item.id === tileId ? { ...item, busyAction: null, note, keepNote: undefined } : item)),
        );
      }
      return { undone: false, reason, note };
    } finally {
      if (
        originTabId
        && actions
        && useDocumentTabsStore.getState().activeTabId !== originTabId
        && useDocumentTabsStore.getState().tabs.some(t => t.id === originTabId)
      ) {
        try {
          await actions.switchDocumentTab(originTabId);
        } catch {
          // Best-effort restore of previous active tab.
        }
      }
    }
  }), [commitTiles, oldSetWritable, resolveLiveTileSource, withEngineSourceGate, actionsRef, engineControllersRef, internalMapRef, keptRecordsRef, reviewRevisionRef]);

  const savedPhotosForTiles = useCallback((ids: readonly string[]): readonly StoredAskSavedPhoto[] =>
    tilesRef.current.flatMap(tile => ids.includes(tile.id) && tile.status === 'kept' && tile.projectId && tile.projectRefId
      ? [{ projectId: tile.projectId, photoId: tile.projectRefId }] : []), [tilesRef]);

  const tileReplyName = useCallback((tile: { readonly name: string; readonly ordinal: number }): string =>
    tilesRef.current.filter(item => item.name === tile.name).length > 1 ? `${tile.name} (#${tile.ordinal})` : tile.name, [tilesRef]);

  const keepTile = useCallback(
    async (tileId: string) => {
      const internal = internalMapRef.current.get(tileId);
      const tile = tilesRef.current.find(t => t.id === tileId);
      if (!intent || refuseWhileBusy(Boolean(tile?.engineDraft))) return;
      if (!internal || !tile) return;
      const capturedReviewRevision = reviewRevisionRef.current;
      const tileRevision = internal.revision;
      followUpStateRef.current = {
        ...followUpStateRef.current,
        lastFocusedOrdinals: [tile.ordinal],
      };
      const actionReply = captureReply();
      pendingTileOpsRef.current += 1;
      const finishStep = beginAskSetKeepStep(internal.projectId, createId('ask-set'), undoStoredAskSetKeepBatch, wordsKept(intent, followUpLogRef.current, [tile.ordinal]));
      let keptPhotos: readonly AskSetKeptPhoto[] = [];
      try {
        let refusalNote = '';
        const kept = await withEngineSourceGate(() => keepSingleTileInternal(tileId, intent, fidelity, Boolean(tile.smallerVersionAvailable), {
          reviewRevision: capturedReviewRevision,
          internal,
          tileRevision,
        }, note => { refusalNote = note; }));
        if (kept) keptPhotos = keptPhotoOf(internal, tile.name);
        if (kept && reviewRevisionRef.current === capturedReviewRevision) {
          followUpStateRef.current = { ...followUpStateRef.current, lastChangedOrdinals: [tile.ordinal] };
          internal.keptSeq = reserveSetFollowUpSeq(followUpLogRef.current);
          if (tile.engineDraft) clearPendingEngineReply();
          if (isSettled()) chosenScopeRef.current = null;
          actionReply?.(COPY.replyKeptSet(1, 1), false, createId('ask-set'), savedPhotosForTiles([tileId]));
        } else if (!kept && refusalNote && reviewRevisionRef.current === capturedReviewRevision) {
          const live = tilesRef.current.find(item => item.id === tileId) ?? tile;
          actionReply?.(
            COPY.replyKeptSet(0, 1, [{ name: tileReplyName(live), ordinal: live.ordinal, note: refusalNote }]),
            false,
            createId('ask-set'),
          );
        }
      } finally {
        pendingTileOpsRef.current = Math.max(0, pendingTileOpsRef.current - 1);
        await finishStep(keptPhotos);
      }
    },
    [captureReply, chosenScopeRef, clearPendingEngineReply, fidelity, intent, isSettled, keepSingleTileInternal, pendingTileOpsRef, refuseWhileBusy, savedPhotosForTiles, tileReplyName, withEngineSourceGate, followUpLogRef, followUpStateRef, internalMapRef, reviewRevisionRef, tilesRef],
  );

  /** Keep All itself; `keepAll` (a click) and "keep it" (a typed message, already the change in progress) call it. */
  const keepAllNow = useCallback(async () => {
    if (!intent || keepingAll || preparingRef.current || keepAbortRef.current || newSetPendingRef.current) return;
    if (scopeRef.current !== 'tabs') {
      if (!boundProjectId() || !boundSetStays('action')) {
        retire();
        return;
      }
    }
    const batchReviewRevision = reviewRevisionRef.current;
    const batchIntent = intent;
    const batchFidelity = fidelity;
    const batchSnapshots = tilesRef.current.flatMap(tile => {
      if (!canKeepSetTileInBatch(tile)) {
        return [];
      }
      const internal = internalMapRef.current.get(tile.id);
      return internal ? [{ tile, internal, tileRevision: internal.revision }] : [];
    });
    if (batchSnapshots.length === 0) return;

    const actionId = createId('ask-set');
    const actionReply = captureReply();
    const reply: AskSetReplyHandler = (text, drafted) => actionReply?.(text, drafted, actionId);
    const controller = new AbortController();
    keepAbortRef.current = controller;
    setKeepingAll(true);
    setKeepProgress({ done: 0, total: batchSnapshots.length });
    const endHubKeep = useEditorStore.getState().hubOpen ? beginHubKeep() : null;
    const finishStep = beginAskSetKeepStep(batchSnapshots[0]!.internal.projectId, actionId, undoStoredAskSetKeepBatch,
      wordsKept(batchIntent, followUpLogRef.current, batchSnapshots.map(({ tile }) => tile.ordinal)));
    const keptPhotos: AskSetKeptPhoto[] = [];

    try {
      const targets = batchSnapshots.map(({ tile, internal }) => {
        const project = useLibraryStore.getState().projects.find(item => item.id === tile.projectId);
        return {
          ref: project?.documents.find(item => item.id === tile.projectRefId) ?? null,
          backgroundFill: Boolean(intentForPhoto(batchIntent, tile.projectRefId).backgroundFill),
          hasOperations: Boolean(internal.operations.length),
        };
      });
      const { projectSnapshotStorageHeadroom } = await loadProjectDocuments();
      const available = targets.some(target => target.ref) ? await projectSnapshotStorageHeadroom() : Infinity;
      if (controller.signal.aborted || reviewRevisionRef.current !== batchReviewRevision) return;
      const fits = available === null ? 0 : askSetStorageFit(targets, batchFidelity, available);
      if (available === null || fits < batchSnapshots.length) {
        const notice = available === null ? COPY.storageUnavailable : COPY.storageBeforeKeep(fits, batchSnapshots.length);
        setStorageNotice(notice);
        reply(notice, false);
        return;
      }
      setStorageNotice(null);
      const keptOrdinals: number[] = [];
      const refusedNotes = new Map<string, string>();
      const keptEntries: StoredAskSetKeepEntry[] = [];
      let keptProjectId: string | null = null;
      reply(COPY.keepingAll(0, batchSnapshots.length), false);
      for (let i = 0; i < batchSnapshots.length; i += 1) {
        if (controller.signal.aborted || reviewRevisionRef.current !== batchReviewRevision) break;
        const snap = batchSnapshots[i]!;
        const kept = await withEngineSourceGate(() => keepSingleTileInternal(snap.tile.id, batchIntent, batchFidelity, false, {
          reviewRevision: batchReviewRevision,
          internal: snap.internal,
          tileRevision: snap.tileRevision,
        }, note => { refusedNotes.set(snap.tile.id, note); }));
        if (kept) {
          keptOrdinals.push(snap.tile.ordinal);
          keptPhotos.push(...keptPhotoOf(snap.internal, snap.tile.name));
          const keptInternal = internalMapRef.current.get(snap.tile.id);
          if (keptInternal?.undoReceipt?.projectRestore) {
            keptProjectId = keptInternal.undoReceipt.projectRestore.projectId;
            keptEntries.push(storedKeepEntryOf(keptInternal.undoReceipt.projectRestore, snap.tile.name));
          }
          if (snap.tile.engineDraft && reviewRevisionRef.current === batchReviewRevision) clearPendingEngineReply();
        }
        if (controller.signal.aborted || reviewRevisionRef.current !== batchReviewRevision) break;
        setKeepProgress({ done: i + 1, total: batchSnapshots.length });
        reply(COPY.keepingAll(i + 1, batchSnapshots.length), false);
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      // The photos this Keep All kept share one place in the log's order, a Stop part-way included.
      if (reviewRevisionRef.current === batchReviewRevision && keptOrdinals.length > 0) {
        if (!controller.signal.aborted) chosenScopeRef.current = null;
        const keptSeq = reserveSetFollowUpSeq(followUpLogRef.current);
        for (const { tile } of batchSnapshots) {
          const kept = keptOrdinals.includes(tile.ordinal) ? internalMapRef.current.get(tile.id) : undefined;
          if (kept) {
            kept.keptSeq = keptSeq;
            kept.keepAllActionId = actionId;
          }
        }
        setKeepAllActionId(actionId);
        if (keptEntries.length > 0 && keptProjectId) {
          const project = useLibraryStore.getState().projects.find(item => item.id === keptProjectId && item.deletedAt === undefined);
          if (project) {
            recordAskSetKeepBatch({ actionId, projectId: project.id, projectCreatedAt: project.createdAt, entries: keptEntries });
          }
        }
      }
      if (reviewRevisionRef.current === batchReviewRevision) {
        if (keptOrdinals.length > 0) {
          followUpStateRef.current = { ...followUpStateRef.current, lastChangedOrdinals: keptOrdinals };
        }
        const saved = keptOrdinals.length > 0 ? savedPhotosForTiles(batchSnapshots.map(({ tile }) => tile.id)) : undefined;
        const leftOut = keptOrdinals.length < batchSnapshots.length
          ? batchSnapshots.flatMap(({ tile }) => {
              if (keptOrdinals.includes(tile.ordinal)) return [];
              const live = tilesRef.current.find(item => item.id === tile.id) ?? tile;
              return [{ name: tileReplyName(live), ordinal: live.ordinal, note: refusedNotes.get(tile.id) ?? '' }];
            })
          : undefined;
        actionReply?.(
          controller.signal.aborted
            ? UNDO_ALL_COPY.replyKeepAllStopped(keptOrdinals.length, batchSnapshots.length)
            : COPY.replyKeptSet(keptOrdinals.length, batchSnapshots.length, leftOut),
          false,
          actionId,
          saved,
        );
      }
    } finally {
      endHubKeep?.();
      if (keepAbortRef.current === controller) {
        keepAbortRef.current = null;
        setKeepingAll(false);
        setKeepProgress(null);
      }
      await finishStep(keptPhotos);
    }
  }, [boundProjectId, boundSetStays, captureReply, clearPendingEngineReply, fidelity, intent, keepSingleTileInternal, keepingAll, retire, savedPhotosForTiles, tileReplyName,
    withEngineSourceGate, chosenScopeRef, followUpLogRef, followUpStateRef, internalMapRef, keepAbortRef, newSetPendingRef, preparingRef, reviewRevisionRef, scopeRef, setKeepAllActionId, setKeepProgress, setKeepingAll, setStorageNotice, tilesRef]);
  const keepAll = useCallback(async () => {
    if (!intent || refuseWhileBusy()) return;
    await keepAllNow();
  }, [intent, keepAllNow, refuseWhileBusy]);

  /** `target`: one Keep All, or the kept versions of one step of the project's Undo. Null when it did not start. */
  const undoAll = useCallback(async (target?: string | ReadonlySet<string>): Promise<AskSetUndoOutcome | null> => {
    if (undoingAll || undoAbortRef.current || refuseWhileBusy()) return null;
    const batchReviewRevision = reviewRevisionRef.current;
    const kept = typeof target === 'object' ? target : null;
    const targetActionId = typeof target === 'object' ? null : target ?? newestKeepAllActionId(tilesRef.current, internalMapRef.current);
    if (!kept && !targetActionId) return null;
    const inBatch = (tile: AskSetTileView) => tile.status === 'kept' && tile.canUndo
      && (kept ? holdsKeptTile(internalMapRef.current.get(tile.id), kept) : internalMapRef.current.get(tile.id)?.keepAllActionId === targetActionId);
    const batchTiles = tilesRef.current.filter(inBatch);
    if (batchTiles.length === 0) return null;
    const batchActionId = targetActionId ?? internalMapRef.current.get(batchTiles[0]!.id)?.keepAllActionId ?? null;

    const replyId = createId('ask-set');
    const actionReply = captureReply();
    const reply = (text: string) => actionReply?.(text, false, replyId);
    const controller = new AbortController();
    undoAbortRef.current = controller;
    setUndoingAll(true);
    setUndoingActionId(batchActionId);
    setUndoProgress({ done: 0, total: batchTiles.length });
    const endHubKeep = useEditorStore.getState().hubOpen ? beginHubKeep() : null;
    let undoneCount = 0;
    let stoppedByStorage = false;
    const leftAlone: UndoAllLeftAlone[] = [];

    try {
      for (let i = 0; i < batchTiles.length; i += 1) {
        if (controller.signal.aborted || reviewRevisionRef.current !== batchReviewRevision) break;
        const tile = batchTiles[i]!;
        const outcome = await undoSingleTileInternal(tile.id, batchReviewRevision);
        if (outcome.undone) {
          undoneCount += 1;
        } else if (outcome.reason === 'storage-full') {
          stoppedByStorage = true;
          break;
        } else {
          leftAlone.push({ name: tile.name, reason: outcome.reason });
        }
        if (controller.signal.aborted || reviewRevisionRef.current !== batchReviewRevision) break;
        setUndoProgress({ done: i + 1, total: batchTiles.length });
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      // Read before the finished set closes below, which aborts this controller too.
      const stopped = controller.signal.aborted || undoneCount + leftAlone.length < batchTiles.length;
      if (reviewRevisionRef.current === batchReviewRevision) {
        const remainingInBatch = tilesRef.current.filter(inBatch);
        if (controller.signal.aborted) {
          reply(UNDO_ALL_COPY.replyUndoAllStopped(undoneCount, batchTiles.length, leftAlone));
        } else if (stoppedByStorage) {
          reply(UNDO_ALL_COPY.replyUndoAllStorageFull(undoneCount, remainingInBatch.length, leftAlone));
        } else {
          if (!kept && remainingInBatch.length === 0 && batchActionId) removeAskSetKeepBatch(batchActionId);
          reply(leftAlone.length > 0
            ? UNDO_ALL_COPY.replyUndoneSome(undoneCount, leftAlone)
            : UNDO_ALL_COPY.replyUndoneAll(undoneCount));
        }
        // Refresh the active keepAllActionId to the newest remaining batch (or null) so the button never sticks.
        const nextActionId = newestKeepAllActionId(tilesRef.current, internalMapRef.current);
        setKeepAllActionId(nextActionId);
        // Once Undo All has reverted the whole kept set with no other kept, drafted or unresolved photos left, the set ends.
        const batchTileIds = new Set(batchTiles.map(tile => tile.id));
        const hasOtherActiveTiles = tilesRef.current.some(tile => {
          if (batchTileIds.has(tile.id)) return false;
          if (tile.status === 'kept' || tile.status === 'preparing' || tile.status === 'needs-engine' || tile.engineTaskOpen || tile.busyAction !== null) {
            return true;
          }
          if (tile.status === 'error' && !tile.skipped) return true;
          return tile.status === 'ready' && !tile.skipped && !tile.isReferenceSource && !tile.noChange;
        });
        if (!controller.signal.aborted && !stoppedByStorage && remainingInBatch.length === 0 && nextActionId === null && !hasOtherActiveTiles) {
          chosenScopeRef.current = null;
          retire();
        }
      }
      return { undone: undoneCount, stopped, storageFull: stoppedByStorage, leftAlone };
    } finally {
      endHubKeep?.();
      if (undoAbortRef.current === controller) {
        undoAbortRef.current = null;
        setUndoingAll(false);
        setUndoingActionId(null);
        setUndoProgress(null);
      }
    }
  }, [captureReply, chosenScopeRef, internalMapRef, refuseWhileBusy, retire, reviewRevisionRef, setKeepAllActionId, setUndoProgress, setUndoingActionId, setUndoingAll, tilesRef, undoAbortRef, undoSingleTileInternal, undoingAll]);

  const undoTile = useCallback(
    async (tileId: string) => {
      if (refuseWhileBusy()) return;
      const tile = tilesRef.current.find(t => t.id === tileId);
      if (tile) {
        followUpStateRef.current = {
          ...followUpStateRef.current,
          lastFocusedOrdinals: [tile.ordinal],
        };
      }
      const actionReply = captureReply();
      pendingTileOpsRef.current += 1;
      try {
        if ((await undoSingleTileInternal(tileId)).undone) {
          if (tile) actionReply?.(COPY.replyUndoneTiles([tile.ordinal]), false, createId('ask-set'));
        }
      } finally {
        pendingTileOpsRef.current = Math.max(0, pendingTileOpsRef.current - 1);
      }
    },
    [captureReply, pendingTileOpsRef, refuseWhileBusy, undoSingleTileInternal, followUpStateRef, tilesRef],
  );
  return { undoSingleTileInternal, keepTile, keepAllNow, keepAll, undoAll, undoTile };
}
