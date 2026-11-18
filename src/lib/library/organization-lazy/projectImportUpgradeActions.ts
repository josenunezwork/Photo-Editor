import { ingestSaveFailureSentence, saveIngestFileSnapshot, type SavedIngestFileSnapshot } from '@/lib/library/bulkIngest';
import {
  libraryThumbnailDataUrl,
  loadProjectStrict,
  MAX_DOCUMENT_VERSIONS,
  mutateProjectTileReferences,
} from '@/lib/library/libraryDb';
import {
  planCapacitySafeProjectDocumentVersionV1,
  type CapacitySafeVersionRefusalV1,
} from '@/lib/library/libraryVersionActions';
import {
  discardFreshProjectDocumentSnapshotV1,
  loadProjectDocumentSnapshotHeader,
  type AuthoritativeSavedProjectDocumentSnapshot,
} from '@/lib/library/projectDocuments';
import {
  isValidPhotoReplacement,
  matchesProjectPhotoHead,
  type ProjectPhotoHead,
} from '@/lib/library/projectPhotoHead';
import { withProjectPhotoWrite, type ProjectPhotoWriteRefusal } from '@/lib/library/projectPhotoOpenLock';
import type {
  LibraryDocumentRef,
  LibraryPhotoReplacement,
  LibraryProject,
  SnapshotFidelity,
} from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { createId } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { projectSyncAuthorityProjection, useLibraryStore } from '@/state/libraryStore';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';
import { PROJECT_IMPORT_UPGRADE_COPY as COPY } from './projectImportUpgradeCopy';
import type { ImportUpgradeMatchPair } from './projectImportUpgradeMatch';

export interface ImportUpgradeSkippedPair {
  readonly existingId: string;
  readonly incomingId: string;
  readonly title: string;
  readonly reason: string;
}

export interface ImportUpgradeUndoEntry {
  readonly existingId: string;
  readonly incomingId: string;
  readonly priorExistingRef: LibraryDocumentRef;
  readonly priorIncomingRef: LibraryDocumentRef;
  readonly installedHead: ProjectPhotoHead;
  readonly installedVersionId: string;
  readonly archivedTileDocumentId: string;
}

export interface ProjectImportUpgradeUndoReceipt {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly initialDocumentOrder: readonly string[];
  readonly entries: readonly ImportUpgradeUndoEntry[];
}

export interface ProjectImportUpgradeRunResult {
  readonly replacedCount: number;
  readonly skipped: readonly ImportUpgradeSkippedPair[];
  readonly stopped: boolean;
  readonly undoReceipt: ProjectImportUpgradeUndoReceipt | null;
}

export type ProjectImportUpgradeUndoResult =
  | { readonly status: 'undone'; readonly restoredCount: number; readonly project: LibraryProject }
  | { readonly status: 'refused'; readonly reason: string };

export interface ImportUpgradeActionPorts {
  readonly loadProject?: (projectId: string) => Promise<LibraryProject | null>;
  readonly mutateTileReferences?: typeof mutateProjectTileReferences;
  readonly withPhotoWrite?: typeof withProjectPhotoWrite;
  readonly isPhotoOpenInCurrentTab?: (projectId: string, refId: string) => boolean;
  readonly isCloudBacked?: (projectId: string, project: LibraryProject) => boolean;
  readonly verifySnapshotExists?: (tileDocumentId: string) => Promise<boolean>;
  readonly saveFileSnapshot?: (file: File) => Promise<SavedIngestFileSnapshot>;
  readonly discardFreshSnapshot?: (receipt: AuthoritativeSavedProjectDocumentSnapshot) => Promise<void>;
  readonly ensureHandleReadable?: (handle: FileSystemFileHandle) => Promise<boolean>;
  readonly readHandleFile?: (handle: FileSystemFileHandle) => Promise<File>;
  readonly resolveThumbnailDataUrl?: (value: string | null) => Promise<string | null>;
  readonly formatStorageFailure?: (error: unknown) => Promise<string | null>;
  readonly onProjectCommitted?: (project: LibraryProject) => void;
  readonly now?: () => number;
  readonly pause?: () => Promise<void>;
}

function defaultIsPhotoOpenInCurrentTab(projectId: string, refId: string): boolean {
  const tabs = useDocumentTabsStore.getState();
  return projectEditorSession(projectId, refId, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document) !== null;
}

function defaultIsCloudBacked(projectId: string, project: LibraryProject): boolean {
  return project.sync !== undefined || projectSyncAuthorityProjection(useLibraryStore.getState(), projectId) !== 'local-only';
}

