import { recentLibraryHandle, recentLibraryLink } from '@/lib/library/recentAssetView';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { MAX_LIBRARY_PROJECT_DOCUMENTS } from '@/lib/library/libraryDb';
import { pastedImageName, PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';
import { withoutRepeatedDepthNote } from '@/lib/image/depthNoteOnce';
import { awaitPendingFullResolutionUpgrade, forgetFullResolutionUpgrade, fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import { loadPhotoshop, PhotoshopSupportUnavailableError } from '@/lib/project/photoshopLoader';
import type { ParsedPhotoshopDocument } from '@/lib/project/photoshop';
import { photoshopSupportCopy } from '@/lib/project/photoshopCopy';
import { namedLayeredExportWarnings } from '@/lib/project/layeredExportWorkflow';
import { CLOSE_DOCUMENT_DIALOG_COPY, closeCopyDelivered } from '@/ui/dialogs/CloseDocumentDialog.copy';
import { imageImportIntent } from '@/lib/document/imageImportIntent';
import { flushSync } from 'react-dom';
import { announceAskPhotoOpened } from '@/lib/shell/askPhotoOpen';
import { CLIPBOARD_PASTE_COPY } from '@/lib/clipboard/clipboardCopy';
import { centredPlacement, lastCopiedRegion, pastePlacement } from '@/lib/clipboard/pastePlacement';
import { DocumentFileRefusal } from '@/lib/project/documentFileRefusal';
import { FileOpenRefusal } from './fileOpenRefusal';
import type { OversizedKind } from '@/lib/project/oversizedDocument';
import type { SizeRefusal } from '@/ui/dialogs/oversizedFileCopy';
import { replacementMemoryReservation } from './replaceContentsMemory';
import { smartObjectPreviewCopy } from './smartObjectPreviewCopy';
import { ConfirmDialogRefusal } from '@/ui/primitives/confirmDialogCopy';
import { REPLACE_CONTENTS_COPY } from './replaceContentsCopy';
import { useCallback, useEffect, useLayoutEffect, useRef, type MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import { MAX_RAW_TEXTURE_SNAPSHOT_BYTES } from '@/engine/gl/rawTextureLimits';
import { stageReplaceContents } from './replaceContentsStage';
import { EFFECT_DRAFT_COPY } from '@/lib/effect/effectDraftCopy';
import { LAYER_OPACITY_DRAFT_COPY } from '@/lib/layer/layerOpacityDraftCopy';

import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { rgbaToLinearTuple, hexToRgba } from '@/lib/color/color';
import {
  clearRecoverySession,
  cleanupRecoveryCheckpoint,
  hasRecoverySavepoint,
  noteRecoverySavepoint,
  recoverySavepointCovers,
  type RecoveryCheckpointWitness,
} from '@/lib/platform/sessionRecovery';
import { recordDiagnostic } from '@/lib/platform/errorLog';
import { flushRecoveryCheckpoint } from '@/lib/platform/recoveryCheckpointPort';
import { holdRecoveryCopy, recoveryCopyIsHeld, releaseRecoveryCopy, type RecoveryHoldReason } from '@/lib/platform/recoveryHold';
import { announceReplacedFile, onFileReplacedElsewhere } from '@/lib/platform/replacedFiles';
import { operationNotificationPolicy, quietNotificationPolicy, snapshotNotificationDetails, type ShowNotification } from '@/lib/platform/notifications';
import {
  ensureReadPermission,
  ensureReadWritePermission,
  DIRECTORY_SCAN_MAX_DEPTH,
  FileHandleWriteError,
  isFsAccessAbort,
  isFsAccessGestureRefusal,
  pickSaveFile,
  scanOpenableFilesInDirectory,
  pickDirectory,
  pickOpenFiles,
  supportsDirectoryPicker,
  supportsFileSystemAccess,
  supportsSaveFilePicker,
  writeFileHandle,
  type UnreadableDirectoryFile,
} from '@/lib/platform/fsAccess';
import type { decodeToDocument } from '@/lib/image/open';
import { isSupportedImageFile } from '@/lib/image/imageFileSupport';
import { isTiffSignature } from '@/lib/image/openableImageFile';
import { isUnreadableRawTiff } from '@/lib/image/rawTiff';
import {
  clearHubOpenTransitionFrame,
  registerPendingFullResolutionUpgrade,
  setHubOpenTransitionFrame,
  warmEditorEntry,
} from '@/lib/shell/hubOpenTransition';
import { beginHubOpeningPhoto, settleHubOpeningPhoto } from '@/ui/hub/hubOpeningPhotoStore';
import { admitDocumentByteGrowth, admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { observeDocumentTabTransition, type DocumentTabTransitionObserver, type DocumentTabTransitionOutcome, type DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';
import { createRasterSourceProvenance } from '@/lib/image/sourceProvenance';
import { TextureLimitError, assertDocumentFitsTextureLimit, assertLayerAssetFitsTextureLimit, documentTextureLimitError, textureLimitError } from '@/lib/platform/gpuTextureLimits';
import {
  decodeBlobToImageData,
  downloadBlob,
  imageDataToMask,
  uint8ArrayToArrayBuffer,
} from '@/lib/export/encode';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import type { AuthoritativeSavedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { SnapshotFidelity } from '@/lib/library/types';
import type { ProjectSaveOutcome, ProjectSaveOutcomeObserver } from '@/lib/project/projectSaveOutcome';
import { projectSavePresentationText, type ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import { reportLostMasks, savedWithoutMasksReason, settleMissingMasks } from '@/ui/canvas/missingLayerMasks';
import { PROJECT_SAVE_WAITING_COPY, SNAPSHOT_CAPACITY_COPY, projectSaveDownloadedCopy, projectSaveChosenFileFailedReason, projectSaveNameReason, PROJECT_SAVE_CLOSE_REASON, projectSaveOvertakenReason, projectSaveReadyReason, projectSaveReplacedNotice, projectSaveTabChangedReason, revealSavedFileAction } from './projectSaveCopy';
import {
  canAddDocumentTab as hasDocumentTabCapacity,
  createEmptyDocumentTab,
  documentTabLimitMessage,
  documentTabSessionCapacityError,
  documentTabTitle,
  estimateDocumentSessionBytes,
  estimateDocumentRetainedBytes,
  documentTabsMemoryBytes,
  MAX_DOCUMENT_TABS,
  MAX_DOCUMENT_TABS_SESSION_BYTES,
  nextDocumentTabIdAfterClose,
  type DocumentTabSession,
  type SmartObjectContentsEdit,
} from '@/lib/document/documentTabs';
// Only the synchronous file-kind sniffing and naming is static. The GIMPshop
// and OpenRaster archive readers/writers are ~12 kB gzip of fflate-driven
// codec that no boot path needs, so each open/save/export call site loads its
// codec with `await import()` — the same shape the Photoshop codec below has
// used since it shipped.
import {
  OPEN_RASTER_MIME_TYPE,
  isGimpshopProjectFile,
  isOpenRasterFile,
  openRasterDownloadName,
  projectDownloadName,
  sanitizeFileName,
} from '@/lib/project/projectFileKinds';
import { createOpenFileResult, type OpenFileResult } from '@/ui/canvas/CanvasActionsContext';
import { OPEN_BATCH_INFO_POLICY, OPEN_BATCH_NOTICE_POLICY, OPEN_FILE_ACCEPT_TYPES, OPEN_IN_TAB_LABEL, SAVE_PROJECT_ACCEPT_TYPES, EMPTY_FOLDER_MESSAGE, nothingOpenableMessage, openBatchFailureMessage, openDecodeFailureMessage, openDecodeReason, openTabLimitMessage, placeLayeredRefusalMessage, recentAccessFallbackMessage, unsupportedOpenFileMessage, type OpenBatchFailure, type OpenFailureReason } from './openImportCopy';
import { LAYERED_EXPORT_COPY, LAYERED_EXPORT_UNAVAILABLE_COPY } from './layeredExportCopy';
import { MAX_REVIEWED_LAYERED_EXPORT_BYTES, type LayeredExportDetails, type LayeredExportMode, type LayeredExportOptions, type LayeredExportResult, type LayeredExportWarning } from '@/lib/project/layeredExportWorkflow';

export { OPEN_FILE_ACCEPT_TYPES, OPEN_FILE_INPUT_ACCEPT } from './openImportCopy';
import type { RecentFileEntry, RecentFileKind } from '@/lib/recent/recent';
import { recentAssetId } from '@/lib/library/libraryDb';
import {
  admitRecentCapture,
  retireFailedRecentAdmission,
} from '@/ui/canvas/snapshot/recentCaptureTokens';
import { useLibraryStore } from '@/state/libraryStore';
import { documentTabHasUnsavedWork, noteSaveLeftMaskOut, readProjectCollectionSave, recordLinkedProjectSaveAttempt, useProjectCollectionSaveStore } from '@/ui/projects/projectCollectionSaveState';
import { detachedProjectPhotos, getProjectDocumentLink, type ProjectDocumentLink } from '@/ui/projects/projectDocumentLinkState';
import { readLinkedProjectSaveTarget, type LinkedProjectSaveAction } from '@/ui/projects/saveLinkedProjectDocument';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { openProjectHub, type OpenProjectHubOptions } from '@/lib/shell/projectHub';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { runTransientDocumentIsolation } from '@/state/documentTabIsolationCoordinator';
import { documentsSharePublishedLineage, editorDocumentSessionsEqual, useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import { insertionIndexAboveActive, parentForNewLayer } from '@/state/layerStateHelpers';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import type {
  DocumentIsolationToken,
  DocumentTransitionToken,
  EditorDocumentSession,
} from '@/state/editorStore';
import { createDocument, replaceLayers, type Document as EditorDocument } from '@/model/Document';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { activeLayerOf, createId, createRasterLayer, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
import type { SavedSelection } from '@/model/SavedSelection';
import type { EmptyCanvasSampleTourItem } from '@/lib/shell/emptyCanvas';
import { ensureSnapshotMaskLayerResource, uploadSnapshotLayers } from '@/ui/canvas/snapshot/snapshotLayerHydration';
import { folderScanDepthNotice, folderScanLimitNotice, folderScanUnreadableSubfoldersNotice, folderScanWasTruncated } from '@/ui/projects/folderScanCopy';
import { HUB_FOLDER_MATCH_COPY } from '@/ui/hub/hubFolderMatchCopy';
import { dropFolderScanOptions, hubDropRoutesToProject, requestDropProject } from '@/ui/hub/hubDropProject';
import {
  liveSessionIsTransientDocument,
} from '@/ui/canvas/pixelOps/spatialContentAwareFill';
import {
  transientRecoveryCheckpointDisposition,
  transientSourceRestorationHolds,
} from '@/ui/canvas/transientDocumentLifecycle';
import { PLACE_IMAGE_UNAVAILABLE_MESSAGE } from './openImportCopy';
import { DOCUMENT_IO_ERROR_COPY as IO_COPY } from './documentIoErrorCopy';
import { recordContextReopenSource, type ContextReopenSource } from './contextRestoreSource';
import { recordSavedRevertFile } from './savedRevertSource';
import { DOCUMENT_TAB_MENU_COPY } from '@/ui/layout/documentTabStripCopy';
import { clearRecoveryCheckpointAfterCompletedAction } from '@/ui/canvas/recoveryCheckpointCleanup';
import {
  recoveryCleanupFailureMessage,
  recoveryCleanupRetryLabel,
} from '@/ui/canvas/recoverySessionCopy';
import type { CloseDocumentRequest } from '@/ui/dialogs/CloseDocumentDialog';
import type { CanvasInteraction, CloneSession, InlineTextEditState, LiquifySession, MoveSession, StrokeSession } from './interactionTypes';

import type {
  OpenFileListOptions,
  OpenImageFileOptions,
  LibrarySnapshotCaptureRequest,
  AutomationDocumentLease,
  AutomationTransientDocumentLease,
  NewDocumentRequest,
  OpenLibrarySnapshotResult,
  ToastAction,
} from '@/ui/canvas/CanvasActionsContext';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. IO and Lifecycle Contracts      — File modes, loaded resources, ports, and action types define one document boundary.
//   2. Editor Chrome Busy Bridge       — Tab transitions publish one synchronous inert-state signal to the surrounding shell.
//   3. Document Lifecycle Closure      — Loading, tabs, transient edits, persistence, and export share ordered transition refs.
//   4. Public Document IO Facade       — Pickers, drops, Recents, Library snapshots, and replacement bind the lifecycle to UI actions.
// Search for "── N." to jump. Readers that parse this file as text: ../documentByteAdmissionWiring.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. IO and Lifecycle Contracts ─────────────────────────────────────────────

export type FilePickerMode = 'open' | 'place' | 'replace-contents';

interface DocumentTabFailureFeedback {
  reported: boolean;
}

class LayeredExportPreflightRefusal extends Error {
  constructor(message: string, readonly notificationTone: 'info' | 'error' | null = 'info') {
    super(message);
  }
}

/** Multi-file opens pass a collector so every failed file lands in one application notice. */
interface BatchOpenFileOptions extends OpenImageFileOptions {
  readonly onOpenFailure?: (error: unknown) => void;
  /** Receives a file that opened as a smaller copy, so the batch notice can name it. */
  readonly onOpenedSmallerCopy?: (fileName: string) => void;
}

/** Reported to a batch collector for a file no open route accepts. */
class UnsupportedOpenFile extends Error {}

/** A layered document sent to Place: it opens in its own tab, never as one layer. */
class LayeredPlaceRefusal extends Error {}

/**
 * A decode worker that went silent settles with `ImageDecodeStalledError`. Matched by
 * name: a static import of the decode client would pull it into this boot chunk.
 */
function isStalledDecode(error: unknown): error is Error & { readonly fileName: string } {
  return error instanceof Error && error.name === 'ImageDecodeStalledError' && typeof (error as { fileName?: unknown }).fileName === 'string';
}

/** A multi-file Place stops when its document is closed or replaced; name what was left out. */
function placeBatchStoppedMessage(names: readonly string[]): string {
  const shown = names.slice(0, 3).join(', ');
  const more = names.length > 3 ? ` and ${(names.length - 3).toString()} more` : '';
  return `${names.length.toString()} ${names.length === 1 ? 'file was' : 'files were'} not placed because the document changed: ${shown}${more}.`;
}

/** A file refused only for its size, which `openOversizedCopy` may still open in part. By name, like the one above. */
function sizeRefusal(error: unknown): SizeRefusal | null {
  return error instanceof Error && error.name === 'ArchiveLimitError' && (error as Error & SizeRefusal).code !== 'entry-count-limit'
    ? error as Error & SizeRefusal
    : null;
}

function openFailureReason(error: unknown, fileName: string): OpenFailureReason {
  if (error instanceof FileOpenRefusal && error.reason) return error.reason;
  if (sizeRefusal(error)) return 'oversized';
  if (error instanceof UnsupportedOpenFile) return 'unsupported';
  if (error instanceof LayeredPlaceRefusal) return 'layered';
  if (isStalledDecode(error)) return 'stalled';
  if (error instanceof TextureLimitError) return 'too-large';
  const decodeReason = openDecodeReason(error, fileName);
  return decodeReason === 'tiff-layout' ? 'unsupported' : decodeReason ?? 'damaged';
}

/** Refuses a camera RAW before a decoder can open the thumbnail in it as the photo. */
async function refuseCameraRaw(file: File): Promise<void> {
  if (await isUnreadableRawTiff(file)) throw new FileOpenRefusal(openDecodeFailureMessage('raw', file.name), 'raw');
}

/** `error` as a refusal that says what is wrong with the file, read from its bytes; `error` itself when that cannot load. */
function explainedFailure(file: File, error: unknown): Promise<unknown> {
  return import('@/lib/image/openDiagnosis')
    .then((diagnosis) => diagnosis.diagnoseImageFailure(file, error))
    .then((problem) => new FileOpenRefusal(problem.message, problem.reason), () => error);
}

/** Runs one image decode; a failure with no plain reason of its own is explained from the file's bytes. */
async function decodeOrExplain<T>(file: File, decode: () => Promise<T>): Promise<T> {
  try {
    return await decode();
  } catch (error) {
    if (error instanceof TextureLimitError || error instanceof FileOpenRefusal || isStalledDecode(error) || openDecodeReason(error, file.name)) throw error;
    throw await explainedFailure(file, error);
  }
}

/** What the browser's own decode left out (later frames, exact CMYK colors), beside the notes the open already has. */
function readOpenedImageNotes(file: File): Promise<string[]> {
  return import('@/lib/image/openDiagnosis').then((diagnosis) => diagnosis.openedImageNotes(file), () => []);
}

function joinNotes(warning: string | null, notes: readonly string[]): string | null {
  return [warning, ...notes].filter(Boolean).join(' ') || null;
}

function fileOpenFailure(error: unknown, fallback: string, fileName?: string): string {
  if (isStalledDecode(error)) return IO_COPY.openStalled(error.fileName);
  if (error instanceof PhotoshopSupportUnavailableError) return photoshopSupportCopy.unavailable;
  if (error instanceof TextureLimitError || error instanceof FileOpenRefusal) return error.message;
  const decodeReason = openDecodeReason(error, fileName);
  return decodeReason ? openDecodeFailureMessage(decodeReason, fileName) : fallback;
}

interface OpenProjectRuntimeOptions {
  dirty?: boolean;
  savedProjectName?: string | null;
  startContext?: 'blank-canvas' | null;
  recordRecent?: boolean;
  /** Compatibility spelling used by the direct CanvasView project route. */
  rememberRecent?: boolean;
  announce?: boolean;
  transitionToken?: DocumentTransitionToken;
  /** One-use local Recents association carried from the exact open request. */
  recentCaptureToken?: object;
  deferPublication?: (effect: OpenPublicationEffect) => void;
}

type OpenPublicationEffect = () => void;

interface RepairOpenOptions extends BatchOpenFileOptions {
  beforeRepairPublication?: () => Promise<void>;
  repairPublicationStillAllowed?: () => boolean;
  onRepairPublication?: (owner: DocumentTabTransitionOwner) => void;
}

interface LifecycleOpenOptions extends RepairOpenOptions {
  /** Holds feedback and Recents metadata until the tab transaction publishes. */
  deferPublication?: (effect: OpenPublicationEffect) => void;
}

function deferOpenPublication(options: LifecycleOpenOptions | OpenProjectRuntimeOptions, effect: OpenPublicationEffect): void {
  (options.deferPublication ?? ((immediate) => immediate()))(effect);
}

/**
 * The Photoshop layers of a layered TIFF for File > Open, drop and recents, or `null` to open the flat
 * image. A non-TIFF costs a 4-byte read and never loads the layer reader. The layers are used only when
 * the reader keeps them (they composite to the TIFF's first image, no lossy warning, a sound group
 * chain) and the document and every layer fit `maxTextureSize`, which the flat path would otherwise resize to.
 */
async function readEditorLayeredTiff(file: File, maxTextureSize: number): Promise<ParsedPhotoshopDocument | null> {
  try {
    if (!isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) return null;
    const { readTiffPhotoshopLayersFromFile } = await import('@/lib/image/tiffLayers');
    // The flat path's document name (open.ts `documentNameFromFile`), so both opens title the tab alike.
    const layered = await readTiffPhotoshopLayersFromFile(file, file.name.replace(/\.[^.]+$/, '') || 'Imported image');
    if (!layered) return null;
    // Every layer counts, visible or hidden: the layered open refuses any that exceeds the limit,
    // where the flat path would have opened the file.
    const { document, layerAssets, maskAssets } = layered.parsed;
    if (documentTextureLimitError(document, maxTextureSize)) return null;
    for (const asset of [...Object.values(layerAssets), ...Object.values(maskAssets)]) {
      if (textureLimitError(asset, maxTextureSize)) return null;
    }
    return layered.parsed;
  } catch {
    // An unreadable file (or a failed reader chunk) is the flat path's to report, exactly as before.
    return null;
  }
}

function flushOpenPublicationEffects(effects: readonly OpenPublicationEffect[]): void {
  for (const effect of effects) {
    try {
      effect();
    } catch {
      // Publication succeeded; best-effort Recents or toast observers cannot undo it.
    }
  }
}

interface LoadedProjectMask {
  width: number;
  height: number;
  data: Float32Array;
}

interface LoadedProjectLayer {
  layer: Layer;
  bitmap: ImageBitmap | null;
  mask: LoadedProjectMask | null;
}

/** A write to a file, from its first byte until its outcome is published. `lost`: someone else took the file since. */
interface FileWrite {
  readonly handle: FileSystemFileHandle;
  lost: boolean;
}

/** Waits up to 30 s for a tab change or Ask variant to finish; the caller still checks what it finds. */
async function waitForDocumentIdle(tabIsBusy: () => boolean): Promise<boolean> {
  const busy = () => tabIsBusy() || useEditorStore.getState().automationDocumentIsolationActive;
  for (let tries = 0; tries < 600 && busy(); tries += 1) {
    await new Promise<void>((done) => { setTimeout(done, 50); });
  }
  return !busy();
}

export interface DocumentIOPorts {
  readonly activeDocumentTabIdRef: { readonly current: string };
  readonly documentTabsRef: { readonly current: readonly DocumentTabSession[] };
  readonly fileInputRef: MutableRefObject<HTMLInputElement | null>;
  readonly filePickerModeRef: MutableRefObject<FilePickerMode>;
  readonly pendingHandlesRef: MutableRefObject<Map<object, { readonly file?: File; readonly handle: FileSystemFileHandle }>>;
  /** Latest admitted token per Recents id; completion may persist only when current. */
  readonly latestRecentCaptureTokensRef: MutableRefObject<Map<string, object>>;
  /** Tokens whose matching Recents capture has not settled yet. */
  readonly activeRecentCaptureTokensRef: MutableRefObject<Set<object>>;
  /** Weak predecessor links for transitive failed-open restoration. */
  readonly recentCapturePredecessorsRef: MutableRefObject<WeakMap<object, object | undefined>>;
  /** Explicit lifecycle witness for every admitted Recent capture. */
  readonly recentCaptureStatesRef: MutableRefObject<Map<object, 'pending' | 'consumed'>>;
  readonly documentFileHandlesRef: MutableRefObject<Map<string, FileSystemFileHandle>>;
  readonly importProjectArchiveFile: (file: File) => Promise<void>;
  readonly isOpenable: (file: File) => boolean;
  readonly isOpenableName: (name: string) => boolean;
  readonly isProjectArchive: (file: Pick<File, 'name' | 'type'>) => boolean;
  readonly isPhotoshop: (file: Pick<File, 'name' | 'type'>) => boolean;
  readonly openImage: (file: File, mode?: FilePickerMode, options?: BatchOpenFileOptions) => Promise<boolean | void>;
  readonly openProject: (file: File, options?: BatchOpenFileOptions, writableHandle?: FileSystemFileHandle) => Promise<boolean | void>;
  readonly openOpenRaster: (file: File, options?: BatchOpenFileOptions) => Promise<boolean | void>;
  /** `layeredTiff` is a TIFF's Photoshop layers already read by `readTiffPhotoshopLayersFromFile`. */
  readonly openPhotoshop: (file: File, options?: BatchOpenFileOptions, layeredTiff?: ParsedPhotoshopDocument) => Promise<boolean | void>;
  readonly showToast: ShowNotification;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly librarySnapshotIdentityMatches: (
    liveDocument: EditorDocument | null,
    capturedDocument: EditorDocument,
    request: LibrarySnapshotCaptureRequest,
  ) => boolean;
  readonly remapImportedProjectIds: (document: EditorDocument) => {
    document: EditorDocument;
    sourceLayerIdByRuntimeId: ReadonlyMap<string, string>;
  };
  readonly assertSnapshotResourcePixels: (
    resource: { width: number; height: number; data: Uint8Array },
    width: number,
    height: number,
    label: string,
  ) => void;
  readonly snapshotRgbaToMask: (pixels: Uint8Array, width: number, height: number) => Float32Array;
  readonly runAsNewDocumentTab: (
    title: string,
    operation: (transitionToken: DocumentTransitionToken) => Promise<unknown>,
    options?: {
      origin?: DocumentTabSession['origin'];
      allowSessionByteCeiling?: boolean;
      retainBusyOnSuccess?: boolean;
      executionGateAlreadyOwned?: boolean;
      failureFeedback?: DocumentTabFailureFeedback;
      failureAction?: (error: unknown) => ToastAction | undefined;
      /** A batch open collects the failure for its one summary notice; no per-file notice is shown. */
      onFailure?: (error: unknown) => void;
      transitionToken?: DocumentTransitionToken;
      /** Runs under the acquired Web Lock/transition before the pending tab is published. */
      beforePending?: (transitionToken: DocumentTransitionToken, source: Readonly<{ document: EditorDocument | null; tabId: string }>) => Promise<void> | void;
      /** A checked publisher retains an uncertain publication for quarantine instead of ordinary rollback. */
      preserveFailedPublication?: () => boolean;
      /** Runs outside the tab transaction after a successful tab publication. */
      afterPublished?: () => void;
      onPermanentPublication?: (owner: DocumentTabTransitionOwner) => void;
    },
  ) => Promise<boolean>;
  /**
   * CR9 § 3A — the source-agnostic transient lease from the lifecycle hook, so
   * a Library snapshot can use the same fenced, guaranteed-discarded tab the
   * `File` path already uses.
   */
  readonly withTransientDocumentLease: <T>(
    open: (transitionToken: DocumentTransitionToken) => Promise<void>,
    callback: (lease: AutomationTransientDocumentLease) => Promise<T>,
    options?: { isolateDocument?: boolean; openFailureMessage?: string },
  ) => Promise<T>;
  readonly setLoadedDocument: (
    document: EditorDocument,
    options: { dirty?: boolean; savedProjectName?: string | null; transitionToken?: DocumentTransitionToken; initialSavedSelections?: readonly SavedSelection[] },
  ) => void;
}

export interface DocumentIOActions {
  readonly openFileByMode: (file: File, mode: FilePickerMode, options?: OpenImageFileOptions, handle?: FileSystemFileHandle) => Promise<OpenFileResult>;
  readonly openFileList: (files: File[], options?: OpenFileListOptions, handles?: readonly (FileSystemFileHandle | null)[]) => Promise<void>;
  readonly openFolderPicker: () => Promise<void>;
  readonly openFilePicker: () => Promise<void>;
  readonly openRecentEntry: (entry: RecentFileEntry) => Promise<void>;
  readonly handleCanvasDrop: (
    files: File[],
    handlePromises: Array<Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>>,
  ) => Promise<void>;
  readonly openPickedFiles: (files: File[], mode: FilePickerMode) => Promise<void>;
  /** Swap the active raster layer's pixels, keeping its transform, mask, styles, and stacking. */
  readonly replaceLayerContents: (file: File) => Promise<void>;
  readonly captureLibrarySnapshot: (
    fidelity: SnapshotFidelity,
    requestOrDocumentId?: string | LibrarySnapshotCaptureRequest,
  ) => Promise<AuthoritativeSavedProjectDocumentSnapshot>;
  readonly openLibrarySnapshotInTab: (tileDocumentId: string, title: string, options?: { preserveHubOnOpen?: boolean }) => Promise<OpenLibrarySnapshotResult>;
  readonly withTransientLibrarySnapshotDocument: <T>(
    request: { readonly tileDocumentId: string; readonly title: string },
    callback: (lease: AutomationTransientDocumentLease) => Promise<T>,
    options?: { isolateDocument?: boolean; preserveHubOnOpen?: boolean },
  ) => Promise<T>;
  readonly openDocumentInTab: (document: EditorDocument, title: string) => Promise<void>;
}


export interface DocumentLifecyclePorts {
  readonly ensureRendererReady?: () => Promise<void>;
  readonly document: EditorDocument | null;
  readonly activeDocumentTabIdRef: { current: string };
  readonly activeSpatialContentAwareFillLeaseRef: { current: AutomationTransientDocumentLease | null };
  readonly activeSpatialDocumentIsolationRef: {
    current: { lease: AutomationTransientDocumentLease; token: DocumentIsolationToken } | null;
  };
  /** Hands a chosen save file to Recents so it reopens without asking again. */
  readonly pendingHandlesRef?: MutableRefObject<Map<object, { readonly file?: File; readonly handle: FileSystemFileHandle }>>;
  readonly captureRecentAssetRef: MutableRefObject<(name: string, kind: RecentFileKind, token?: object) => void>;
  readonly latestRecentCaptureTokensRef: MutableRefObject<Map<string, object>>;
  readonly activeRecentCaptureTokensRef: MutableRefObject<Set<object>>;
  readonly recentCapturePredecessorsRef: MutableRefObject<WeakMap<object, object | undefined>>;
  readonly recentCaptureStatesRef: MutableRefObject<Map<object, 'pending' | 'consumed'>>;
  readonly cloneRef: MutableRefObject<CloneSession | null>;
  readonly closeLoadedProjectLayers: (layers: LoadedProjectLayer[]) => void;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly confirmDiscardIfNeeded: () => Promise<boolean>;
  readonly deferHeavyWorkRef: { readonly current: { readonly size: number } };
  readonly dirtyRef: MutableRefObject<boolean>;
  readonly documentTabsRef: { current: DocumentTabSession[] };
  readonly documentFileHandlesRef: MutableRefObject<Map<string, FileSystemFileHandle>>;
  readonly documentFileHandleDocumentsRef: MutableRefObject<Map<string, EditorDocument>>;
  /** Per-tab serialization prevents an older archive from winning a later save. */
  readonly saveInFlightRef: MutableRefObject<Set<string>>;
  readonly fileInputRef: MutableRefObject<HTMLInputElement | null>;
  readonly filePickerModeRef: MutableRefObject<FilePickerMode>;
  readonly inlineTextEditRef: MutableRefObject<InlineTextEditState | null>;
  readonly interactionRef: MutableRefObject<CanvasInteraction>;
  readonly isPhotoshop: (file: Pick<File, 'name' | 'type'>) => boolean;
  readonly liquifyRef: MutableRefObject<LiquifySession | null>;
  readonly moveRef: MutableRefObject<MoveSession | null>;
  readonly normalizeProjectFileName: (name: string) => string;
  readonly onSampleLayersHydrated?: () => void;
  readonly remapImportedProjectIds: (document: EditorDocument) => {
    document: EditorDocument;
    sourceLayerIdByRuntimeId: ReadonlyMap<string, string>;
  };
  readonly setCloseDocumentRequest: (request: CloseDocumentRequest | null) => void;
  readonly saveLinkedProject?: LinkedProjectSaveAction;
  readonly showToast: ShowNotification;
  readonly sourceDocumentDraftIsActive: () => boolean;
  readonly sourceDocumentEditIsActive: () => boolean;
  readonly strokeRef: MutableRefObject<StrokeSession | null>;
  readonly tabOperationBusyRef: { current: boolean };
  readonly tabTransitionRef: { current: boolean };
}

// ── 2. Editor Chrome Busy Bridge ──────────────────────────────────────────────

/**
 * A single photo opened from the Hub is shown there at once (`hubOpeningPhotoStore`); multi-file, folder and
 * project opens keep the Hub's status line. Settle with `settleHubPhotoOpen` in a `finally`.
 */
function beginHubPhotoOpen(files: readonly File[]): object | null {
  const state = useEditorStore.getState();
  return files.length === 1 && imageImportIntent(state) === 'open' && state.hubOpen ? beginHubOpeningPhoto(files[0]!) : null;
}

/** A closed Hub means the editor took over: the stage keeps the picture until its first frame. */
function settleHubPhotoOpen(token: object | null): void {
  settleHubOpeningPhoto(token, !useEditorStore.getState().hubOpen);
}

function publishDocumentTabsBusyToEditorChrome(busy: boolean): void {
  const chrome = globalThis.document.querySelector<HTMLElement>('.app-chrome');
  if (!chrome) return;
  if (busy) {
    chrome.dataset.documentTabsBusy = 'true';
    chrome.setAttribute('inert', '');
    return;
  }
  delete chrome.dataset.documentTabsBusy;
  if (!useEditorStore.getState().automationDocumentIsolationActive) chrome.removeAttribute('inert');
}

// ── 3. Document Lifecycle Closure ─────────────────────────────────────────────

export function useDocumentLifecycle(ports: DocumentLifecyclePorts) {
  const {
    ensureRendererReady,
    activeDocumentTabIdRef,
    activeSpatialContentAwareFillLeaseRef,
    activeSpatialDocumentIsolationRef,
    pendingHandlesRef,
    captureRecentAssetRef,
    latestRecentCaptureTokensRef,
    activeRecentCaptureTokensRef,
    recentCapturePredecessorsRef,
    recentCaptureStatesRef,
    closeLoadedProjectLayers,
    compositorRef,
    confirmDiscardIfNeeded,
    deferHeavyWorkRef,
    dirtyRef,
    documentTabsRef,
    documentFileHandlesRef,
    documentFileHandleDocumentsRef,
    saveInFlightRef,
    fileInputRef,
    filePickerModeRef,
    inlineTextEditRef,
    isPhotoshop: isPhotoshopFileCandidate,
    normalizeProjectFileName,
    onSampleLayersHydrated,
    remapImportedProjectIds,
    setCloseDocumentRequest,
    saveLinkedProject,
    showToast,
    sourceDocumentDraftIsActive,
    sourceDocumentEditIsActive,
    tabOperationBusyRef,
    tabTransitionRef,
  } = ports;
  // Opening and switching publish their result for the newly installed document.
  const showInstalledDocumentToast = useCallback<ShowNotification>((message, tone = 'info', action, details, policy) => {
    showToast(message, tone, action, details, policy ?? operationNotificationPolicy(useEditorStore.getState().document?.id ?? null, tone));
  }, [showToast]);
  // The photo on the canvas is the confirmation of an open; this is for the panel and a screen reader.
  const noteOpened = useCallback((message: string) => {
    showToast(message, 'success', undefined, undefined, quietNotificationPolicy(useEditorStore.getState().document?.id ?? null));
  }, [showToast]);
  const reportRecoveryCleanupFailure = useCallback((retry: (() => void) | null) => {
    showToast(recoveryCleanupFailureMessage(), 'error', retry ? {
      label: recoveryCleanupRetryLabel,
      run: retry,
    } : undefined);
  }, [showToast]);
  // The document a tab shows right now: the editor's for the active tab, the parked session's otherwise.
  const liveTabDocument = useCallback((tabId: string) => {
    const document = (activeDocumentTabIdRef.current === tabId
      ? useEditorStore.getState().document
      : documentTabsRef.current.find((tab) => tab.id === tabId)?.session?.document) ?? null;
    return { document, savedSelections: document ? useEditorStore.getState().savedSelectionsForDocument(document.id) : undefined };
  }, [activeDocumentTabIdRef, documentTabsRef]);
  // Decided inside the delete: a checkpoint of edits made after the save is never removed.
  const tabStillShowsItsSave = useCallback((tabId: string) => () => {
    const live = liveTabDocument(tabId);
    return recoverySavepointCovers(tabId, live.document, live.savedSelections);
  }, [liveTabDocument]);
  // A Library project save keeps the tab dirty, so the checkpoint writer would
  // keep offering it after a quit. Record the savepoint as each save lands and
  // remove a checkpoint only while the tab still shows the saved document.
  useEffect(() => useProjectCollectionSaveStore.subscribe(() => {
    const projects = useLibraryStore.getState().projects;
    for (const tab of documentTabsRef.current) {
      const { document, savedSelections } = liveTabDocument(tab.id);
      // A tab whose file was emptied already has a savepoint for this document, one that no longer counts.
      if (!document || (hasRecoverySavepoint(tab.id, document) && !recoveryCopyIsHeld(tab.id)) || !readProjectCollectionSave(document, projects)) continue;
      // A Library snapshot stores no named selections: while the tab has any,
      // the checkpoint stays (and keeps being written) as their only copy.
      noteRecoverySavepoint(tab.id, document, {
        storesSavedSelections: false,
        stillSaved: () => readProjectCollectionSave(document, useLibraryStore.getState().projects) !== null,
      });
      if (!savedSelections?.length) releaseRecoveryCopy(tab.id, 'file-lost');
      void cleanupRecoveryCheckpoint(tab.id, null, tabStillShowsItsSave(tab.id));
    }
  }), [documentTabsRef, liveTabDocument, tabStillShowsItsSave]);
  const commitDocumentChange = useEditorStore((state) => state.commitDocumentChange);
  const markDocumentSaved = useEditorStore((state) => state.markDocumentSaved);
  const rememberRecentFile = useEditorStore((state) => state.rememberRecentFile);
  const setDocument = useEditorStore((state) => state.setDocument);
  const setHubOpen = useEditorStore((state) => state.setHubOpen);
  const setViewport = useEditorStore((state) => state.setViewport);
  const setDocumentTabsBusy = useDocumentTabsStore((state) => state.setBusy);
  // A close prompt is an asynchronous capability boundary. Keep one promise
  // per tab so a second close cannot replace the first dialog resolver.
  // There is one rendered Close Document dialog, so only one close decision
  // may be pending globally. Per-tab guards still let a different tab replace
  // its resolver and strand the first caller.
  const closeInFlightRef = useRef(false);
  /**
   * What a save or a close must know, with no wait in between, before it calls work saved or deletes its copy:
   * which files are being written, which reports of a replaced file are still being compared, and how often each
   * tab lost its file.
   */
  const fileWritesRef = useRef(new Map<string, FileWrite>());
  const fileChecksRef = useRef(new Set<Promise<void>>());
  const fileLossesRef = useRef(new Map<string, number>());
  /** Resolves with no comparison left running. Decide in the same turn: the next message may start another. */
  const waitForFileChecks = useCallback(async (): Promise<void> => {
    while (fileChecksRef.current.size > 0) await Promise.allSettled(fileChecksRef.current);
  }, []);
  const layeredExportAttemptRef = useRef<object | null>(null);
  const releaseTabBusy = useCallback(() => {
    // Each facade setter can synchronously notify Zustand subscribers. Attempt
    // every inverse projection even when an earlier one throws, then surface
    // the first failure only after no local flag has been left untouched.
    let firstError: unknown = null;
    const attempt = (operation: () => void) => {
      try { operation(); } catch (error) { if (firstError === null) firstError = error; }
    };
    attempt(() => { tabTransitionRef.current = false; });
    // The canvas removes a tab change's preview picture only on a present made after the change has ended. The
    // arriving photo is usually presented while the change still holds the fence, so ask for one more present here;
    // without it the preview stays over the real photo until something else redraws the canvas.
    attempt(() => { dirtyRef.current = true; });
    attempt(() => { tabOperationBusyRef.current = false; });
    attempt(() => { publishDocumentTabsBusyToEditorChrome(false); });
    attempt(() => { setDocumentTabsBusy(false); });
    if (firstError !== null) throw firstError;
  }, [dirtyRef, setDocumentTabsBusy, tabOperationBusyRef, tabTransitionRef]);
  const acquireTabBusy = useCallback(() => {
    try {
      tabOperationBusyRef.current = true;
      tabTransitionRef.current = true;
      setDocumentTabsBusy(true);
      publishDocumentTabsBusyToEditorChrome(true);
    } catch (error) {
      try { releaseTabBusy(); } catch { /* Preserve acquisition failure. */ }
      throw error;
    }
  }, [releaseTabBusy, setDocumentTabsBusy, tabOperationBusyRef, tabTransitionRef]);
  const commitDocumentTabState = useCallback((tabs: DocumentTabSession[], activeTabId = activeDocumentTabIdRef.current) => {
    useDocumentTabsStore.getState().publish(tabs, activeTabId);
  }, [activeDocumentTabIdRef]);
  const setLoadedDocument = useCallback(
    (
      nextDocument: EditorDocument,
      options?: {
        dirty?: boolean;
        savedProjectName?: string | null;
        startContext?: 'blank-canvas' | null;
        transitionToken?: DocumentTransitionToken;
        initialSavedSelections?: readonly SavedSelection[];
        /** What the document was opened from, so a display reset before its first checkpoint can rebuild it. */
        reopenSource?: ContextReopenSource;
      },
    ) => {
      // A backing handle names a particular opened archive, not merely a tab.
      // Replacing a tab's document must retire it before publication so an
      // image/Library/sample opened into that tab can never overwrite the old
      // `.gimpshop` file on its next Cmd+S. The project opener binds a fresh
      // handle only after this replacement succeeds.
      documentFileHandlesRef.current.delete(activeDocumentTabIdRef.current);
      documentFileHandleDocumentsRef.current.delete(activeDocumentTabIdRef.current);
      // Before publication, so the menu's first read of this document already knows its file. A tab that opens
      // unsaved (a recovery copy) was read from a file the person never saved.
      const opened = options?.reopenSource;
      recordSavedRevertFile(nextDocument.id, opened && 'file' in opened && !options?.dirty ? opened : null);
      setDocument(nextDocument, options);
      dirtyRef.current = true;
      // Kept in memory only, until a checkpoint covers the document (CanvasView prunes there).
      if (options?.reopenSource) recordContextReopenSource(nextDocument, options.reopenSource);
    },
    [activeDocumentTabIdRef, dirtyRef, documentFileHandleDocumentsRef, documentFileHandlesRef, setDocument],
  );

  const openImage = useCallback(
    async (
      file: File,
      mode: FilePickerMode = 'open',
      options: LifecycleOpenOptions = {},
      transitionToken?: DocumentTransitionToken,
    ) => {
      const compositor = compositorRef.current;

      if (!compositor || isPhotoshopFileCandidate(file)) {
        return;
      }
      if (!isSupportedImageFile(file)) throw new FileOpenRefusal(unsupportedOpenFileMessage(file), 'unsupported');
      await refuseCameraRaw(file);

      if (mode === 'open') {
        const confirmed = options.confirmDiscard === false ? true : await confirmDiscardIfNeeded();

        if (!confirmed) {
          return;
        }

        const interactiveHubOpen = (
          useEditorStore.getState().hubOpen
          && options.preserveHubOnOpen !== true
          && !options.executionGateAlreadyOwned
        ) || options.interactiveOpenFromHub === true;

        if (interactiveHubOpen) {
          warmEditorEntry();
        }

        const openedNotes = readOpenedImageNotes(file);
        const decoded: Awaited<ReturnType<typeof decodeToDocument>> = await decodeOrExplain(file, async () => (await import('@/lib/image/open')).decodeToDocument(
          file,
          compositor.resources,
          (layerId, source) => {
            compositor.uploadImageToLayer(layerId, source);
          },
          {
            maxTextureSize: compositor.caps.maxTextureSize,
            allowTextureLimitResize: options.allowTextureLimitResize,
            preserveExistingResources: tabTransitionRef.current,
            progressive: !options.executionGateAlreadyOwned && typeof compositor.uploadScaledImageToLayer === 'function',
            uploadPreviewToLayer: typeof compositor.uploadScaledImageToLayer === 'function'
              ? (layerId, source, targetWidth, targetHeight) => {
                  compositor.uploadScaledImageToLayer(layerId, source, targetWidth, targetHeight);
                }
              : undefined,
          },
        ));
        const extraNotes = await openedNotes;

        const { document: nextDocument, warning, resized, fullResolutionReady } = decoded;
        let publicationFailed = false;
        if (fullResolutionReady) {
          const primaryLayer = nextDocument.layers[0];
          const residentPreview = primaryLayer ? compositor.resources.getTexture?.(primaryLayer.id) : null;
          const previewWitness = primaryLayer && typeof compositor.captureLayerResourceWitness === 'function'
            ? compositor.captureLayerResourceWitness(
                primaryLayer.id,
                residentPreview?.width ?? primaryLayer.size.w,
                residentPreview?.height ?? primaryLayer.size.h,
              )
            : null;
          const upgrade = fullResolutionReady.then((full) => {
            if (!full) {
              if (publicationFailed) return;
              throw new Error(FULL_RESOLUTION_COPY.failed);
            }
            try {
              if (publicationFailed) return;
              const liveCompositor = compositorRef.current;
              if (!liveCompositor || liveCompositor !== compositor || liveCompositor.isContextLost()) {
                throw new Error(FULL_RESOLUTION_COPY.failed);
              }
              if (
                previewWitness
                && typeof liveCompositor.layerResourceWitnessMatches === 'function'
                && !liveCompositor.layerResourceWitnessMatches(previewWitness)
              ) {
                throw new Error(FULL_RESOLUTION_COPY.failed);
              }
              const documentStillPresent = useEditorStore.getState().document?.id === nextDocument.id
                || documentTabsRef.current.some((tab) => tab.session?.document?.id === nextDocument.id);
              if (!documentStillPresent) {
                return;
              }
              liveCompositor.uploadImageToLayer(full.layerId, full.bitmap);
              dirtyRef.current = true;
            } finally {
              full.close();
            }
          });
          registerPendingFullResolutionUpgrade(nextDocument.id, upgrade);
          void upgrade.catch(() => showToast(FULL_RESOLUTION_COPY.failed, 'error', undefined, undefined, operationNotificationPolicy(nextDocument.id, 'error')));
        }
        try {
          await options.beforeRepairPublication?.();
          if (options.repairPublicationStillAllowed && !options.repairPublicationStillAllowed()) throw new Error('The document tab could not be opened.');
          flushSync(() => announceAskPhotoOpened(nextDocument.id));
          setLoadedDocument(nextDocument, {
            dirty: false,
            savedProjectName: null,
            transitionToken,
            reopenSource: { kind: 'image', file, allowTextureLimitResize: options.allowTextureLimitResize },
          });
        } catch (error) {
          publicationFailed = true;
          forgetFullResolutionUpgrade(nextDocument.id);
          for (const layer of nextDocument.layers) {
            compositor.disposeLayerResource(layer.id);
          }
          throw error;
        }

        deferOpenPublication(options, () => {
          if (options.recordRecent !== false) {
            rememberRecentFile(file.name, 'image');
            captureRecentAssetRef.current(file.name, 'image', options.recentCaptureToken);
          }
          if (resized) options.onOpenedSmallerCopy?.(file.name);
          const notice = withoutRepeatedDepthNote(joinNotes(warning, extraNotes));
          if (notice) {
            showToast(notice, 'info', undefined, undefined, resized
              ? { subject: { kind: 'document', documentId: nextDocument.id }, ending: { kind: 'dismissed' } }
              : operationNotificationPolicy(nextDocument.id, 'info'));
          }
        });

        return;
      }

      const currentDocument = useEditorStore.getState().document;

      if (!currentDocument) {
        await openImage(file, 'open', options, transitionToken);
        return;
      }
      if (sourceDocumentEditIsActive()) {
        throw new FileOpenRefusal(useEditorStore.getState().effectDraft ? EFFECT_DRAFT_COPY.blocked : useEditorStore.getState().opacityDraft ? LAYER_OPACITY_DRAFT_COPY.blocked : 'Finish or cancel the active edit before placing an image.');
      }
      const documentWitness = {
        document: currentDocument,
        id: currentDocument.id,
        revision: currentDocument.revision,
      };

      // Byte admission before decode/upload: probe the fitted source size the
      // placed layer would retain and refuse before any texture exists. The
      // refusal throws like the neighbouring place guards, and every caller
      // surfaces the message as an error toast.
      const placedSourceSize = await decodeOrExplain(file, async () => (await import('@/lib/image/open')).probePlacedImageSourceSize(file, compositor.caps.maxTextureSize));
      const placeAdmission = admitDocumentByteGrowth({
        beforeDocument: currentDocument,
        afterDocument: {
          ...currentDocument,
          layers: [
            ...currentDocument.layers,
            createRasterLayer({ name: 'Placed image', width: placedSourceSize.width, height: placedSourceSize.height }),
          ],
        },
        historyBytes: useEditorStore.getState().history.estimatedMemoryBytes,
        history: useEditorStore.getState().history,
      });

      if (!placeAdmission.admitted) {
        throw new FileOpenRefusal(placeAdmission.refusal.message);
      }

      const openedNotes = readOpenedImageNotes(file);
      const { layer, warning } = await decodeOrExplain(file, async () => (await import('@/lib/image/open')).decodeToLayer(
        file,
        compositor.resources,
        (layerId, source) => {
          compositor.uploadImageToLayer(layerId, source);
        },
        {
          x: Math.round((currentDocument.width - Math.min(currentDocument.width, compositor.caps.maxTextureSize)) * 0.5),
          y: Math.round((currentDocument.height - Math.min(currentDocument.height, compositor.caps.maxTextureSize)) * 0.5),
        },
        // The admission probe above already read this File's natural size; hand it
        // back so the decode reuses it instead of loading the header a second time.
        { maxTextureSize: compositor.caps.maxTextureSize, probe: placedSourceSize },
      ));
      const extraNotes = await openedNotes;
      if (sourceDocumentEditIsActive()) {
        compositor.disposeLayerResource(layer.id);
        throw new FileOpenRefusal(useEditorStore.getState().effectDraft ? EFFECT_DRAFT_COPY.blocked : useEditorStore.getState().opacityDraft ? LAYER_OPACITY_DRAFT_COPY.blocked : 'Finish or cancel the active edit before placing an image.');
      }
      const liveDocument = useEditorStore.getState().document;
      if (
        liveDocument !== documentWitness.document ||
        liveDocument.id !== documentWitness.id ||
        liveDocument.revision !== documentWitness.revision
      ) {
        compositor.disposeLayerResource(layer.id);
        throw new FileOpenRefusal('The document changed while the image was being placed. Try again.');
      }
      const parentId = parentForNewLayer(currentDocument);
      const insertIndex = insertionIndexAboveActive(currentDocument, parentId);
      const layers = [...currentDocument.layers];
      // Like Photoshop's Place, an image larger than the canvas is scaled to fit
      // inside it. Only the display size changes: the source pixels stay at full
      // resolution, so scaling the layer back up loses nothing.
      const { viewport, canvasSize } = useEditorStore.getState();
      const placement = options.pasted
        ? pastePlacement({ document: currentDocument, image: layer.size, viewport, canvasSize, copied: lastCopiedRegion() })
        : centredPlacement(currentDocument, layer.size, undefined, options.placeWithin);
      layers.splice(insertIndex, 0, {
        ...layer,
        parentId,
        name: layer.name === PASTED_IMAGE_NAME ? pastedImageName(currentDocument.layers) : layer.name,
        sourceSize: layerSourceSize(layer),
        size: placement.size,
        offset: placement.offset,
      });
      const deferredPublication: OpenPublicationEffect[] = [];
      if (options.recordRecent !== false) {
        deferredPublication.push(() => { rememberRecentFile(file.name, 'image'); });
        deferredPublication.push(() => { captureRecentAssetRef.current(file.name, 'image', options.recentCaptureToken); });
      }
      const scaledPercent = options.pasted && placement.scale < 1 ? Math.max(1, Math.floor(placement.scale * 100)) : null;
      if (warning || extraNotes.length > 0 || scaledPercent !== null) deferredPublication.push(() => {
        const notice = withoutRepeatedDepthNote(joinNotes(warning, extraNotes));
        if (notice) showToast(notice, 'info');
        else if (scaledPercent !== null) showToast(CLIPBOARD_PASTE_COPY.scaled(scaledPercent), 'info');
      });
      let commitWitness: ReturnType<typeof commitDocumentChange>;
      try {
        commitWitness = commitDocumentChange(
          options.pasted ? 'Paste image' : 'Place image',
          currentDocument,
          replaceLayers(currentDocument, layers, layer.id),
          { consumesFreshCanvas: true },
        );
      } catch (error) {
        compositor.disposeLayerResource(layer.id);
        throw error;
      }
      const publishedDocument = useEditorStore.getState().document;
      if (
        commitWitness
        && commitWitness.documentId === documentWitness.id
        && commitWitness.revision > documentWitness.revision
        && publishedDocument?.id === commitWitness.documentId
        && publishedDocument.revision === commitWitness.revision
      ) flushOpenPublicationEffects(deferredPublication);
    },
    [captureRecentAssetRef, commitDocumentChange, compositorRef, confirmDiscardIfNeeded, dirtyRef, documentTabsRef, isPhotoshopFileCandidate, rememberRecentFile, setLoadedDocument, showToast, sourceDocumentEditIsActive, tabTransitionRef],
  );

  const openProject = useCallback(
    async (file: File, runtimeOptions: OpenProjectRuntimeOptions = {}) => {
      const compositor = compositorRef.current;

      if (!compositor) {
        return;
      }

      const confirmed = await confirmDiscardIfNeeded();

      if (!confirmed) {
        return;
      }

      const { parseGimpshopProject, projectAssetBlob } = await import('@/lib/project/gimpshop');
      const project = await parseGimpshopProject(file);
      assertDocumentFitsTextureLimit(project.document, compositor.caps.maxTextureSize);
      const runtimeProject = remapImportedProjectIds(project.document);
      const layerAssets = new Map(project.manifest.layers.map((layer) => [layer.id, layer]));
      const loadedLayers: LoadedProjectLayer[] = [];
      let selection: Selection | null = null;

      try {
        for (const layer of runtimeProject.document.layers) {
          if (layer.type !== 'raster' && !layer.hasMask) {
            continue;
          }

          const sourceLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
          const manifestLayer = sourceLayerId ? layerAssets.get(sourceLayerId) : undefined;
          const asset = manifestLayer?.rasterAsset;
          let bitmap = layer.type === 'raster' && asset
            ? await createImageBitmap(projectAssetBlob(project, asset), {
                colorSpaceConversion: 'none',
                imageOrientation: 'from-image',
                premultiplyAlpha: 'none',
              })
            : null;

          try {
            const sourceSize = layerSourceSize(layer);

            if (bitmap) {
              assertLayerAssetFitsTextureLimit(layer, bitmap, compositor.caps.maxTextureSize);

              if (bitmap.width !== sourceSize.w || bitmap.height !== sourceSize.h) {
                throw new Error(`Project layer "${layer.name}" source dimensions do not match its pixel asset.`);
              }
            }

            const maskAsset = manifestLayer?.maskAsset;
            const maskImage = layer.hasMask && maskAsset
              ? await decodeBlobToImageData(projectAssetBlob(project, maskAsset))
              : null;

            if (maskImage) {
              assertLayerAssetFitsTextureLimit(layer, maskImage, compositor.caps.maxTextureSize, 'mask');

              if (maskImage.width !== sourceSize.w || maskImage.height !== sourceSize.h) {
                throw new Error(`Project mask "${layer.name}" source dimensions do not match its layer.`);
              }
            }

            loadedLayers.push({
              layer,
              bitmap,
              mask: maskImage
                ? {
                    width: maskImage.width,
                    height: maskImage.height,
                    data: imageDataToMask(maskImage),
                  }
                : null,
            });
            bitmap = null;
          } finally {
            bitmap?.close();
          }
        }

        const selectionManifest = project.manifest.document.selection;

        if (selectionManifest) {
          const selectionLimitError = textureLimitError(
            selectionManifest,
            compositor.caps.maxTextureSize,
            'Project selection mask',
          );

          if (selectionLimitError) {
            throw new TextureLimitError(selectionLimitError);
          }
        }

        selection = selectionManifest
          ? createSelectionFromMask(
              selectionManifest.width,
              selectionManifest.height,
              imageDataToMask(await decodeBlobToImageData(projectAssetBlob(project, selectionManifest.asset))),
              selectionManifest.feather,
            )
          : null;
      } catch (error) {
        closeLoadedProjectLayers(loadedLayers);
        throw error;
      }

      const createdResourceIds = new Set<string>();

      try {
        if (!tabTransitionRef.current) {
          compositor.resources.disposeAll();
        }

        for (const loadedLayer of loadedLayers) {
          createdResourceIds.add(loadedLayer.layer.id);
          compositor.resources.createLayerSourceTexture(loadedLayer.layer);

          if (loadedLayer.bitmap) {
            compositor.uploadImageToLayer(loadedLayer.layer.id, loadedLayer.bitmap);
          } else {
            compositor.clearLayer(loadedLayer.layer.id, [0, 0, 0, 0]);
          }

          if (loadedLayer.mask) {
            compositor.resources.uploadMaskDataTopDown(
              loadedLayer.layer.id,
              loadedLayer.mask.width,
              loadedLayer.mask.height,
              loadedLayer.mask.data,
            );
          }
        }

        setLoadedDocument(
          { ...runtimeProject.document, selection },
          {
            dirty: runtimeOptions.dirty ?? false,
            savedProjectName: runtimeOptions.savedProjectName === undefined
              ? file.name
              : runtimeOptions.savedProjectName,
            startContext: runtimeOptions.startContext ?? null,
            transitionToken: runtimeOptions.transitionToken,
            initialSavedSelections: project.savedSelections,
            reopenSource: { kind: 'project', file },
          },
        );
        setViewport(project.viewport);

        deferOpenPublication(runtimeOptions, () => {
          if (runtimeOptions.recordRecent !== false && runtimeOptions.rememberRecent !== false) {
            rememberRecentFile(file.name, 'project');
            captureRecentAssetRef.current(file.name, 'project', runtimeOptions.recentCaptureToken);
          }
          if (runtimeOptions.announce !== false) noteOpened('Opened ' + file.name);
        });
      } catch (error) {
        for (const resourceId of createdResourceIds) {
          compositor.disposeLayerResource(resourceId);
        }
        throw error;
      } finally {
        closeLoadedProjectLayers(loadedLayers);
      }
    },
    [captureRecentAssetRef, closeLoadedProjectLayers, compositorRef, confirmDiscardIfNeeded, remapImportedProjectIds, rememberRecentFile, setLoadedDocument, setViewport, tabTransitionRef, noteOpened],
  );

  const openOpenRaster = useCallback(
    async (file: File, options: LifecycleOpenOptions = {}, transitionToken?: DocumentTransitionToken) => {
      const compositor = compositorRef.current;

      if (!compositor) {
        return;
      }

      const confirmed = await confirmDiscardIfNeeded();

      if (!confirmed) {
        return;
      }

      const { openRasterWarningSummary, parseOpenRasterFile } = await import('@/lib/project/openRaster');
      const project = await parseOpenRasterFile(file);
      assertDocumentFitsTextureLimit(project.document, compositor.caps.maxTextureSize);
      const runtimeProject = remapImportedProjectIds(project.document);
      const loadedLayers: LoadedProjectLayer[] = [];

      try {
        for (const layer of runtimeProject.document.layers) {
          if (layer.type !== 'raster') {
            continue;
          }

          const sourceLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
          const asset = sourceLayerId ? project.layerAssets[sourceLayerId] : undefined;

          if (!asset) {
            throw new Error(`OpenRaster layer "${layer.name}" is missing its source asset.`);
          }

          const bytes = project.files[asset];

          if (!bytes) {
            throw new Error(`OpenRaster asset "${asset}" is missing.`);
          }

          const bitmap = await (await import('@/lib/image/open')).decodeBlobToSrgbBitmap(
            new Blob([uint8ArrayToArrayBuffer(bytes)], { type: 'image/png' }),
          );
          const sourceSize = layerSourceSize(layer);
          assertLayerAssetFitsTextureLimit(layer, bitmap, compositor.caps.maxTextureSize);

          if (bitmap.width !== sourceSize.w || bitmap.height !== sourceSize.h) {
            bitmap.close();
            throw new Error(`OpenRaster layer "${layer.name}" source dimensions do not match its pixel asset.`);
          }

          loadedLayers.push({ layer, bitmap, mask: null });
        }
      } catch (error) {
        closeLoadedProjectLayers(loadedLayers);
        throw error;
      }

      const createdResourceIds = new Set<string>();

      try {
        if (!tabTransitionRef.current) {
          compositor.resources.disposeAll();
        }

        for (const loadedLayer of loadedLayers) {
          createdResourceIds.add(loadedLayer.layer.id);
          compositor.resources.createLayerSourceTexture(loadedLayer.layer);

          if (loadedLayer.bitmap) {
            compositor.uploadImageToLayer(loadedLayer.layer.id, loadedLayer.bitmap);
          }
        }

        setLoadedDocument(runtimeProject.document, { dirty: false, savedProjectName: null, transitionToken, reopenSource: { kind: 'openraster', file } });
        const warningSummary = openRasterWarningSummary(project.warnings);
        deferOpenPublication(options, () => {
          if (options.recordRecent !== false) {
            rememberRecentFile(file.name, 'project');
            captureRecentAssetRef.current(file.name, 'project', options.recentCaptureToken);
          }
          showInstalledDocumentToast(
            warningSummary ? `Opened ${file.name} · ${warningSummary}` : `Opened ${file.name}`,
            warningSummary ? 'info' : 'success',
          );
        });
      } catch (error) {
        for (const resourceId of createdResourceIds) {
          compositor.disposeLayerResource(resourceId);
        }
        throw error;
      } finally {
        closeLoadedProjectLayers(loadedLayers);
      }
    },
    [captureRecentAssetRef, closeLoadedProjectLayers, compositorRef, confirmDiscardIfNeeded, remapImportedProjectIds, rememberRecentFile, setLoadedDocument, tabTransitionRef, showInstalledDocumentToast],
  );

  const openPhotoshop = useCallback(
    async (file: File, options: LifecycleOpenOptions = {}, transitionToken?: DocumentTransitionToken, layeredTiff?: ParsedPhotoshopDocument) => {
      const compositor = compositorRef.current;

      // A layered TIFF arrives already read (and composite-checked) by the TIFF layer reader; it keeps
      // the image recent-file kind its flat open would record.
      if (!compositor || (!layeredTiff && !isPhotoshopFileCandidate(file))) {
        return;
      }
      const recentKind: RecentFileKind = layeredTiff ? 'image' : 'project';

      const confirmed = await confirmDiscardIfNeeded();

      if (!confirmed) {
        return;
      }

      const photoshop = await loadPhotoshop();

      if (file.size > photoshop.MAX_PHOTOSHOP_FILE_BYTES) {
        throw new FileOpenRefusal(IO_COPY.largePhotoshop);
      }

      const content = await file.arrayBuffer();
      const sourceProvenancePromise = createRasterSourceProvenance(file, 'open', content);
      const project = layeredTiff ?? photoshop.parsePhotoshopBuffer(new Uint8Array(content), { sourceName: file.name });
      assertDocumentFitsTextureLimit(project.document, compositor.caps.maxTextureSize);
      const sourceProvenance = await sourceProvenancePromise;

      const sourceDocument: EditorDocument = {
        ...project.document,
        layers: project.document.layers.map((layer) => (
          layer.type === 'raster' ? { ...layer, sourceProvenance } : layer
        )),
      };
      const runtimeProject = remapImportedProjectIds(sourceDocument);
      const nextDocument = runtimeProject.document;

      for (const layer of nextDocument.layers) {
        if (layer.type !== 'raster' && !layer.hasMask) {
          continue;
        }

        const sourceSize = layerSourceSize(layer);
        const sourceLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);

        if (layer.type === 'raster') {
          const asset = sourceLayerId ? project.layerAssets[sourceLayerId] : undefined;

          if (!asset) {
            throw new Error(`PSD layer "${layer.name}" is missing its decoded pixel asset.`);
          }

          assertLayerAssetFitsTextureLimit(layer, asset, compositor.caps.maxTextureSize);

          if (asset.width !== sourceSize.w || asset.height !== sourceSize.h) {
            throw new Error(`PSD layer "${layer.name}" source dimensions do not match its decoded pixels.`);
          }
        }

        const mask = sourceLayerId ? project.maskAssets[sourceLayerId] : undefined;

        if (mask && (mask.width !== sourceSize.w || mask.height !== sourceSize.h)) {
          throw new Error(`PSD mask "${layer.name}" source dimensions do not match its layer.`);
        }

        if (mask) {
          assertLayerAssetFitsTextureLimit(layer, mask, compositor.caps.maxTextureSize, 'mask');
        }
      }

      if (!tabTransitionRef.current) {
        compositor.resources.disposeAll();
      }

      const createdResourceIds = new Set<string>();

      try {
        for (const layer of nextDocument.layers) {
          const sourceLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
          const mask = sourceLayerId ? project.maskAssets[sourceLayerId] : undefined;

          if (layer.type !== 'raster') {
            if (mask) {
              createdResourceIds.add(layer.id);
              ensureSnapshotMaskLayerResource(compositor.resources, layer);
              compositor.resources.uploadMaskDataTopDown(layer.id, mask.width, mask.height, mask.data);
            }
            continue;
          }

          const asset = sourceLayerId ? project.layerAssets[sourceLayerId] : undefined;

          if (!asset) {
            continue;
          }

          createdResourceIds.add(layer.id);
          compositor.uploadPixelsToLayer(layer.id, asset.width, asset.height, asset.data);

          if (mask) {
            compositor.resources.uploadMaskDataTopDown(layer.id, mask.width, mask.height, mask.data);
          }
        }

        setLoadedDocument(nextDocument, { dirty: false, savedProjectName: null, transitionToken, reopenSource: { kind: 'photoshop', file, layeredTiff: Boolean(layeredTiff) } });
      } catch (error) {
        for (const resourceId of createdResourceIds) {
          compositor.disposeLayerResource(resourceId);
        }
        throw error;
      }
      const warningSummary = photoshop.photoshopWarningSummary(project.warnings);
      const warningDetails = snapshotNotificationDetails(project.warnings);
      deferOpenPublication(options, () => {
        if (options.recordRecent !== false) {
          rememberRecentFile(file.name, recentKind);
          captureRecentAssetRef.current(file.name, recentKind, options.recentCaptureToken);
        }
        if (warningSummary) {
          showInstalledDocumentToast(`Opened ${file.name} · ${warningSummary}`, 'info', undefined, warningDetails);
        } else {
          noteOpened(`Opened ${file.name}`);
        }
      });
    },
    [captureRecentAssetRef, compositorRef, confirmDiscardIfNeeded, isPhotoshopFileCandidate, remapImportedProjectIds, rememberRecentFile, setLoadedDocument, tabTransitionRef, noteOpened, showInstalledDocumentToast],
  );

  const createNewDocument = useCallback(
    async ({ width, height, dpi, fill }: NewDocumentRequest, transitionToken?: DocumentTransitionToken) => {
      const compositor = compositorRef.current;

      if (!compositor) {
        return;
      }

      const confirmed = await confirmDiscardIfNeeded();

      if (!confirmed) {
        return;
      }

      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));

      if (
        !Number.isFinite(safeWidth) ||
        !Number.isFinite(safeHeight) ||
        safeWidth > compositor.caps.maxTextureSize ||
        safeHeight > compositor.caps.maxTextureSize
      ) {
        // Thrown, not toasted: a quiet return reads as a failed open, and the tab route then adds a
        // second notice blaming an empty or damaged file.
        throw new FileOpenRefusal(IO_COPY.canvasTooLarge(safeWidth, safeHeight, compositor.caps.maxTextureSize));
      }

      const layer = createRasterLayer({ name: 'Background', width: safeWidth, height: safeHeight });
      const nextDocument = createDocument({
        name: 'Untitled',
        width: safeWidth,
        height: safeHeight,
        dpi: Math.max(1, Math.round(dpi)),
        layers: [layer],
        activeLayerId: layer.id,
      });

      const fillColor = fill === 'white'
        ? [1, 1, 1, 1] as const
        : fill === 'foreground'
          ? rgbaToLinearTuple(hexToRgba(useEditorStore.getState().foregroundColor))
          : fill === 'background'
            ? rgbaToLinearTuple(hexToRgba(useEditorStore.getState().backgroundColor))
            : [0, 0, 0, 0] as const;

      if (!tabTransitionRef.current) {
        compositor.resources.disposeAll();
      }
      // The allocation is the admission. No fixed byte estimate refuses a New
      // Document; the texture either exists and takes its fill, or the request
      // is refused here, before the editor publishes the document. A failed
      // allocation leaves no half-made resource behind for the tab rollback.
      try {
        compositor.resources.createLayerTexture(layer.id, safeWidth, safeHeight);
        compositor.clearLayer(layer.id, fillColor);
      } catch {
        try { compositor.resources.dispose(layer.id); } catch { /* The refusal below still stands. */ }
        throw new FileOpenRefusal(`This device could not make a ${safeWidth} × ${safeHeight} px canvas. Try a smaller size.`);
      }
      setLoadedDocument(nextDocument, {
        dirty: true,
        savedProjectName: null,
        startContext: 'blank-canvas',
        transitionToken,
        reopenSource: { kind: 'blank', width: safeWidth, height: safeHeight, fill: [fillColor[0], fillColor[1], fillColor[2], fillColor[3]] },
      });
    },
    [compositorRef, confirmDiscardIfNeeded, setLoadedDocument, tabTransitionRef],
  );

  const createSample = useCallback(async (
    transitionToken?: DocumentTransitionToken,
  ) => {
    const compositor = compositorRef.current;

    if (!compositor) {
      return false;
    }

    const confirmed = await confirmDiscardIfNeeded();

    if (!confirmed) {
      return false;
    }

    if (!tabTransitionRef.current) {
      compositor.resources.disposeAll();
    }
    const sampleModule = await import('@/lib/image/sample');
    const sample = sampleModule.createSampleDocumentModel();
    const uploadToLayer = (layerId: string, source: TexImageSource) => {
      compositor.uploadImageToLayer(layerId, source);
    };
    const baseRaster = sample.rasterLayers[0];
    if (baseRaster) {
      sampleModule.uploadSampleLayer(compositor.resources, uploadToLayer, baseRaster);
    }

    const remainingRasters = sample.rasterLayers.slice(1);
    const remainingMasks = sample.maskLayers;
    const baseLayer = sample.document.layers[0];
    const hasRemainder = baseLayer !== undefined && (remainingRasters.length > 0 || remainingMasks.length > 0);
    const initialDocument: EditorDocument = hasRemainder
      ? {
          ...sample.document,
          layers: [{ ...baseLayer, effects: [] }],
          activeLayerId: baseLayer.id,
        }
      : sample.document;

    setLoadedDocument(initialDocument, { dirty: false, savedProjectName: null, transitionToken, reopenSource: { kind: 'sample' } });
    noteOpened('Opened the sample document');

    if (hasRemainder) {
      const hydrateRemainder = () => {
        if (compositorRef.current !== compositor || compositor.isContextLost()) {
          return;
        }
        const liveState = useEditorStore.getState();
        const liveDocument = liveState.document;
        if (!liveDocument || liveDocument.id !== sample.document.id) {
          return;
        }
        for (const raster of remainingRasters) {
          sampleModule.uploadSampleLayer(compositor.resources, uploadToLayer, raster);
        }
        for (const mask of remainingMasks) {
          sampleModule.uploadSampleMask(compositor.resources, mask);
        }

        const mergeSampleIntoDocument = (doc: EditorDocument): EditorDocument => {
          const baseIndex = doc.layers.findIndex((layer) => layer.id === baseLayer.id);
          const existingIds = new Set(doc.layers.map((layer) => layer.id));
          const extraLayers = sample.document.layers.slice(1).filter((layer) => !existingIds.has(layer.id));
          const mergedLayers = doc.layers.map((layer) => {
            if (layer.id !== baseLayer.id) return layer;
            const existingEffectIds = new Set(layer.effects.map((effect) => effect.id));
            const missingEffects = baseLayer.effects.filter((effect) => !existingEffectIds.has(effect.id));
            return missingEffects.length > 0
              ? { ...layer, effects: [...missingEffects, ...layer.effects] }
              : layer;
          });
          if (extraLayers.length > 0) {
            const insertAt = baseIndex >= 0 ? baseIndex + 1 : mergedLayers.length;
            mergedLayers.splice(insertAt, 0, ...extraLayers);
          }
          const keepUserSelection = doc.activeLayerId !== baseLayer.id;
          return {
            ...doc,
            layers: mergedLayers,
            activeLayerId: keepUserSelection ? doc.activeLayerId : sample.document.activeLayerId,
          };
        };

        useEditorStore.setState((state) => {
          if (!state.document || state.document.id !== sample.document.id) {
            return {};
          }
          const nextDoc = mergeSampleIntoDocument(state.document);
          const nextActiveId = nextDoc.activeLayerId;
          const keepSelection = state.document.activeLayerId !== baseLayer.id;
          const wrapHistoryCommand = (cmd: typeof state.history.undoStack[number]) => ({
            ...cmd,
            do: () => {
              cmd.do();
              useEditorStore.setState((s) => (
                s.document && s.document.id === sample.document.id
                  ? { document: mergeSampleIntoDocument(s.document) }
                  : {}
              ));
            },
            undo: () => {
              cmd.undo();
              useEditorStore.setState((s) => (
                s.document && s.document.id === sample.document.id
                  ? { document: mergeSampleIntoDocument(s.document) }
                  : {}
              ));
            },
          });
          const hasCommands = state.history.undoStack.length > 0 || state.history.redoStack.length > 0;
          return {
            document: nextDoc,
            activeLayerId: nextActiveId,
            selectedLayerIds: keepSelection ? state.selectedLayerIds : (nextActiveId ? [nextActiveId] : []),
            activeEditTarget: keepSelection ? state.activeEditTarget : (nextActiveId ? { kind: 'layer', layerId: nextActiveId } : null),
            ...(hasCommands
              ? {
                  history: {
                    ...state.history,
                    undoStack: state.history.undoStack.map(wrapHistoryCommand),
                    redoStack: state.history.redoStack.map(wrapHistoryCommand),
                  },
                }
              : {}),
          };
        });

        compositor.invalidate();
        dirtyRef.current = true;
        onSampleLayersHydrated?.();
      };
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            window.setTimeout(hydrateRemainder, 50);
          });
        });
      } else {
        hydrateRemainder();
      }
    }
    return true;
  }, [compositorRef, confirmDiscardIfNeeded, dirtyRef, onSampleLayersHydrated, setLoadedDocument, noteOpened, tabTransitionRef]);

  const storageCloseRef = useRef<(tabId: string) => void>(() => {});
  const refreshPagedTabBytes = useCallback(async () => {
    const renderer = compositorRef.current;
    if (!renderer) return;
    const { residentTabBytes } = await import('./documentTabPaging');
    commitDocumentTabState(documentTabsRef.current.map(tab => ({ ...tab, memoryBytes: residentTabBytes(renderer, tab) })));
  }, [commitDocumentTabState, compositorRef, documentTabsRef]);
  const prepareAskSetPaging = useCallback(async (resourceVisitOwned = false) => {
    const renderer = compositorRef.current;
    if (!renderer) return;
    const { pageInactiveDocument, acquireDocumentResourceVisit } = await import('./documentTabPaging');
    const release = resourceVisitOwned ? undefined : await acquireDocumentResourceVisit(renderer);
    try {
      if (!resourceVisitOwned && (tabTransitionRef.current || useEditorStore.getState().automationDocumentIsolationActive)) throw new Error('Photo paging waits for the document change.');
      for (const tab of documentTabsRef.current) {
        if (tab.session?.document) {
          try { await pageInactiveDocument(renderer, tab.session.document); }
          catch { /* Failed scratch writes retain their textures; the next resource visit retries them. */ }
        }
      }
      await refreshPagedTabBytes();
    } finally { release?.(); }
  }, [compositorRef, documentTabsRef, refreshPagedTabBytes, tabTransitionRef]);

  const hydratePagedDocument = useCallback(async (document: EditorDocument) => {
    const renderer = compositorRef.current;
    if (!renderer) return;
    try { await (await import('./documentTabPaging')).hydrateDocumentResources(renderer, document); }
    finally { await refreshPagedTabBytes(); }
  }, [compositorRef, refreshPagedTabBytes]);

  const pageSourceForTransition = useCallback(async (tab: DocumentTabSession) => {
    const renderer = compositorRef.current;
    const session = tab.session;
    if (!renderer || !session?.document) return;
    const source = session.document;
    await awaitPendingFullResolutionUpgrade(source.id);
    const { pageTransitionDocument, captureDocumentTabPreview } = await import('./documentTabPaging');
    let preview = tab.preview;
    let previewRevision = tab.previewRevision;
    try {
      preview = await captureDocumentTabPreview(renderer, source);
      previewRevision = source.revision;
    } catch { /* Display-only encoding cannot block preserving the full-size photo. */ }
    commitDocumentTabState(documentTabsRef.current.map(candidate => candidate.id === tab.id ? { ...candidate, preview, ...(previewRevision !== undefined ? { previewRevision } : {}) } : candidate));
    await pageTransitionDocument(renderer, source, session.history, () => tabTransitionRef.current
      && useEditorStore.getState().document === source);
    await refreshPagedTabBytes();
  }, [commitDocumentTabState, compositorRef, documentTabsRef, refreshPagedTabBytes, tabTransitionRef]);

  const syncLiveDocumentTab = useCallback((tabId: string) => {
    const session = useEditorStore.getState().captureDocumentSession();
    const currentTab = documentTabsRef.current.find((tab) => tab.id === tabId);

    if (!currentTab) return;

    // A file capability follows only a real, immediate history successor for
    // its owning tab. `id`/revision equality is insufficient: a subscriber or
    // caller can construct an indistinguishable clone and must not inherit the
    // permission to overwrite an opened file.
    const boundDocument = documentFileHandleDocumentsRef.current.get(tabId);
    if (boundDocument && session.document && boundDocument !== session.document) {
      if (documentsSharePublishedLineage(boundDocument, session.document)) {
        documentFileHandleDocumentsRef.current.set(tabId, session.document);
      } else {
        documentFileHandlesRef.current.delete(tabId);
        documentFileHandleDocumentsRef.current.delete(tabId);
      }
    }
    const nextTab = session.document
      ? {
          ...currentTab,
          title: documentTabTitle(session.document.name, session.savedProjectName),
          kind: 'document' as const,
          dirty: session.dirty,
          memoryBytes: estimateDocumentSessionBytes(session),
          session,
        }
      : createEmptyDocumentTab(tabId);
    commitDocumentTabState(documentTabsRef.current.map((tab) => tab.id === tabId ? nextTab : tab), tabId);
  }, [commitDocumentTabState, documentFileHandleDocumentsRef, documentFileHandlesRef, documentTabsRef]);

  const captureLiveDocumentTab = useCallback((
    tabId: string,
    capacityOptions?: { readonly maxTabBytes?: number },
  ): DocumentTabSession => {
    const currentTab = documentTabsRef.current.find((tab) => tab.id === tabId);

    if (!currentTab) throw new Error('The current document tab is no longer available.');

    const session = useEditorStore.getState().captureDocumentSession();

    if (!session.document) {
      const empty = createEmptyDocumentTab(tabId);
      commitDocumentTabState(documentTabsRef.current.map((tab) => tab.id === tabId ? empty : tab), tabId);
      return empty;
    }

    const memoryBytes = estimateDocumentSessionBytes(session);
    const capacityError = documentTabSessionCapacityError(documentTabsRef.current, memoryBytes, tabId, capacityOptions);
    if (capacityError) throw new Error(capacityError);

    const captured: DocumentTabSession = {
      ...currentTab,
      title: documentTabTitle(session.document.name, session.savedProjectName),
      kind: 'document',
      dirty: session.dirty,
      memoryBytes,
      session,
    };
    commitDocumentTabState(documentTabsRef.current.map((tab) => tab.id === tabId ? captured : tab), tabId);
    return captured;
  }, [commitDocumentTabState, documentTabsRef]);

  // Switch-away parking (ADR 0258 phase 2): once a switch has published the other tab and released its transition,
  // the tab left behind keeps its document but holds the selection as the 8-bit snapshot it shares with history.
  // Never on the active-tab sync path, never while a rollback could still restore it.
  const parkInactiveDocumentTab = useCallback((tabId: string): void => {
    if (tabId === activeDocumentTabIdRef.current) return;
    const tab = documentTabsRef.current.find((candidate) => candidate.id === tabId);
    if (!tab?.session || !useEditorStore.getState().parkDocumentSession(tab.session)) return;
    const memoryBytes = estimateDocumentSessionBytes(tab.session);
    if (memoryBytes === tab.memoryBytes) return;
    commitDocumentTabState(documentTabsRef.current.map((candidate) => candidate === tab ? { ...candidate, memoryBytes } : candidate));
  }, [activeDocumentTabIdRef, commitDocumentTabState, documentTabsRef]);

  const restoreLiveDocumentTab = useCallback((
    tab: DocumentTabSession,
    transitionToken?: DocumentTransitionToken,
  ) => {
    if (!tab.session) {
      setDocument(null, { transitionToken });
      return;
    }

    useEditorStore.getState().restoreDocumentSession(tab.session, undefined, transitionToken);
    compositorRef.current?.invalidate();
    dirtyRef.current = true;
  }, [compositorRef, dirtyRef, setDocument]);

  // A refused tab change must name the edit that blocks it. The wide fence
  // below is one predicate, so the copy is selected inside it: a draft
  // (opacity/effect/move/transform/inline text) is finished *or cancelled*
  // from its own control, while a raster session must be finished at the
  // canvas. Reporting only the raster copy strands a user holding a draft.
  const documentTabChangeBlockedMessage = useCallback((): string => (
    useEditorStore.getState().effectDraft ? EFFECT_DRAFT_COPY.blocked : useEditorStore.getState().opacityDraft ? LAYER_OPACITY_DRAFT_COPY.blocked : sourceDocumentDraftIsActive()
      ? 'Finish or cancel the active edit before changing document tabs.'
      : 'Finish the edit on the canvas before changing document tabs.'
  ), [sourceDocumentDraftIsActive]);

  const runAsNewDocumentTab = useCallback(async (
    suggestedTitle: string,
    operation: (transitionToken: DocumentTransitionToken) => Promise<unknown>,
    options: {
      origin?: DocumentTabSession['origin'];
      allowSessionByteCeiling?: boolean;
      retainBusyOnSuccess?: boolean;
      preserveHubOnOpen?: boolean;
      executionGateAlreadyOwned?: boolean;
      failureFeedback?: DocumentTabFailureFeedback;
      failureAction?: (error: unknown) => ToastAction | undefined;
      /** A batch open collects the failure for its one summary notice; no per-file notice is shown. */
      onFailure?: (error: unknown) => void;
      /** Returns true when the caller answers this failure itself, once the tab has been rolled back. */
      takesFailure?: (error: unknown) => boolean;
      /** A transient automation lease keeps this token through isolation setup. */
      transitionToken?: DocumentTransitionToken;
      /** Runs under the acquired Web Lock/transition before the pending tab is published. */
      beforePending?: (transitionToken: DocumentTransitionToken, source: Readonly<{ document: EditorDocument | null; tabId: string }>) => Promise<void> | void;
      preserveFailedPublication?: () => boolean;
      afterPublished?: () => void;
      onPermanentPublication?: (owner: DocumentTabTransitionOwner) => void;
    } = {},
  ): Promise<boolean> => {
    if (options.preserveFailedPublication && !options.transitionToken) return false;
    if (tabOperationBusyRef.current) {
      showToast('Another document tab is still loading.', 'info');
      if (options.failureFeedback) options.failureFeedback.reported = true;
      return false;
    }
    if (sourceDocumentEditIsActive() || deferHeavyWorkRef.current.size > 0) {
      showToast(documentTabChangeBlockedMessage(), 'info');
      if (options.failureFeedback) options.failureFeedback.reported = true;
      return false;
    }

    const transition = async (): Promise<boolean> => {
      // The Web Lock may have queued behind automation. Re-check the local
      // fences only after it is acquired, before taking a source snapshot.
      if (tabOperationBusyRef.current) {
        showToast('Another document tab is still loading.', 'info');
        if (options.failureFeedback) options.failureFeedback.reported = true;
        return false;
      }
      if (sourceDocumentEditIsActive() || deferHeavyWorkRef.current.size > 0) {
        showToast(documentTabChangeBlockedMessage(), 'info');
        if (options.failureFeedback) options.failureFeedback.reported = true;
        return false;
      }
      // The token must exist before reading/capturing the source document. A
      // concurrent tab can otherwise mutate the session while a loader awaits.
      const transitionToken = options.transitionToken ?? useEditorStore.getState().acquireDocumentTransition();
      let tokenActive = options.transitionToken === undefined;
      const previousTabId = activeDocumentTabIdRef.current;
      const previousTab = documentTabsRef.current.find((tab) => tab.id === previousTabId);
      const documentBefore = useEditorStore.getState().document;
      const reuseEmptyTab = !documentBefore && previousTab?.kind === 'empty';

      if (!previousTab) {
        if (tokenActive) useEditorStore.getState().releaseDocumentTransition(transitionToken);
        return false;
      }

      if (!reuseEmptyTab && !hasDocumentTabCapacity(documentTabsRef.current)) {
        if (tokenActive) useEditorStore.getState().releaseDocumentTransition(transitionToken);
        showToast(documentTabLimitMessage(), 'error');
        if (options.failureFeedback) options.failureFeedback.reported = true;
        return false;
      }

      let nextTabId = previousTabId;
      let addedTab = false;
      let operationSucceeded = false;
      let releaseResourceVisit: (() => void) | undefined;
      let storageFailure = false;

      try {
      await options.beforePending?.(transitionToken, Object.freeze({ document: documentBefore, tabId: previousTabId }));
      if (useEditorStore.getState().document !== documentBefore || activeDocumentTabIdRef.current !== previousTabId) {
        throw new Error('The source document changed before the new tab could be prepared.');
      }
      // Acquire inside the unwind boundary: a throwing Zustand subscriber must
      // still release the transition token and every partially projected flag.
      acquireTabBusy();
      await ensureRendererReady?.();
      if (compositorRef.current) releaseResourceVisit = await (await import('./documentTabPaging')).acquireDocumentResourceVisit(compositorRef.current);
      if (documentBefore) await hydratePagedDocument(documentBefore);
      const capacityOptions = options.allowSessionByteCeiling
        ? { maxTabBytes: MAX_DOCUMENT_TABS_SESSION_BYTES }
        : undefined;
      if (documentBefore) {
        const captured = captureLiveDocumentTab(previousTabId, capacityOptions);
        if (!options.retainBusyOnSuccess && !options.transitionToken) await pageSourceForTransition(captured);
      }

      if (reuseEmptyTab) {
        const pendingTab = { ...createEmptyDocumentTab(previousTabId), title: suggestedTitle || 'Untitled' };
        commitDocumentTabState(
          documentTabsRef.current.map((tab) => tab.id === previousTabId ? pendingTab : tab),
          previousTabId,
        );
      } else {
        nextTabId = createId('document-tab');
        addedTab = true;
        commitDocumentTabState(
          [...documentTabsRef.current, { ...createEmptyDocumentTab(nextTabId), title: suggestedTitle || 'Untitled' }],
          nextTabId,
        );
      }

      await operation(transitionToken);
      const documentAfter = useEditorStore.getState().document;

      if (!documentAfter || documentAfter === documentBefore) {
        throw new Error('The new document was not created or opened.');
      }

      captureLiveDocumentTab(nextTabId, capacityOptions);
      if (options.origin) commitDocumentTabState(documentTabsRef.current.map(tab => tab.id === nextTabId
        ? { ...tab, origin: options.origin } : tab));
      if (!options.retainBusyOnSuccess && !options.transitionToken) await prepareAskSetPaging(true);
      try { options.onPermanentPublication?.(Object.freeze({ tabId: nextTabId, document: new WeakRef(documentAfter), epoch: useEditorStore.getState().documentReplacementEpoch })); } catch { /* Observer cannot change publication. */ }
      // Library callers can own a revocable presentation claim independently
      // of this completed native Open. Other entry points still reveal the canvas.
      if (options.preserveHubOnOpen !== true) {
        if (options.onPermanentPublication) {
          try { setHubOpen(false); } catch { /* The published document remains owned by its tab. */ }
        } else setHubOpen(false);
      }
      operationSucceeded = true;
      return true;
    } catch (error) {
      try {
        if (options.preserveFailedPublication?.()) return false;
      } catch {
        // An unreadable rollback decision must not dispose a possible output.
        return false;
      }
      if (addedTab) {
        const failedSession = useEditorStore.getState().captureDocumentSession();
        const previousLiveTab = documentTabsRef.current.find((tab) => tab.id === previousTabId);
        if (failedSession.document && failedSession.document !== documentBefore) {
          // The failed document is detached from the transition's captured
          // rollback session. Its exact token permits this cleanup while the
          // source tab remains protected from unrelated mutation/disposal.
          useEditorStore.getState().disposeDocumentSession(failedSession, transitionToken);
        }
        commitDocumentTabState(
          documentTabsRef.current.filter((tab) => tab.id !== nextTabId),
          previousTabId,
        );

        if (previousLiveTab) {
          if (documentBefore) await hydratePagedDocument(documentBefore);
          restoreLiveDocumentTab(previousLiveTab, transitionToken);
        }
      } else if (!documentBefore) {
        // Dispose only the failed replacement. Other tabs share the renderer.
        const failedSession = useEditorStore.getState().captureDocumentSession();
        if (failedSession.document) useEditorStore.getState().disposeDocumentSession(failedSession, transitionToken);
        setDocument(null, { transitionToken });
        commitDocumentTabState(
          documentTabsRef.current.map((tab) => tab.id === previousTabId ? previousTab : tab),
          previousTabId,
        );
      }

      if (documentBefore) await hydratePagedDocument(documentBefore);
      if (options.executionGateAlreadyOwned && error instanceof TextureLimitError) throw error;
      storageFailure = error instanceof (await import('./documentTabPaging')).DocumentPagingStorageError;
      if (!storageFailure && options.onFailure) {
        options.onFailure(error);
      } else if (!storageFailure && !options.takesFailure?.(error)) {
        const failureAction = options.failureAction?.(error);
        const message = fileOpenFailure(
          error,
          options.origin?.name ? IO_COPY.openNamed(options.origin.name) : IO_COPY.openTab,
          options.origin?.kind === 'opened-file' ? options.origin.name : undefined,
        );
        if (failureAction) showToast(message, 'error', failureAction);
        else showToast(message, 'error');
      }
      if (options.failureFeedback) options.failureFeedback.reported = true;
      return false;
      } finally {
        releaseResourceVisit?.();
        if (tokenActive) {
          useEditorStore.getState().releaseDocumentTransition(transitionToken);
          tokenActive = false;
        }
        if (!operationSucceeded || !options.retainBusyOnSuccess) {
          releaseTabBusy();
        }
        if (storageFailure) storageCloseRef.current(previousTabId);
        // The source tab is now inactive and no rollback can restore it: park its selection (memory only).
        if (operationSucceeded && addedTab && documentBefore && options.transitionToken === undefined) {
          try { parkInactiveDocumentTab(previousTabId); } catch { /* The new tab is already published. */ }
        }
      }
    };

    let opened: boolean;
    if (options.executionGateAlreadyOwned) {
      opened = await transition();
    } else {
      const capability = automationExecutionGate.getCapability();
      if (!capability.available && capability.reason !== 'web-locks-rejected') {
        opened = await transition();
      } else {
        try {
          opened = await automationExecutionGate.runExclusive(transition);
        } catch {
          // A lock advertised at capability-check time but rejected at acquisition
          // is a fail-closed condition: never retry the transition unlocked.
          showToast(IO_COPY.openTab, 'error');
          if (options.failureFeedback) options.failureFeedback.reported = true;
          opened = false;
        }
      }
    }
    if (opened) {
      try { options.afterPublished?.(); } catch { /* Metadata observers cannot downgrade publication. */ }
    }
    return opened;
  }, [ensureRendererReady, acquireTabBusy, activeDocumentTabIdRef, captureLiveDocumentTab, commitDocumentTabState, compositorRef, deferHeavyWorkRef, documentTabChangeBlockedMessage, documentTabsRef, hydratePagedDocument, pageSourceForTransition, parkInactiveDocumentTab, prepareAskSetPaging, releaseTabBusy, restoreLiveDocumentTab, setDocument, setHubOpen, showToast, sourceDocumentEditIsActive, tabOperationBusyRef]);

  const openImageInDocumentTab = useCallback(async (
    file: File,
    mode: FilePickerMode = 'open',
    options: RepairOpenOptions = {},
    retainBusyOnSuccess = false,
    transitionToken?: DocumentTransitionToken,
  ): Promise<boolean> => {
    if (mode === 'place' && useEditorStore.getState().document) {
      const placeImage = async () => {
        if (!useEditorStore.getState().document) {
          throw new Error('Open or create a document before placing an image.');
        }
        const before = useEditorStore.getState().document;
        await openImage(file, 'place', options);
        const after = useEditorStore.getState().document;
        return Boolean(after && before && after !== before && after.id === before.id && after.revision > before.revision);
      };
      const reportPlaceResult = async (): Promise<boolean> => {
        if (!options.executionGateAlreadyOwned) {
          const blocked = fullResolutionBlockReason(useEditorStore.getState().document?.id);
          if (blocked) {
            showToast(blocked, 'info');
            return false;
          }
        }
        const opened = await placeImage();
        if (!opened) showToast(PLACE_IMAGE_UNAVAILABLE_MESSAGE, 'error');
        return opened;
      };
      if (options.executionGateAlreadyOwned) {
        return reportPlaceResult();
      }
      const capability = automationExecutionGate.getCapability();
      if (!capability.available && capability.reason !== 'web-locks-rejected') {
        return reportPlaceResult();
      }
      return automationExecutionGate.runExclusive(reportPlaceResult);
    }

    const publicationEffects: OpenPublicationEffect[] = [];
    const opened = await runAsNewDocumentTab(
      file.name.replace(/\.[^.]+$/, '') || 'Image',
      async (transitionToken) => {
        await openImage(
          file,
          'open',
          { ...options, confirmDiscard: false, deferPublication: (effect) => publicationEffects.push(effect) },
          transitionToken,
        );
      },
      {
        origin: { kind: 'opened-file', name: file.name },
        retainBusyOnSuccess,
        onFailure: options.onOpenFailure,
        executionGateAlreadyOwned: options.executionGateAlreadyOwned,
        preserveHubOnOpen: options.preserveHubOnOpen,
        transitionToken,
        onPermanentPublication: options.onRepairPublication,
        afterPublished: () => flushOpenPublicationEffects(publicationEffects),
      },
    );
    return opened;

  }, [openImage, runAsNewDocumentTab, showToast]);

  /**
   * CR9 § 3A — the transient lease, made independent of what opened the tab.
   *
   * Everything below this line was already source-agnostic: the busy/transition
   * fences, the isolation capability, the lease, the exact-source restoration
   * proof and the guaranteed disposal. Only the FIRST await knew it was opening
   * an image file. Parameterising that one step lets a Library snapshot be
   * hydrated into the same fenced, guaranteed-discarded tab through its exact
   * editable path, instead of being flattened into a PNG `File` first — which
   * would replace a layered, masked source with one raster.
   */
  const withTransientDocumentLease = useCallback(async <T,>(
    open: (transitionToken: DocumentTransitionToken) => Promise<void>,
    callback: (lease: AutomationTransientDocumentLease) => Promise<T>,
    options: { isolateDocument?: boolean; openFailureMessage?: string } = {},
  ): Promise<T> => {
    if (tabOperationBusyRef.current) {
      throw new Error('Another document tab is still loading.');
    }
    if (deferHeavyWorkRef.current.size > 0) {
      throw new Error('Wait for the current canvas operation before opening a transient automation document.');
    }
    // Inline text owns an uncommitted user draft outside editor-store history.
    // A transient tab change must neither commit it nor discard it implicitly.
    if (inlineTextEditRef.current) {
      throw new Error('Finish or cancel the active text edit before opening a transient automation document.');
    }
    const sourceState = useEditorStore.getState();
    // Fail before opening a tab. Every transient run owns an exact-object
    // store capability, so opening first would create a disposable document we
    // could not safely acquire/restore under an existing lease.
    if (sourceState.automationDocumentIsolationActive) {
      throw new Error('Another automation variant is still restoring the active document.');
    }
    if (
      sourceDocumentEditIsActive()
    ) {
      throw new Error(useEditorStore.getState().effectDraft ? EFFECT_DRAFT_COPY.blocked : useEditorStore.getState().opacityDraft ? LAYER_OPACITY_DRAFT_COPY.blocked : 'Finish the active raster edit before opening a transient automation document.');
    }

    const transitionToken = sourceState.acquireDocumentTransition();
    let transitionActive = true;
    const sourceTabId = activeDocumentTabIdRef.current;
    const sourceTab = documentTabsRef.current.find((tab) => tab.id === sourceTabId);

    if (!sourceTab) {
      sourceState.releaseDocumentTransition(transitionToken);
      throw new Error('The current document tab is unavailable.');
    }

    const sourceDocumentId = useEditorStore.getState().document?.id ?? null;
    const sourceHubOpen = useEditorStore.getState().hubOpen;
    const sourceSession = useEditorStore.getState().captureDocumentSession();

    try {
      await open(transitionToken);
    } catch (error) {
      sourceState.releaseDocumentTransition(transitionToken);
      transitionActive = false;
      throw error;
    }
    const tabId = activeDocumentTabIdRef.current;
    const openedDocument = useEditorStore.getState().document;
    const reusedSourceTab = tabId === sourceTabId;

    if (!openedDocument || !documentTabsRef.current.some((tab) => tab.id === tabId)) {
      tabTransitionRef.current = false;
      tabOperationBusyRef.current = false;
      publishDocumentTabsBusyToEditorChrome(false);
      setDocumentTabsBusy(false);
      sourceState.releaseDocumentTransition(transitionToken);
      transitionActive = false;
      throw new Error(options.openFailureMessage ?? 'The image could not be opened into a document tab.');
    }

    // From this point every exit is owned by this unwind boundary.  It starts
    // before refs, capability acquisition, and the callback so a synchronous
    // subscriber failure cannot strand the transient tab or busy affordance.
    try {
      acquireTabBusy();
    } catch (error) {
      if (transitionActive) {
        sourceState.releaseDocumentTransition(transitionToken);
        transitionActive = false;
      }
      throw error;
    }
    const leaseId = createId('automation-lease');
    let leaseActive = true;
    let isolationToken: DocumentIsolationToken | null = null;
    const assertActive = () => {
      const active = useEditorStore.getState().document;

      if (
        !leaseActive
        || activeDocumentTabIdRef.current !== tabId
        || !isolationToken
        || !active
        || !useEditorStore.getState().automationDocumentIsolationActive
        || !useEditorStore.getState().isolationOwnsDocument(isolationToken, active)
      ) {
        throw new Error('Automation lost its leased document tab.');
      }
    };
    const mutationAuthority = Object.freeze({
      get isolationToken(): DocumentIsolationToken {
        if (!isolationToken) throw new Error('Automation mutation authority is unavailable.');
        return isolationToken;
      },
      assertActive,
    });
    const lease = Object.freeze({
      documentId: openedDocument.id,
      leaseId,
      sourceDocumentId,
      sourceTabId,
      tabId,
      assertActive,
      mutationAuthority,
    });
    let transientSession: EditorDocumentSession | null = null;
    return runTransientDocumentIsolation(lease, {
      acquire: () => {
        // The transient tab is now fully opened and fenced. Drop its tab
        // transition before issuing the separate automation-isolation
        // capability; the two authorities must never overlap.
        sourceState.releaseDocumentTransition(transitionToken);
        transitionActive = false;
        isolationToken = useEditorStore.getState().acquireDocumentIsolation(openedDocument.id, {
          mode: options.isolateDocument ? 'strict' : 'permissive',
        });
        return isolationToken;
      },
      publishLease: (publishedLease, token) => {
        activeSpatialContentAwareFillLeaseRef.current = publishedLease;
        activeSpatialDocumentIsolationRef.current = { lease: publishedLease, token };
      },
      clearLease: (publishedLease) => {
        if (activeSpatialContentAwareFillLeaseRef.current === publishedLease) activeSpatialContentAwareFillLeaseRef.current = null;
        if (activeSpatialDocumentIsolationRef.current?.lease === publishedLease) activeSpatialDocumentIsolationRef.current = null;
        leaseActive = false;
      },
      work: async (publishedLease) => {
        if (deferHeavyWorkRef.current.size > 0) {
          throw new Error('Canvas work started while the transient document was opening.');
        }
        publishedLease.assertActive();
        const result = await callback(publishedLease);
        publishedLease.assertActive();
        return result;
      },
      assertActive: (token) => {
        isolationToken = token;
        lease.assertActive();
      },
      restore: (token) => {
        const live = useEditorStore.getState().captureDocumentSession();
        const leasedIsActive = activeDocumentTabIdRef.current === tabId;
        const liveIsExactLease = leasedIsActive
          && liveSessionIsTransientDocument(live.document?.id, openedDocument.id)
          && live.document !== null
          && useEditorStore.getState().isolationOwnsDocument(token, live.document);

        if (leasedIsActive && live.document !== null && !liveIsExactLease) {
          // A foreign document wins. Keep it visible and synchronize its tab;
          // the capability is quarantined below and no transient resource moves.
          syncLiveDocumentTab(tabId);
          throw new Error('Automation isolation integrity check failed while restoring the leased document.');
        }
        if (!liveIsExactLease) {
          throw new Error('Automation isolation integrity check failed while restoring the leased document.');
        }

        transientSession = live;
        useEditorStore.getState().restoreDocumentSession(
          sourceSession,
          token,
          transitionActive ? transitionToken : undefined,
        );
        if (!editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)) {
          throw new Error('Automation isolation integrity check failed while publishing the source session.');
        }

        compositorRef.current?.invalidate();
        dirtyRef.current = true;
        if (reusedSourceTab) {
          syncLiveDocumentTab(tabId);
        } else if (documentTabsRef.current.some((tab) => tab.id === sourceTabId)) {
          commitDocumentTabState(documentTabsRef.current.filter((tab) => tab.id !== tabId), sourceTabId);
        } else {
          throw new Error('Automation isolation integrity check failed while restoring the source tab.');
        }
        setHubOpen(sourceDocumentId ? sourceHubOpen : true);
        if (
          activeDocumentTabIdRef.current !== sourceTabId
          || !documentTabsRef.current.some((tab) => tab.id === sourceTabId)
          || useEditorStore.getState().hubOpen !== (sourceDocumentId ? sourceHubOpen : true)
        ) {
          throw new Error('Automation isolation integrity check failed while publishing the source tab.');
        }
      },
      restorationHolds: () => transientSourceRestorationHolds({
        currentSession: useEditorStore.getState().captureDocumentSession(),
        sourceSession,
        activeTabId: activeDocumentTabIdRef.current,
        sourceTabId,
        sourceTabPresent: documentTabsRef.current.some((tab) => tab.id === sourceTabId),
        hubOpen: useEditorStore.getState().hubOpen,
        expectedHubOpen: sourceDocumentId ? sourceHubOpen : true,
        automationDocumentIsolationActive: useEditorStore.getState().automationDocumentIsolationActive,
      }),
      release: (token, restorationHolds, onReleased) => useEditorStore.getState().releaseDocumentIsolation(
        token,
        restorationHolds,
        onReleased,
      ),
      disposeTransient: () => {
        if (!transientSession) throw new Error('Transient document session was unavailable after release proof.');
        // The transition was released after the exact source restoration
        // proof. This cleanup deliberately runs only once no tab-transition
        // authority remains.
        useEditorStore.getState().disposeDocumentSession(transientSession);
        if (transientRecoveryCheckpointDisposition('succeeded') === 'clear-once') void clearRecoverySession(tabId);
      },
      quarantine: (token) => useEditorStore.getState().quarantineDocumentIsolation(token, 'restore-integrity-failed'),
      finish: () => {
        if (transitionActive) {
          sourceState.releaseDocumentTransition(transitionToken);
          transitionActive = false;
        }
        releaseTabBusy();
      },
    });
  }, [acquireTabBusy, activeDocumentTabIdRef, activeSpatialContentAwareFillLeaseRef, activeSpatialDocumentIsolationRef, commitDocumentTabState, compositorRef, deferHeavyWorkRef, dirtyRef, documentTabsRef, inlineTextEditRef, releaseTabBusy, setDocumentTabsBusy, setHubOpen, sourceDocumentEditIsActive, syncLiveDocumentTab, tabOperationBusyRef, tabTransitionRef]);

  const withTransientImageDocument = useCallback(<T,>(
    file: File,
    callback: (lease: AutomationTransientDocumentLease) => Promise<T>,
    options: { isolateDocument?: boolean; allowTextureLimitResize?: boolean; preserveHubOnOpen?: boolean } = {},
  ): Promise<T> => withTransientDocumentLease<T>(
    async (transitionToken) => {
      const documentBefore = useEditorStore.getState().document;
      const tabBefore = activeDocumentTabIdRef.current;
      await openImageInDocumentTab(
        file,
        'open',
        {
          recordRecent: false,
          executionGateAlreadyOwned: true,
          allowTextureLimitResize: options.allowTextureLimitResize === true,
          preserveHubOnOpen: options.preserveHubOnOpen,
        },
        true,
        transitionToken,
      );
      if (useEditorStore.getState().document === documentBefore && activeDocumentTabIdRef.current === tabBefore) {
        throw new Error('The image could not be opened into a document tab.');
      }
    },
    callback,
    options,
  ), [activeDocumentTabIdRef, openImageInDocumentTab, withTransientDocumentLease]);

  const withRevertedDocumentState = useCallback(async <T,>(
    callback: (lease: AutomationDocumentLease) => Promise<T>,
  ): Promise<T> => {
    if (tabOperationBusyRef.current) {
      throw new Error('Another document tab is still loading.');
    }

    const tabId = activeDocumentTabIdRef.current;
    const active = useEditorStore.getState().document;

    if (!active || !documentTabsRef.current.some((tab) => tab.id === tabId)) {
      throw new Error('Open or create a document before running an automation variant.');
    }

    acquireTabBusy();
    const documentId = active.id;
    let leaseActive = true;
    const assertActive = () => {
      if (activeDocumentTabIdRef.current !== tabId || useEditorStore.getState().document?.id !== documentId) {
        throw new Error('Automation lost its source document tab.');
      }
      if (!leaseActive) throw new Error('Automation source branch has ended.');
    };

    // The lost-source-tab verdict is recorded inside the cleanup but raised
    // after it. Throwing from `finally` discards whatever the branch already
    // had in flight, and the store's rejection is the more specific report:
    // it names the failing work AND, via CleanupAggregateError, whether the
    // variant branch was left quarantined. That diagnosis must not be replaced
    // by this generic message.
    let branchResult: T;
    let lostSourceTab = false;

    try {
      branchResult = await useEditorStore.getState().withRevertedDocumentState(async () => {
        assertActive();
        const result = await callback({
          documentId,
          leaseId: createId('automation-variant'),
          sourceDocumentId: documentId,
          sourceTabId: tabId,
          tabId,
          assertActive,
        });
        assertActive();
        return result;
      });
    } finally {
      leaseActive = false;
      const sourceStillActive = activeDocumentTabIdRef.current === tabId
        && useEditorStore.getState().document?.id === documentId;

      if (sourceStillActive) {
        syncLiveDocumentTab(tabId);
      }
      releaseTabBusy();
      lostSourceTab = !sourceStillActive;
    }

    // Reached only when the branch itself succeeded, so a successful variant
    // result still cannot be returned once the source tab moved out from under
    // it — the original guard's purpose is preserved exactly.
    if (lostSourceTab) {
      throw new Error('Automation lost its source document tab.');
    }
    return branchResult;
  }, [acquireTabBusy, activeDocumentTabIdRef, documentTabsRef, releaseTabBusy, syncLiveDocumentTab, tabOperationBusyRef]);

  /** Offers a copy of what fits. True when the copy opened. */
  const openWhatFits = useCallback(async (file: File, kind: OversizedKind, refusal: SizeRefusal): Promise<boolean> => {
    try {
      const { openOversizedCopy } = await import('./oversizedOpen');
      return await openOversizedCopy(file, kind, refusal, {
        compositorRef, runAsNewDocumentTab, setLoadedDocument, setViewport, showToast: showInstalledDocumentToast,
      });
    } catch (error) {
      showToast(fileOpenFailure(error, IO_COPY.openTab, file.name), 'error');
      return false;
    }
  }, [compositorRef, runAsNewDocumentTab, setLoadedDocument, setViewport, showInstalledDocumentToast, showToast]);

  const openProjectInDocumentTab = useCallback(async (
    file: File,
    options: BatchOpenFileOptions = {},
    writableHandle?: FileSystemFileHandle,
  ): Promise<boolean> => {
    const publicationEffects: OpenPublicationEffect[] = [];
    const refused: { size: SizeRefusal | null } = { size: null };
    const opened = await runAsNewDocumentTab(file.name.replace(/(?:\.gimpshop)+$/i, '') || 'Project', async (transitionToken) => {
      await openProject(file, { ...options, transitionToken, deferPublication: (effect) => publicationEffects.push(effect) });
    }, {
      origin: { kind: 'project', name: file.name },
      allowSessionByteCeiling: true,
      onFailure: options.onOpenFailure,
      takesFailure: (error) => !options.executionGateAlreadyOwned && (refused.size = sizeRefusal(error)) !== null,
      executionGateAlreadyOwned: options.executionGateAlreadyOwned,
      preserveHubOnOpen: options.preserveHubOnOpen,
    });
    if (!opened) return refused.size ? openWhatFits(file, 'project', refused.size) : false;

    // Bind the exact capability only after this successful transition has
    // published the new tab/session. Never infer it from a name or from an
    // ambient active tab after a failed/opening race.
    const tabId = activeDocumentTabIdRef.current;
    const liveDocument = useEditorStore.getState().document;
    const tab = documentTabsRef.current.find((candidate) => candidate.id === tabId);
    if (writableHandle && liveDocument && tab?.session?.document === liveDocument) {
      documentFileHandlesRef.current.set(tabId, writableHandle);
      documentFileHandleDocumentsRef.current.set(tabId, liveDocument);
    }
    flushOpenPublicationEffects(publicationEffects);
    return true;
  }, [activeDocumentTabIdRef, documentFileHandleDocumentsRef, documentFileHandlesRef, documentTabsRef, openProject, openWhatFits, runAsNewDocumentTab]);

  const openOpenRasterInDocumentTab = useCallback(async (file: File, options: BatchOpenFileOptions = {}): Promise<boolean> => {
    const publicationEffects: OpenPublicationEffect[] = [];
    const refused: { size: SizeRefusal | null } = { size: null };
    const opened = await runAsNewDocumentTab(file.name.replace(/(?:\.ora)+$/i, '') || 'OpenRaster', async (transitionToken) => {
      await openOpenRaster(file, { ...options, deferPublication: (effect) => publicationEffects.push(effect) }, transitionToken);
    }, {
      origin: { kind: 'opened-file', name: file.name },
      onFailure: options.onOpenFailure,
      takesFailure: (error) => !options.executionGateAlreadyOwned && (refused.size = sizeRefusal(error)) !== null,
      executionGateAlreadyOwned: options.executionGateAlreadyOwned,
      preserveHubOnOpen: options.preserveHubOnOpen,
      afterPublished: () => flushOpenPublicationEffects(publicationEffects),
    });
    return refused.size ? openWhatFits(file, 'openraster', refused.size) : opened;
  }, [openOpenRaster, openWhatFits, runAsNewDocumentTab]);

  const openPhotoshopInDocumentTab = useCallback(async (file: File, options: BatchOpenFileOptions = {}, layeredTiff?: ParsedPhotoshopDocument): Promise<boolean> => {
    const publicationEffects: OpenPublicationEffect[] = [];
    const tabName = layeredTiff ? file.name.replace(/\.[^.]+$/, '') || 'Image' : file.name.replace(/(?:\.ps[db])+$/i, '') || 'Photoshop';
    const opened = await runAsNewDocumentTab(tabName, async (transitionToken) => {
      await openPhotoshop(file, { ...options, deferPublication: (effect) => publicationEffects.push(effect) }, transitionToken, layeredTiff);
    }, {
      origin: { kind: 'opened-file', name: file.name },
      onFailure: options.onOpenFailure,
      executionGateAlreadyOwned: options.executionGateAlreadyOwned,
      preserveHubOnOpen: options.preserveHubOnOpen,
      failureAction: (error) => error instanceof PhotoshopSupportUnavailableError
        ? { label: photoshopSupportCopy.retry, run: () => { void openPhotoshopInDocumentTab(file, options, layeredTiff); } }
        : undefined,
      afterPublished: () => flushOpenPublicationEffects(publicationEffects),
    });
    return opened;
  }, [openPhotoshop, runAsNewDocumentTab]);

  const createNewDocumentInTab = useCallback(async (request: NewDocumentRequest) => {
    await runAsNewDocumentTab('Untitled', async (transitionToken) => {
      await createNewDocument(request, transitionToken);
    });
  }, [createNewDocument, runAsNewDocumentTab]);

  const createSampleInTab = useCallback(async (): Promise<boolean> => (
    runAsNewDocumentTab('Layered sample', async (transitionToken) => {
      await createSample(transitionToken);
    })
  ), [createSample, runAsNewDocumentTab]);

  const switchDocumentTab = useCallback(async (targetTabId: string, observer?: DocumentTabTransitionObserver) => {
    let outcome: DocumentTabTransitionOutcome = { disposition: 'unconfirmed', code: 'failure' };
    let observationError: unknown;
    const releaseObservedTabBusy = () => {
      try { releaseTabBusy(); }
      catch (error) {
        observationError = error;
        outcome = { ...outcome, disposition: outcome.disposition === 'completed' ? 'completed-with-cleanup' : 'unconfirmed',
          code: 'cleanup' };
        throw error;
      }
    };
    try {
      const currentTabId = activeDocumentTabIdRef.current;

      if (targetTabId === currentTabId || tabOperationBusyRef.current) {
        outcome = { disposition: targetTabId === currentTabId ? 'completed' : 'refused', code: targetTabId === currentTabId ? 'none' : 'busy' };
        return;
      }
      if (sourceDocumentEditIsActive() || deferHeavyWorkRef.current.size > 0) {
        outcome = { disposition: 'refused', code: 'edit', reason: documentTabChangeBlockedMessage() };
        showToast(outcome.reason!, 'info');
        return;
      }

      const targetTab = documentTabsRef.current.find((tab) => tab.id === targetTabId);

      if (!targetTab) {
        outcome = { disposition: 'refused', code: 'missing' };
        showToast('That document tab is no longer open.', 'error');
        return;
      }

      try {
        acquireTabBusy();
      } catch {
        outcome = { disposition: 'refused', code: 'failure', reason: IO_COPY.switchTab };
        showToast(outcome.reason!, 'error');
        return;
      }

      let releaseResourceVisit: (() => void) | undefined;
      let transitionToken: DocumentTransitionToken | undefined;
      let parkTabId = null as string | null;
      try {
        transitionToken = useEditorStore.getState().acquireDocumentTransition();
        if (compositorRef.current) releaseResourceVisit = await (await import('./documentTabPaging')).acquireDocumentResourceVisit(compositorRef.current);
        observeDocumentTabTransition(observer, () => ({ phase: 'publication', owner: {
          tabId: targetTabId,
          document: targetTab.session?.document ? new WeakRef(targetTab.session.document) : null,
          epoch: useEditorStore.getState().documentReplacementEpoch + 1,
        } }));
        const captured = captureLiveDocumentTab(currentTabId);
        if (targetTab.preview && targetTab.session?.document) {
          const target = targetTab.session;
          setHubOpenTransitionFrame({ src: targetTab.preview, width: target.document!.width,
            height: target.document!.height, viewport: target.viewport });
        }
        await pageSourceForTransition(captured);
        if (targetTab.session?.document) await hydratePagedDocument(targetTab.session.document);
        commitDocumentTabState(documentTabsRef.current, targetTabId);
        restoreLiveDocumentTab(targetTab, transitionToken);
        syncLiveDocumentTab(targetTabId);
        await prepareAskSetPaging(true);
        // Observation follows the native publication, never a fulfilled void promise.
        if (observer) try {
          const state = useEditorStore.getState();
          const tabs = useDocumentTabsStore.getState();
          const document = targetTab.session?.document ?? null;
          outcome = state.document === document && tabs.activeTabId === targetTabId
            && (tabs.tabs.find((tab) => tab.id === targetTabId)?.session?.document ?? null) === document
            ? { disposition: 'completed', code: 'none', owner: {
              tabId: targetTabId, document: document ? new WeakRef(document) : null, epoch: state.documentReplacementEpoch,
            } }
            : { disposition: 'unconfirmed', code: 'failure' };
        } catch { /* Optional evidence cannot interrupt native publication. */ }
        parkTabId = currentTabId;
      } catch (error) {
        observationError = error;
        clearHubOpenTransitionFrame();
        outcome = { disposition: 'unconfirmed', code: 'failure' };
        const currentTab = documentTabsRef.current.find((tab) => tab.id === currentTabId);
        commitDocumentTabState(documentTabsRef.current, currentTabId);

        if (currentTab) {
          if (currentTab.session?.document) await hydratePagedDocument(currentTab.session.document);
          restoreLiveDocumentTab(currentTab, transitionToken);
        }

        outcome = { disposition: 'refused', code: 'failure' };
        if (error instanceof (await import('./documentTabPaging')).DocumentPagingStorageError) {
          queueMicrotask(() => storageCloseRef.current(currentTabId));
        } else showToast(IO_COPY.switchTab, 'error');
      } finally {
        releaseResourceVisit?.();
        try {
          if (transitionToken) useEditorStore.getState().releaseDocumentTransition(transitionToken);
        } finally { releaseObservedTabBusy(); }
      }
      // Memory only: a refused park leaves the tab exactly as captured.
      if (parkTabId !== null) try { parkInactiveDocumentTab(parkTabId); } catch { /* The switch is already published. */ }
    } finally {
      observeDocumentTabTransition(observer, () => ({ phase: 'settled', outcome: {
        ...outcome, reason: outcome.reason ?? (observationError instanceof Error ? observationError.message : undefined),
      } }));
    }
  }, [acquireTabBusy, activeDocumentTabIdRef, captureLiveDocumentTab, commitDocumentTabState, compositorRef, deferHeavyWorkRef, documentTabChangeBlockedMessage, documentTabsRef, hydratePagedDocument, pageSourceForTransition, parkInactiveDocumentTab, prepareAskSetPaging, releaseTabBusy, restoreLiveDocumentTab, showToast, sourceDocumentEditIsActive, syncLiveDocumentTab, tabOperationBusyRef]);

  // The copy travels the project format, so it holds what a saved file would: layers, masks and saved selections, with
  // its own History and no project or file link. It opens unsaved, so closing it asks first.
  const duplicateDocumentTab = useCallback(async (tabId: string): Promise<void> => {
    if (activeDocumentTabIdRef.current !== tabId) {
      await switchDocumentTab(tabId);
      if (activeDocumentTabIdRef.current !== tabId) return;
    }
    const compositor = compositorRef.current;
    const document = useEditorStore.getState().document;
    const tab = documentTabsRef.current.find((candidate) => candidate.id === tabId);
    if (!compositor || !document || !tab) return;
    if (fullResolutionBlockReason(document.id) !== null) {
      try { await awaitPendingFullResolutionUpgrade(document.id); }
      catch { showToast(FULL_RESOLUTION_COPY.failed, 'error'); return; }
    }
    const { captureDocumentCopy, duplicateDocumentName } = await import('./duplicateDocument');
    const name = duplicateDocumentName(tab.title, documentTabsRef.current.map((candidate) => candidate.title));
    let copy: File | null = null;
    await runAsNewDocumentTab(name, async (transitionToken) => {
      await openProject(copy!, { dirty: true, savedProjectName: null, recordRecent: false, announce: false, transitionToken });
    }, {
      allowSessionByteCeiling: true,
      // Read before the new tab exists: opening it pages the source's pixels out of the renderer.
      beforePending: async (_token, source) => {
        if (source.tabId !== tabId) throw new Error('The active tab changed before it could be duplicated.');
        acquireTabBusy();
        copy = await captureDocumentCopy(compositor, tabId, name);
      },
      onFailure: () => showToast(DOCUMENT_TAB_MENU_COPY.duplicateFailed(tab.title), 'error'),
    });
  }, [acquireTabBusy, activeDocumentTabIdRef, compositorRef, documentTabsRef, openProject, runAsNewDocumentTab, showToast, switchDocumentTab]);

  const confirmCloseDocumentTab = useCallback(async (tab: DocumentTabSession, feedback?: string, storagePressure = false): Promise<
    | { action: 'cancel' | 'discard' }
    | { action: 'save-to-project'; document: EditorDocument; link: ProjectDocumentLink }
    | { action: 'save-copy'; tabId: string; document: EditorDocument }
    | { action: 'save'; tabId: string; document: EditorDocument; handle: FileSystemFileHandle }
    | { action: 'switch-to-save'; tabId: string; document: EditorDocument; handle: FileSystemFileHandle }
  > => {
    // Close decisions read the active session before its deferred tab projection.
    // Otherwise a recent edit can bypass confirmation or lose its copy route.
    if (tab.id === activeDocumentTabIdRef.current) {
      syncLiveDocumentTab(tab.id);
      tab = documentTabsRef.current.find((candidate) => candidate.id === tab.id) ?? tab;
    }
    // Capture a concrete save capability at the instant the dialog is opened.
    // A later H1 -> H2 replacement, tab switch, or document replacement must
    // not turn the user's confirmation into authority over a different file.
    const saveDocument = tab.id === activeDocumentTabIdRef.current
      && tab.session?.document === useEditorStore.getState().document
      ? tab.session.document
      : null;
    const saveHandle = saveDocument
      && documentFileHandleDocumentsRef.current.get(tab.id) === saveDocument
      ? documentFileHandlesRef.current.get(tab.id) ?? null
      : null;
    const switchSaveDocument = tab.id !== activeDocumentTabIdRef.current
      ? tab.session?.document ?? null
      : null;
    const switchSaveHandle = switchSaveDocument
      && documentFileHandleDocumentsRef.current.get(tab.id) === switchSaveDocument
      ? documentFileHandlesRef.current.get(tab.id) ?? null
      : null;
    const projectDocument = saveDocument ?? switchSaveDocument;
    let link = projectDocument && saveLinkedProject && getProjectDocumentLink(projectDocument.id);
    let projects = useLibraryStore.getState().projects;
    let projectName: string | undefined;
    if (projectDocument && link) {
      const activeTabId = activeDocumentTabIdRef.current;
      const stillClosing = () => activeDocumentTabIdRef.current === activeTabId
        && (activeTabId === tab.id ? useEditorStore.getState().document
          : documentTabsRef.current.find(candidate => candidate.id === tab.id)?.session?.document) === projectDocument;
      try {
        const target = await readLinkedProjectSaveTarget(projectDocument, link, stillClosing);
        projectName = target?.project.name;
        projects = target ? [target.project] : [];
      } catch {
        // A read failure cannot revoke the link or validate an old save receipt.
        projectName = link.projectName;
        projects = [];
      }
      const currentLink = getProjectDocumentLink(projectDocument.id);
      if (!stillClosing() || (currentLink && currentLink !== link)) return { action: 'cancel' };
      link = currentLink;
    }
    const detachedFrom = projectDocument && detachedProjectPhotos.get(projectDocument.id)?.projectName;
    const copyRequired = !!detachedFrom;
    if (!storagePressure && !documentTabHasUnsavedWork(tab, projects)) return { action: 'discard' };

    return new Promise((resolve) => {
      setCloseDocumentRequest({
        // Closing after a download would only prove that the browser accepted
        // a request, not that it persisted bytes. Save and Close is reserved
        // for the exact writable file capability bound to this active tab.
        canSave: !copyRequired && Boolean(saveDocument && saveHandle),
        canSwitchToSave: !copyRequired && Boolean(switchSaveDocument && switchSaveHandle),
        canSaveCopy: Boolean(saveDocument || switchSaveDocument),
        saveToProject: link ? projectName || 'Project' : undefined,
        saveFileName: saveDocument && saveHandle ? projectSavePresentationText(saveHandle.name, 256) : undefined,
        feedback: feedback ?? (detachedFrom ? PROJECT_LINKED_COPY.photoRemoved(detachedFrom) : undefined),
        copyRequired,
        storagePressure,
        thumbnail: tab.preview,
        resolve: (action) => {
          setCloseDocumentRequest(null);
          if (storagePressure && action === 'discard' && !closeCopyDelivered(feedback)) {
            resolve({ action: 'cancel' });
            return;
          }
          if (action === 'save-to-project' && link && projectDocument) {
            resolve({ action, document: projectDocument, link });
          } else if (action === 'save' && saveDocument && saveHandle) {
            resolve({ action, tabId: tab.id, document: saveDocument, handle: saveHandle });
          } else if (action === 'switch-to-save' && switchSaveDocument && switchSaveHandle) {
            resolve({ action, tabId: tab.id, document: switchSaveDocument, handle: switchSaveHandle });
          } else if (action === 'save-copy' && (saveDocument || switchSaveDocument)) {
            resolve({ action, tabId: tab.id, document: (saveDocument ?? switchSaveDocument)! });
          } else {
            resolve({ action: action === 'discard' ? 'discard' : 'cancel' });
          }
        },
        title: tab.title,
      });
    });
  }, [activeDocumentTabIdRef, documentFileHandleDocumentsRef, documentFileHandlesRef, documentTabsRef,
    saveLinkedProject, setCloseDocumentRequest, syncLiveDocumentTab]);

  const closeDocumentTab = useCallback(async (tabId: string, observer?: DocumentTabTransitionObserver, storagePressure = false) => {
    let outcome: DocumentTabTransitionOutcome = { disposition: 'refused', code: 'busy' };
    let observationError: unknown;
    try {
      if (tabOperationBusyRef.current || closeInFlightRef.current) return;
      if (sourceDocumentEditIsActive() || deferHeavyWorkRef.current.size > 0) {
        outcome = { disposition: 'refused', code: 'edit', reason: documentTabChangeBlockedMessage() };
        showToast(outcome.reason!, 'info');
        return;
      }
      const closingTab = documentTabsRef.current.find((tab) => tab.id === tabId);
      if (!closingTab) {
        outcome = { disposition: 'refused', code: 'missing' };
        return;
      }
      const confirmationDocument = tabId === activeDocumentTabIdRef.current
        ? useEditorStore.getState().document : closingTab.session?.document ?? null;
      const confirmationHistory = tabId === activeDocumentTabIdRef.current
        ? useEditorStore.getState().history : closingTab.session?.history ?? null;
      let transitionToken: DocumentTransitionToken | null = null;
      let busyHeld = false;
      let releaseResourceVisit: (() => void) | undefined;
      let retainedCloseFence = false;
      let releaseCorrespondence = () => true;
      const quarantineClose = (phase: 'publishing' | 'restoring') => {
        retainedCloseFence = true;
        outcome = { disposition: 'unconfirmed', code: 'quarantined', reason: outcome.reason };
        try { tabTransitionRef.current = true; } catch { /* Publication may precede notification failure. */ }
        try { tabOperationBusyRef.current = true; } catch { /* The native quarantine remains authoritative. */ }
        if (!transitionToken) return;
        try {
          useEditorStore.getState().quarantineStudioPublicationTransition(transitionToken, phase,
            phase === 'restoring' ? 'restore-integrity-failed' : 'publication-integrity-failed');
        } catch { /* The closure-held native transition still refuses mutation. */ }
      };
      const releaseCloseTransition = () => {
        if (!transitionToken || retainedCloseFence) return;
        if (!releaseCorrespondence()) {
          quarantineClose('publishing');
          throw new Error(EFFECT_DRAFT_COPY.closeChanged);
        }
        useEditorStore.getState().releaseDocumentTransition(transitionToken);
        transitionToken = null;
      };
      const finishCloseTransition = () => {
        let cleanupFailed = false;
        let cleanupError: unknown;
        try { releaseCloseTransition(); }
        catch (error) {
          cleanupFailed = true;
          cleanupError = observationError = error;
          outcome = { disposition: 'unconfirmed', code: retainedCloseFence ? 'quarantined' : 'failure' };
        }
        try { if (busyHeld && !retainedCloseFence) releaseTabBusy(); }
        catch (error) {
          cleanupFailed = true;
          cleanupError = observationError = error;
          outcome = { ...outcome,
            disposition: outcome.disposition === 'completed' || outcome.disposition === 'completed-with-cleanup'
              ? 'completed-with-cleanup' : 'unconfirmed',
            code: retainedCloseFence ? 'quarantined' : 'cleanup' };
        }
        closeInFlightRef.current = false;
        if (cleanupFailed) throw cleanupError;
      };
      const publishCloseStep = (publish: () => void, holds: () => boolean) => {
        let publicationError: unknown = null;
        try { publish(); } catch (error) { publicationError = error; }
        if (!holds()) throw publicationError ?? new Error(EFFECT_DRAFT_COPY.closeChanged);
      };
      const tabPublicationHolds = (tabs: readonly DocumentTabSession[], activeId: string) => {
        const current = useDocumentTabsStore.getState();
        return current.activeTabId === activeId && activeDocumentTabIdRef.current === activeId
          && current.tabs.length === tabs.length && current.tabs.every((tab, index) => {
            const expected = tabs[index];
            if (!expected || tab.id !== expected.id || tab.kind !== expected.kind) return false;
            if (!expected.session) return tab.session === null;
            const dirty = current.savedDocumentByTabId.get(expected.id) === expected.session.document ? false : expected.session.dirty;
            return !!tab.session && editorDocumentSessionsEqual(tab.session, { ...expected.session, dirty });
          });
      };
      const assertNoEffectDraft = () => {
        if (useEditorStore.getState().effectDraft) throw new Error(EFFECT_DRAFT_COPY.blocked);
        if (useEditorStore.getState().opacityDraft) throw new Error(LAYER_OPACITY_DRAFT_COPY.blocked);
      };
      // The browser empties a chosen file before its dialog answers, so until that save ends the file may hold nothing.
      const refuseWhileSaving = (): boolean => {
        const saving = saveInFlightRef.current;
        if (!saving.has(tabId) && !(saving.size > 0 && documentFileHandlesRef.current.has(tabId))) return false;
        outcome = { disposition: 'refused', code: 'save', reason: PROJECT_SAVE_CLOSE_REASON };
        showToast(PROJECT_SAVE_CLOSE_REASON, 'info');
        return true;
      };
      if (refuseWhileSaving()) return;
      closeInFlightRef.current = true;
      try {
        let copyVisit: { returnTabId: string; epoch: number } | undefined;
        // A tab that lost its file after this question was answered, or skipped, must be asked about again.
        const fileLosses = () => fileLossesRef.current.get(tabId) ?? 0;
        let lossesKnown = fileLosses();
        let closeChoice = await confirmCloseDocumentTab(closingTab, undefined, storagePressure);
        while (closeChoice.action === 'save-copy') {
          const copy = closeChoice;
          const beforeCopyTabId = activeDocumentTabIdRef.current;
          if (beforeCopyTabId !== tabId) await switchDocumentTab(tabId);
          const currentTab = documentTabsRef.current.find((tab) => tab.id === tabId);
          if (!currentTab || activeDocumentTabIdRef.current !== tabId
            || useEditorStore.getState().document !== copy.document) {
            outcome = { disposition: 'refused', code: 'changed', reason: CLOSE_DOCUMENT_DIALOG_COPY.copyChanged };
            showToast(outcome.reason!, 'info');
            return;
          }
          if (beforeCopyTabId !== tabId) {
            copyVisit = { returnTabId: beforeCopyTabId, epoch: useEditorStore.getState().documentReplacementEpoch };
          }
          // With a Save dialog, a save that gives no reason was cancelled there.
          let feedback = supportsSaveFilePicker() ? undefined : CLOSE_DOCUMENT_DIALOG_COPY.copyFailed as string | undefined;
          await saveProject(projectDownloadName(copy.document), undefined,
            (reason) => { feedback = reason; },
            (receipt) => {
              if (receipt.delivery === 'download-requested' && receipt.editorCompletion === 'complete') {
                feedback = CLOSE_DOCUMENT_DIALOG_COPY.copyRequested;
              } else if (receipt.delivery === 'on-disk' && receipt.editorCompletion === 'complete') {
                feedback = CLOSE_DOCUMENT_DIALOG_COPY.copySaved;
              }
            });
          const latestTab = documentTabsRef.current.find((tab) => tab.id === tabId);
          if (!latestTab) return;
          lossesKnown = fileLosses();
          closeChoice = await confirmCloseDocumentTab(latestTab, feedback, storagePressure);
        }
        if (closeChoice.action === 'cancel') {
          // Only unwind the visit made for the copy. A later switch back to the
          // same tab is a different visit and owns its own foreground choice.
          if (copyVisit && activeDocumentTabIdRef.current === tabId
            && useEditorStore.getState().documentReplacementEpoch === copyVisit.epoch) {
            await switchDocumentTab(copyVisit.returnTabId);
            if (activeDocumentTabIdRef.current !== copyVisit.returnTabId) {
              outcome = { disposition: 'refused', code: 'failure', reason: IO_COPY.switchTab };
              return;
            }
          }
          outcome = { disposition: 'cancelled', code: 'none' };
          return;
        }
        if (sourceDocumentEditIsActive() || deferHeavyWorkRef.current.size > 0) {
          outcome = { disposition: 'refused', code: 'edit', reason: documentTabChangeBlockedMessage() };
          showToast(outcome.reason!, 'info');
          return;
        }
        if (closeChoice.action === 'switch-to-save') await switchDocumentTab(tabId, observer ? (observation) => {
          observeDocumentTabTransition(observer, () => observation.phase === 'settled'
            ? { phase: 'switch-to-save', outcome: observation.outcome } : observation);
        } : undefined);
        if (closeChoice.action === 'save-to-project') {
          outcome = { disposition: 'refused', code: 'save' };
          if (activeDocumentTabIdRef.current !== tabId) await switchDocumentTab(tabId);
          if (activeDocumentTabIdRef.current !== tabId || !await saveLinkedProject?.(closeChoice.document, closeChoice.link)) return;
          if (documentTabHasUnsavedWork({ dirty: true, session: { document: closeChoice.document } }, useLibraryStore.getState().projects)) return;
        }
        if (closeChoice.action === 'save' || closeChoice.action === 'switch-to-save') {
          outcome = { disposition: 'refused', code: 'save' };
          if (documentFileHandlesRef.current.get(tabId) !== closeChoice.handle
            || documentFileHandleDocumentsRef.current.get(tabId) !== closeChoice.document
            || documentTabsRef.current.find((tab) => tab.id === tabId)?.session?.document !== closeChoice.document
            || !(await saveProject(undefined, closeChoice, observer ? (reason) => {
              outcome = { disposition: 'refused', code: 'save', reason };
            } : undefined))) return;
          // The save left out a mask that is only in this tab's recovery copy, which closing would delete.
          if (documentTabsRef.current.find((tab) => tab.id === tabId)?.dirty) return;
        }
        // Confirmation and Save both yield. Reacquire the native fence before
        // publishing busy/tab state, whose subscribers may attempt a new draft.
        if (tabOperationBusyRef.current) {
          outcome = { disposition: 'refused', code: 'busy' };
          return;
        }
        // No save can start once this close holds the editor, below.
        if (refuseWhileSaving()) return;
        if (sourceDocumentEditIsActive() || deferHeavyWorkRef.current.size > 0) {
          outcome = { disposition: 'refused', code: 'edit', reason: documentTabChangeBlockedMessage() };
          showToast(outcome.reason!, 'info');
          return;
        }
        const currentClosingTab = documentTabsRef.current.find((tab) => tab.id === tabId);
        if (!currentClosingTab) {
          outcome = { disposition: 'refused', code: 'missing' };
          return;
        }
        const activeId = activeDocumentTabIdRef.current;
        const source = useEditorStore.getState();
        const closingDocument = tabId === activeId ? source.document : currentClosingTab.session?.document ?? null;
        const closingHistory = tabId === activeId ? source.history : currentClosingTab.session?.history ?? null;
        if (closingDocument !== confirmationDocument || closingHistory !== confirmationHistory) {
          outcome = { disposition: 'refused', code: 'changed', reason: EFFECT_DRAFT_COPY.closeChanged };
          showToast(EFFECT_DRAFT_COPY.closeChanged, 'info');
          return;
        }
        transitionToken = source.acquireDocumentTransition();
        const sourceTabs = [...documentTabsRef.current];
        const sourceSession = source.captureDocumentSession();
        releaseCorrespondence = () => {
          const current = useEditorStore.getState();
          return activeDocumentTabIdRef.current === activeId && current.document === source.document
            && current.history === source.history && current.effectDraft === null
            && current.documentReplacementEpoch === source.documentReplacementEpoch;
        };
        busyHeld = true;
        acquireTabBusy();
        let releaseClosedRenderer = () => {};
        if (compositorRef.current) {
          const paging = await import('./documentTabPaging');
          releaseResourceVisit = await paging.acquireDocumentResourceVisit(compositorRef.current);
          if (closingDocument) releaseClosedRenderer = paging.closedDocumentRelease(() => compositorRef.current, closingDocument);
        }
        assertNoEffectDraft();
        if (!releaseCorrespondence()) throw new Error(EFFECT_DRAFT_COPY.closeChanged);
        await waitForFileChecks();
        if (fileLosses() !== lossesKnown) {
          outcome = { disposition: 'refused', code: 'changed', reason: EFFECT_DRAFT_COPY.closeChanged };
          showToast(EFFECT_DRAFT_COPY.closeChanged, 'info');
          return;
        }

        if (tabId !== activeId) {
          const remainingTabs = sourceTabs.filter((tab) => tab.id !== tabId);
          outcome = { disposition: 'unconfirmed', code: 'failure' };
          observeDocumentTabTransition(observer, () => ({ phase: 'publication', owner: {
            tabId: activeId, document: source.document ? new WeakRef(source.document) : null,
            epoch: source.documentReplacementEpoch,
          } }));
          publishCloseStep(() => commitDocumentTabState(remainingTabs, activeId),
            () => releaseCorrespondence() && tabPublicationHolds(remainingTabs, activeId));
          documentFileHandlesRef.current.delete(tabId);
          documentFileHandleDocumentsRef.current.delete(tabId);
          releaseCloseTransition();
          outcome = { disposition: 'completed', code: 'none' };
          if (observer) try { outcome = { ...outcome, owner: {
            tabId: activeId, document: source.document ? new WeakRef(source.document) : null,
            epoch: source.documentReplacementEpoch,
          } }; } catch { /* Optional evidence cannot interrupt native cleanup. */ }
          try {
            try { if (currentClosingTab.session) useEditorStore.getState().disposeDocumentSession(currentClosingTab.session); }
            finally { releaseClosedRenderer(); }
          } catch (error) {
            observationError = error;
            outcome = { ...outcome, disposition: 'completed-with-cleanup', code: 'cleanup' };
            showToast(IO_COPY.closedCleanup, 'error');
          }
          // The tab is gone and its close was confirmed, so a failure to free memory must not leave a copy to offer at next launch.
          void clearRecoveryCheckpointAfterCompletedAction(tabId, cleanupRecoveryCheckpoint, reportRecoveryCleanupFailure);
          return;
        }

        const targetId = nextDocumentTabIdAfterClose(sourceTabs, tabId);
        const targetTab = targetId ? sourceTabs.find((tab) => tab.id === targetId)
          : createEmptyDocumentTab(createId('document-tab'));
        if (!targetTab) {
          outcome = { disposition: 'refused', code: 'missing' };
          return;
        }
        const finalTargetId = targetTab.id;
        // A replacement can apply before notification throws. Until a target or
        // rollback pair is proven, neither mutation nor autosave may resume.
        releaseCorrespondence = () => false;
        let pairedTarget = false;
        try {
          assertNoEffectDraft();
          outcome = { disposition: 'unconfirmed', code: 'failure' };
          observeDocumentTabTransition(observer, () => ({ phase: 'publication', owner: {
            tabId: finalTargetId, document: targetTab.session?.document ? new WeakRef(targetTab.session.document) : null,
            epoch: source.documentReplacementEpoch + 1,
          } }));
          if (targetTab.session?.document) {
            await hydratePagedDocument(targetTab.session.document);
            await waitForFileChecks();
            if (fileLosses() !== lossesKnown) throw new Error(EFFECT_DRAFT_COPY.closeChanged);
          }
          publishCloseStep(() => restoreLiveDocumentTab(targetTab, transitionToken ?? undefined), () => {
            const restored = useEditorStore.getState();
            const expectedDraft = targetTab.session?.effectDraft;
            const draft = restored.effectDraft;
            const draftMatches = expectedDraft ? draft?.phase === 'conflict'
              && draft.layerId === expectedDraft.layerId && draft.nodeId === expectedDraft.nodeId
              && draft.kind === expectedDraft.kind && draft.token !== expectedDraft.token
              : draft === null;
            return restored.documentReplacementEpoch === source.documentReplacementEpoch + 1
              && restored.document === (targetTab.session?.document ?? null)
              && (targetTab.session ? restored.history === targetTab.session.history
                : restored.history.undoStack.length === 0 && restored.history.redoStack.length === 0)
              && draftMatches;
          });
          const restored = useEditorStore.getState();
          const restoredSession = restored.captureDocumentSession();
          const targetHolds = () => {
            const current = useEditorStore.getState();
            return current.documentReplacementEpoch === restored.documentReplacementEpoch
              && editorDocumentSessionsEqual(current.captureDocumentSession(), restoredSession);
          };
          // The native publication is proven even when its observer threw before
          // restoreLiveDocumentTab could request the canvas redraw.
          try { compositorRef.current?.invalidate(); } catch { /* Redraw failure does not undo the proven native publication. */ }
          dirtyRef.current = true;
          if (!targetId) publishCloseStep(() => setHubOpen(true),
            () => targetHolds() && useEditorStore.getState().hubOpen);
          const publishedTarget: DocumentTabSession = restoredSession.document ? {
            ...targetTab, kind: 'document', title: documentTabTitle(restoredSession.document.name, restoredSession.savedProjectName),
            dirty: restoredSession.dirty, memoryBytes: estimateDocumentSessionBytes(restoredSession), session: restoredSession,
          } : createEmptyDocumentTab(finalTargetId);
          const finalTabs = targetId
            ? sourceTabs.filter((tab) => tab.id !== tabId).map((tab) => tab.id === targetId ? publishedTarget : tab)
            : [publishedTarget];
          publishCloseStep(() => commitDocumentTabState(finalTabs, finalTargetId),
            () => targetHolds() && tabPublicationHolds(finalTabs, finalTargetId));
          releaseCorrespondence = () => targetHolds() && tabPublicationHolds(finalTabs, finalTargetId);
          pairedTarget = true;
          documentFileHandlesRef.current.delete(tabId);
          documentFileHandleDocumentsRef.current.delete(tabId);
          releaseCloseTransition();
          outcome = { disposition: 'completed', code: 'none' };
          if (observer) try { outcome = { ...outcome, owner: {
            tabId: finalTargetId, document: restored.document ? new WeakRef(restored.document) : null,
            epoch: restored.documentReplacementEpoch,
          } }; } catch { /* Optional evidence cannot interrupt native cleanup. */ }
          try {
            try { useEditorStore.getState().disposeDocumentSession(sourceSession); } finally { releaseClosedRenderer(); }
          } catch (error) {
            observationError = error;
            outcome = { ...outcome, disposition: 'completed-with-cleanup', code: 'cleanup' };
            showToast(IO_COPY.closedCleanup, 'error');
          }
          void clearRecoveryCheckpointAfterCompletedAction(tabId, cleanupRecoveryCheckpoint, reportRecoveryCleanupFailure);
        } catch (error) {
          observationError = error;
          outcome = { ...outcome,
            disposition: outcome.disposition === 'completed' || outcome.disposition === 'completed-with-cleanup'
              ? 'completed-with-cleanup' : 'unconfirmed',
            code: retainedCloseFence ? 'quarantined' : 'failure' };
          if (!pairedTarget && !useEditorStore.getState().effectDraft) {
            try {
              const rollbackEpoch = useEditorStore.getState().documentReplacementEpoch;
              publishCloseStep(() => useEditorStore.getState().restoreDocumentSession(sourceSession, undefined, transitionToken ?? undefined), () => {
                const current = useEditorStore.getState();
                return current.documentReplacementEpoch === rollbackEpoch + 1
                  && current.document === sourceSession.document && current.history === sourceSession.history
                  && current.effectDraft === null;
              });
              const rollback = useEditorStore.getState();
              const rollbackSession = rollback.captureDocumentSession();
              const rollbackHolds = () => {
                const current = useEditorStore.getState();
                return current.documentReplacementEpoch === rollback.documentReplacementEpoch
                  && editorDocumentSessionsEqual(current.captureDocumentSession(), rollbackSession);
              };
              publishCloseStep(() => setHubOpen(source.hubOpen),
                () => rollbackHolds() && useEditorStore.getState().hubOpen === source.hubOpen);
              const rollbackTabs = sourceTabs.map((tab) => tab.id === tabId ? { ...tab, session: rollbackSession } : tab);
              publishCloseStep(() => commitDocumentTabState(rollbackTabs, tabId),
                () => rollbackHolds() && tabPublicationHolds(rollbackTabs, tabId));
              releaseCorrespondence = () => rollbackHolds() && tabPublicationHolds(rollbackTabs, tabId);
              try { compositorRef.current?.invalidate(); } catch { /* The restored session and tab remain the release witnesses. */ }
              dirtyRef.current = true;
              outcome = { disposition: 'refused', code: 'failure', reason: outcome.reason };
            } catch { quarantineClose('restoring'); }
          } else if (!pairedTarget) {
            // A published recovery draft belongs to the target. Retain it and
            // all source resources when its tab correspondence cannot be proven.
            quarantineClose('publishing');
          }
          showToast(IO_COPY.closeTab, 'error');
        }
      } catch (error) {
        observationError = error;
        outcome = { ...outcome,
          disposition: retainedCloseFence || outcome.disposition === 'unconfirmed' ? 'unconfirmed'
            : outcome.disposition === 'completed' || outcome.disposition === 'completed-with-cleanup'
              ? 'completed-with-cleanup' : 'refused',
          code: retainedCloseFence ? 'quarantined' : 'failure' };
        showToast(IO_COPY.closeTab, 'error');
      } finally {
        releaseResourceVisit?.();
        finishCloseTransition();
      }
    } finally {
      observeDocumentTabTransition(observer, () => ({ phase: 'settled', outcome: {
        ...outcome, reason: outcome.reason ?? (observationError instanceof Error ? observationError.message : undefined),
      } }));
    }
  // `saveProject` is declared below; it is intentionally read from this
  // callback's closure, not its dependency array, to avoid a temporal-dead
  // zone during hook construction.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `saveProject` is declared below this callback, so listing it here would read it in the temporal dead zone during hook construction; every other dependency is listed.
  }, [acquireTabBusy, activeDocumentTabIdRef, commitDocumentTabState, compositorRef, confirmCloseDocumentTab, deferHeavyWorkRef, dirtyRef, documentFileHandleDocumentsRef, documentFileHandlesRef, documentTabChangeBlockedMessage, documentTabsRef, hydratePagedDocument, releaseTabBusy, reportRecoveryCleanupFailure, restoreLiveDocumentTab, saveInFlightRef, saveLinkedProject, setHubOpen, showToast, sourceDocumentEditIsActive, switchDocumentTab, tabOperationBusyRef, tabTransitionRef, waitForFileChecks]);

  const openSampleTour = useCallback(async (item: EmptyCanvasSampleTourItem) => {
    const opened = await createSampleInTab();

    if (!opened) {
      return;
    }

    const state = useEditorStore.getState();
    if (!state.showPanels) {
      state.togglePanels();
    }
    state.focusPanel(item.targetPanel);
  }, [createSampleInTab]);

  const placeFilePicker = useCallback(() => {
    filePickerModeRef.current = 'place';
    fileInputRef.current?.click();
  }, [fileInputRef, filePickerModeRef]);


  storageCloseRef.current = (tabId) => { void closeDocumentTab(tabId, undefined, true); };

  /**
   * Edit Contents — open a Smart Object's pixels as their own document tab.
   *
   * The contents get a real, full-featured document: layers, adjustments, every tool. What makes it
   * a Smart Object edit rather than just another tab is the link stamped on the child tab, which is
   * what `commitSmartObjectContents` re-verifies before writing anything back.
   *
   * The contents are the layer's own pixels rather than a separately stored source. That is an
   * honest limit, not an oversight: a persisted nested layer stack is the part that makes the model
   * recursive, and it is gated on the memory and history decisions recorded in ADR 0045.
   */
  const editSmartObjectContents = useCallback(async (layerId?: string) => {
    const compositor = compositorRef.current;
    const parentDocument = useEditorStore.getState().document;

    if (!compositor || !parentDocument) {
      throw new Error('Open or create a document before editing Smart Object contents.');
    }

    const targetId = layerId ?? parentDocument.activeLayerId;
    const layer = findLayerById(parentDocument.layers, targetId) ?? null;
    const smartObject = layer?.smartObject ?? null;

    if (!layer || !smartObject) {
      throw new Error('Select a Smart Object before editing its contents.');
    }

    if (layer.locked) {
      throw new Error(`"${layer.name}" is locked.`);
    }

    const pixels = useEditorStore.getState().resourceBridge?.readLayerPixels?.(layer) ?? null;

    const sourceMatches = pixels && compositor.captureLayerHistoryResourceProof(layer.id, pixels.width, pixels.height);
    if (!pixels || !sourceMatches) {
      throw new Error('The Smart Object contents could not be read back.');
    }

    const link: SmartObjectContentsEdit = {
      parentTabId: activeDocumentTabIdRef.current,
      parentDocumentId: parentDocument.id,
      layerId: layer.id,
      layerName: layer.name,
      parentSourceMatches: (allowPaged) => compositorRef.current === compositor && sourceMatches(allowPaged),
    };
    const title = smartObject.originalSourceId ? smartObjectPreviewCopy.previewTitle(smartObject.name) : `${smartObject.name} (contents)`;
    const opened = await runAsNewDocumentTab(title, async (transitionToken) => {
      const contents = createRasterLayer({ name: smartObject.name, width: pixels.width, height: pixels.height });
      const nextDocument = createDocument({
        activeLayerId: contents.id,
        height: pixels.height,
        layers: [contents],
        name: title,
        width: pixels.width,
      });
      const liveBridge = useEditorStore.getState().resourceBridge;

      // Exact install or nothing: a partially uploaded contents document would commit garbage back
      // over the parent's pixels.
      if (liveBridge?.installLayerPixelsChecked?.(contents, pixels.width, pixels.height, pixels.data) !== true) {
        throw new Error('The Smart Object contents could not be installed exactly.');
      }

      setLoadedDocument(nextDocument, { dirty: false, savedProjectName: null, transitionToken });
    });

    if (!opened) {
      return;
    }

    const activeId = activeDocumentTabIdRef.current;
    useDocumentTabsStore.getState().publish(
      documentTabsRef.current.map((tab) => (tab.id === activeId ? { ...tab, smartObjectEdit: link } : tab)),
      activeId,
    );
    showToast(
      smartObject.originalSourceId ? smartObjectPreviewCopy.editingOriginal : `Editing the contents of "${smartObject.name}". Use Layer ▸ Smart Object ▸ Commit Contents when you are done.`,
      'info',
    );
  }, [activeDocumentTabIdRef, compositorRef, documentTabsRef, runAsNewDocumentTab, setLoadedDocument, showToast]);

  /**
   * Flatten a contents tab back into the Smart Object it came from, then close it.
   *
   * Every part of the link is re-verified against the live tabs and the live document, because the
   * parent can be closed, replaced, rasterized, or have the layer deleted while the contents tab is
   * open. Even when those identities still match, the parent must still hold the source the child opened.
   */
  const commitSmartObjectContents = useCallback(async () => {
    const compositor = compositorRef.current;
    const contentsDocument = useEditorStore.getState().document;
    const childTabId = activeDocumentTabIdRef.current;
    const link = documentTabsRef.current.find((tab) => tab.id === childTabId)?.smartObjectEdit ?? null;

    if (!compositor || !contentsDocument || !link) {
      throw new Error('This tab is not editing Smart Object contents.');
    }

    const parentTab = documentTabsRef.current.find((tab) => tab.id === link.parentTabId) ?? null;

    if (!parentTab) {
      throw new Error(`The document holding "${link.layerName}" is no longer open, so the contents cannot be committed.`);
    }

    if (!link.parentSourceMatches(true)) return 'parent-source-changed' as const;

    // An already-locked destination can refuse without flattening or leaving the contents tab.
    const savedParent = parentTab.session?.document;
    const savedLayer = savedParent?.id === link.parentDocumentId ? findLayerById(savedParent.layers, link.layerId) : undefined;
    if (savedLayer?.smartObject && savedLayer.locked) {
      throw new ConfirmDialogRefusal(smartObjectPreviewCopy.parentLocked(savedLayer.name));
    }

    const flattened = compositor.readCompositePixelsSrgb(contentsDocument);
    await switchDocumentTab(link.parentTabId);

    const parentDocument = useEditorStore.getState().document;
    const layer = findLayerById(parentDocument?.layers, link.layerId) ?? null;

    if (activeDocumentTabIdRef.current !== link.parentTabId
      || documentTabsRef.current.find(tab => tab.id === childTabId)?.smartObjectEdit !== link
      || !parentDocument || parentDocument.id !== link.parentDocumentId || !layer?.smartObject) {
      throw new Error(`"${link.layerName}" is no longer a Smart Object in that document, so the contents were not committed.`);
    }

    if (!link.parentSourceMatches()) {
      await switchDocumentTab(childTabId);
      return 'parent-source-changed' as const;
    }

    // Confirm the live lock after the asynchronous tab switch, before taking a backup or writing pixels.
    if (layer.locked) {
      await switchDocumentTab(childTabId);
      throw new ConfirmDialogRefusal(smartObjectPreviewCopy.parentLocked(layer.name));
    }

    const sourceSize = layerSourceSize(layer);

    if (sourceSize.w !== flattened.width || sourceSize.h !== flattened.height) {
      throw new Error(
        `The contents are now ${flattened.width.toString()} × ${flattened.height.toString()} but "${link.layerName}" expects `
        + `${sourceSize.w.toString()} × ${sourceSize.h.toString()}. Restore the contents size before committing.`,
      );
    }

    const bridge = useEditorStore.getState().resourceBridge;

    if (!bridge) {
      throw new Error('The renderer is unavailable.');
    }

    const backupId = createId('smart-object-contents-before');
    bridge.copyLayer(layer.id, backupId);
    const apply = () => {
      const liveBridge = useEditorStore.getState().resourceBridge;
      liveBridge?.applyImage(layer.id, 'layer', flattened.width, flattened.height, flattened.data, 1, true);
    };
    const restore = () => {
      useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id);
    };

    apply();
    const witness = useEditorStore.getState().commitCompletedResourceCommand(
      'Commit Smart Object contents',
      apply,
      restore,
      [backupId],
      sourceSize.w * sourceSize.h * 8,
    );
    // The contents tab's changes were just saved — into the parent — so closing it must not warn
    // that "unsaved changes will be lost". Clearing the link at the same time stops a stale one
    // from surviving if the close is somehow cancelled.
    useDocumentTabsStore.getState().publish(
      documentTabsRef.current.map((tab) => (
        tab.id === childTabId ? { ...tab, dirty: false, smartObjectEdit: undefined } : tab
      )),
      activeDocumentTabIdRef.current,
    );
    await closeDocumentTab(childTabId);
    showDocumentEditSuccess(showToast, `Committed the contents of "${link.layerName}"`, witness);
  }, [activeDocumentTabIdRef, closeDocumentTab, compositorRef, documentTabsRef, showToast, switchDocumentTab]);

  const replaceContentsFilePicker = useCallback(() => {
    filePickerModeRef.current = 'replace-contents';
    fileInputRef.current?.click();
  }, [fileInputRef, filePickerModeRef]);

  const readProjectSaveDestination = useCallback((): Readonly<ProjectSaveDestination> => {
    const state = useEditorStore.getState();
    const currentDocument = state.document;
    const tabId = activeDocumentTabIdRef.current;
    const handle = documentFileHandlesRef.current.get(tabId);
    const boundDocument = documentFileHandleDocumentsRef.current.get(tabId);
    const corresponds = currentDocument !== null && boundDocument !== undefined
      && (boundDocument === currentDocument || documentsSharePublishedLineage(boundDocument, currentDocument));
    return Object.freeze({
      tabId,
      documentId: currentDocument?.id ?? null,
      documentEpoch: state.documentReplacementEpoch,
      kind: !currentDocument ? 'no-document' : !handle ? 'download' : corresponds ? 'opened-file' : 'correspondence-review',
      fileName: currentDocument ? projectSavePresentationText(state.savedProjectName ?? projectDownloadName(currentDocument)) : null,
      openedFileName: handle ? projectSavePresentationText(handle.name) : null,
    });
  }, [activeDocumentTabIdRef, documentFileHandleDocumentsRef, documentFileHandlesRef]);

  /** One finished file waiting for the click the browser asked for. */
  const readySaveRef = useRef<{
    readonly tabId: string;
    readonly document: EditorDocument;
    readonly savedSelections: ReturnType<ReturnType<typeof useEditorStore.getState>['savedSelectionsForDocument']>;
    readonly stored: Awaited<ReturnType<typeof settleMissingMasks>>;
    readonly archive: Uint8Array;
  } | null>(null);

  const liveTabIsDirty = useCallback((tabId: string): boolean => (activeDocumentTabIdRef.current === tabId
    ? useEditorStore.getState().dirty
    : documentTabsRef.current.find((tab) => tab.id === tabId)?.dirty) ?? false, [activeDocumentTabIdRef, documentTabsRef]);

  /** Keeps the finished file until its document changes or closes: it can be hundreds of megabytes. */
  const keepReadySave = useCallback((kept: NonNullable<typeof readySaveRef.current>): void => {
    readySaveRef.current = kept;
    const check = () => {
      if (readySaveRef.current === kept) {
        // Mid-switch the active tab and the editor's document briefly disagree.
        if (tabOperationBusyRef.current || liveTabDocument(kept.tabId).document === kept.document) return;
        readySaveRef.current = null;
      }
      stops.forEach((stop) => stop());
    };
    const stops = [useEditorStore.subscribe(check), useDocumentTabsStore.subscribe(check)];
  }, [liveTabDocument, tabOperationBusyRef]);
  /** Documents whose "not saved yet" card may still be up; a save's own outcome takes that card's place. */
  const savesWaitingRef = useRef(new Set<string>());
  const saveAgainRef = useRef<(fileName?: string) => void>(() => undefined);

  /** No state of this tab, now or through Undo and Redo, counts as saved any more. */
  const forgetTabSave = useCallback((tabId: string): void => {
    const history = tabId === activeDocumentTabIdRef.current
      ? useEditorStore.getState().history
      : documentTabsRef.current.find((tab) => tab.id === tabId)?.session?.history;
    if (history) useEditorStore.getState().forgetDocumentSave(history);
    useDocumentTabsStore.getState().markTabUnsaved(tabId);
  }, [activeDocumentTabIdRef, documentTabsRef]);

  /** Nothing threatens these tabs' files any more, so a saved or closed tab needs no recovery copy. */
  const dropHeldCopies = useCallback((tabIds: readonly string[], reason: RecoveryHoldReason): void => {
    for (const tabId of tabIds) {
      releaseRecoveryCopy(tabId, reason);
      const unneeded = () => !liveTabIsDirty(tabId) || tabStillShowsItsSave(tabId)();
      if (unneeded()) void cleanupRecoveryCheckpoint(tabId, null, unneeded);
    }
  }, [liveTabIsDirty, tabStillShowsItsSave]);

  /**
   * Several tabs may hold the same file: chosen again in the Save dialog, opened twice, or dropped twice.
   * Compares the target with every open tab's file, and returns what to do once the target's old contents are
   * gone: each tab of the file loses it, becomes unsaved and keeps a recovery copy, so it can neither
   * overwrite this save nor close in silence. The saving tab is included only when asked.
   */
  const findFileOwners = useCallback(async (savingTabId: string, target: FileSystemFileHandle) => {
    const compared = new Map<FileSystemFileHandle, boolean | 'unknown'>();
    const writing = [...fileWritesRef.current.values()].map((write) => write.handle);
    await Promise.all([...documentFileHandlesRef.current.values(), ...writing].map(async (handle) => {
      try { compared.set(handle, handle === target || await handle.isSameEntry(target)); }
      catch { compared.set(handle, 'unknown'); }
    }));
    return (fileName: string, includeSaving: boolean): void => {
      const released: string[] = [];
      // A file bound since the comparison is unknown too, and unknown counts as the same file.
      const sameFile = (handle: FileSystemFileHandle) => compared.get(handle) ?? 'unknown';
      const losing = new Map(documentFileHandlesRef.current);
      for (const [tabId, write] of fileWritesRef.current) {
        if (tabId === savingTabId || sameFile(write.handle) === false) continue;
        write.lost = true;
        // A first save has no file yet, but its document must not close in silence either.
        if (!losing.has(tabId)) losing.set(tabId, write.handle);
      }
      for (const [tabId, handle] of losing) {
        const same = sameFile(handle);
        if (same === false || (tabId === savingTabId && !includeSaving)) continue;
        const tab = documentTabsRef.current.find((candidate) => candidate.id === tabId);
        const document = liveTabDocument(tabId).document;
        documentFileHandlesRef.current.delete(tabId);
        documentFileHandleDocumentsRef.current.delete(tabId);
        fileLossesRef.current.set(tabId, (fileLossesRef.current.get(tabId) ?? 0) + 1);
        holdRecoveryCopy(tabId, 'file-lost');
        // Its recovery copy was dropped when it was saved; let the next one be written.
        if (document) {
          noteRecoverySavepoint(tabId, document, { stillSaved: () => false });
          recordSavedRevertFile(document.id, null);
        }
        forgetTabSave(tabId);
        released.push(tabId);
        // The saving tab's own outcome is told by the save itself.
        if (tab && tabId !== savingTabId && !fileWritesRef.current.has(tabId)) showToast(projectSaveReplacedNotice(tab.title, fileName, same === true), 'info');
      }
      if (released.length > 0) {
        const copied = flushRecoveryCheckpoint();
        void (async () => {
          // A tab change that was running may have put the older, saved state back.
          await waitForDocumentIdle(() => tabOperationBusyRef.current);
          const lost = () => released.filter((tabId) => recoveryCopyIsHeld(tabId, 'file-lost'));
          lost().forEach(forgetTabSave);
          if (!(await copied).ok && lost().length > 0) await flushRecoveryCheckpoint();
        })();
      }
    };
  }, [documentFileHandleDocumentsRef, documentFileHandlesRef, documentTabsRef, forgetTabSave, liveTabDocument, showToast, tabOperationBusyRef]);

  /** The file has just lost its contents: compares and releases as one check that saves and closes wait for. */
  const releaseLostFile = useCallback((savingTabId: string, handle: FileSystemFileHandle): Promise<void> => {
    const check = findFileOwners(savingTabId, handle).then((release) => { release(handle.name, true); })
      .finally(() => { fileChecksRef.current.delete(check); });
    fileChecksRef.current.add(check);
    return check;
  }, [findFileOwners]);

  // Another window emptied or wrote a file: any document here that was opened from it is not saved any more.
  const releaseLostFileRef = useRef(releaseLostFile);
  useEffect(() => { releaseLostFileRef.current = releaseLostFile; }, [releaseLostFile]);
  useEffect(() => onFileReplacedElsewhere((handle) => { releaseLostFileRef.current('', handle).catch(() => undefined); }), []);

  const saveProject = useCallback(async (
    requestedFileName?: string,
    expected?: { readonly tabId: string; readonly document: EditorDocument; readonly handle: FileSystemFileHandle },
    onRefusal?: (reason: string) => void,
    onOutcome?: ProjectSaveOutcomeObserver,
  ): Promise<boolean> => {
    const compositor = compositorRef.current;
    const savingTabId = activeDocumentTabIdRef.current;
    const initialDocument = useEditorStore.getState().document;
    let deliveredFileName: string | null = null;
    let delivery: ProjectSaveOutcome['delivery'] | null = null;
    let archiveByteSize: number | undefined;
    let editorComplete = false;
    let pickedHandle = null as FileSystemFileHandle | null;
    let fileWrite = null as FileWrite | null;
    let refusalReason: string | undefined;
    const showOutcome: ShowNotification = (message, tone = 'info', action) => {
      if (initialDocument && savesWaitingRef.current.delete(initialDocument.id)) {
        showToast(message, tone, action, undefined, { ...operationNotificationPolicy(initialDocument.id, tone), replaceKey: 'project-save-waiting' });
      } else if (action) showToast(message, tone, action);
      else showToast(message, tone);
    };
    /**
     * Ordinary save refusals leave by this door. The toast is for the canvas;
     * `onRefusal` is for a modal surface sitting above the toast stack (the
     * dialog overlay is z-dialog and the toasts are z-notice), so a caller that owns a
     * dialog can show the reason this code already computed instead of a
     * generic "not saved" that is sometimes simply untrue.
     */
    const refuse = (reason: string, tone: 'info' | 'error' = 'info'): false => {
      refusalReason = reason;
      // Before a file was chosen the save is still waiting, so its card stays.
      if (pickedHandle || delivery) showOutcome(reason, tone);
      else showToast(reason, tone);
      onRefusal?.(reason);
      return false;
    };

    if (!compositor || !initialDocument || sourceDocumentEditIsActive() || deferHeavyWorkRef.current.size > 0) {
      if (useEditorStore.getState().effectDraft) return refuse(EFFECT_DRAFT_COPY.blocked);
      if (useEditorStore.getState().opacityDraft) return refuse(LAYER_OPACITY_DRAFT_COPY.blocked);
      if (sourceDocumentEditIsActive()) return refuse('Finish the edit on the canvas before saving.');
      if (deferHeavyWorkRef.current.size > 0) return refuse('Wait for the current edit to finish before saving.');
      return refuse(initialDocument
        ? 'The editor isn’t ready to save yet. Your edits are still open. Try again in a moment.'
        : 'Open or create a document before saving.');
    }
    if (expected && (expected.tabId !== savingTabId || expected.document !== initialDocument
      || documentFileHandlesRef.current.get(savingTabId) !== expected.handle
      || documentFileHandleDocumentsRef.current.get(savingTabId) !== expected.document)) {
      return refuse('The document changed after you chose Save, so nothing was written. Review it and save again.');
    }

    if (saveInFlightRef.current.has(savingTabId)) {
      return refuse('This document is already saving. Wait for it to finish before saving again.');
    }
    saveInFlightRef.current.add(savingTabId);

    let cleanupFailureReported = false;
    let transitionToken: DocumentTransitionToken | null = null;
    let editFenceHeld = false;
    let statusSaysSaving = false;
    let saveStage: 'admission' | 'prepare' | 'permission' | 'archive' | 'create-writable' | 'write' | 'close' | 'publish' = 'admission';

    try {
      saveStage = 'prepare';
      const requestedSaveAs = requestedFileName !== undefined;
      const writableHandle = requestedSaveAs ? null : documentFileHandlesRef.current.get(savingTabId) ?? null;
      let writableDocument = requestedSaveAs ? null : documentFileHandleDocumentsRef.current.get(savingTabId) ?? null;
      // Cmd+S may arrive before the low-priority tab/autosave synchronizer has
      // observed a normal immutable history commit. Advance only through the
      // store's private command witness; a same-id clone never inherits H1.
      if (writableHandle && writableDocument && writableDocument !== initialDocument
        && documentsSharePublishedLineage(writableDocument, initialDocument)) {
        writableDocument = initialDocument;
        documentFileHandleDocumentsRef.current.set(savingTabId, initialDocument);
        // Keep the inactive-session authority in lockstep with the newly
        // witnessed successor before the savepoint is published.
        syncLiveDocumentTab(savingTabId);
      }
      if (!writableHandle) {
        // The same lag without a file: the savepoint would be refused after the bytes had landed.
        const projected = documentTabsRef.current.find((tab) => tab.id === savingTabId)?.session?.document;
        if (projected && projected !== initialDocument && documentsSharePublishedLineage(projected, initialDocument)) {
          syncLiveDocumentTab(savingTabId);
        }
      }
      // Covers pointer/resource mutations as well as document transitions. Set
      // it before the permission await so pointerup cannot commit mid-save.
      if (tabOperationBusyRef.current) return refuse('Wait for the current document action to finish before saving.');
      // Mark the fence as owned before any observable projection. If a store
      // subscriber throws while the busy projection is published, `finally`
      // still releases every local and UI flag.
      editFenceHeld = true;
      acquireTabBusy();
      // Permission is the first asynchronous operation on an in-place save so
      // Chromium can associate the prompt with the Cmd+S/menu user gesture.
      if (writableHandle && writableDocument !== initialDocument) {
        return refuse('The opened file no longer matches this document. Use Save Project As… to save a copy.');
      }
      saveStage = 'permission';
      if (writableHandle && !(await ensureReadWritePermission(writableHandle))) {
        const name = useEditorStore.getState().savedProjectName ?? projectDownloadName(initialDocument);
        return refuse(`Save needs permission to write ${name}. Grant permission and try again, or use Save Project As…`);
      }
      // A write to disk can take seconds, and only the status bar says so. A project photo's status is its project's.
      if (writableHandle && !getProjectDocumentLink(initialDocument.id)) {
        statusSaysSaving = true;
        recordLinkedProjectSaveAttempt(initialDocument, { state: 'saving' });
      }
      // A progressively opened photo still shows its 2048 px preview. Wait for
      // the full pixels (after the permission prompt, which needs the user
      // gesture) so the archive never stores the upscaled preview.
      if (fullResolutionBlockReason(initialDocument.id) !== null) {
        try { await awaitPendingFullResolutionUpgrade(initialDocument.id); }
        catch { return refuse(FULL_RESOLUTION_COPY.failed, 'error'); }
      }

      // Freeze document replacement/mutation before taking the archive source
      // snapshot. This keeps an older encode from later overwriting newer
      // pixels and serializes the tab against ordinary editor commands.
      saveStage = 'prepare';
      if (useEditorStore.getState().effectDraft) return refuse(EFFECT_DRAFT_COPY.blocked);
      if (useEditorStore.getState().opacityDraft) return refuse(LAYER_OPACITY_DRAFT_COPY.blocked);
      transitionToken = useEditorStore.getState().acquireDocumentTransition();
      const savingSession = useEditorStore.getState().captureDocumentSession();
      const currentDocument = savingSession.document;
      if (!currentDocument || currentDocument !== initialDocument) {
        return refuse('The document changed before the save could start, so nothing was written. Review it and save again.');
      }
      const savingSavedSelections = useEditorStore.getState().savedSelectionsForDocument(currentDocument.id);
      const exactSaveSource = (): boolean => {
        const state = useEditorStore.getState();
        return state.document === currentDocument
          && state.savedSelectionsForDocument(currentDocument.id) === savingSavedSelections;
      };
      saveStage = 'archive';
      const ready = readySaveRef.current;
      readySaveRef.current = null;
      const reused = !writableHandle && ready?.document === currentDocument && ready.savedSelections === savingSavedSelections ? ready : null;
      const { createGimpshopArchive } = await import('@/lib/project/gimpshop');
      const stored = reused?.stored
        ?? await settleMissingMasks({ document: currentDocument, tabId: savingTabId, masks: compositor, isCurrent: exactSaveSource });
      if (useEditorStore.getState().effectDraft) return refuse(EFFECT_DRAFT_COPY.blocked);
      if (useEditorStore.getState().opacityDraft) return refuse(LAYER_OPACITY_DRAFT_COPY.blocked);
      if (!exactSaveSource()) return refuse('The document changed before the save could start, so nothing was written. Review it and save again.');
      const archive = reused?.archive ?? await createGimpshopArchive({
        document: stored.document,
        viewport: savingSession.viewport,
        readLayerPixels: (layer) => compositor.readLayerPixelsSrgb(layer),
        readMaskPixels: (layer) => compositor.readMaskPixelsSrgb(layer),
        savedSelections: savingSavedSelections,
      });
      archiveByteSize = archive.byteLength;
      if (useEditorStore.getState().effectDraft) return refuse(EFFECT_DRAFT_COPY.blocked);
      if (useEditorStore.getState().opacityDraft) return refuse(LAYER_OPACITY_DRAFT_COPY.blocked);
      if (!exactSaveSource()) return refuse('The document changed before the save could start, so nothing was written. Review it and save again.');
      let fileName = requestedFileName
        ? normalizeProjectFileName(requestedFileName)
        : savingSession.savedProjectName ?? projectDownloadName(currentDocument);
      if (!writableHandle && supportsSaveFilePicker()) {
        // Ask only once the bytes exist: the browser empties an existing file
        // as soon as it is chosen, so a failed archive must come first.
        // The dialog can stay open for minutes. The bytes are final, so let go
        // of the document: an Ask or enlarge result that finishes meanwhile
        // must land, not be refused. Identity is checked again before publishing.
        useEditorStore.getState().releaseDocumentTransition(transitionToken);
        transitionToken = null;
        releaseTabBusy();
        editFenceHeld = false;
        // Any of these files may be the one chosen, and emptied. Copy their documents while the person decides.
        const copiedAhead = [...documentFileHandlesRef.current.keys()];
        const thisDialog = Symbol('save dialog');
        copiedAhead.forEach((tabId) => { holdRecoveryCopy(tabId, thisDialog); });
        try {
          const picking = pickSaveFile(fileName, SAVE_PROJECT_ACCEPT_TYPES);
          if (copiedAhead.length > 0) void flushRecoveryCheckpoint();
          pickedHandle = await picking;
          if (pickedHandle) {
            // The browser has emptied the chosen file already: whatever used it is saved nowhere until a write lands.
            announceReplacedFile(pickedHandle);
            await releaseLostFile(savingTabId, pickedHandle);
          }
          // Dismissing the dialog is a choice, not a failure: no reason, no toast.
          if (!pickedHandle) {
            if (reused) keepReadySave(reused);
            return false;
          }
          fileName = pickedHandle.name || fileName;
        } catch (error) {
          // A slow archive can outlive the click that asked for it. Keep it, so
          // the next Save opens the dialog at once. If even that fresh click is
          // refused, or the dialog cannot open at all, the download still works.
          if (!reused && isFsAccessGestureRefusal(error)) {
            keepReadySave({ tabId: savingTabId, document: currentDocument, savedSelections: savingSavedSelections, stored, archive });
            const documentId = currentDocument.id;
            savesWaitingRef.current.add(documentId);
            refusalReason = projectSaveReadyReason(fileName);
            showToast(PROJECT_SAVE_WAITING_COPY.message(fileName), 'info', {
              label: PROJECT_SAVE_WAITING_COPY.save,
              run: () => { if (useEditorStore.getState().document?.id === documentId) saveAgainRef.current(requestedFileName); },
            }, undefined, { subject: { kind: 'document', documentId }, ending: { kind: 'dismissed' }, replaceKey: 'project-save-waiting' });
            onRefusal?.(refusalReason);
            return false;
          }
        } finally {
          dropHeldCopies(copiedAhead, thisDialog);
        }
      }
      if (pickedHandle && !/\.gimpshop$/i.test(pickedHandle.name)) return refuse(projectSaveNameReason(pickedHandle.name, liveTabIsDirty(savingTabId)), 'error');
      const targetHandle = writableHandle ?? pickedHandle;
      const destination = targetHandle ? 'on-disk' as const : 'downloaded' as const;
      // A project photo's file is a separate copy: its edits still belong to
      // the project, so the tab, its recovery copy and Save stay as they were.
      const separateCopy = pickedHandle !== null
        && (getProjectDocumentLink(currentDocument.id) !== undefined || detachedProjectPhotos.has(currentDocument.id));
      const savepoint = separateCopy ? 'downloaded' as const : destination;

      if (targetHandle) {
        if (writableHandle && (documentFileHandlesRef.current.get(savingTabId) !== writableHandle
          || documentFileHandleDocumentsRef.current.get(savingTabId) !== currentDocument)) {
          return refuse('The opened file changed before the save could start, so nothing was written. Save again, or use Save Project As…');
        }
        // From here a report about this file marks this write, even before the tab is bound to it.
        fileWrite = { handle: targetHandle, lost: false };
        fileWritesRef.current.set(savingTabId, fileWrite);
        const releaseOtherOwners = await findFileOwners(savingTabId, targetHandle);
        if (writableHandle && fileWrite.lost) {
          return refuse('The opened file changed before the save could start, so nothing was written. Save again, or use Save Project As…');
        }
        saveStage = 'create-writable';
        await writeFileHandle(targetHandle, archive);
        deliveredFileName = fileName;
        delivery = 'on-disk';
        saveStage = 'publish';
        announceReplacedFile(targetHandle);
        // Opened files are only replaced now; for a chosen one this catches a tab that took the file since.
        releaseOtherOwners(fileName, false);
        let written: File | null = null;
        if (!separateCopy) try { written = await targetHandle.getFile(); } catch { /* The save itself landed; only Revert loses its source. */ }
        // Nothing was fenced during the dialog, so a tab change or an Ask variant may be running.
        // The bytes are in the file whatever happens next, so a wait that runs out is not a failed save.
        let idle = true;
        do {
          await waitForFileChecks();
          if (pickedHandle) idle = await waitForDocumentIdle(() => tabOperationBusyRef.current);
        } while (fileChecksRef.current.size > 0);
        // The one decision. From here to the published savepoint nothing may wait: a report that the file was
        // replaced lands either before this line, and the save is not called saved, or after the tab is bound to
        // the file, and the report finds it.
        if (fileWrite.lost) return refuse(projectSaveOvertakenReason(fileName, liveTabIsDirty(savingTabId)), 'error');
        if (stored.unreadable.length === 0 && recoveryCopyIsHeld(savingTabId, 'file-lost')) dropHeldCopies([savingTabId], 'file-lost');
        // The file the tab was opened from no longer holds those bytes: Revert goes back to these, or to nothing.
        if (!separateCopy) recordSavedRevertFile(currentDocument.id, written?.size === archive.byteLength ? { kind: 'project', file: written } : null);
        if (!idle) return refuse(projectSaveTabChangedReason(fileName, destination));
        if (pickedHandle) {
          const live = liveTabDocument(savingTabId).document;
          if (!separateCopy && live && live !== currentDocument && documentsSharePublishedLineage(currentDocument, live)) {
            // The file holds the version from before the change; the tab keeps it and stays unsaved.
            documentFileHandlesRef.current.set(savingTabId, pickedHandle);
            documentFileHandleDocumentsRef.current.set(savingTabId, currentDocument);
            // Undo may still reach the point saved to an earlier file; this one holds something else.
            forgetTabSave(savingTabId);
            syncLiveDocumentTab(savingTabId);
          }
        }
      } else {
        const blob = new Blob([uint8ArrayToArrayBuffer(archive)], { type: 'application/x-gimpshop' });
        deliveredFileName = fileName;
        delivery = 'download-unconfirmed';
        downloadBlob(blob, fileName);
        delivery = 'download-requested';
      }
      saveStage = 'publish';
      if (!exactSaveSource()) return refuse(projectSaveTabChangedReason(fileName, destination));
      rememberRecentFile(fileName, 'project');
      // A normal disk save must not replace the existing Recents capability
      // with an undefined name-keyed entry. Downloads remain ordinary recents.
      if (!writableHandle) {
        const recentCaptureToken = Object.freeze({});
        recentCaptureStatesRef.current.set(recentCaptureToken, 'pending');
        if (pickedHandle) pendingHandlesRef?.current.set(recentCaptureToken, { handle: pickedHandle });
        admitRecentCapture(
          { active: activeRecentCaptureTokensRef.current, latest: latestRecentCaptureTokensRef.current, predecessors: recentCapturePredecessorsRef.current },
          recentAssetId(fileName, 'project'),
          recentCaptureToken,
        );
        captureRecentAssetRef.current(fileName, 'project', recentCaptureToken);
      }
      // The write is complete. Release the mutation fence immediately before
      // the synchronous identity/savepoint publication below; no event can
      // interleave those statements.
      if (transitionToken) useEditorStore.getState().releaseDocumentTransition(transitionToken);
      transitionToken = null;
      const activeNow = activeDocumentTabIdRef.current === savingTabId;
      const latestSession = activeNow
        ? useEditorStore.getState().captureDocumentSession()
        : documentTabsRef.current.find((tab) => tab.id === savingTabId)?.session ?? null;
      const savedExactDocument = latestSession?.document === currentDocument && exactSaveSource();
      // A mask that could not be read is missing from the file, so the tab stays unsaved and its recovery copy stays.
      const savedWhole = stored.unreadable.length === 0;

      if (savedExactDocument) {
        const savedTab = useDocumentTabsStore.getState().markSavedDocument(savingTabId, currentDocument, fileName, savepoint, savedWhole);
        if (savedTab && pickedHandle && !separateCopy) {
          // Later saves update the chosen file in place.
          documentFileHandlesRef.current.set(savingTabId, pickedHandle);
          documentFileHandleDocumentsRef.current.set(savingTabId, currentDocument);
        } else if (savedTab && requestedSaveAs && !separateCopy) {
          documentFileHandlesRef.current.delete(savingTabId);
          documentFileHandleDocumentsRef.current.delete(savingTabId);
        }
        if (savedTab && activeNow) {
          // These final identity checks and publications deliberately remain
          // synchronous: a same-id/revision branch must not inherit A's save.
          if (exactSaveSource()) {
            markDocumentSaved(fileName, savepoint, { document: currentDocument, savedSelections: savingSavedSelections, complete: savedWhole });
            if (!exactSaveSource()) return refuse(projectSaveTabChangedReason(fileName, destination));
            syncLiveDocumentTab(savingTabId);
          }
        }

        if (savedTab && exactSaveSource()) {
          // A browser download cannot confirm disk delivery, so only confirmed on-disk saves count as a recovery savepoint.
          if (savepoint === 'on-disk') {
            noteRecoverySavepoint(savingTabId, currentDocument, { savedSelections: savingSavedSelections, stillSaved: () => savedWhole });
            // Only while the tab still shows the saved document: a checkpoint of later edits stays.
            if (savedWhole) void clearRecoveryCheckpointAfterCompletedAction<RecoveryCheckpointWitness>(savingTabId,
              (tabId, witness) => cleanupRecoveryCheckpoint(tabId, witness, tabStillShowsItsSave(tabId)), reportRecoveryCleanupFailure);
          }
          // `downloadBlob` clicks a synthetic anchor and returns; a blocked
          // download, or one the user cancelled in the browser's own Save
          // dialog, is the same code path as a file that landed. "Saved to …"
          // is earned — `writeFileHandle` resolves only after close — but the
          // download half must claim only what the app actually observed.
          const revealAction = destination === 'on-disk' ? undefined : revealSavedFileAction(fileName);
          if (revealAction) showOutcome(projectSaveDownloadedCopy(fileName), 'success', revealAction);
          else showOutcome(destination === 'on-disk'
            ? `Saved to ${fileName} · on disk`
            : projectSaveDownloadedCopy(fileName), 'success');
          reportLostMasks(stored, 'saved', showToast);
          refusalReason = savedWithoutMasksReason(stored);
          editorComplete = true;
          return true;
        } else {
          return refuse(projectSaveTabChangedReason(fileName, destination));
        }
      } else {
        return refuse(projectSaveTabChangedReason(fileName, destination));
      }
    } catch (error) {
      cleanupFailureReported = true;
      // Thrown while the archive is built, so no file was opened for writing and no download was asked for.
      if (error instanceof DocumentFileRefusal) return refuse(error.message, 'error');
      if (error instanceof FileHandleWriteError) saveStage = error.stage;
      if (fileWrite?.lost && delivery === 'on-disk') return refuse(projectSaveOvertakenReason(fileWrite.handle.name, liveTabIsDirty(savingTabId)), 'error');
      // The bytes landed before this error, so the save must not read as failed.
      if (pickedHandle && delivery === 'on-disk') return refuse(projectSaveTabChangedReason(deliveredFileName ?? pickedHandle.name, 'on-disk'));
      if (pickedHandle) return refuse(projectSaveChosenFileFailedReason(pickedHandle.name, saveStage, liveTabIsDirty(savingTabId)), 'error');
      const name = useEditorStore.getState().savedProjectName ?? projectDownloadName(initialDocument);
      const recovery = saveStage === 'admission' || saveStage === 'prepare'
        ? IO_COPY.prepareSave
        : saveStage === 'permission'
        ? `Save needs permission to write ${name}. Grant permission and try again, or use Save Project As…`
        : saveStage === 'create-writable'
          ? `Could not open ${name} for writing. Check that the file is available, then try again or use Save Project As…`
          : saveStage === 'write'
            ? `Could not write ${name}. Check available disk space, then try again or use Save Project As…`
            : saveStage === 'close'
              ? `Could not finish saving ${name}. Check the file and retry before closing this document.`
              : null;
      return refuse(recovery ?? (delivery === 'download-unconfirmed' ? IO_COPY.downloadUnconfirmed : IO_COPY.save), 'error');
    } finally {
      if (statusSaysSaving) recordLinkedProjectSaveAttempt(initialDocument, null);
      let cleanupFailed = false;
      try {
        if (transitionToken) useEditorStore.getState().releaseDocumentTransition(transitionToken);
      } catch {
        cleanupFailed = true;
        if (!cleanupFailureReported) {
          cleanupFailureReported = true;
          const reason = IO_COPY.savedCleanup;
          refusalReason = reason;
          showToast(reason, 'error');
          try {
            onRefusal?.(reason);
          } catch {
            // Modal reporting cannot interrupt the remaining terminal cleanup.
          }
        }
      } finally {
        try {
          if (editFenceHeld) releaseTabBusy();
        } catch {
          cleanupFailed = true;
          if (!cleanupFailureReported) {
            cleanupFailureReported = true;
            const reason = IO_COPY.savedCleanup;
            refusalReason = reason;
            showToast(reason, 'error');
            try {
              onRefusal?.(reason);
            } catch {
              // Keep onRefusal within the terminal cleanup boundary above.
            }
          }
        } finally {
          // This is intentionally the outermost local cleanup: an observable
          // busy-store subscriber may throw while releaseTabBusy projects false.
          saveInFlightRef.current.delete(savingTabId);
          if (fileWritesRef.current.get(savingTabId) === fileWrite) fileWritesRef.current.delete(savingTabId);
          if (onOutcome && delivery && deliveredFileName !== null) {
            const outcome: Readonly<ProjectSaveOutcome> = Object.freeze({
              fileName: deliveredFileName,
              delivery,
              editorCompletion: editorComplete && !cleanupFailed ? 'complete' : 'needs-review',
              ...(archiveByteSize === undefined ? {} : { byteSize: archiveByteSize }),
              savedAt: Date.now(),
              ...(refusalReason === undefined ? {} : { reason: refusalReason }),
            });
            try {
              onOutcome(outcome);
            } catch {
              // Observation follows every release and cannot change Save and Close authority.
            }
          }
        }
      }
      // eslint-disable-next-line no-unsafe-finally -- the try's catch turns every save failure into `return false` before this runs, so this can only ever downgrade a result to false (never report a failed save as saved); a stuck transition/edit fence must be reported as an unsuccessful save, and the toasts above explain that the bytes did land.
      if (cleanupFailed) return false;
    }
  }, [acquireTabBusy, activeDocumentTabIdRef, activeRecentCaptureTokensRef, captureRecentAssetRef, compositorRef, deferHeavyWorkRef, documentFileHandleDocumentsRef, documentFileHandlesRef, documentTabsRef, dropHeldCopies, findFileOwners, forgetTabSave, keepReadySave, releaseLostFile, waitForFileChecks, latestRecentCaptureTokensRef, liveTabDocument, liveTabIsDirty, markDocumentSaved, normalizeProjectFileName, pendingHandlesRef, recentCapturePredecessorsRef, recentCaptureStatesRef, releaseTabBusy, rememberRecentFile, reportRecoveryCleanupFailure, saveInFlightRef, showToast, sourceDocumentEditIsActive, syncLiveDocumentTab, tabOperationBusyRef, tabStillShowsItsSave]);
  useEffect(() => { saveAgainRef.current = (fileName) => { void saveProject(fileName); }; }, [saveProject]);

  const leaveEditorForProjectHub = useCallback(async (options?: OpenProjectHubOptions) => {
    const source = useEditorStore.getState();
    const doc = source.document;
    if (source.hubOpen || !doc || !(getProjectDocumentLink(doc.id) || detachedProjectPhotos.has(doc.id))
      || !documentTabHasUnsavedWork({ dirty: source.dirty, session: { document: doc } }, useLibraryStore.getState().projects)) {
      openProjectHub(options);
      return;
    }
    const tabId = activeDocumentTabIdRef.current;
    const tab = documentTabsRef.current.find(candidate => candidate.id === tabId);
    if (tab) {
      // Returning to the Project Hub keeps the tab mounted in memory (its unsaved edits stay live
      // and badged on the project grid); only closing the tab prompts to save.
      openProjectHub(options);
      return;
    }
    if (closeInFlightRef.current || tabOperationBusyRef.current) return;
    openProjectHub(options);
  }, [activeDocumentTabIdRef, documentTabsRef, tabOperationBusyRef]);

  // This scope ends before review waits, releasing source and readback references.
  const prepareLayeredExport = useCallback(async (mode: LayeredExportMode, requestedFileName: string | undefined,
    reviewed: boolean, signal?: AbortSignal): Promise<Readonly<{ blob: Blob; details: LayeredExportDetails; warningSummary: string | null }>> => {
    // Layered files read every layer back from the GPU: wait out a progressive
    // open so its 2048 px preview is never written as the full-size layer.
    const upgrading = useEditorStore.getState().document;
    if (upgrading && fullResolutionBlockReason(upgrading.id) !== null) {
      // Cancelling stops the wait at once, so the export slot frees for another tab.
      let stopWaiting = (): void => {};
      const cancelled = new Promise<'cancelled'>((done) => {
        stopWaiting = () => { done('cancelled'); };
        if (signal?.aborted) stopWaiting();
        else signal?.addEventListener('abort', stopWaiting, { once: true });
      });
      try {
        const waited = await Promise.race([awaitPendingFullResolutionUpgrade(upgrading.id), cancelled]);
        if (waited === 'cancelled' || signal?.aborted) throw new Error(LAYERED_EXPORT_COPY.retired);
      } catch (error) {
        if (signal?.aborted) throw new Error(LAYERED_EXPORT_COPY.retired);
        if (error instanceof LayeredExportPreflightRefusal) throw error;
        throw new LayeredExportPreflightRefusal(FULL_RESOLUTION_COPY.failed, 'error');
      } finally {
        signal?.removeEventListener('abort', stopWaiting);
      }
      if (useEditorStore.getState().document !== upgrading) throw new LayeredExportPreflightRefusal(LAYERED_EXPORT_COPY.changed, 'error');
    }
    const compositor = compositorRef.current;
    const initial = useEditorStore.getState();
    const sourceDocument = initial.document;
    const sourceEpoch = initial.documentReplacementEpoch;
    const sourceTabId = activeDocumentTabIdRef.current;
    if (!sourceDocument) throw new LayeredExportPreflightRefusal(LAYERED_EXPORT_COPY.noDocument, null);
    if (!compositor || compositor.isContextLost()) throw new LayeredExportPreflightRefusal(LAYERED_EXPORT_UNAVAILABLE_COPY);
    if (signal?.aborted) throw new Error(LAYERED_EXPORT_COPY.retired);
    if (initial.effectDraft) throw new LayeredExportPreflightRefusal(EFFECT_DRAFT_COPY.blocked);
    if (initial.opacityDraft) throw new LayeredExportPreflightRefusal(LAYER_OPACITY_DRAFT_COPY.blocked);
    if (sourceDocumentEditIsActive()) throw new LayeredExportPreflightRefusal(LAYERED_EXPORT_COPY.activeEdit);
    if (deferHeavyWorkRef.current.size > 0) throw new LayeredExportPreflightRefusal(LAYERED_EXPORT_COPY.pending);
    if (tabOperationBusyRef.current) throw new LayeredExportPreflightRefusal(LAYERED_EXPORT_COPY.busy);
    let transitionToken: DocumentTransitionToken | null = null;
    let editFenceHeld = false;
    let cleanupFailed = false;
    let preparationError: unknown = null;
    let prepared: Readonly<{ blob: Blob; details: LayeredExportDetails; warningSummary: string | null }> | null = null;
    try {
      transitionToken = initial.acquireDocumentTransition();
      editFenceHeld = true;
      acquireTabBusy();
      const assertSource = () => {
        const current = useEditorStore.getState();
        if (signal?.aborted) throw new Error(LAYERED_EXPORT_COPY.retired);
        if (current.effectDraft) throw new LayeredExportPreflightRefusal(EFFECT_DRAFT_COPY.blocked, 'error');
        if (current.opacityDraft) throw new LayeredExportPreflightRefusal(LAYER_OPACITY_DRAFT_COPY.blocked, 'error');
        if (current.document !== sourceDocument || current.documentReplacementEpoch !== sourceEpoch
          || activeDocumentTabIdRef.current !== sourceTabId || compositorRef.current !== compositor || compositor.isContextLost()
          || sourceDocumentEditIsActive() || deferHeavyWorkRef.current.size > 0
          || !tabOperationBusyRef.current || !tabTransitionRef.current) throw new LayeredExportPreflightRefusal(LAYERED_EXPORT_COPY.changed, 'error');
      };
      assertSource();
      const readLayerPixels = (layer: Layer) => {
        assertSource();
        const pixels = compositor.readLayerPixelsSrgb(layer);
        assertSource();
        return pixels;
      };
      const readMaskPixels = (layer: Layer) => {
        assertSource();
        const pixels = compositor.readMaskPixelsSrgb(layer);
        assertSource();
        return pixels;
      };
      const readMergedPixels = () => {
        assertSource();
        const pixels = compositor.readCompositePixelsSrgb(sourceDocument);
        assertSource();
        return pixels;
      };
      let encoded: { data: Uint8Array; fileName: string; mimeType: string; fidelity: 'full' | 'lossy'; warnings: readonly LayeredExportWarning[]; warningSummary: string | null };
      if (mode === 'photoshop') {
        const photoshop = await loadPhotoshop();
        assertSource();
        let result: ReturnType<typeof photoshop.createPhotoshopDocument>;
        try {
          result = photoshop.createPhotoshopDocument({ document: sourceDocument, readLayerPixels, readMaskPixels, readMergedPixels });
        } catch (error) {
          if (photoshop.isPhotoshopExportSizeRefusal(error)) throw new LayeredExportPreflightRefusal(error.message, 'error');
          throw error;
        }
        const requestedBaseName = requestedFileName?.trim().replace(/(?:\.psd)+$/i, '');
        encoded = { data: result.data, fileName: photoshop.photoshopDownloadName({ name: requestedBaseName || sourceDocument.name }),
          mimeType: photoshop.PHOTOSHOP_MIME_TYPE, fidelity: result.fidelity, warnings: result.warnings, warningSummary: photoshop.photoshopWarningSummary(result.warnings) };
      } else {
        const openRaster = await import('@/lib/project/openRaster');
        assertSource();
        const result = mode === 'flattened-openraster'
          ? await openRaster.createFlattenedOpenRasterArchive({ document: sourceDocument, readMergedPixels })
          : await openRaster.createOpenRasterArchive({ document: sourceDocument, readLayerPixels, readMergedPixels });
        const requestedBaseName = requestedFileName?.trim().replace(/(?:\.ora)+$/i, '');
        const fileName = mode === 'flattened-openraster'
          ? `${sanitizeFileName(requestedBaseName || `${sourceDocument.name || 'Untitled'}-flattened`)}.ora`
          : requestedFileName ? `${requestedBaseName}.ora` : openRasterDownloadName(sourceDocument);
        encoded = { data: result.archive, fileName, mimeType: OPEN_RASTER_MIME_TYPE, fidelity: result.fidelity, warnings: result.warnings, warningSummary: openRaster.openRasterWarningSummary(result.warnings) };
      }
      assertSource();
      if (reviewed && encoded.data.byteLength > MAX_REVIEWED_LAYERED_EXPORT_BYTES) throw new LayeredExportPreflightRefusal(LAYERED_EXPORT_COPY.tooLarge, 'error');
      const blob = new Blob([uint8ArrayToArrayBuffer(encoded.data)], { type: encoded.mimeType });
      const details: LayeredExportDetails = Object.freeze({
        documentId: sourceDocument.id, documentName: sourceDocument.name, documentRevision: sourceDocument.revision,
        mode, fileName: encoded.fileName, width: sourceDocument.width, height: sourceDocument.height, bytes: blob.size,
        fidelity: encoded.fidelity, warnings: Object.freeze(namedLayeredExportWarnings(sourceDocument, encoded.warnings)),
      });
      prepared = Object.freeze({ blob, details, warningSummary: encoded.warningSummary });
    } catch (error) {
      preparationError = error instanceof DocumentFileRefusal ? new LayeredExportPreflightRefusal(error.message, 'error') : error;
    } finally {
      // Keep native admission closed while observable busy flags are released.
      if (editFenceHeld) {
        try { releaseTabBusy(); }
        catch { cleanupFailed = true; }
      }
      if (transitionToken) {
        try { useEditorStore.getState().releaseDocumentTransition(transitionToken); }
        catch { cleanupFailed = true; }
      }
    }
    if (cleanupFailed) throw new LayeredExportPreflightRefusal(LAYERED_EXPORT_COPY.cleanup, 'error');
    if (!prepared) throw preparationError ?? new Error(LAYERED_EXPORT_COPY.failed);
    return prepared;
  }, [acquireTabBusy, activeDocumentTabIdRef, compositorRef, deferHeavyWorkRef, releaseTabBusy,
    sourceDocumentEditIsActive, tabOperationBusyRef, tabTransitionRef]);

  const exportLayered = useCallback(async (mode: LayeredExportMode, requestedFileName?: string,
    options: LayeredExportOptions = {}): Promise<LayeredExportResult> => {
    if (layeredExportAttemptRef.current) return { status: 'not-requested', reason: LAYERED_EXPORT_COPY.busy };
    const { reviewPrepared, signal } = options;
    const attempt = {};
    layeredExportAttemptRef.current = attempt;
    try {
      let prepared: Awaited<ReturnType<typeof prepareLayeredExport>>;
      try {
        prepared = await prepareLayeredExport(mode, requestedFileName, !!reviewPrepared, signal);
      } catch (error) {
        if (signal?.aborted) return { status: 'discarded' };
        const reason = error instanceof LayeredExportPreflightRefusal ? error.message
          : error instanceof PhotoshopSupportUnavailableError ? photoshopSupportCopy.unavailable
            : LAYERED_EXPORT_COPY.failed;
        const tone = error instanceof LayeredExportPreflightRefusal ? error.notificationTone : 'error';
        // The export dialog shows the reason itself; a notice behind it would only say it twice.
        if (tone && !reviewPrepared) {
          try {
            if (error instanceof PhotoshopSupportUnavailableError) {
              showToast(reason, tone, { label: photoshopSupportCopy.retry, run: () => { void exportLayered(mode, requestedFileName, options); } });
            } else showToast(reason, tone);
          } catch { /* Notification cannot change the native refusal. */ }
        }
        return { status: 'not-requested', reason };
      }
      if (signal?.aborted) return { status: 'discarded' };
      if (reviewPrepared) {
        let decision: 'download' | 'discard';
        try { decision = await reviewPrepared(prepared.details); }
        catch { return { status: 'not-requested', reason: LAYERED_EXPORT_COPY.reviewFailed }; }
        if (decision !== 'download' || signal?.aborted) return { status: 'discarded' };
      }
      // Crossing the browser request boundary is not evidence of a disk write.
      let status: 'download-requested' | 'download-unconfirmed' = 'download-unconfirmed';
      try {
        downloadBlob(prepared.blob, prepared.details.fileName);
        status = 'download-requested';
      } catch { /* The request may have started before the browser threw. */ }
      if (status === 'download-requested') {
        try { rememberRecentFile(prepared.details.fileName, 'export'); } catch { /* Recents cannot downgrade an issued request. */ }
      }
      try {
        showToast(status === 'download-requested' ? LAYERED_EXPORT_COPY.requested(prepared.details.fileName, reviewPrepared ? null : prepared.warningSummary)
          : LAYERED_EXPORT_COPY.unconfirmed(prepared.details.fileName), 'info');
      } catch { /* Outcome metadata survives a notification failure. */ }
      return { status, details: prepared.details };
    } finally {
      if (layeredExportAttemptRef.current === attempt) layeredExportAttemptRef.current = null;
    }
  }, [prepareLayeredExport, rememberRecentFile, showToast]);
  const exportOpenRaster = useCallback((fileName?: string, options?: LayeredExportOptions) =>
    exportLayered('openraster', fileName, options), [exportLayered]);
  const exportFlattenedOpenRaster = useCallback((fileName?: string, options?: LayeredExportOptions) =>
    exportLayered('flattened-openraster', fileName, options), [exportLayered]);
  const exportPhotoshop = useCallback((fileName?: string, options?: LayeredExportOptions) =>
    exportLayered('photoshop', fileName, options), [exportLayered]);

  return {
    prepareAskSetPaging,
    refreshPagedTabBytes,
    captureLiveDocumentTab,
    closeDocumentTab,
    createNewDocument,
    createNewDocumentInTab,
    createSample,
    createSampleInTab,
    duplicateDocumentTab,
    exportFlattenedOpenRaster,
    exportOpenRaster,
    exportPhotoshop,
    openImage,
    openImageInDocumentTab,
    openOpenRaster,
    openOpenRasterInDocumentTab,
    openPhotoshop,
    openPhotoshopInDocumentTab,
    openProject,
    openProjectInDocumentTab,
    commitSmartObjectContents,
    editSmartObjectContents,
    openSampleTour,
    placeFilePicker,
    replaceContentsFilePicker,
    restoreLiveDocumentTab,
    runAsNewDocumentTab,
    readProjectSaveDestination,
    saveProject,
    leaveEditorForProjectHub,
    setLoadedDocument,
    switchDocumentTab,
    syncLiveDocumentTab,
    withRevertedDocumentState,
    withTransientDocumentLease,
    withTransientImageDocument,
  };
}

