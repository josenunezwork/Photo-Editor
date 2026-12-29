import { sha256Blob } from '@/lib/automation/core/digest';
import { replacedFileError } from '@/lib/library/linkedSource';
import { ingestSaveFailureSentence, saveIngestFileSnapshot, type SavedIngestFileSnapshot } from '@/lib/library/bulkIngest';
import {
  libraryThumbnailDataUrl,
  loadProjectStrict,
  MAX_DOCUMENT_VERSIONS,
  mutateProjectTileReferences,
} from '@/lib/library/libraryDb';
import {
  isVersionShelfFull,
  planCapacitySafeProjectDocumentVersionV1,
  type CapacitySafeVersionRefusalV1,
} from '@/lib/library/libraryVersionActions';
import {
  discardFreshProjectDocumentSnapshotV1,
  loadProjectDocumentSnapshotHeader,
  type AuthoritativeSavedProjectDocumentSnapshot,
  type ProjectSnapshotHashScope,
} from '@/lib/library/projectDocuments';
import {
  isValidPhotoReplacement,
  matchesProjectPhotoHead,
  MAX_REPLACEMENT_EPOCHS,
  MAX_REPLACEMENT_PRIOR_VERSIONS,
  readPhotoReplacement,
  versionEpochInReplacement,
  type ProjectPhotoHead,
} from '@/lib/library/projectPhotoHead';
import { withProjectPhotoWrite, type ProjectPhotoWriteRefusal } from '@/lib/library/projectPhotoOpenLock';
import type {
  LibraryDocumentRef,
  LibraryDocumentVersion,
  LibraryFolderFileLink,
  LibraryImportedSnapshotProvenance,
  LibraryPhotoReplacement,
  LibraryProject,
  SnapshotFidelity,
} from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { createId } from '@/model/Layer';
import { projectSyncAuthorityProjection, useLibraryStore } from '@/state/libraryStore';
import { PROJECT_IMPORT_UPGRADE_COPY as COPY } from './projectImportUpgradeCopy';
import type { ImportUpgradeMatchPair } from './projectImportUpgradeMatch';

/**
 * Builds the `replacedSource` marker for an import replacement, preserving
 * per-epoch version lineage when a photo is replaced more than once.
 */
export function buildPhotoReplacementOnUpgrade(
  priorReplacement: LibraryPhotoReplacement | undefined,
  nextTileDocumentId: string,
  archivedVersionId: string,
  versionsAfterArchive: readonly Pick<LibraryDocumentVersion, 'id'>[],
): LibraryPhotoReplacement | null {
  const priorVersionIds = versionsAfterArchive.map(version => version.id);
  if (!priorReplacement) {
    const candidate: LibraryPhotoReplacement = {
      tileDocumentId: nextTileDocumentId,
      archivedVersionId,
      priorVersionIds,
    };
    return isValidPhotoReplacement(candidate) ? candidate : null;
  }
  const priorActiveEpoch = priorReplacement.lineage?.activeEpoch ?? 1;
  const priorMaxEpoch = priorReplacement.lineage?.maxEpoch ?? 1;
  if (priorMaxEpoch >= MAX_REPLACEMENT_EPOCHS) return null;
  const nextEpoch = priorMaxEpoch + 1;
  const epochMap = new Map<string, number>();
  const anchor0 = priorReplacement.lineage
    ? priorReplacement.lineage.epochs.find(entry => entry[1] === 0)?.[0]
    : priorReplacement.archivedVersionId;
  if (anchor0) epochMap.set(anchor0, 0);
  for (const version of versionsAfterArchive) {
    if (version.id === archivedVersionId) {
      epochMap.set(version.id, priorActiveEpoch);
    } else {
      epochMap.set(version.id, versionEpochInReplacement(priorReplacement, version.id));
    }
  }
  const candidate: LibraryPhotoReplacement = {
    tileDocumentId: nextTileDocumentId,
    archivedVersionId,
    priorVersionIds,
    lineage: {
      activeEpoch: nextEpoch,
      maxEpoch: nextEpoch,
      epochs: [...epochMap.entries()],
    },
  };
  return isValidPhotoReplacement(candidate) ? candidate : null;
}

export interface ImportUpgradeSkippedPair {
  readonly existingId: string;
  readonly incomingId: string;
  readonly title: string;
  readonly reason: string;
}