function defaultPublishProject(project: LibraryProject): void {
  useLibraryStore.setState(state => ({
    projects: state.projects.map(item =>
      item.id === project.id && item.createdAt === project.createdAt && item.updatedAt <= project.updatedAt
        ? project
        : item),
  }));
}

function defaultPause(): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, 0); });
}

function uniqueRef(project: LibraryProject, id: string): LibraryDocumentRef | undefined {
  const matches = project.documents.filter(doc => doc.id === id);
  return matches.length === 1 ? matches[0] : undefined;
}

function writeLockRefusalReason(refusal: ProjectPhotoWriteRefusal): string {
  if (refusal === 'open-in-other-tab') return COPY.refusal.openInOtherTab;
  if (refusal === 'peer-tab') return COPY.refusal.peerTab;
  return COPY.refusal.editorBusy;
}

async function withOrderedPhotoWriteLocks<T>(
  projectId: string,
  ids: readonly string[],
  withPhotoWrite: typeof withProjectPhotoWrite,
  run: () => Promise<T>,
): Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: ProjectPhotoWriteRefusal }> {
  const ordered = [...new Set(ids)].sort();
  const step = async (index: number): Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: ProjectPhotoWriteRefusal }> => {
    if (index >= ordered.length) {
      return { ok: true, value: await run() };
    }
    const outcome = await withPhotoWrite(projectId, ordered[index]!, () => step(index + 1));
    if (typeof outcome === 'string') {
      return { ok: false, refusal: outcome };
    }
    return outcome;
  };
  return step(0);
}

export interface ReplaceProjectImportUpgradesRequest {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly pairs: readonly ImportUpgradeMatchPair[];
  readonly signal?: AbortSignal;
  readonly onProgress?: (done: number, total: number) => void;
}

/**
 * Installs each ticked incoming file as the newest version of its matching
 * project photo via `planCapacitySafeProjectDocumentVersionV1` and detaches the
 * imported duplicate tile in the same `mutateProjectTileReferences` commit.
 * A refused or failed pair leaves both photos untouched.
 */