// ── 4. Public Document IO Facade ──────────────────────────────────────────────

export function useDocumentIO(ports: DocumentIOPorts): DocumentIOActions {
  const {
    activeDocumentTabIdRef,
    assertSnapshotResourcePixels,
    compositorRef,
    documentTabsRef,
    fileInputRef,
    filePickerModeRef,
    importProjectArchiveFile,
    isOpenable: isOpenableFile,
    isOpenableName: isOpenableFileName,
    isPhotoshop: isPhotoshopFileCandidate,
    isProjectArchive: isProjectArchiveFileCandidate,
    openImage: openImageInDocumentTab,
    openOpenRaster: openOpenRasterInDocumentTab,
    openPhotoshop: openPhotoshopInDocumentTab,
    openProject: openProjectInDocumentTab,
    pendingHandlesRef,
    latestRecentCaptureTokensRef,
    activeRecentCaptureTokensRef,
    recentCapturePredecessorsRef,
    recentCaptureStatesRef,
    librarySnapshotIdentityMatches,
    remapImportedProjectIds,
    runAsNewDocumentTab,
    setLoadedDocument,
    showToast,
    snapshotRgbaToMask,
    withTransientDocumentLease,
  } = ports;
  const recentAccessNoticeRef = useRef<object | null>(null);
  useLayoutEffect(() => () => {
    recentAccessNoticeRef.current = null;
  }, []);

  const openFileByMode = useCallback(
    async (file: File, mode: FilePickerMode, options: BatchOpenFileOptions = {}, handle?: FileSystemFileHandle): Promise<OpenFileResult> => {
      // Every successful same-name open participates in ordering, including a
      // hidden-input/drop open with no File System Access handle. Otherwise a
      // later no-handle B could leave A's old re-grantable capability behind.
      const recentCaptureToken = Object.freeze({});
      let recentId: string | null = null;
      let recentAdmission: ReturnType<typeof admitRecentCapture> | null = null;
      if (recentCaptureToken) {
        recentCaptureStatesRef.current.set(recentCaptureToken, 'pending');
        if (handle) pendingHandlesRef.current.set(recentCaptureToken, { file, handle });
        const kind: RecentFileKind = isGimpshopProjectFile(file) || isOpenRasterFile(file) || isPhotoshopFileCandidate(file)
          ? 'project'
          : 'image';
        recentId = recentAssetId(file.name, kind);
        recentAdmission = admitRecentCapture(
          { active: activeRecentCaptureTokensRef.current, latest: latestRecentCaptureTokensRef.current, predecessors: recentCapturePredecessorsRef.current },
          recentId,
          recentCaptureToken,
        );
      }
      const refuseLayeredPlace = (): OpenFileResult => {
        if (options.onOpenFailure) options.onOpenFailure(new LayeredPlaceRefusal(file.name));
        else {
          showToast(placeLayeredRefusalMessage(file.name), 'error', {
            label: OPEN_IN_TAB_LABEL,
            run: () => { void openFileByMode(file, 'open', {}, handle); },
          });
        }
        return createOpenFileResult(false);
      };
      try {
        if (file.size === 0) throw await explainedFailure(file, new Error('The file is empty.'));

        // `.gimpshoproj` is a portable PROJECT, not a document — dispatch it FIRST
        // (before `.gimpshop`) so it can never be shadowed by a lax sniff, and route
        // it to a Library import instead of a tab. `mode` is irrelevant here: a
        // project archive is never placeable or openable-as-tab.
        if (isProjectArchiveFileCandidate(file)) {
          await importProjectArchiveFile(file);
          return createOpenFileResult(false);
        }

        if (isGimpshopProjectFile(file)) {
          if (mode === 'place') {
            return refuseLayeredPlace();
          }

          // Only the exact picker/drop/recent capability passed with this file
          // may become its writable backing file. Filename lookup is unsafe:
          // two folders can both contain `poster.gimpshop`.
          const opened = await openProjectInDocumentTab(file, { ...options, recentCaptureToken }, handle);
          return createOpenFileResult(opened === true);
        }

        if (isOpenRasterFile(file)) {
          if (mode === 'place') {
            return refuseLayeredPlace();
          }

          const opened = await openOpenRasterInDocumentTab(file, { ...options, recentCaptureToken });
          return createOpenFileResult(opened === true);
        }

        if (isPhotoshopFileCandidate(file)) {
          if (mode === 'place') {
            return refuseLayeredPlace();
          }

          const opened = await openPhotoshopInDocumentTab(file, { ...options, recentCaptureToken });
          return createOpenFileResult(opened === true);
        }

        if (isSupportedImageFile(file)) {
          // A TIFF with Photoshop layers opens as those layers, as project ingest stores it. Every doubt the
          // reader has (and a document above this GPU's texture limit, which the flat path can resize)
          // opens the flat first image exactly as before. Placing always takes the flat image.
          const layeredTiff = mode === 'open' ? await readEditorLayeredTiff(file, compositorRef.current?.caps.maxTextureSize ?? 0) : null;
          if (layeredTiff) {
            const opened = await openPhotoshopInDocumentTab(file, { ...options, recentCaptureToken }, layeredTiff);
            return createOpenFileResult(opened === true);
          }
          const opened = await openImageInDocumentTab(file, mode, { ...options, recentCaptureToken });
          return createOpenFileResult(opened === true);
        }
        if (options.onOpenFailure) options.onOpenFailure(new UnsupportedOpenFile(file.name));
        else showToast(unsupportedOpenFileMessage(file), 'error');
        return createOpenFileResult(false);
      } catch (error) {
        if (options.onOpenFailure) options.onOpenFailure(error);
        else showToast(fileOpenFailure(error, mode === 'place' ? IO_COPY.placeFile(file.name) : IO_COPY.openFile(file.name), file.name), 'error');
        return createOpenFileResult(false);
      } finally {
        // The capture callback, not the presence of a File System Access
        // handle, is the only authority allowed to consume an admission. A
        // no-handle open can otherwise strand a token or suppress A's still
        // active same-name capture after B fails.
        const captureConsumed = recentCaptureToken
          && recentCaptureStatesRef.current.get(recentCaptureToken) === 'consumed';
        if (recentCaptureToken) pendingHandlesRef.current.delete(recentCaptureToken);
        if (recentCaptureToken) {
          if (!captureConsumed && recentId && recentAdmission) {
            recentCaptureStatesRef.current.delete(recentCaptureToken);
            retireFailedRecentAdmission(
              { active: activeRecentCaptureTokensRef.current, latest: latestRecentCaptureTokensRef.current, predecessors: recentCapturePredecessorsRef.current },
              recentId,
              recentCaptureToken,
              recentAdmission.previousLatestToken,
            );
          }
        }
      }
  },
    [activeRecentCaptureTokensRef, compositorRef, importProjectArchiveFile, isPhotoshopFileCandidate, isProjectArchiveFileCandidate, latestRecentCaptureTokensRef, openImageInDocumentTab, openOpenRasterInDocumentTab, openPhotoshopInDocumentTab, openProjectInDocumentTab, pendingHandlesRef, recentCapturePredecessorsRef, recentCaptureStatesRef, showToast],
  );

  // Open a batch of picked/imported files, each into its own document tab. Stops
  // opening once the residency cap is reached and reports the skipped count as a
  // single toast rather than one error per file. Shared by the folder picker and
  // (in wave 2) the Home dashboard and Project panel.
  // `failures` seeds the batch with files the caller already refused; the one
  // summary notice is published here, after the last tab has opened.
  const openFileList = useCallback(async (
    files: File[],
    options: OpenFileListOptions = {},
    handles: readonly (FileSystemFileHandle | null)[] = [],
    failures: OpenBatchFailure[] = [],
  ): Promise<void> => {
    const openable = files.flatMap((file, index) => {
      if (isOpenableFile(file)) return [{ file, handle: handles[index] ?? null }];
      failures.push({ name: file.name, reason: 'unsupported' });
      return [];
    });

    let skipped = 0;
    const smallerCopies: string[] = [];

    for (const { file, handle } of openable) {
      const batchOptions: BatchOpenFileOptions = {
        ...options,
        onOpenFailure: (error) => { failures.push({ name: file.name, reason: openFailureReason(error, file.name) }); },
        onOpenedSmallerCopy: (name) => { smallerCopies.push(name); },
      };
      if (isProjectArchiveFileCandidate(file)) {
        await openFileByMode(file, 'open', options, handle ?? undefined);
        continue;
      }
      const tabs = documentTabsRef.current;
      const activeTab = tabs.find((tab) => tab.id === activeDocumentTabIdRef.current);
      const canReuseEmptyTab = !useEditorStore.getState().document && activeTab?.kind === 'empty';

      if (!canReuseEmptyTab && !hasDocumentTabCapacity(tabs)) {
        skipped += 1;
        continue;
      }

      await openFileByMode(file, 'open', batchOptions, handle ?? undefined);
    }

    if (failures.length > 0) {
      showToast(openBatchFailureMessage(failures, smallerCopies), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
    } else if (smallerCopies.length > 0) {
      showToast(openBatchFailureMessage([], smallerCopies), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
    }
    if (skipped > 0) {
      showToast(openTabLimitMessage(skipped, MAX_DOCUMENT_TABS), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
    }
  }, [activeDocumentTabIdRef, documentTabsRef, isOpenableFile, isProjectArchiveFileCandidate, openFileByMode, showToast]);

  // Every pick here opens in a tab of its own, so a full strip says so before the person hunts for a file.
  const refuseAtTabLimit = useCallback((): boolean => {
    const active = documentTabsRef.current.find((tab) => tab.id === activeDocumentTabIdRef.current);
    if (active?.kind === 'empty' || hasDocumentTabCapacity(documentTabsRef.current)) return false;
    showToast(documentTabLimitMessage(), 'error');
    return true;
  }, [activeDocumentTabIdRef, documentTabsRef, showToast]);

  // Import every supported image in a chosen folder. Uses the File System Access
  // directory picker where available; otherwise falls back to the multi-file
  // picker so Safari/Firefox still get a bulk-open flow.
  const openFolderPicker = useCallback(async (): Promise<void> => {
    if (refuseAtTabLimit()) return;
    if (!supportsDirectoryPicker()) {
      filePickerModeRef.current = 'open';
      fileInputRef.current?.click();
      return;
    }

    try {
      const directory = await pickDirectory();

      if (!directory) {
        return;
      }

      const { entries, unreadableFiles, unreadableDirectories, skippedDirectoriesAtMaxDepth } = await scanOpenableFilesInDirectory(directory, isOpenableFileName);

      // Say so when subfolders sat past the scan depth, also when that is why
      // nothing opened.
      if (skippedDirectoriesAtMaxDepth > 0) {
        showToast(folderScanDepthNotice(skippedDirectoriesAtMaxDepth, DIRECTORY_SCAN_MAX_DEPTH), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
      }
      if (unreadableDirectories > 0) {
        showToast(folderScanUnreadableSubfoldersNotice(unreadableDirectories), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
      }

      const unreadableFailures: OpenBatchFailure[] = unreadableFiles.map((entry) => ({
        name: entry.name,
        reason: openFailureReason(entry.error, entry.name),
      }));

      if (entries.length === 0) {
        if (unreadableFailures.length > 0) {
          showToast(openBatchFailureMessage(unreadableFailures), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
        } else if (skippedDirectoriesAtMaxDepth === 0) {
          showToast(EMPTY_FOLDER_MESSAGE, 'info');
        }
        return;
      }

      // The walk stops at its cap without enumerating what is past it, so a
      // folder larger than the bound opens quietly short. Say which files these
      // are before the tabs appear.
      if (folderScanWasTruncated(entries.length)) {
        showToast(folderScanLimitNotice('tabs'), 'info');
      }

      await openFileList(entries.map((entry) => entry.file), {}, entries.map((entry) => entry.handle), unreadableFailures);
    } catch {
      showToast(IO_COPY.openFolder, 'error');
    }
  }, [fileInputRef, filePickerModeRef, isOpenableFileName, openFileList, refuseAtTabLimit, showToast]);

  // Open one or more files. On Chromium the File System Access picker captures a
  // re-grantable handle per file (carried through one opaque open token to its
  // Recents capture); elsewhere it falls back to the hidden multi-file <input>,
  // whose change handler routes through openPickedFiles. Several picked files
  // open into tabs exactly as openPickedFiles opens them, keeping each handle.
  const openFilePicker = useCallback(async () => {
    if (refuseAtTabLimit()) return;
    if (supportsFileSystemAccess()) {
      try {
        const picked = await pickOpenFiles(OPEN_FILE_ACCEPT_TYPES);
        const [first] = picked ?? [];

        if (picked && first && picked.length === 1) {
          const openingPhoto = beginHubPhotoOpen([first.file]);
          try {
            await openFileByMode(first.file, 'open', {}, first.handle);
          } finally {
            settleHubPhotoOpen(openingPhoto);
          }
        } else if (picked && picked.length > 1) {
          if (!picked.some(({ file }) => isOpenableFile(file))) {
            showToast(nothingOpenableMessage(picked.map(({ file }) => file)), 'error');
          } else {
            await openFileList(picked.map(({ file }) => file), {}, picked.map(({ handle }) => handle));
          }
        }
      } catch {
        showToast(IO_COPY.openPickedFile, 'error');
      }

      return;
    }

    filePickerModeRef.current = 'open';
    fileInputRef.current?.click();
  }, [fileInputRef, filePickerModeRef, isOpenableFile, openFileByMode, openFileList, refuseAtTabLimit, showToast]);

  // Reopen a recent entry. When a re-grantable handle was captured (Chromium),
  // re-request read permission and open it losslessly; otherwise fall back to the
  // generic picker. Only the latest attempt may explain a remembered-access
  // failure; its notice ownership never revokes an admitted open or picker.
  const openRecentEntry = useCallback(async (entry: RecentFileEntry): Promise<void> => {
    const name = entry.name;
    const noticeIdentity = {};
    recentAccessNoticeRef.current = noticeIdentity;

    try {
      const asset = useLibraryStore.getState().getRecentAsset(entry.id);
      const handle = asset?.handle ?? recentLibraryHandle(entry, useLibraryStore.getState().projects);
      let readCompleted = false;
      let rememberedAccessFailed = false;

      if (handle) {
        try {
          if (await ensureReadPermission(handle)) {
            const file = await handle.getFile();
            readCompleted = true;
            if (asset?.thumbnail && useEditorStore.getState().hubOpen) {
              setHubOpenTransitionFrame({ src: asset.thumbnail, width: 0, height: 0 });
            }
            const opened = await openFileByMode(file, 'open', {}, handle);
            if (!opened.opened) {
              clearHubOpenTransitionFrame();
            }
            return;
          }

          rememberedAccessFailed = true;
        } catch (error) {
          rememberedAccessFailed = !readCompleted && !isFsAccessAbort(error);
        }
      } else {
        // A desktop folder photo (live or kept) has no handle: read it from its folder grant,
        // query-only. Any failed read takes the missing-handle path below (notice, then picker).
        const link = recentLibraryLink(entry, useLibraryStore.getState().projects);
        if (link) {
          try {
            const read = await readLinkedFile(link, { prompt: false });
            if (read.ok) {
              readCompleted = true;
              if (asset?.thumbnail && useEditorStore.getState().hubOpen) {
                setHubOpenTransitionFrame({ src: asset.thumbnail, width: 0, height: 0 });
              }
              const opened = await openFileByMode(read.file, 'open', {});
              if (!opened.opened) {
                clearHubOpenTransitionFrame();
              }
              return;
            }
            rememberedAccessFailed = true;
          } catch {
            rememberedAccessFailed = !readCompleted;
          }
        }
      }

      if (rememberedAccessFailed && recentAccessNoticeRef.current === noticeIdentity) {
        try {
          showToast(recentAccessFallbackMessage(name), 'info');
        } catch {
          // Notification failure must not block the existing fallback picker.
        }
      }

      await openFilePicker();
    } finally {
      if (recentAccessNoticeRef.current === noticeIdentity) {
        recentAccessNoticeRef.current = null;
      }
    }
  }, [openFilePicker, openFileByMode, showToast]);

  // Handle a canvas drop. `handlePromises` are started synchronously in the drop
  // event (DataTransferItems are neutered once it returns) and carried through
  // opaque per-open tokens for lossless reopen. A single dropped file preserves the
  // exact place-vs-open behavior. Several photos (or a folder of them) dropped on
  // the open hub become one new project; any other multi-file drop opens a tab
  // per file.
  const routeCanvasDrop = useCallback(async (
    files: File[],
    handlePromises: Array<Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>>,
  ): Promise<void> => {
    const intent = imageImportIntent(useEditorStore.getState());
    // Read with the intent, before any await: the route belongs to where the
    // person dropped, not to where the hub is once the handles resolve.
    const hubOpenAtDrop = useEditorStore.getState().hubOpen;
    const scanOptions = dropFolderScanOptions(hubOpenAtDrop);
    const dropHandles = handlePromises.length > 0 ? await Promise.all(handlePromises) : [];
    const hasDirectory = dropHandles.some((handle) => handle?.kind === 'directory');
    const openable: Array<{ file: File; handle: FileSystemFileHandle | null }> = [];
    const unsupported: OpenBatchFailure[] = [];
    const unreadableFiles: UnreadableDirectoryFile[] = [];
    const skippedFolderImages: Array<{ readonly name: string; readonly reason: string }> = [];
    let folderCount = 0;
    let unreadableFolders = 0;
    let looseCount = 0;
    let scanTruncated = false;
    let skippedDirectoriesAtMaxDepth = 0;
    let unreadableDirectories = 0;
    let skippedFolderImageReason: ((name: string) => string | null) | null = null;
    if (hubOpenAtDrop && hasDirectory) {
      ({ skippedFolderImageReason } = await import('@/lib/library/bulkIngestSummary'));
    }

    const appendDroppedFolder = async (handle: FileSystemDirectoryHandle) => {
      folderCount += 1;
      const accept = skippedFolderImageReason
        ? (name: string): boolean => {
          if (isOpenableFileName(name)) return true;
          const reason = skippedFolderImageReason(name);
          if (reason) skippedFolderImages.push({ name, reason });
          return false;
        }
        : isOpenableFileName;
      const scan = await scanOpenableFilesInDirectory(handle, accept, scanOptions).catch(() => null);
      if (scan === null) {
        unreadableFolders += 1;
        return;
      }
      const { entries } = scan;
      if (folderScanWasTruncated(entries.length, scanOptions.maxFiles)) scanTruncated = true;
      skippedDirectoriesAtMaxDepth += scan.skippedDirectoriesAtMaxDepth;
      unreadableDirectories += scan.unreadableDirectories;
      unreadableFiles.push(...scan.unreadableFiles);
      for (const entry of entries) openable.push({ file: entry.file, handle: entry.handle });
    };

    if (!hasDirectory) {
      looseCount = files.length;
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index]!;
        const handle = dropHandles[index];
        const fileHandle = handle?.kind === 'file' ? handle : null;
        if (isOpenableFile(file)) openable.push({ file, handle: fileHandle });
        else unsupported.push({ name: file.name, reason: 'unsupported' });
      }
    } else if (dropHandles.length === files.length) {
      for (let index = 0; index < files.length; index += 1) {
        const handle = dropHandles[index] ?? null;
        if (handle?.kind === 'directory') {
          await appendDroppedFolder(handle);
        } else {
          looseCount += 1;
          const file = files[index]!;
          const fileHandle = handle?.kind === 'file' ? handle : null;
          if (isOpenableFile(file)) openable.push({ file, handle: fileHandle });
          else unsupported.push({ name: file.name, reason: 'unsupported' });
        }
      }
    } else {
      let fileIndex = 0;
      for (const handle of dropHandles) {
        if (handle?.kind === 'directory') {
          await appendDroppedFolder(handle);
        } else {
          looseCount += 1;
          const file = files[fileIndex] ?? (handle?.kind === 'file' ? await handle.getFile().catch(() => undefined) : undefined);
          if (files[fileIndex]) fileIndex += 1;
          if (!file) continue;
          const fileHandle = handle?.kind === 'file' ? handle : null;
          if (isOpenableFile(file)) openable.push({ file, handle: fileHandle });
          else unsupported.push({ name: file.name, reason: 'unsupported' });
        }
      }
      for (; fileIndex < files.length; fileIndex += 1) {
        looseCount += 1;
        const file = files[fileIndex]!;
        if (isOpenableFile(file)) openable.push({ file, handle: null });
        else unsupported.push({ name: file.name, reason: 'unsupported' });
      }
    }

    const routesToProject = hubDropRoutesToProject(hubOpenAtDrop, openable.map((entry) => entry.file.name));
    if (scanTruncated) {
      showToast(folderScanLimitNotice(hubOpenAtDrop ? 'ingest' : 'tabs', scanOptions.maxFiles), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
    }
    if (skippedDirectoriesAtMaxDepth > 0) {
      showToast(folderScanDepthNotice(skippedDirectoriesAtMaxDepth, scanOptions.maxDepth), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
    }
    if (unreadableDirectories > 0) {
      showToast(folderScanUnreadableSubfoldersNotice(unreadableDirectories), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
    }

    const unreadableBatchFailures: OpenBatchFailure[] = unreadableFiles.map((entry) => ({
      name: entry.name,
      reason: openFailureReason(entry.error, entry.name),
    }));
    const tabFailures = unreadableBatchFailures.length > 0
      ? [...unsupported, ...unreadableBatchFailures]
      : unsupported;

    if (openable.length === 0) {
      if (unreadableBatchFailures.length > 0) {
        showToast(openBatchFailureMessage(tabFailures), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
      } else if ((files.length > 0 || folderCount > 0) && (unsupported.length > 0 || skippedDirectoriesAtMaxDepth === 0)) {
        // A folder whose photos all sat too deep already has its depth notice.
        if (looseCount === 0) {
          if (unreadableFolders > 0) showToast(IO_COPY.openFolder, 'error');
          else showToast(EMPTY_FOLDER_MESSAGE, 'info');
        } else {
          // Beside a dropped folder, `files` may hold that folder's placeholder: count only the refused files.
          showToast(nothingOpenableMessage(folderCount === 0 ? files : unsupported.map(({ name }) => ({ name, type: '' }))), 'error');
        }
      }

      return;
    }

    // Intent comes from the original gesture, not the filtered result. A
    // PNG+TXT drop is a multi-file import, so the PNG must open in a new tab.
    if (!hasDirectory && files.length === 1) {
      const { file, handle } = openable[0]!;
      await openFileByMode(
        file,
        intent === 'place'
          && !isProjectArchiveFileCandidate(file)
          && !isGimpshopProjectFile(file)
          && !isOpenRasterFile(file)
          && !isPhotoshopFileCandidate(file)
          ? 'place'
          : 'open',
        {},
        handle ?? undefined,
      );
      return;
    }

    // Every later route publishes new tabs, so outcomes go to one application
    // notice (see OPEN_BATCH_NOTICE_POLICY), never to the drop-time document.
    if (hasDirectory && openable.length === 1) {
      const { file, handle } = openable[0]!;
      await openFileList([file], {}, [handle], tabFailures);
      return;
    }
    const singleFolderName =
      folderCount === 1 && looseCount === 0
        ? (dropHandles.find((handle): handle is FileSystemDirectoryHandle => handle?.kind === 'directory')?.name ?? null)
        : null;
    if (routesToProject) {
      const admitted = openable.slice(0, MAX_LIBRARY_PROJECT_DOCUMENTS);
      const photos = admitted.map((entry) => entry.file);
      const photoHandles = admitted.map((entry) => entry.handle);
      const unreadablePreSkipped = unreadableFiles.length > 0
        ? await (async () => {
          const { classifyError } = await import('@/lib/library/bulkIngestSummary');
          return unreadableFiles.map((entry) => ({ name: entry.name, reason: classifyError(entry.error) }));
        })()
        : [];
      // The project's import result lists every file left out, so the drop needs no second notice.
      const refusedPreSkipped = unsupported.length > 0
        ? await import('@/lib/library/bulkIngestSummary').then((summary) => unsupported.map(({ name }) => ({
          name,
          reason: summary.skippedFolderImageReason(name) ?? summary.INGEST_SKIP_REASONS.unsupportedFileType,
        })))
        : [];
      const preSkipped = [...unreadablePreSkipped, ...skippedFolderImages, ...refusedPreSkipped];
      const library = useLibraryStore.getState();
      library.selectHubProject(null);
      library.setHubSection('projects');
      requestDropProject({
        files: photos,
        handles: photoHandles,
        folderName: singleFolderName,
        omitted: openable.length - admitted.length,
        ...(preSkipped.length > 0 ? { preSkipped } : {}),
        openInTabs: () => { void openFileList([...photos], {}, photoHandles, tabFailures); },
        onAlreadyInProject: (match) => showToast(
          HUB_FOLDER_MATCH_COPY.alreadyInProject(match.name),
          'info',
          { label: HUB_FOLDER_MATCH_COPY.open, run: () => useLibraryStore.getState().selectHubProject(match.projectId) },
        ),
      });
      return;
    }
    await openFileList(openable.map((entry) => entry.file), {}, openable.map((entry) => entry.handle), tabFailures);
  }, [isOpenableFile, isOpenableFileName, isPhotoshopFileCandidate, isProjectArchiveFileCandidate, openFileByMode, openFileList, showToast]);

  // The photo goes up before the handles resolve: that await is the first delay a drop has.
  const handleCanvasDrop = useCallback(async (
    files: File[],
    handlePromises: Array<Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>>,
  ): Promise<void> => {
    const openingPhoto = beginHubPhotoOpen(files);
    try {
      await routeCanvasDrop(files, handlePromises);
    } finally {
      settleHubPhotoOpen(openingPhoto);
    }
  }, [routeCanvasDrop]);

  const captureLibrarySnapshot = useCallback(async (
    fidelity: SnapshotFidelity,
    requestOrDocumentId?: string | LibrarySnapshotCaptureRequest,
  ): Promise<AuthoritativeSavedProjectDocumentSnapshot> => {
    const compositor = compositorRef.current;
    // Capture one immutable document revision before any GPU readback. Editor
    // commands replace the Document value rather than mutating it in place.
    const currentDocument = useEditorStore.getState().document;
    const suppliedRequest: LibrarySnapshotCaptureRequest = typeof requestOrDocumentId === 'string'
      ? { documentId: requestOrDocumentId }
      : requestOrDocumentId ?? {};
    // Read every invocation fence before the loader yields. A caller retaining
    // and mutating its request object cannot rewrite the capture that started.
    const request: LibrarySnapshotCaptureRequest = {
      documentId: suppliedRequest.documentId,
      expectedDocument: suppliedRequest.expectedDocument,
      expectedRevision: suppliedRequest.expectedRevision,
      ownedFresh: suppliedRequest.ownedFresh === true,
    };
    const capturedDocument = request.expectedDocument ?? currentDocument;

    if (!compositor || !capturedDocument) {
      throw new Error('Open or create a document before saving it to a Library project.');
    }
    if (!librarySnapshotIdentityMatches(currentDocument, capturedDocument, request)) {
      throw new Error('The photo changed before it could be added. Review it and try again.');
    }
    // Never store a progressive open's 2048 px preview as the full-size layer.
    if (fullResolutionBlockReason(capturedDocument.id) !== null) {
      try { await awaitPendingFullResolutionUpgrade(capturedDocument.id); }
      catch { throw new Error(FULL_RESOLUTION_COPY.failed); }
    }

    const {
      assessProjectSnapshotCapacity,
      saveProjectDocumentSnapshotDetailed,
      saveProjectDocumentSnapshotAtIdV1,
      discardFreshProjectDocumentSnapshotV1,
      ProjectSnapshotCapacityError,
    } = await loadProjectDocuments();

    if (!librarySnapshotIdentityMatches(useEditorStore.getState().document, capturedDocument, request)) {
      throw new Error('The document changed while it was being saved to the project. Save it again to keep the latest changes.');
    }

    // The capacity gate deliberately comes before *any* readback. In particular,
    // an editable request must never silently become a flattened one just because
    // the exact capture would exceed this device's snapshot limits.
    const capacity = await assessProjectSnapshotCapacity(capturedDocument, fidelity);
    if (capacity.decision !== 'save-requested') {
      if (capacity.decision === 'offer-flattened') {
        throw new ProjectSnapshotCapacityError(SNAPSHOT_CAPACITY_COPY.offerFlattened);
      }
      if (capacity.decision === 'storage-unavailable') {
        throw new ProjectSnapshotCapacityError(SNAPSHOT_CAPACITY_COPY.storageUnavailable());
      }
      throw new ProjectSnapshotCapacityError(capacity.blockedMessage ?? 'There isn’t room on this device to save this version. Free space on this device, or use Save Project As to keep it as a file.');
    }

    const stored = await settleMissingMasks({ document: capturedDocument, tabId: activeDocumentTabIdRef.current, masks: compositor,
      isCurrent: () => librarySnapshotIdentityMatches(useEditorStore.getState().document, capturedDocument, request) });

    if (!librarySnapshotIdentityMatches(useEditorStore.getState().document, capturedDocument, request)) {
      throw new Error('The document changed while it was being saved to the project. Save it again to keep the latest changes.');
    }

    // Fence every GPU readback and the durable write entry point. The storage
    // helper reads synchronously through these callbacks before its first await.
    const assertCaptureStillMatches = (): void => {
      if (!librarySnapshotIdentityMatches(useEditorStore.getState().document, capturedDocument, request)) {
        throw new Error('The document changed while it was being saved to the project. Save it again to keep the latest changes.');
      }
    };

    assertCaptureStillMatches();
    const composite = readPixelOnlyDocumentOutput(
      'library-flattened-snapshot',
      capturedDocument,
      (target) => compositor.readCompositePixelsSrgb(target),
    );
    assertCaptureStillMatches();
    const saveSnapshot = request.ownedFresh
      ? (input: Parameters<typeof saveProjectDocumentSnapshotDetailed>[0]) => saveProjectDocumentSnapshotAtIdV1(input, createId('library-doc'))
      : saveProjectDocumentSnapshotDetailed;
    const saved = await saveSnapshot({
      document: stored.document,
      fidelity,
      composite,
      readLayerPixels: (layer) => {
        assertCaptureStillMatches();
        return compositor.readLayerPixelsSrgb(layer);
      },
      readMaskPixels: (layer) => {
        assertCaptureStillMatches();
        return compositor.readMaskPixelsSrgb(layer);
      },
    });

    try { assertCaptureStillMatches(); }
    catch (error) {
      if (request.ownedFresh) await discardFreshProjectDocumentSnapshotV1(saved as AuthoritativeSavedProjectDocumentSnapshot);
      throw error;
    }

    // The storage boundary computes and persists the classification. Keep this
    // assertion at the Canvas boundary so a future storage regression cannot
    // turn an explicit editable capture into a misleading flattened reference.
    if (saved.fidelity !== fidelity) {
      throw new Error('Library snapshot storage did not preserve the requested fidelity.');
    }

    noteSaveLeftMaskOut(capturedDocument, stored.unreadable.length > 0);
    reportLostMasks(stored, 'saved', showToast);

    return saved as AuthoritativeSavedProjectDocumentSnapshot;
  }, [activeDocumentTabIdRef, compositorRef, librarySnapshotIdentityMatches, showToast]);

  /**
   * CR9 § 3A — the exact editable hydration, callable with tab options.
   *
   * `openLibrarySnapshotInTab` forwards its presentation option through this
   * path. The transient rollout lease needs the same hydration under an
   * already-held transition token and busy fence, and a second copy of a
   * serial resource-upload loop that must stay in step with the snapshot
   * format is exactly the duplication that rots.
   */
  const hydrateLibrarySnapshotIntoTab = useCallback(async (
    tileDocumentId: string,
    title: string,
    tabOptions: {
      retainBusyOnSuccess?: boolean;
      preserveHubOnOpen?: boolean;
      executionGateAlreadyOwned?: boolean;
      transitionToken?: DocumentTransitionToken;
    } = {},
  ): Promise<OpenLibrarySnapshotResult> => {
    let header;
    let projectDocuments: Awaited<ReturnType<typeof loadProjectDocuments>>;
    try {
      projectDocuments = await loadProjectDocuments();
    } catch {
      return { opened: false, reason: IO_COPY.readLibrary };
    }
    const {
      loadProjectDocumentSnapshotHeader,
      loadProjectDocumentSnapshotResource,
    } = projectDocuments;
    try {
      // Header-first means corrupt editable inventory fails before we allocate a
      // single full-size raster buffer. Flattened legacy heads normalize here.
      header = await loadProjectDocumentSnapshotHeader(tileDocumentId);
    } catch {
      return { opened: false, reason: IO_COPY.openLibrary };
    }

    if (!header) {
      return { opened: false, reason: 'This photo’s saved copy is not on this device.' };
    }

    const runtimeProject = remapImportedProjectIds(header.document);
    const runtimeDocument = {
      ...runtimeProject.document,
      name: title.trim() || runtimeProject.document.name,
      selection: runtimeProject.document.selection
        ? {
            ...runtimeProject.document.selection,
            data: new Float32Array(runtimeProject.document.selection.data),
          }
        : null,
    };
    const failureFeedback: DocumentTabFailureFeedback = { reported: false };
    let failureReason: string = IO_COPY.openLibrary;
    const opened = await runAsNewDocumentTab(title || runtimeDocument.name || 'Library Snapshot', async (transitionToken) => {
      const compositor = compositorRef.current;
      if (!compositor) throw new Error('The WebGL editor is not ready.');
      const createdResourceIds = new Set<string>();

      try {
        assertDocumentFitsTextureLimit(header.document, compositor.caps.maxTextureSize);
        await uploadSnapshotLayers(compositor, header, { ...runtimeProject, document: runtimeDocument },
          (resourceId) => loadProjectDocumentSnapshotResource(tileDocumentId, resourceId),
          { assertSize: assertSnapshotResourcePixels, toMask: snapshotRgbaToMask },
          (layerId) => { createdResourceIds.add(layerId); });

        if (runtimeDocument.selection) {
          if (
            runtimeDocument.selection.width !== runtimeDocument.width
            || runtimeDocument.selection.height !== runtimeDocument.height
          ) {
            throw new Error('Library snapshot is corrupt: selection dimensions do not match its document.');
          }
          compositor.resources.updateSelectionTexture(
            runtimeDocument.selection.width,
            runtimeDocument.selection.height,
            runtimeDocument.selection.data,
          );
        } else {
          compositor.resources.updateSelectionTexture(runtimeDocument.width, runtimeDocument.height, null);
        }
        if (!tabOptions.retainBusyOnSuccess && !tabOptions.executionGateAlreadyOwned) {
          flushSync(() => announceAskPhotoOpened(runtimeDocument.id));
        }
        setLoadedDocument(runtimeDocument, { dirty: false, savedProjectName: null, transitionToken });
        compositor.invalidate();
      } catch (error) {
        failureReason = fileOpenFailure(error, failureReason);
        for (const resourceId of createdResourceIds) {
          compositor.disposeLayerResource(resourceId);
        }
        throw error;
      }
    }, { ...tabOptions, failureFeedback });

    if (opened) return { opened: true, fidelity: header.fidelity };
    const reason = failureReason;
    return failureFeedback.reported === true
      ? { opened: false, reason, failureReported: true }
      : { opened: false, reason };
  }, [assertSnapshotResourcePixels, compositorRef, remapImportedProjectIds, runAsNewDocumentTab, setLoadedDocument, snapshotRgbaToMask]);

  const openLibrarySnapshotInTab = useCallback(
    (tileDocumentId: string, title: string, options?: { preserveHubOnOpen?: boolean; executionGateAlreadyOwned?: boolean }): Promise<OpenLibrarySnapshotResult> =>
      hydrateLibrarySnapshotIntoTab(tileDocumentId, title, options),
    [hydrateLibrarySnapshotIntoTab],
  );

  /**
   * Opens one Library snapshot into an automation-owned transient tab through
   * the exact editable path, and guarantees that tab is discarded afterwards.
   *
   * The `File` lifecycle beside it stays exactly as it is. This one exists
   * because a rollout must read and rewrite an editable source: routing it
   * through `projectDocumentToFile` would flatten the layer stack and every
   * mask before the first edit, and then honestly claim to have saved "the"
   * document. A corrupt or incomplete snapshot refuses here rather than
   * degrading to one raster.
   */
  const withTransientLibrarySnapshotDocument = useCallback(<T,>(
    request: { readonly tileDocumentId: string; readonly title: string },
    callback: (lease: AutomationTransientDocumentLease) => Promise<T>,
    options: { isolateDocument?: boolean; preserveHubOnOpen?: boolean } = {},
  ): Promise<T> => withTransientDocumentLease<T>(
    async (transitionToken) => {
      const result = await hydrateLibrarySnapshotIntoTab(request.tileDocumentId, request.title, {
        retainBusyOnSuccess: true,
        executionGateAlreadyOwned: true,
        transitionToken,
        // A Keep from the project page borrows the photo without leaving the page.
        preserveHubOnOpen: options.preserveHubOnOpen,
      });
      // Hydration returns recovery copy for the source the operation attempted to open.
      if (!result.opened) throw new Error(result.reason);
    },
    callback,
    { ...options, openFailureMessage: 'The saved photo could not be opened in a tab.' },
  ), [hydrateLibrarySnapshotIntoTab, withTransientDocumentLease]);

  // Hydrate an already-constructed document (resources uploaded by the caller)
  // into a fresh tab. Wave-2 ProjectPanel uses this to reopen project documents.
  const openDocumentInTab = useCallback(async (document: EditorDocument, title: string): Promise<void> => {
    await runAsNewDocumentTab(title || document.name || 'Document', async (transitionToken) => {
      useEditorStore.getState().setDocument(document, { dirty: false, transitionToken });
    });
  }, [runAsNewDocumentTab]);


  /** Replace the source while retaining the scene and native snapshots for history replay. */
  const replaceLayerContents = useCallback(async (file: File) => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      throw new FileOpenRefusal('Open or create a document before replacing layer contents.');
    }

    if (!isSupportedImageFile(file) || isPhotoshopFileCandidate(file)) {
      throw new FileOpenRefusal('Replace Contents accepts a PNG, JPEG, or WebP image.');
    }

    const target = activeLayerOf(currentDocument);

    if (!target || target.type !== 'raster') {
      throw new FileOpenRefusal('Select a raster layer before replacing its contents.');
    }

    if (target.locked) {
      throw new FileOpenRefusal(`"${target.name}" is locked. Unlock it, then try again.`);
    }

    if (target.text || target.vector) {
      // Those layers re-rasterize from their own sidecar on every edit, so replaced pixels would be
      // overwritten by the next content edit without warning.
      throw new FileOpenRefusal('Rasterize the text or shape layer before replacing its contents.');
    }

    const initial = useEditorStore.getState();
    const initialBridge = initial.resourceBridge;
    if (!initialBridge) throw new Error('The renderer is unavailable.');
    const originalSize = layerSourceSize(target);
    const methods = { capture: compositor.captureLayerResourceSnapshot, restore: compositor.restoreLayerResourceSnapshotChecked, compare: compositor.layerResourceSnapshotMatchesChecked,
      witness: compositor.layerResourceWitnessMatches, upload: compositor.uploadImageToLayer,
      matches: compositor.layerResourceMatches, absent: compositor.layerResourceAbsent,
      install: compositor.installLayerPixelsChecked, resample: compositor.resampleDrawableToLayer,
      dispose: compositor.disposeLayerResource };
    const sourceWitness = compositor.captureLayerResourceWitness(target.id, originalSize.w, originalSize.h);
    if (!sourceWitness) throw new Error(REPLACE_CONTENTS_COPY.sourceUnavailable);
    const assertOwner = (checkSource = true): void => {
      const matches = (): boolean => {
        const state = useEditorStore.getState();
        return compositorRef.current === compositor && state.document === currentDocument
          && state.documentReplacementEpoch === initial.documentReplacementEpoch && state.history === initial.history
          && state.resourceBridge === initialBridge && state.activeLayerId === initial.activeLayerId
          && state.selectedLayerIds === initial.selectedLayerIds && state.activeEditTarget === initial.activeEditTarget
          && compositor.captureLayerResourceSnapshot === methods.capture && compositor.restoreLayerResourceSnapshotChecked === methods.restore && compositor.layerResourceSnapshotMatchesChecked === methods.compare
          && compositor.layerResourceWitnessMatches === methods.witness && compositor.uploadImageToLayer === methods.upload
          && compositor.layerResourceMatches === methods.matches && compositor.layerResourceAbsent === methods.absent
          && compositor.installLayerPixelsChecked === methods.install && compositor.resampleDrawableToLayer === methods.resample
          && compositor.disposeLayerResource === methods.dispose;
      };
      if (!matches() || (checkSource && !compositor.layerResourceWitnessMatches(sourceWitness)) || !matches()) {
        throw new FileOpenRefusal(REPLACE_CONTENTS_COPY.ownerChanged);
      }
    };
    assertOwner();
    await refuseCameraRaw(file);
    const nextSource = await decodeOrExplain(file, async () => (await import('@/lib/image/open')).probePlacedImageSourceSize(file, compositor.caps.maxTextureSize));
    assertOwner();
    const provenance = await createRasterSourceProvenance(file, 'place');
    assertOwner();
    const afterLayer: Layer = {
      ...target,
      sourceProvenance: provenance,
      sourceSize: { w: nextSource.width, h: nextSource.height },
    };
    const after: EditorDocument = {
      ...currentDocument,
      layers: currentDocument.layers.map((layer) => layer === target ? afterLayer : layer),
    };
    const oldArea = originalSize.w * originalSize.h;
    const newArea = nextSource.width * nextSource.height;
    const optimized = !target.hasMask && originalSize.w === nextSource.width && originalSize.h === nextSource.height
      && nextSource.source?.width === nextSource.width && nextSource.source?.height === nextSource.height;
    const reservation = replacementMemoryReservation(originalSize.w, originalSize.h, nextSource.width, nextSource.height, optimized, file.size);
    const retainedBytes = reservation.retained;
    const workingBytes = reservation.initial;
    const tabs = useDocumentTabsStore.getState();
    const admission = admitPredictedDocumentByteGrowth({
      beforeDocument: currentDocument,
      predictedAfterRetainedBytes: estimateDocumentRetainedBytes(after) + workingBytes
        + documentTabsMemoryBytes(tabs.tabs, tabs.activeTabId ?? undefined),
      historyBytes: initial.history.estimatedMemoryBytes,
      additionalCommandHistoryBytes: retainedBytes,
    });
    if (!admission.admitted) throw new FileOpenRefusal(admission.refusal.message);
    if (![originalSize.w, originalSize.h, nextSource.width, nextSource.height].every(value => Number.isSafeInteger(value) && value > 0)
      || !Number.isSafeInteger(retainedBytes) || !Number.isSafeInteger(workingBytes) || !Number.isSafeInteger(reservation.replay)
      || oldArea * (target.hasMask ? 20 : 16) > MAX_RAW_TEXTURE_SNAPSHOT_BYTES
      || newArea * (target.hasMask ? 20 : 16) > MAX_RAW_TEXTURE_SNAPSHOT_BYTES) {
      throw new FileOpenRefusal(REPLACE_CONTENTS_COPY.tooLarge);
    }
    const opened = await decodeOrExplain(file, async () => (await import('@/lib/image/open')).openImageFile(file, { maxTextureSize: compositor.caps.maxTextureSize, probe: nextSource }, 'place'));
    let beforeSnapshot: LayerResourceSnapshot | null = null;
    let afterSnapshot: LayerResourceSnapshot | null = null;
    try {
      assertOwner();
      beforeSnapshot = compositor.captureLayerResourceSnapshot(target.id, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
      if (!beforeSnapshot || beforeSnapshot.id !== target.id || beforeSnapshot.source.width !== originalSize.w
        || beforeSnapshot.source.height !== originalSize.h || Boolean(beforeSnapshot.mask) !== target.hasMask) {
        throw new Error(REPLACE_CONTENTS_COPY.sourceNotRetained);
      }
      assertOwner();
      afterSnapshot = stageReplaceContents(compositor, target, beforeSnapshot, opened, nextSource.width, nextSource.height, assertOwner);
      assertOwner();
      const captureReplayOwner = () => {
        const runtime = compositorRef.current;
        return {
          state: new WeakRef(useEditorStore.getState()),
          runtime: runtime ? new WeakRef(runtime) : null,
          restoreMethod: runtime?.restoreLayerResourceSnapshotChecked,
          compareMethod: runtime?.layerResourceSnapshotMatchesChecked,
        };
      };
      type ReplayOwner = ReturnType<typeof captureReplayOwner>;
      let redoOwner: ReplayOwner | null = null;
      let undoOwner: ReplayOwner | null = null;
      const restore = (snapshot: LayerResourceSnapshot | null, expectedLayer: Layer, owner: ReplayOwner | null): void => {
        if (!snapshot) throw new Error(REPLACE_CONTENTS_COPY.historyRetired);
        if (!owner) throw new Error(REPLACE_CONTENTS_COPY.historyOwnerLost);
        const state = owner.state.deref();
        const runtime = owner.runtime?.deref();
        const restoreMethod = owner.restoreMethod;
        const compareMethod = owner.compareMethod;
        const bridge = state?.resourceBridge;
        const current = useEditorStore.getState();
        if (!state || !runtime || !bridge || !restoreMethod || !compareMethod || runtime.restoreLayerResourceSnapshotChecked !== restoreMethod || runtime.layerResourceSnapshotMatchesChecked !== compareMethod
          || compositorRef.current !== runtime || current.document !== state.document
          || current.history !== state.history || current.documentReplacementEpoch !== state.documentReplacementEpoch
          || current.resourceBridge !== bridge || current.activeLayerId !== state.activeLayerId
          || current.selectedLayerIds !== state.selectedLayerIds || current.activeEditTarget !== state.activeEditTarget
          || !state.document || state.document.id !== currentDocument.id
          || findLayerById(state.document.layers, target.id) !== expectedLayer) {
          throw new Error(REPLACE_CONTENTS_COPY.historyOwnerLost);
        }
        // Reserve both restore directions plus the model and cursor readback checks.
        const replayTabs = useDocumentTabsStore.getState();
        const replayAdmission = admitPredictedDocumentByteGrowth({
          beforeDocument: state.document,
          predictedAfterRetainedBytes: estimateDocumentRetainedBytes(state.document) + reservation.replay
            + documentTabsMemoryBytes(replayTabs.tabs, replayTabs.activeTabId ?? undefined),
          historyBytes: state.history.estimatedMemoryBytes,
          additionalCommandHistoryBytes: 0,
        });
        if (!replayAdmission.admitted) throw new Error(replayAdmission.refusal.message);
        const assertReplayOwner = () => {
          const latest = useEditorStore.getState();
          if (compositorRef.current !== runtime || latest.document !== state.document || latest.history !== state.history
            || latest.documentReplacementEpoch !== state.documentReplacementEpoch || latest.resourceBridge !== bridge
            || latest.activeLayerId !== state.activeLayerId || latest.selectedLayerIds !== state.selectedLayerIds
            || latest.activeEditTarget !== state.activeEditTarget || runtime.restoreLayerResourceSnapshotChecked !== restoreMethod || runtime.layerResourceSnapshotMatchesChecked !== compareMethod)
            throw new Error(REPLACE_CONTENTS_COPY.historyOwnerChanged);
        };
        assertReplayOwner();
        restoreMethod.call(runtime, snapshot, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
        assertReplayOwner();
      };
      const verify = (snapshot: LayerResourceSnapshot | null): void => {
        const runtime = compositorRef.current;
        const state = useEditorStore.getState();
        if (!runtime || !snapshot || !state.resourceBridge || runtime.layerResourceSnapshotMatchesChecked !== methods.compare) throw new Error(REPLACE_CONTENTS_COPY.historyUnavailable);
        const compare = runtime.layerResourceSnapshotMatchesChecked;
        const matches = compare.call(runtime, snapshot, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
        const latest = useEditorStore.getState();
        if (compositorRef.current !== runtime || runtime.layerResourceSnapshotMatchesChecked !== compare
          || latest.document !== state.document || latest.history !== state.history
          || latest.documentReplacementEpoch !== state.documentReplacementEpoch || latest.resourceBridge !== state.resourceBridge
          || !matches) {
          throw new Error(REPLACE_CONTENTS_COPY.historyVerifyFailed);
        }
      };
      let installed = false;
      let witness: DocumentCommitWitness | null;
      try {
        compositor.restoreLayerResourceSnapshotChecked(afterSnapshot, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
        installed = true;
        assertOwner(false);
        witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
          'Replace contents', currentDocument, after,
          () => { redoOwner = captureReplayOwner(); restore(afterSnapshot, target, redoOwner); },
          () => { undoOwner = captureReplayOwner(); restore(beforeSnapshot, afterLayer, undoOwner); },
          undefined, retainedBytes,
          {
            onRetire: () => { beforeSnapshot = null; afterSnapshot = null; redoOwner = null; undoOwner = null; },
            resourceReplayRecovery: {
              compensateRedo: () => restore(beforeSnapshot, target, redoOwner),
              compensateUndo: () => restore(afterSnapshot, afterLayer, undoOwner),
              verifyPublishedRedo: () => verify(afterSnapshot),
              verifyPublishedUndo: () => verify(beforeSnapshot),
            },
          },
        );
        if (!witness) throw new Error(REPLACE_CONTENTS_COPY.publicationFailed);
      } catch (error) {
        if (installed && beforeSnapshot) {
          let ownerIsCurrent = false;
          try { assertOwner(false); ownerIsCurrent = true; } catch { /* A replacement owner must not receive old pixels. */ }
          if (ownerIsCurrent) compositor.restoreLayerResourceSnapshotChecked(beforeSnapshot, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
        }
        throw error;
      }
      showDocumentEditSuccess(showToast, target.smartObject?.originalSourceId ? smartObjectPreviewCopy.replacedOriginal : REPLACE_CONTENTS_COPY.success(target.name), witness);
    } finally {
      if (typeof ImageBitmap !== 'undefined' && opened.bitmap instanceof ImageBitmap) opened.bitmap.close();
    }
  }, [compositorRef, isPhotoshopFileCandidate, showToast]);

  const openPickedFiles = useCallback(async (files: File[], mode: FilePickerMode) => {
    const openable = files.filter(isOpenableFile);
    const [first] = openable;
    if (!first) {
      if (files.length > 0) showToast(nothingOpenableMessage(files), 'error');
      return;
    }

    const refused: OpenBatchFailure[] = files.filter((file) => !isOpenableFile(file)).map((file) => ({ name: file.name, reason: 'unsupported' }));

    if (mode === 'replace-contents') {
      if (refused.length > 0) showToast(openBatchFailureMessage(refused), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
      const blocked = fullResolutionBlockReason(useEditorStore.getState().document?.id);
      if (blocked) {
        showToast(blocked, 'info');
        return;
      }
      // Replace Contents targets one layer, so extra files are ignored rather than opened as tabs.
      try {
        await replaceLayerContents(first);
      } catch (error) {
        // A refusal says its whole reason on screen; anything else keeps its error family for a bug report.
        if (!(error instanceof FileOpenRefusal)) recordDiagnostic({ kind: 'error', message: String(error) });
        showToast(fileOpenFailure(error, REPLACE_CONTENTS_COPY.failed(first.name), first.name), 'error');
      }
      return;
    }

    if (files.length === 1) {
      const openingPhoto = mode === 'open' ? beginHubPhotoOpen(files) : null;
      try {
        await openFileByMode(first, mode);
      } finally {
        settleHubPhotoOpen(openingPhoto);
      }
      return;
    }
    // With no document to place into, several files open as tabs, as File > Open would.
    if (mode === 'place' && useEditorStore.getState().document) {
      // Place as Layer with several files places each into the document that
      // was active when they were picked, as its own History step, and never
      // opens a tab. Refused and failed files share one notice at the end.
      const targetId = useEditorStore.getState().document?.id;
      // A photo still loading its full pixels refuses edits: say so once, not per file.
      const blocked = fullResolutionBlockReason(targetId);
      if (blocked) {
        showToast(blocked, 'info');
        return;
      }
      const failures = refused;
      let index = 0;
      for (; index < openable.length; index += 1) {
        if (useEditorStore.getState().document?.id !== targetId) break;
        const file = openable[index]!;
        await openFileByMode(file, 'place', {
          onOpenFailure: (error) => { failures.push({ name: file.name, reason: openFailureReason(error, file.name) }); },
        });
      }
      const unplaced = openable.slice(index).map((file) => file.name);
      const notice = [
        ...(failures.length > 0 ? [openBatchFailureMessage(failures)] : []),
        ...(unplaced.length > 0 ? [placeBatchStoppedMessage(unplaced)] : []),
      ].join(' ');
      if (notice) showToast(notice, 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
      return;
    }
    // A multi-file pick reports every refused or failed file in one notice
    // after the last tab opens.
    await openFileList(openable, {}, [], refused);
  }, [isOpenableFile, openFileByMode, openFileList, replaceLayerContents, showToast]);

  return {
    captureLibrarySnapshot,
    handleCanvasDrop,
    openDocumentInTab,
    openFileByMode,
    openFileList,
    openFilePicker,
    openFolderPicker,
    openLibrarySnapshotInTab,
    openPickedFiles,
    openRecentEntry,
    replaceLayerContents,
    withTransientLibrarySnapshotDocument,
  };
}