export interface ImportUpgradeUndoHeadState {
  readonly source: LibraryDocumentRef['source'];
  readonly originalHandle?: FileSystemFileHandle;
  /** `originalHandle`'s twin for a kept photo linked through a desktop folder grant. */
  readonly originalFolder?: LibraryFolderFileLink;
  readonly width: number;
  readonly height: number;
  readonly layerCount: number;
  readonly revisionAtAdd?: number;
  readonly storageBytes?: number;
  readonly thumbnail: string | null;
  readonly hadVersionsArray: boolean;
  readonly priorVersionOrder: readonly string[];
  readonly postReplaceVersionState: readonly { readonly id: string; readonly pinned: boolean }[];
  readonly filledCaptureFromIncoming: boolean;
  readonly replacedSource?: LibraryPhotoReplacement;
  readonly sourceByteHash?: string;
  readonly importedSnapshot?: LibraryImportedSnapshotProvenance;
  readonly headPinned?: true;
}

export interface ImportUpgradeUndoEntry {
  readonly existingId: string;
  readonly incomingId: string;
  readonly title: string;
  readonly priorHeadState: ImportUpgradeUndoHeadState;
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
  | {
      readonly status: 'undone';
      readonly restoredCount: number;
      readonly skippedTitles: readonly string[];
      readonly openTitles: readonly string[];
      readonly remainingReceipt: ProjectImportUpgradeUndoReceipt | null;
      readonly project: LibraryProject;
    }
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

async function computeFreshFileHash(file: File): Promise<string | undefined> {
  try {
    return await sha256Blob(file);
  } catch {
    return undefined;
  }
}

function defaultIsPhotoOpenInCurrentTab(_projectId: string, _refId: string): boolean {
  return false;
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
  // One listing of stored pixel hashes serves every pair in this run.
  const hashScope: ProjectSnapshotHashScope = {};
  const saveFileSnapshot = overrides.saveFileSnapshot ?? ((file: File) => saveIngestFileSnapshot(file, hashScope));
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
        // Folder-linked photos have no upgrade path until their Keep/Undo twin lands.
        if (!existingRef || !incomingRef
          || existingRef.source.kind === 'placeholder' || existingRef.source.kind === 'folder'
          || incomingRef.source.kind === 'placeholder' || incomingRef.source.kind === 'folder') {
          return COPY.refusal.changed;
        }
        if (!matchesProjectPhotoHead(existingRef, pair.existingHead)
          || !matchesProjectPhotoHead(incomingRef, pair.incomingHead)) {
          return COPY.refusal.changed;
        }
        const existingVersions = existingRef.versions ?? [];
        const existingReplacedSource = readPhotoReplacement(existingRef);
        if (existingVersions.length > MAX_REPLACEMENT_PRIOR_VERSIONS
          || (existingReplacedSource?.lineage?.maxEpoch ?? 0) >= MAX_REPLACEMENT_EPOCHS) {
          return COPY.refusal.tooManyPinnedVersions;
        }
        if (isVersionShelfFull(existingRef, MAX_DOCUMENT_VERSIONS)) {
          return COPY.refusal.versionsFull;
        }

        const staged: AuthoritativeSavedProjectDocumentSnapshot[] = [];
        let committed = false;
        try {
          let savedPrior: SavedIngestFileSnapshot | null = null;
          let priorSourceByteHash: string | undefined;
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
            if (await replacedFileError(existingRef, file)) return COPY.refusal.replacedFile;
            priorSourceByteHash = await computeFreshFileHash(file);
            savedPrior = await saveFileSnapshot(file);
            priorSourceByteHash ??= savedPrior.sourceByteHash;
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
          let nextSourceByteHash: string | undefined;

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
            nextSourceByteHash = incomingRef.sourceByteHash;
          } else {
            if (!await ensureHandleReadable(incomingRef.source.handle)) {
              return COPY.refusal.unreadableFile;
            }
            const file = await readHandleFile(incomingRef.source.handle);
            if (await replacedFileError(incomingRef, file)) return COPY.refusal.replacedFile;
            const freshNextHash = await computeFreshFileHash(file);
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
            // Always stamp the hash computed from the bytes actually read in this replacement, never a cached value.
            nextSourceByteHash = freshNextHash ?? savedNext.sourceByteHash;
          }

          const [priorExistingThumb, priorIncomingThumb] = await Promise.all([
            resolveThumbnailDataUrl(existingRef.thumbnail),
            resolveThumbnailDataUrl(incomingRef.thumbnail),
          ]);
          const nextThumb = priorIncomingThumb ?? savedNext?.thumbnail ?? priorExistingThumb;
          const versionId = createId('library-doc-version');
          const savedAt = nowFn();

          let txRefusal:
            | CapacitySafeVersionRefusalV1
            | 'open-in-editor'
            | 'cloud'
            | 'too-many-pinned-versions'
            | null = null;
          let capturedPriorHeadState: ImportUpgradeUndoHeadState | null = null;
          let capturedPriorIncoming: LibraryDocumentRef | null = null;
          let capturedTitle = pair.title;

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
              || liveExisting.source.kind === 'placeholder' || liveExisting.source.kind === 'folder'
              || liveIncoming.source.kind === 'placeholder' || liveIncoming.source.kind === 'folder') {
              return null;
            }
            if (!matchesProjectPhotoHead(liveExisting, pair.existingHead)
              || !matchesProjectPhotoHead(liveIncoming, pair.incomingHead)) {
              return null;
            }
            const priorReplacedSource = readPhotoReplacement(liveExisting);
            if ((liveExisting.versions ?? []).length > MAX_REPLACEMENT_PRIOR_VERSIONS
              || (priorReplacedSource?.lineage?.maxEpoch ?? 0) >= MAX_REPLACEMENT_EPOCHS) {
              txRefusal = 'too-many-pinned-versions';
              return null;
            }