export async function replaceProjectImportUpgrades(
  request: ReplaceProjectImportUpgradesRequest,
  overrides: ImportUpgradeActionPorts = {},
): Promise<ProjectImportUpgradeRunResult> {
  const loadProject = overrides.loadProject ?? loadProjectStrict;
  const mutateTileReferences = overrides.mutateTileReferences ?? mutateProjectTileReferences;
  const withPhotoWrite = overrides.withPhotoWrite ?? withProjectPhotoWrite;
  const isPhotoOpenInCurrentTab = overrides.isPhotoOpenInCurrentTab ?? defaultIsPhotoOpenInCurrentTab;
  const isCloudBacked = overrides.isCloudBacked ?? defaultIsCloudBacked;
  const verifySnapshotExists = overrides.verifySnapshotExists
    ?? (async (tileDocumentId: string) => (await loadProjectDocumentSnapshotHeader(tileDocumentId)) !== null);
  const saveFileSnapshot = overrides.saveFileSnapshot ?? saveIngestFileSnapshot;
  const discardFreshSnapshot = overrides.discardFreshSnapshot ?? discardFreshProjectDocumentSnapshotV1;
  const ensureHandleReadable = overrides.ensureHandleReadable ?? ensureReadPermission;
  const readHandleFile = overrides.readHandleFile ?? ((handle: FileSystemFileHandle) => handle.getFile());
  const resolveThumbnailDataUrl = overrides.resolveThumbnailDataUrl ?? libraryThumbnailDataUrl;
  const formatStorageFailure = overrides.formatStorageFailure ?? ingestSaveFailureSentence;
  const onProjectCommitted = overrides.onProjectCommitted ?? defaultPublishProject;
  const nowFn = overrides.now ?? Date.now;
  const pause = overrides.pause ?? defaultPause;

  const skipped: ImportUpgradeSkippedPair[] = [];
  const undoEntries: ImportUpgradeUndoEntry[] = [];
  let stopped = false;

  if (request.pairs.length === 0) {
    return { replacedCount: 0, skipped, stopped: false, undoReceipt: null };
  }

  const initialProject = await loadProject(request.projectId);
  if (!initialProject || initialProject.createdAt !== request.projectCreatedAt || initialProject.deletedAt !== undefined) {
    return {
      replacedCount: 0,
      skipped: request.pairs.map(pair => ({
        existingId: pair.existingId,
        incomingId: pair.incomingId,
        title: pair.title,
        reason: COPY.refusal.changed,
      })),
      stopped: false,
      undoReceipt: null,
    };
  }
  const initialDocumentOrder = initialProject.documents.map(doc => doc.id);

  for (let index = 0; index < request.pairs.length; index += 1) {
    if (request.signal?.aborted) {
      stopped = true;
      break;
    }
    if (index > 0) await pause();
    if (request.signal?.aborted) {
      stopped = true;
      break;
    }

    const pair = request.pairs[index]!;
    const skip = (reason: string) => {
      skipped.push({
        existingId: pair.existingId,
        incomingId: pair.incomingId,
        title: pair.title,
        reason,
      });
    };

    if (pair.existingId === pair.incomingId) {
      skip(COPY.refusal.changed);
      request.onProgress?.(index + 1, request.pairs.length);
      continue;
    }

    if (isPhotoOpenInCurrentTab(request.projectId, pair.existingId)
      || isPhotoOpenInCurrentTab(request.projectId, pair.incomingId)) {
      skip(COPY.refusal.openInEditor);
      request.onProgress?.(index + 1, request.pairs.length);
      continue;
    }

    const locked = await withOrderedPhotoWriteLocks(
      request.projectId,
      [pair.existingId, pair.incomingId],
      withPhotoWrite,
      async (): Promise<string | null> => {
        const currentProject = await loadProject(request.projectId);
        if (!currentProject || currentProject.createdAt !== request.projectCreatedAt || currentProject.deletedAt !== undefined) {
          return COPY.refusal.changed;
        }
        if (isCloudBacked(request.projectId, currentProject)) {
          return COPY.refusal.cloudBackup;
        }
        const existingRef = uniqueRef(currentProject, pair.existingId);
        const incomingRef = uniqueRef(currentProject, pair.incomingId);
        if (!existingRef || !incomingRef
          || existingRef.source.kind === 'placeholder'
          || incomingRef.source.kind === 'placeholder') {
          return COPY.refusal.changed;
        }
        if (!matchesProjectPhotoHead(existingRef, pair.existingHead)
          || !matchesProjectPhotoHead(incomingRef, pair.incomingHead)) {
          return COPY.refusal.changed;
        }
        const unpinnedCount = (existingRef.versions ?? []).filter(version => !version.pinned).length;
        if (unpinnedCount + 1 > MAX_DOCUMENT_VERSIONS) {
          return COPY.refusal.versionsFull;
        }

        const staged: AuthoritativeSavedProjectDocumentSnapshot[] = [];
        let committed = false;
        try {
          let savedPrior: SavedIngestFileSnapshot | null = null;
          let priorTileDocumentId: string;
          if (existingRef.source.kind === 'snapshot') {
            priorTileDocumentId = existingRef.source.tileDocumentId;
            if (!await verifySnapshotExists(priorTileDocumentId)) {
              return COPY.refusal.missingBytes;
            }
          } else {
            if (!await ensureHandleReadable(existingRef.source.handle)) {
              return COPY.refusal.unreadableFile;
            }
            const file = await readHandleFile(existingRef.source.handle);
            savedPrior = await saveFileSnapshot(file);
            staged.push(savedPrior.receipt);
            priorTileDocumentId = savedPrior.receipt.tileDocumentId;
            if (!await verifySnapshotExists(priorTileDocumentId)) {
              return COPY.refusal.missingBytes;
            }
          }

          let savedNext: SavedIngestFileSnapshot | null = null;
          let nextTileDocumentId: string;
          let nextEstimatedBytes: number;
          let nextFidelity: SnapshotFidelity | undefined;
          let nextWidth: number;
          let nextHeight: number;
          let nextLayerCount: number;
          let nextRevision: number;

          if (incomingRef.source.kind === 'snapshot') {
            nextTileDocumentId = incomingRef.source.tileDocumentId;
            if (!await verifySnapshotExists(nextTileDocumentId)) {
              return COPY.refusal.missingBytes;
            }
            nextEstimatedBytes = incomingRef.storageBytes ?? 0;
            nextFidelity = incomingRef.source.fidelity;
            nextWidth = incomingRef.width;
            nextHeight = incomingRef.height;
            nextLayerCount = incomingRef.layerCount;
            nextRevision = incomingRef.revisionAtAdd ?? 1;
          } else {
            if (!await ensureHandleReadable(incomingRef.source.handle)) {
              return COPY.refusal.unreadableFile;
            }
            const file = await readHandleFile(incomingRef.source.handle);
            savedNext = await saveFileSnapshot(file);
            staged.push(savedNext.receipt);
            nextTileDocumentId = savedNext.receipt.tileDocumentId;
            if (!await verifySnapshotExists(nextTileDocumentId)) {
              return COPY.refusal.missingBytes;
            }
            nextEstimatedBytes = savedNext.receipt.estimatedBytes;
            nextFidelity = savedNext.receipt.fidelity;
            nextWidth = savedNext.width;
            nextHeight = savedNext.height;
            nextLayerCount = savedNext.layerCount;
            nextRevision = savedNext.revision;
          }

          const [priorExistingThumb, priorIncomingThumb] = await Promise.all([
            resolveThumbnailDataUrl(existingRef.thumbnail),
            resolveThumbnailDataUrl(incomingRef.thumbnail),
          ]);
          const nextThumb = priorIncomingThumb ?? savedNext?.thumbnail ?? priorExistingThumb;
          const versionId = createId('library-doc-version');
          const savedAt = nowFn();

          let txRefusal: CapacitySafeVersionRefusalV1 | 'open-in-editor' | 'cloud' | null = null;
          let capturedPriorExisting: LibraryDocumentRef | null = null;
          let capturedPriorIncoming: LibraryDocumentRef | null = null;

          const result = await mutateTileReferences(request.projectId, fresh => {
            if (fresh.createdAt !== request.projectCreatedAt || fresh.deletedAt !== undefined) return null;
            if (isCloudBacked(request.projectId, fresh)) {
              txRefusal = 'cloud';
              return null;
            }
            if (isPhotoOpenInCurrentTab(request.projectId, pair.existingId)
              || isPhotoOpenInCurrentTab(request.projectId, pair.incomingId)) {
              txRefusal = 'open-in-editor';
              return null;
            }
            const liveExisting = uniqueRef(fresh, pair.existingId);
            const liveIncoming = uniqueRef(fresh, pair.incomingId);
            if (!liveExisting || !liveIncoming
              || liveExisting.source.kind === 'placeholder'
              || liveIncoming.source.kind === 'placeholder') {
              return null;
            }
            if (!matchesProjectPhotoHead(liveExisting, pair.existingHead)
              || !matchesProjectPhotoHead(liveIncoming, pair.incomingHead)) {
              return null;
            }

            capturedPriorExisting = structuredClone({
              ...liveExisting,
              thumbnail: priorExistingThumb ?? liveExisting.thumbnail,
            });
            capturedPriorIncoming = structuredClone({
              ...liveIncoming,
              thumbnail: priorIncomingThumb ?? liveIncoming.thumbnail,
            });

            let baseProject = fresh;
            let expectedHeadTileDocumentId: string;
            let expectedHeadRevisionAtAdd: number | null;
            if (liveExisting.source.kind === 'snapshot') {
              expectedHeadTileDocumentId = liveExisting.source.tileDocumentId;
              expectedHeadRevisionAtAdd = liveExisting.revisionAtAdd ?? null;
            } else {
              if (!savedPrior) return null;
              expectedHeadTileDocumentId = savedPrior.receipt.tileDocumentId;
              expectedHeadRevisionAtAdd = savedPrior.revision;
              const promoted: LibraryDocumentRef = {
                ...liveExisting,
                originalHandle: liveExisting.originalHandle ?? liveExisting.source.handle,
                source: {
                  kind: 'snapshot',
                  tileDocumentId: savedPrior.receipt.tileDocumentId,
                  ...(savedPrior.receipt.fidelity !== undefined ? { fidelity: savedPrior.receipt.fidelity } : {}),
                },
                storageBytes: savedPrior.receipt.estimatedBytes,
                revisionAtAdd: savedPrior.revision,
              };
              baseProject = {
                ...fresh,
                documents: fresh.documents.map(doc => (doc.id === liveExisting.id ? promoted : doc)),
              };
            }

            const plan = planCapacitySafeProjectDocumentVersionV1(
              baseProject,
              liveExisting.id,
              {
                tileDocumentId: nextTileDocumentId,
                estimatedBytes: nextEstimatedBytes,
                ...(nextFidelity !== undefined ? { fidelity: nextFidelity } : {}),
                thumbnail: nextThumb,
                title: liveExisting.title,
                width: nextWidth,
                height: nextHeight,
                layerCount: nextLayerCount,
                revision: nextRevision,
              },
              versionId,
              savedAt,
              MAX_DOCUMENT_VERSIONS,
              {
                mode: 'archive-head',
                expectedProjectCreatedAt: request.projectCreatedAt,
                expectedHeadTileDocumentId,
                expectedHeadRevisionAtAdd,
                expectedVersionCount: liveExisting.versions?.length ?? 0,
              },
            );
            if (plan.refusal !== null || !plan.project) {
              txRefusal = plan.refusal;
              return null;
            }

            let replacementInvalid = false;
            const documents = plan.project.documents
              .filter(doc => doc.id !== liveIncoming.id)
              .map((doc): LibraryDocumentRef => {
                if (doc.id !== liveExisting.id) return doc;
                const { photoMeasurements: _staleMeasurements, ...kept } = doc;
                const capture = liveExisting.capture ?? liveIncoming.capture;
                const replacedSource: LibraryPhotoReplacement = {
                  tileDocumentId: nextTileDocumentId,
                  archivedVersionId: versionId,
                  priorVersionIds: (doc.versions ?? []).map(version => version.id),
                };
                if (!isValidPhotoReplacement(replacedSource)) {
                  replacementInvalid = true;
                }
                return {
                  ...kept,
                  replacedSource,
                  ...(capture !== undefined ? { capture } : {}),
                };
              });
            if (replacementInvalid) return null;

            return {
              ...plan.project,
              documents,
            };
          }, 'version-eviction', savedAt, undefined, undefined, didCommit => {
            committed = didCommit;
          });

          if (result.status !== 'changed' || !capturedPriorExisting || !capturedPriorIncoming) {
            committed = false;
            if (txRefusal === 'version-slots-full') return COPY.refusal.versionsFull;
            if (txRefusal === 'open-in-editor') return COPY.refusal.openInEditor;
            if (txRefusal === 'cloud') return COPY.refusal.cloudBackup;
            return COPY.refusal.changed;
          }

          committed = true;
          onProjectCommitted(result.project);
          undoEntries.push({
            existingId: pair.existingId,
            incomingId: pair.incomingId,
            priorExistingRef: capturedPriorExisting,
            priorIncomingRef: capturedPriorIncoming,
            installedHead: { tileDocumentId: nextTileDocumentId, revisionAtAdd: nextRevision },
            installedVersionId: versionId,
            archivedTileDocumentId: priorTileDocumentId,
          });
          return null;
        } catch (error) {
          const storageReason = await formatStorageFailure(error).catch(() => null);
          if (storageReason) return storageReason;
          if (error && typeof error === 'object' && (error as { name?: unknown }).name === 'NotReadableError') {
            return COPY.refusal.unreadableFile;
          }
          return COPY.refusal.storageFull;
        } finally {
          if (!committed) {
            for (const receipt of staged) {
              await discardFreshSnapshot(receipt).catch(() => undefined);
            }
          }
        }
      },
    );

    if (!locked.ok) {
      skip(writeLockRefusalReason(locked.refusal));
    } else if (locked.value !== null) {
      skip(locked.value);
    }
    request.onProgress?.(index + 1, request.pairs.length);
  }

  const undoReceipt: ProjectImportUpgradeUndoReceipt | null = undoEntries.length > 0
    ? {
        projectId: request.projectId,
        projectCreatedAt: request.projectCreatedAt,
        initialDocumentOrder,
        entries: undoEntries,
      }
    : null;

  return {
    replacedCount: undoEntries.length,
    skipped,
    stopped,
    undoReceipt,
  };
}

