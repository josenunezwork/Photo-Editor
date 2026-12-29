import type { RecentFileKind } from '@/lib/recent/recentFiles';
import type { ParsedPhotoshopDocument } from '@/lib/project/photoshop';
import type { MutableRefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import type { OpeningWait } from '@/lib/platform/openingWait';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';
import type { AuthoritativeSavedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { SnapshotFidelity } from '@/lib/library/types';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import type { ChosenFile } from '@/ui/canvas/earlyCanvasActions';
import type { OpenBatchFailure } from './openImportCopy';
import type { PlacedSet, PlacedSetJoin } from './placedSet';
import type { OpenFileResult } from '@/ui/canvas/CanvasActionsContext';
import type { RecentFileEntry } from '@/lib/recent/recentFiles';
import type { DocumentTransitionToken } from '@/state/editorStore';
import type { Document as EditorDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';
import type { OpenFileListOptions, OpenImageFileOptions, LibrarySnapshotCaptureRequest, AutomationTransientDocumentLease, OpenLibrarySnapshotResult, ToastAction } from '@/ui/canvas/CanvasActionsContext';

// The types `useDocumentIO.ts` shares with the canvas: file modes, open options, loaded layers, ports and actions.

export type FilePickerMode = 'open' | 'place' | 'replace-contents';

export interface DocumentTabFailureFeedback {
  reported: boolean;
  /** Why the photo in front could not be left, for a page that shows the refusal itself. */
  reason?: string;
}

/** Multi-file opens pass a collector so every failed file lands in one application notice. */
export interface BatchOpenFileOptions extends OpenImageFileOptions {
  readonly onOpenFailure?: (error: unknown) => void;
  /** The person cancelled the wait; nothing opened and nothing was reported. */
  readonly onCancelled?: () => void;
  /** Receives a file that opened as a smaller copy, so the batch notice can name it. */
  readonly onOpenedSmallerCopy?: (fileName: string) => void;
  /** This file is one of several placed together: they share one History step and stand side by side. */
  readonly placedSet?: PlacedSet;
  /** False for non-final files of a multi-file open so earlier tabs page right away instead of double-stalling. */
  readonly canDeferPaging?: boolean;
  /** Caller already holds the sequential opening turn (`inOpeningTurn`). */
  readonly openingTurnOwned?: boolean;
  /** The person asked for the layers of a Photoshop file that look different here than its finished picture. */
  readonly keepsLayers?: boolean;
}

/** A project file made from an open picture: its tab is new work with no file behind it, so it opens unsaved and in silence. */
export const NEW_WORK_OPEN_OPTIONS: BatchOpenFileOptions & Pick<OpenProjectRuntimeOptions, 'announce' | 'dirty' | 'savedProjectName'> = {
  announce: false, dirty: true, recordRecent: false, savedProjectName: null,
};

export interface OpenProjectRuntimeOptions {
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

export type OpenPublicationEffect = () => void;

export interface RepairOpenOptions extends BatchOpenFileOptions {
  /** The file has not been through the choice of an open route, so one that holds layers is still to be told from a picture. */
  mayHoldLayers?: boolean;
  /** Paste Into: the selection becomes the pasted layer's mask. */
  into?: boolean;
  beforeRepairPublication?: () => Promise<void>;
  repairPublicationStillAllowed?: () => boolean;
  onRepairPublication?: (owner: DocumentTabTransitionOwner) => void;
}

export interface LifecycleOpenOptions extends RepairOpenOptions {
  /** Holds feedback and Recents metadata until the tab transaction publishes. */
  deferPublication?: (effect: OpenPublicationEffect) => void;
  /** The wait a person can cancel while a file is placed as a layer. */
  placing?: OpeningWait;
}

interface LoadedProjectMask {
  width: number;
  height: number;
  data: Float32Array;
}

export interface LoadedProjectLayer {
  layer: Layer;
  bitmap: ImageBitmap | null;
  mask: LoadedProjectMask | null;
}

export interface DocumentIOPorts {
  readonly ensureRendererReady?: () => Promise<void>;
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
  readonly captureRecentAssetRef?: { readonly current: (name: string, kind: RecentFileKind, token?: object) => void };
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
  /** Without it a file that is already open opens again in a tab of its own. */
  readonly closeDocumentTab?: (tabId: string) => Promise<void>;
  readonly switchDocumentTab?: (tabId: string) => Promise<void>;
  /** Writes away the photos that were left loaded, for work that needs their memory now. */
  readonly prepareAskSetPaging?: () => Promise<void>;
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
      openingTurnOwned?: boolean;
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

export interface PlaceFilesOptions {
  /** Joins an earlier History step (such as a new collage's frames) so one Undo removes both. */
  readonly join?: PlacedSetJoin;
  /** Stops placing further files quietly when aborted. */
  readonly signal?: AbortSignal;
}

export interface DocumentIOActions {
  readonly openFileByMode: (file: File, mode: FilePickerMode, options?: OpenImageFileOptions, handle?: FileSystemFileHandle) => Promise<OpenFileResult>;
  readonly openFileList: (files: File[], options?: OpenFileListOptions, handles?: readonly (FileSystemFileHandle | null)[]) => Promise<void>;
  readonly openFolderPicker: () => Promise<void>;
  readonly openFilePicker: () => Promise<void>;
  /** The second half of the two above, for a choice made before the canvas was there. */
  readonly openChosenFiles: (choice: Promise<readonly ChosenFile[] | null>) => Promise<void>;
  readonly openChosenFolder: (choice: Promise<FileSystemDirectoryHandle | null>) => Promise<void>;
  readonly openRecentEntry: (entry: RecentFileEntry) => Promise<void>;
  readonly handleCanvasDrop: (
    files: File[],
    handlePromises: Array<Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>>,
    openInTab?: boolean,
    /** The id of the empty frame under the pointer. */
    intoFrame?: string,
  ) => Promise<void>;
  readonly openPickedFiles: (files: File[], mode: FilePickerMode) => Promise<void>;
  /** Several images into the open photo in one History step. `failures` starts with the files already refused. */
  readonly placeFiles: (openable: readonly File[], failures: OpenBatchFailure[], options?: PlaceFilesOptions) => Promise<void>;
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