            capturedTitle = liveExisting.title;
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
              const { sourceByteHash: _stalePriorHash, importedSnapshot: _staleImportedSnapshot, ...existingBase } = liveExisting;
              const promoted: LibraryDocumentRef = {
                ...existingBase,
                originalHandle: liveExisting.originalHandle ?? liveExisting.source.handle,
                source: {
                  kind: 'snapshot',
                  tileDocumentId: savedPrior.receipt.tileDocumentId,
                  ...(savedPrior.receipt.fidelity !== undefined ? { fidelity: savedPrior.receipt.fidelity } : {}),
                },
                storageBytes: savedPrior.receipt.estimatedBytes,
                revisionAtAdd: savedPrior.revision,
                // The archived head is the snapshot just saved, so it records that snapshot's layers. A
                // linked layered TIFF added before its layers were read kept a count of 1 on its row.
                layerCount: Number.isInteger(savedPrior.layerCount) && savedPrior.layerCount >= 1
                  ? savedPrior.layerCount
                  : liveExisting.layerCount,
                ...(priorSourceByteHash !== undefined ? { sourceByteHash: priorSourceByteHash } : {}),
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
                ...(nextSourceByteHash !== undefined ? { sourceByteHash: nextSourceByteHash } : {}),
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
            let postReplaceVersionState: readonly { readonly id: string; readonly pinned: boolean }[] = [];
            const documents = plan.project.documents
              .filter(doc => doc.id !== liveIncoming.id)
              .map((doc): LibraryDocumentRef => {
                if (doc.id !== liveExisting.id) return doc;
                const { photoMeasurements: _staleMeasurements, ...kept } = doc;
                const capture = liveExisting.capture ?? liveIncoming.capture;
                const versions = doc.versions ?? [];
                postReplaceVersionState = versions.map(version => ({
                  id: version.id,
                  pinned: Boolean(version.pinned),
                }));
                const replacedSource = buildPhotoReplacementOnUpgrade(
                  priorReplacedSource,
                  nextTileDocumentId,
                  versionId,
                  versions,
                );
                if (!replacedSource) {
                  replacementInvalid = true;
                  return doc;
                }
                return {
                  ...kept,
                  replacedSource,
                  ...(capture !== undefined ? { capture } : {}),
                };
              });
            if (replacementInvalid) return null;

            capturedPriorHeadState = {
              source: structuredClone(liveExisting.source),
              ...(liveExisting.originalHandle !== undefined ? { originalHandle: liveExisting.originalHandle } : {}),
              ...(liveExisting.originalFolder !== undefined ? { originalFolder: structuredClone(liveExisting.originalFolder) } : {}),
              width: liveExisting.width,
              height: liveExisting.height,
              layerCount: liveExisting.layerCount,
              ...(liveExisting.revisionAtAdd !== undefined ? { revisionAtAdd: liveExisting.revisionAtAdd } : {}),
              ...(liveExisting.storageBytes !== undefined ? { storageBytes: liveExisting.storageBytes } : {}),
              thumbnail: priorExistingThumb ?? liveExisting.thumbnail,
              hadVersionsArray: liveExisting.versions !== undefined,
              priorVersionOrder: (liveExisting.versions ?? []).map(version => version.id),
              postReplaceVersionState,
              filledCaptureFromIncoming: liveExisting.capture === undefined && liveIncoming.capture !== undefined,
              ...(priorReplacedSource !== undefined ? { replacedSource: structuredClone(priorReplacedSource) } : {}),
              ...(liveExisting.sourceByteHash !== undefined ? { sourceByteHash: liveExisting.sourceByteHash } : {}),
              ...(liveExisting.importedSnapshot !== undefined ? { importedSnapshot: structuredClone(liveExisting.importedSnapshot) } : {}),
              ...(liveExisting.headPinned ? { headPinned: true as const } : {}),
            };

            return {
              ...plan.project,
              documents,
            };
          }, 'version-eviction', savedAt, undefined, undefined, didCommit => {
            committed = didCommit;
          });

          if (result.status !== 'changed' || !capturedPriorHeadState || !capturedPriorIncoming) {
            committed = false;
            if (txRefusal === 'too-many-pinned-versions') return COPY.refusal.tooManyPinnedVersions;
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
            title: capturedTitle,
            priorHeadState: capturedPriorHeadState,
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

function applyUndoHeadState(
  liveExisting: LibraryDocumentRef,
  entry: ImportUpgradeUndoEntry,
): LibraryDocumentRef {
  const { priorHeadState } = entry;
  const remainingById = new Map<string, LibraryDocumentVersion>();
  for (const version of liveExisting.versions ?? []) {
    if (version.id !== entry.installedVersionId) {
      remainingById.set(version.id, version);
    }
  }
  const remainingVersions: LibraryDocumentVersion[] = [];
  for (const id of priorHeadState.priorVersionOrder) {
    const version = remainingById.get(id);
    if (version) {
      remainingVersions.push(version);
      remainingById.delete(id);
    }
  }
  for (const version of remainingById.values()) {
    remainingVersions.push(version);
  }
  const next: LibraryDocumentRef & {
    originalHandle?: FileSystemFileHandle;
    originalFolder?: LibraryFolderFileLink;
    revisionAtAdd?: number;
    storageBytes?: number;
    versions?: readonly LibraryDocumentVersion[];
    capture?: LibraryDocumentRef['capture'];
    photoMeasurements?: LibraryDocumentRef['photoMeasurements'];
    replacedSource?: LibraryPhotoReplacement;
    sourceByteHash?: string;
    importedSnapshot?: LibraryImportedSnapshotProvenance;
    headPinned?: true;
  } = {
    ...liveExisting,
    source: structuredClone(priorHeadState.source),
    width: priorHeadState.width,
    height: priorHeadState.height,
    layerCount: priorHeadState.layerCount,
    thumbnail: priorHeadState.thumbnail,
  };
  delete next.photoMeasurements;
  if (priorHeadState.originalHandle !== undefined) next.originalHandle = priorHeadState.originalHandle;
  else delete next.originalHandle;
  if (priorHeadState.originalFolder !== undefined) next.originalFolder = structuredClone(priorHeadState.originalFolder);
  else delete next.originalFolder;
  if (priorHeadState.revisionAtAdd !== undefined) next.revisionAtAdd = priorHeadState.revisionAtAdd;
  else delete next.revisionAtAdd;
  if (priorHeadState.storageBytes !== undefined) next.storageBytes = priorHeadState.storageBytes;
  else delete next.storageBytes;
  if (remainingVersions.length > 0 || priorHeadState.hadVersionsArray) next.versions = remainingVersions;
  else delete next.versions;
  if (priorHeadState.filledCaptureFromIncoming) delete next.capture;
  if (priorHeadState.replacedSource !== undefined) {
    next.replacedSource = structuredClone(priorHeadState.replacedSource);
  } else {
    delete next.replacedSource;
  }
  if (priorHeadState.sourceByteHash !== undefined) next.sourceByteHash = priorHeadState.sourceByteHash;
  else delete next.sourceByteHash;
  if (priorHeadState.importedSnapshot !== undefined) next.importedSnapshot = structuredClone(priorHeadState.importedSnapshot);
  else delete next.importedSnapshot;
  if (priorHeadState.headPinned) next.headPinned = true;
  else delete next.headPinned;
  return next;
}

function canUndoReplacedEntry(
  fresh: LibraryProject,
  entry: ImportUpgradeUndoEntry,
  projectId: string,
  isPhotoOpenInCurrentTab: (projectId: string, refId: string) => boolean,
): LibraryDocumentRef | null {
  if (isPhotoOpenInCurrentTab(projectId, entry.existingId)
    || isPhotoOpenInCurrentTab(projectId, entry.incomingId)) {
    return null;
  }
  const liveExisting = uniqueRef(fresh, entry.existingId);
  if (!liveExisting || liveExisting.source.kind !== 'snapshot') return null;
  if (!matchesProjectPhotoHead(liveExisting, entry.installedHead)) return null;
  const liveVersions = liveExisting.versions ?? [];
  const expectedVersions = entry.priorHeadState.postReplaceVersionState;
  if (liveVersions.length !== expectedVersions.length) return null;
  for (let index = 0; index < liveVersions.length; index += 1) {
    if (liveVersions[index]!.id !== expectedVersions[index]!.id
      || Boolean(liveVersions[index]!.pinned) !== expectedVersions[index]!.pinned) {
      return null;
    }
  }
  const installedVersion = liveVersions.find(version => version.id === entry.installedVersionId);
  if (!installedVersion || installedVersion.tileDocumentId !== entry.archivedTileDocumentId) {
    return null;
  }
  if (fresh.documents.some(doc => doc.id === entry.incomingId)) return null;
  return liveExisting;
}

async function withPerEntryPhotoWriteLocks<T>(
  projectId: string,
  entries: readonly ImportUpgradeUndoEntry[],
  withPhotoWrite: typeof withProjectPhotoWrite,
  run: (
    lockedExistingIds: ReadonlySet<string>,
    lockRefusal: ProjectPhotoWriteRefusal | null,
  ) => Promise<T>,
): Promise<T> {
  const seenIds = new Set<string>();
  const disjoint = entries.filter(entry => {
    if (entry.existingId === entry.incomingId
      || seenIds.has(entry.existingId)
      || seenIds.has(entry.incomingId)) {
      return false;
    }
    seenIds.add(entry.existingId);
    seenIds.add(entry.incomingId);
    return true;
  });
  const ordered = [...disjoint].sort((a, b) => a.existingId.localeCompare(b.existingId));
  const lockedExistingIds = new Set<string>();
  let lastRefusal: ProjectPhotoWriteRefusal | null = null;

  const step = async (index: number): Promise<T> => {
    if (index >= ordered.length) {
      return run(lockedExistingIds, lastRefusal);
    }
    const entry = ordered[index]!;
    const pairIds = [entry.existingId, entry.incomingId].sort();
    const firstOutcome = await withPhotoWrite(projectId, pairIds[0]!, async () => {
      const secondOutcome = await withPhotoWrite(projectId, pairIds[1]!, async () => {
        lockedExistingIds.add(entry.existingId);
        return { ok: true as const, value: await step(index + 1) };
      });
      if (typeof secondOutcome === 'string') {
        lastRefusal = secondOutcome;
        return { skipped: true as const };
      }
      return { skipped: false as const, value: secondOutcome.value };
    });
    if (typeof firstOutcome === 'string') {
      lastRefusal = firstOutcome;
      return step(index + 1);
    }
    if (firstOutcome.skipped) {
      return step(index + 1);
    }
    return firstOutcome.value;
  };
  return step(0);
}

/**
 * Reverts each still-unchanged replacement in `receipt` by restoring only the
 * head, added version-shelf entry, and removed incoming tile, while skipping and
 * naming any photo whose head or version shelf changed after the replace.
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

  const openCandidates: ImportUpgradeUndoEntry[] = [];
  for (const entry of receipt.entries) {
    if (!isPhotoOpenInCurrentTab(receipt.projectId, entry.existingId)
      && !isPhotoOpenInCurrentTab(receipt.projectId, entry.incomingId)) {
      openCandidates.push(entry);
    }
  }
  if (openCandidates.length === 0) {
    return { status: 'refused', reason: COPY.refusal.undoOpenInEditor };
  }

  return withPerEntryPhotoWriteLocks(
    receipt.projectId,
    openCandidates,
    withPhotoWrite,
    async (lockedExistingIds, lockRefusal): Promise<ProjectImportUpgradeUndoResult> => {
      if (lockedExistingIds.size === 0) {
        return {
          status: 'refused',
          reason: lockRefusal ? writeLockRefusalReason(lockRefusal) : COPY.refusal.undoOpenInEditor,
        };
      }

      const savedAt = nowFn();
      let refusalReason: string | null = null;
      let skippedTitles: string[] = [];
      let openTitles: string[] = [];
      let remainingEntries: ImportUpgradeUndoEntry[] = [];
      let restoredCount = 0;

      const result = await mutateTileReferences(receipt.projectId, fresh => {
        refusalReason = null;
        skippedTitles = [];
        openTitles = [];
        remainingEntries = [];
        restoredCount = 0;

        if (fresh.createdAt !== receipt.projectCreatedAt || fresh.deletedAt !== undefined) {
          refusalReason = COPY.refusal.undoChanged;
          return null;
        }
        if (isCloudBacked(receipt.projectId, fresh)) {
          refusalReason = COPY.refusal.cloudBackup;
          return null;
        }

        const restoredExistingById = new Map<string, LibraryDocumentRef>();
        const restoredIncomingById = new Map<string, LibraryDocumentRef>();

        for (const entry of receipt.entries) {
          const currentName = uniqueRef(fresh, entry.existingId)?.title ?? entry.title;
          const openOrLockedOut = !lockedExistingIds.has(entry.existingId)
            || isPhotoOpenInCurrentTab(receipt.projectId, entry.existingId)
            || isPhotoOpenInCurrentTab(receipt.projectId, entry.incomingId);
          if (openOrLockedOut) {
            // Distinguish an unchanged open photo (still undoable once closed) from one that changed.
            const stillUndoable = canUndoReplacedEntry(fresh, entry, receipt.projectId, () => false) !== null;
            if (stillUndoable) {
              openTitles.push(currentName);
              remainingEntries.push(entry);
            } else {
              skippedTitles.push(currentName);
            }
            continue;
          }
          const liveExisting = canUndoReplacedEntry(fresh, entry, receipt.projectId, isPhotoOpenInCurrentTab);
          if (!liveExisting) {
            skippedTitles.push(currentName);
            continue;
          }
          restoredExistingById.set(entry.existingId, applyUndoHeadState(liveExisting, entry));
          restoredIncomingById.set(entry.incomingId, structuredClone(entry.priorIncomingRef));
        }

        restoredCount = restoredExistingById.size;
        if (restoredCount === 0) {
          if (openTitles.length > 0 && skippedTitles.length === 0) {
            refusalReason = COPY.openDuringUndoSentence(openTitles);
          } else if (openTitles.length > 0 && skippedTitles.length > 0) {
            refusalReason = `${COPY.openDuringUndoSentence(openTitles)} ${COPY.changedAfterReplaceSentence(skippedTitles)}`;
          } else {
            refusalReason = COPY.changedAfterReplaceSentence(skippedTitles);
          }
          return null;
        }

        const documents = reconstructOriginalOrder(
          fresh.documents,
          restoredExistingById,
          restoredIncomingById,
          receipt.initialDocumentOrder,
        );
        if (documents.length !== fresh.documents.length + restoredCount) {
          refusalReason = COPY.refusal.undoChanged;
          return null;
        }

        return {
          ...fresh,
          updatedAt: Math.max(savedAt, fresh.updatedAt + 1),
          documents,
        };
      }, 'version-eviction', savedAt);

      if (result.status !== 'changed') {
        return { status: 'refused', reason: refusalReason ?? COPY.refusal.undoChanged };
      }
      onProjectCommitted(result.project);
      const remainingReceipt: ProjectImportUpgradeUndoReceipt | null = remainingEntries.length > 0
        ? {
            projectId: receipt.projectId,
            projectCreatedAt: receipt.projectCreatedAt,
            initialDocumentOrder: receipt.initialDocumentOrder,
            entries: remainingEntries,
          }
        : null;
      return {
        status: 'undone',
        restoredCount,
        skippedTitles,
        openTitles,
        remainingReceipt,
        project: result.project,
      };
    },
  );
}