function reconstructOriginalOrder(
  currentDocuments: readonly LibraryDocumentRef[],
  restoredExistingById: ReadonlyMap<string, LibraryDocumentRef>,
  restoredIncomingById: ReadonlyMap<string, LibraryDocumentRef>,
  initialDocumentOrder: readonly string[],
): LibraryDocumentRef[] {
  const currentById = new Map<string, LibraryDocumentRef>();
  for (const doc of currentDocuments) {
    currentById.set(doc.id, restoredExistingById.get(doc.id) ?? doc);
  }
  const placed = new Set<string>();
  const ordered: LibraryDocumentRef[] = [];

  for (const id of initialDocumentOrder) {
    const existing = currentById.get(id);
    if (existing) {
      ordered.push(existing);
      placed.add(id);
      continue;
    }
    const incoming = restoredIncomingById.get(id);
    if (incoming) {
      ordered.push(incoming);
      placed.add(id);
    }
  }

  for (const doc of currentDocuments) {
    if (!placed.has(doc.id)) {
      ordered.push(currentById.get(doc.id)!);
      placed.add(doc.id);
    }
  }
  for (const [id, incoming] of restoredIncomingById) {
    if (!placed.has(id)) {
      ordered.push(incoming);
      placed.add(id);
    }
  }
  return ordered;
}

/**
 * Restores every replaced photo's exact pre-replace record and re-attaches
 * every removed duplicate tile in one `mutateProjectTileReferences` transaction.
 */
export async function undoProjectImportUpgrades(
  receipt: ProjectImportUpgradeUndoReceipt,
  overrides: ImportUpgradeActionPorts = {},
): Promise<ProjectImportUpgradeUndoResult> {
  if (receipt.entries.length === 0) {
    return { status: 'refused', reason: COPY.refusal.undoChanged };
  }
  const mutateTileReferences = overrides.mutateTileReferences ?? mutateProjectTileReferences;
  const withPhotoWrite = overrides.withPhotoWrite ?? withProjectPhotoWrite;
  const isPhotoOpenInCurrentTab = overrides.isPhotoOpenInCurrentTab ?? defaultIsPhotoOpenInCurrentTab;
  const isCloudBacked = overrides.isCloudBacked ?? defaultIsCloudBacked;
  const onProjectCommitted = overrides.onProjectCommitted ?? defaultPublishProject;
  const nowFn = overrides.now ?? Date.now;

  const lockIds = receipt.entries.flatMap(entry => [entry.existingId, entry.incomingId]);
  for (const id of lockIds) {
    if (isPhotoOpenInCurrentTab(receipt.projectId, id)) {
      return { status: 'refused', reason: COPY.refusal.undoOpenInEditor };
    }
  }

  const locked = await withOrderedPhotoWriteLocks(
    receipt.projectId,
    lockIds,
    withPhotoWrite,
    async (): Promise<ProjectImportUpgradeUndoResult> => {
      const savedAt = nowFn();
      let refusalReason: string = COPY.refusal.undoChanged;
      const result = await mutateTileReferences(receipt.projectId, fresh => {
        if (fresh.createdAt !== receipt.projectCreatedAt || fresh.deletedAt !== undefined) {
          return null;
        }
        if (isCloudBacked(receipt.projectId, fresh)) {
          refusalReason = COPY.refusal.cloudBackup;
          return null;
        }

        const restoredExistingById = new Map<string, LibraryDocumentRef>();
        const restoredIncomingById = new Map<string, LibraryDocumentRef>();

        for (const entry of receipt.entries) {
          if (isPhotoOpenInCurrentTab(receipt.projectId, entry.existingId)
            || isPhotoOpenInCurrentTab(receipt.projectId, entry.incomingId)) {
            refusalReason = COPY.refusal.undoOpenInEditor;
            return null;
          }
          const liveExisting = uniqueRef(fresh, entry.existingId);
          if (!liveExisting || liveExisting.source.kind !== 'snapshot') return null;
          if (!matchesProjectPhotoHead(liveExisting, entry.installedHead)) return null;
          const priorVersionCount = entry.priorExistingRef.versions?.length ?? 0;
          if ((liveExisting.versions?.length ?? 0) !== priorVersionCount + 1) return null;
          if (!liveExisting.versions?.some(version =>
            version.id === entry.installedVersionId && version.tileDocumentId === entry.archivedTileDocumentId)) {
            return null;
          }
          if (fresh.documents.some(doc => doc.id === entry.incomingId)) return null;

          restoredExistingById.set(entry.existingId, structuredClone(entry.priorExistingRef));
          restoredIncomingById.set(entry.incomingId, structuredClone(entry.priorIncomingRef));
        }

        const documents = reconstructOriginalOrder(
          fresh.documents,
          restoredExistingById,
          restoredIncomingById,
          receipt.initialDocumentOrder,
        );
        if (documents.length !== fresh.documents.length + receipt.entries.length) {
          return null;
        }

        return {
          ...fresh,
          updatedAt: Math.max(savedAt, fresh.updatedAt + 1),
          documents,
        };
      }, 'version-eviction', savedAt);

      if (result.status !== 'changed') {
        return { status: 'refused', reason: refusalReason };
      }
      onProjectCommitted(result.project);
      return {
        status: 'undone',
        restoredCount: receipt.entries.length,
        project: result.project,
      };
    },
  );

  if (!locked.ok) {
    return { status: 'refused', reason: writeLockRefusalReason(locked.refusal) };
  }
  return locked.value;
}
