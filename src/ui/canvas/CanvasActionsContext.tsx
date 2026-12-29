import type { NotificationAction, NotificationTone, ShowNotification } from '@/lib/platform/notifications';
import type { AskSetReferenceStatistics, AskSetMode, AskSetPreview, KeptAskLook } from '@/ui/automation/agentRun/creative/partner/askSetLook';
import type { AskSetFullSizeApplyRequest } from '@/ui/canvas/agent/partner/askSetFullSizeKeep';
import type { CollectionRevisionSourceRequest, OpenCollectionRevisionSourceResult } from '@/lib/automation/generalImage/collection/collectionRevisionSourceTypes';
import type { CollectionIndividualSourceRequest, OpenCollectionIndividualSourceResult } from '@/lib/automation/generalImage/collection/collectionIndividualEditTypes';
import type { CollectionLearningSourceRequest, OpenCollectionLearningSourceResult } from '@/lib/automation/generalImage/collection/collectionLearningTypes';
import type { RecentFileEntry } from '@/lib/recent/recentFiles';
import type { RefinementKind } from '@/lib/selection/refinementMask';
import type { LayeredExportAction } from '@/lib/project/layeredExportWorkflow';
import type { ProjectSaveOutcomeObserver } from '@/lib/project/projectSaveOutcome';
import type { ProjectSaveAttempt, ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import type { ExportSourceExpectation } from '@/lib/export/exportSource';
import type { ExportDeliveryOutcome } from '@/lib/export/exportDeliveryOutcome';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';

import type { EffectSoloTarget } from '@/lib/effect/effectSoloPreview';
import type { ColorRangeSettings } from '@/lib/color/colorRange';
import type { ExportMetadata } from '@/lib/export/metadata';
import type { ClipboardCopyScope, ClipboardImageScale } from '@/lib/clipboard/clipboardImage';
import type { BlendMode, Point } from '@/model/types';
import type { LookPresetPreviewRequest } from '@/lib/shell/lookPresetPreview';
import { earlyCanvasActions, publishCanvasPresence } from './earlyCanvasActions';
import type { DocumentIOActions } from './hooks/documentIoContracts';
import { sameReadableText, type ReadableText } from '@/lib/text/readableText';
import type { PhotoForTextStyle } from '@/lib/text/textStyleOnPhoto';
import type { TextStylePreset } from '@/lib/text/textStylePresets';
import type { SmallPhotoSource } from '@/lib/shell/smallPhotoPictures';
import type {
  TransientDocumentPreviewActionResult,
  TransientDocumentPreviewRequest,
} from '@/lib/shell/transientDocumentPreview';
import type {
  TransientResourcePlaneReleaseRequestV1,
  TransientResourcePlaneRequestV1,
  TransientResourcePlaneResultV1,
} from '@/lib/shell/transientResourcePlane';
import type { AgentSelectionInspectionPairV1 } from './agent/agentSelectionInspectionPair';
import type {
  DisplayedTransientFrameInspectionRequestV1,
  DisplayedTransientFrameV1,
} from './agent/agentDisplayedTransientFrameInspection';
import type { MatchColorSampler } from '@/ui/canvas/hooks/matchColorLook';
import type { MatchColorReference, MatchColorReview } from '@/ui/canvas/hooks/matchColorReference';
import type { LutAsset } from '@/model/LutAsset';
import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import type { DocumentTabTransitionObserver } from '@/lib/document/documentTabTransitionOutcome';
import type { MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import type { LayerMergeSetKind } from '@/lib/layer/layerMergeSet';
import type { LayerPhotographicMergeActions } from '@/lib/layer/layerPhotographicMergeContract';
import type { ReadbackPixels } from '@/engine/Compositor';
import type { PhotoPart, PhotosForLayout, ReadPhotoOptions, ReadTonesUnder } from '@/ui/canvas/photoVersionPictures';
import type { Document } from '@/model/Document';
import type { Command } from '@/state/history';
import type { MaskFill, NewDocumentFill } from '@/model/EditorValueTypes';
import type { PhotoLayoutRequest } from '@/state/slices/photoFrameSlice';
import type { Layer, TextContent } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { TextDraftLayout } from '@/lib/text/textDraft';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import type { AuthoritativeSavedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { SnapshotFidelity } from '@/lib/library/types';
import type {
  ApproveCreativeStudioReviewResultV1,
  CreateCreativeStudioArtifactReviewInputV1,
  CreateCreativeStudioReviewResultV1,
  CreativeStudioReviewHandleV1,
  CreativeStudioSelectedIntentV1,
} from '@/automationRuntime/creativeStudioArtifactController';
import type { StudioDigest } from '@/lib/automation/studio/contracts';
import type { CreativeStudioCanvasPublicationResultV1 } from './creativeStudio/creativeStudioCanvasPublication';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agent/agentObservationContractV2';
import type {
  AgentCheckpointDiffRequest,
  AgentImageInspectionRequest,
  AutomationCanvasActions,
  AutomationDocumentLease,
  AutomationTransientDocumentLease,
  CanvasActionOutcome,
  CanvasMutationOptions,
  CompositeSnapshot,
  CompositeSnapshotRequest,
  ExportRequest,
  PlaceDocumentCompositeCopyRequest,
  PlaceDocumentCompositeCopyResult,
  PreparedReviewedExport,
  ReviewedExportDownloadResult,
  ReviewedExportPreparationRequest,
  SizeRequest,
} from '@/lib/automation/agent/canvasPort';

export type {
  AgentCheckpointDiffRequest,
  AgentImageInspectionRequest,
  AutomationCanvasActions,
  AutomationDocumentLease,
  AutomationDocumentMutationAuthority,
  AutomationTransientDocumentLease,
  CanvasActionOutcome,
  CanvasMutationOptions,
  CompositeSnapshot,
  CompositeSnapshotRequest,
  ExportRequest,
  ExportScope,
  PlaceDocumentCompositeCopyRequest,
  PlaceDocumentCompositeCopyResult,
  PreparedReviewedExport,
  ReviewedExportDownloadResult,
  ReviewedExportPreparationRequest,
  SizeRequest,
} from '@/lib/automation/agent/canvasPort';

/**
 * CR8 §3.8 — an opaque, one-use handle on a privately owned checkpoint
 * baseline.
 *
 * The brand exists so the type cannot be produced by a cast from a decoded
 * record or a provider DTO: the only way to hold one is to have been given it
 * by `capturePrivateCheckpointBaseline`. It carries no fields, so a
 * `JSON.stringify`, a spread, or a structured clone of it discloses nothing.
 */
declare const PRIVATE_CHECKPOINT_BASELINE_BRAND: unique symbol;
export interface PrivateCheckpointBaselineHandleV1 {
  readonly [PRIVATE_CHECKPOINT_BASELINE_BRAND]: true;
}

export interface NewDocumentRequest {
  width: number;
  height: number;
  dpi: number;
  fill: NewDocumentFill;
  name?: string;
}

/** File ▸ New Collage from Photos: a new canvas with a frame for each photo, and the photos in them. */
export interface NewPhotoLayoutRequest {
  readonly width: number;
  readonly height: number;
  readonly dpi?: number;
  readonly layout: PhotoLayoutRequest;
  readonly photos: PhotosForLayout;
  /** Disk files and open-tab snapshots with any already-probed size and small preview, for progressive worker loading. */
  readonly slots?: readonly import('@/ui/canvas/collageLoad').CollageSlotInput[];
  /** Where each photo sits in its frame, 0 to 1 across and down, in the order of `layout.cells`; missing is the middle. */
  readonly focus?: readonly (Point | null)[];
  readonly signal?: AbortSignal;
}

export interface PhotoLayoutActions {
  /** Files as they are, and the photo of each tab given by its id as it looks now: whole and with every edit. */
  readonly readPhotos: (photos: readonly (File | string)[], signal?: AbortSignal, options?: ReadPhotoOptions) => Promise<PhotosForLayout>;
  /** Creates the collage tab and places its photos in one Undo step; returns the new tab's id so Cancel can close it. */
  readonly create: (request: NewPhotoLayoutRequest) => Promise<{ readonly tabId: string } | null>;
  /** A small copy of one layer's own picture, `edge` pixels on its longer side, as a data URL. */
  readonly readPicture: (layer: Layer, edge: number) => Promise<string | null>;
}

/** Human-authored export content; intentionally absent from AutomationCanvasActions. */
export interface InteractiveExportRequest extends ExportRequest {
  /** No dialog showed this size: save the largest one that fits instead of failing, and say it was reduced. */
  reduceToFit?: true;
  /** The Export Image dialog shows each file's outcome itself, so the finish notice goes to the panel with no card behind it. */
  outcomeShown?: true;
  /** The resolution written into the file instead of the photo's own. */
  ppi?: number;
  squareSize?: number;
  signal?: AbortSignal;
  maxBytes?: number;
  /** Lower lossy quality per file until it fits `maxBytes` (human batch exports). */
  fitQualityToLimit?: true;
  metadata?: ExportMetadata;
  sourceExpectation?: ExportSourceExpectation;
  /** Receives the finished file instead of the browser's downloads: no save, no notice, no recent entry. */
  takeFile?: (file: { readonly blob: Blob; readonly fileName: string; readonly width: number; readonly height: number }) => void;
  /** With scope `active-layer` and `takeFile`: this layer, shown or hidden, instead of the active one. */
  layerId?: string;
  /**
   * Output bit depth (ADR 0017). 16 is honored for TIFF at native scale on a
   * float-capable engine only; human-only — the automation `ExportRequest`
   * deliberately stays 8-bit.
   */
  bitDepth?: 8 | 16;
}

/**
 * Fences a durable Library capture to one committed editor document revision.
 * `documentId` remains available for legacy callers that only need an ID check.
 */
export interface LibrarySnapshotCaptureRequest {
  /** Create-only ownership lets a refused publication discard only its own fresh snapshot. */
  ownedFresh?: boolean;
  documentId?: string;
  expectedDocument?: Document;
  expectedRevision?: number;
}

/**
 * Async canvas actions must never return an ordinary object: a polluted
 * Object.prototype.then would otherwise be assimilated by Promise resolution.
 */
export function createCanvasActionOutcome(fields: CanvasActionOutcome): CanvasActionOutcome {
  const outcome = Object.create(null) as CanvasActionOutcome;
  Object.assign(outcome, fields);
  return Object.freeze(outcome);
}

/** Truthful result for a Library snapshot reopen; a failed tab transition is not an opened document. */
export type OpenLibrarySnapshotResult =
  | { opened: true; fidelity: SnapshotFidelity }
  | { opened: false; reason: string; failureReported?: true };

/** A file route either publishes a document tab or leaves the current tab unchanged. */
export type OpenFileResult =
  | { opened: true }
  | { opened: false };

/**
 * File-open callers must only run post-open bookkeeping after a tab was
 * published. Keep that result null-prototype and frozen, like canvas mutation
 * outcomes, so an async boundary cannot reinterpret a hostile `then` field.
 */
export function createOpenFileResult(opened: boolean): OpenFileResult {
  const result = Object.create(null) as OpenFileResult;
  Object.assign(result, { opened });
  return Object.freeze(result);
}

export interface OpenImageFileOptions {
  /** A transient edit must refuse resampling until Keep Smaller Version is chosen. */
  allowTextureLimitResize?: boolean;
  confirmDiscard?: boolean;
  /** The initiating surface owns whether successful opening leaves the Hub. */
  preserveHubOnOpen?: boolean;
  /** Enables progressive preview handoff when a Hub workflow transitions to the editor on completion. */
  interactiveOpenFromHub?: boolean;
  /** Automation-owned transient sources must not pollute the operator's Recents. */
  recordRecent?: boolean;
  /** The person chose this file themselves: when a tab already shows it, go to that tab instead of opening another. */
  goToOpenTab?: boolean;
  /** The image came from the clipboard, so `pastePlacement` decides where it lands. */
  pasted?: boolean;
  /** Place only: the share of the photo's width and height the layer may fill. All of it when left out. */
  placeWithin?: number;
  /** Place only, and only for a person's own pick, drop or paste: the id of the frame to fill, or `next` for the next empty one. */
  intoFrame?: string;
  /** Explicit override for the OpenRaster appearance-mismatch check (only single interactive opens run it). */
  checkOpenRasterAppearance?: boolean;
  /** @internal The caller already owns automationExecutionGate. */
  executionGateAlreadyOwned?: boolean;
  /** @internal Opaque, one-use local Recents association for this exact open. */
  recentCaptureToken?: object;
}

export interface OpenFileListOptions {
  /** @internal The caller already owns automationExecutionGate. */
  executionGateAlreadyOwned?: boolean;
}

export type ToastTone = NotificationTone;

/** A human-facing, render-only history image. It never enters editor state. */
export interface HistoryScrubPreview {
  dataUrl: string;
  label: string;
}

export type ToastAction = NotificationAction;

export interface CapturedImagePalette {
  readonly colors: readonly string[];
  readonly documentId: string;
  readonly documentName: string;
  readonly revision: number;
}

/** The active layer's picture made smaller, and the size it was made from. */
export interface ActiveLayerSample {
  readonly pixels: PixelBuffer;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
}

/** Human blend exploration owns one exact session; ending it cannot clear another preview. */
export type LayerBlendModePreviewRequest =
  | { kind: 'begin'; token: object; document: Document; epoch: number; layerIds: readonly string[]; onRetire: () => void }
  | { kind: 'show'; token: object; blendMode: BlendMode | null }
  | { kind: 'current'; token: object }
  | { kind: 'end'; token: object };

export interface CanvasActions extends AutomationCanvasActions {
  /** Human-only activity admission; reads current private edits/previews without granting mutation. */
  isCanvasEditActive?: () => boolean;
  /** Prepare the local renderer before an asynchronous document-creation trigger. */
  ensureRendererReady?: () => Promise<void>;
  /** Human-only detached palette capture; the caller revokes queued readback when its visit ends. */
  captureImagePalette?: (options: Readonly<{ isCurrent: () => boolean }>) => Promise<CapturedImagePalette | null>;
  /** Actual render-target precision negotiated with this browser's WebGL2 context. */
  renderPrecision: 'float16' | 'uint8' | null;
  /** Canvas-owned compositor generation; read-only evidence for Studio recovery. */
  creativeStudioRendererGeneration: number;
  documentTabs: DocumentTabSummary[];
  activeDocumentTabId: string;
  documentTabsBusy: boolean;
  canAddDocumentTab: boolean;
  documentTabsMemoryLabel: string;
  /** Opens an unbound, on-device Ask session. Source admission requires a later explicit action. */
  createCreativePartnerSession?: (options?: { deferPreparation?: boolean }) => Promise<CreativePartnerCanvasSessionV1 | null>;
  /** Human-only, local read-only Creative Studio review; absent from AutomationCanvasActions. */
  createCreativeStudioReview: (input: CreateCreativeStudioArtifactReviewInputV1) => Promise<CreateCreativeStudioReviewResultV1>;
  markCreativeStudioPreviewPresented: (
    handle: CreativeStudioReviewHandleV1,
    candidateDigest: StudioDigest,
    observation: Readonly<{ readonly currentSrc: string; readonly naturalWidth: number; readonly naturalHeight: number }>,
  ) => Promise<boolean>;
  markCreativeStudioEvidencePresented: (handle: CreativeStudioReviewHandleV1, candidateDigest: StudioDigest, evidenceDigest: StudioDigest) => Promise<boolean>;
  approveCreativeStudioReview: (handle: CreativeStudioReviewHandleV1, candidateDigest: StudioDigest, rationale: string) => Promise<ApproveCreativeStudioReviewResultV1>;
  /** Human-only local publication; absent from AutomationCanvasActions and provider surfaces. */
  publishCreativeStudioSelection: (
    intent: CreativeStudioSelectedIntentV1,
    options?: Readonly<{ readonly signal?: AbortSignal }>,
  ) => Promise<CreativeStudioCanvasPublicationResultV1>;
  releaseCreativeStudioReview: (handle: CreativeStudioReviewHandleV1) => Promise<boolean>;
  /** Human-only local previews; absent from the closed automation command surface. */
  prepareAskSetPaging?: () => Promise<void>;
  /** Loads another photo before it is asked for, when both fit in memory. `prepareAskSetPaging` gives the memory back. */
  loadDocumentTabAhead?: (tabId: string, stillWanted?: () => boolean) => Promise<void>;
  /** Keeps the text being typed on the photo, as a click elsewhere does, before a person goes to another photo. */
  applyOpenText?: () => void;
  /** The photo as the canvas shows it now, at screen resolution and in the same turn. Null when it cannot draw. */
  copyShownPhoto?: () => HTMLCanvasElement | null;
  /** Two Up: a part of the photo in another tab at screen sharpness. Null while an edit or a change of photos is under way. */
  drawPhotoPart?: (document: Document, asked: PhotoPart['rect'], scale: number, isWanted: () => boolean) => Promise<PhotoPart | null>;
  /** Small pictures of one open photo, in any tab, as each of `versions` would look. */
  drawPhotoVersions?: (versions: readonly Document[], longEdge: number) => Promise<readonly ReadbackPixels[] | null>;
  /** Reads tones of one open photo, in any tab, for as long as `work` takes. Null when it cannot be read now. */
  measurePhoto?: <T>(document: Document, work: (tonesUnder: ReadTonesUnder) => Promise<T>) => Promise<T | null>;
  /** Draws the tab pictures again of photos that changed without being on screen. */
  refreshTabPictures?: (tabIds: readonly string[]) => Promise<void>;
  previewAskSetLook?: (document: Document, look: KeptAskLook, mode: AskSetMode) => Promise<AskSetPreview>;
  captureAskSetReference?: (document: Document) => Promise<AskSetReferenceStatistics>;
  sampleAskSetDocument?: (document: Document, maxEdge?: number) => Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array }>;
  applyAskSetFullSize?: (request: AskSetFullSizeApplyRequest) => Promise<Document | null>;
  /** Human Keep of a staged project-method result; the Job adapter applies its own guarded History command. */
  projectMethodRenderer?: () => (import('@/lib/automation/project/jobs/projectMethodLibrary').ProjectMethodPhotoContext['renderer'] & { readonly maxTextureSize: number }) | null;
  inspectAskSetFullSize?: (
    document: Document,
    request: Omit<AskSetFullSizeApplyRequest, 'expectedDocument'>,
    maxEdge?: number,
  ) => Promise<{ readonly width: number; readonly height: number; readonly beforeWidth?: number; readonly beforeHeight?: number; readonly beforePng: Uint8Array; readonly afterPng: Uint8Array }>;
  switchDocumentTab: (tabId: string, observer?: DocumentTabTransitionObserver) => Promise<void>;
  closeDocumentTab: (tabId: string, observer?: DocumentTabTransitionObserver) => Promise<void>;
  reviewOpenDocumentClose?: (opener?: HTMLElement) => void;
  /** Human-only fresh checkpoint review; absent from AutomationCanvasActions. */
  reviewRecoveryCheckpoints?: () => void;
  /** Restores the one waiting copy a card shows, by its `RecoveryCopy` key; human-only, like the review. */
  restoreRecoveryCopy?: (key: string) => void;
  startCropPreview?: (source: 'canvas' | 'selection', opener?: HTMLElement, refit?: boolean, drawHorizon?: boolean) => boolean;
  /** `placedBy` is the step that just added this text with its shape; see `InlineTextEditState`. */
  editActiveTextOnCanvas?: (documentId: string, layerId: string, placedBy?: Command) => boolean;
  hasInlineTextDraft?: (documentId: string) => boolean;
  /** Live style of an open inline text draft; human-only, absent from AutomationCanvasActions. */
  inlineTextStyle?: TextContent | null;
  /** Styles the open inline text draft, its selected letters when some are selected, without committing or closing the box. */
  updateInlineTextStyle?: (patch: TextDraftLayout) => void;
  /** Puts a type style on the open draft, or on the letters selected in it; false without a draft. */
  wearInlineTextStyle?: (preset: TextStylePreset, photo: PhotoForTextStyle) => boolean;
  /** `ink` goes with it when the words also change color. */
  setInlineTextReadable?: (readable: ReadableText | null, ink?: Pick<TextContent, 'color' | 'runs' | 'y'>) => void;
  /** Shows a choice on the open draft without making it; null puts the draft back. */
  previewInlineTextStyle?: (preview: InlineTextPreview | null) => void;
  /** Applies the open text; false when it could not be, which has said why. True without one. */
  finishInlineText?: () => boolean;
  /** Hands keyboard focus back to the open inline text draft; no-op without one. */
  focusInlineText?: () => void;
  openFilePicker: () => Promise<void>;
  /** For `earlyCanvasActions`: what a person chose, dropped or picked as a folder before the canvas was there. */
  openChosenFiles: DocumentIOActions['openChosenFiles'];
  openChosenFolder: DocumentIOActions['openChosenFolder'];
  openDroppedFiles: DocumentIOActions['handleCanvasDrop'];
  /** Opens the existing human document setup dialog; creates nothing by itself. */
  openNewDocumentSetup?: () => void;
  placeFilePicker: () => void;
  /** Human-only, absent from AutomationCanvasActions. */
  photoLayouts?: PhotoLayoutActions;
  /** Swap the active raster layer's pixels while keeping its transform, mask, styles, and stacking. */
  replaceContentsFilePicker: () => void;
  /** Open a Smart Object's pixels as their own document tab. */
  editSmartObjectContents: () => void;
  /** Flatten a contents tab back into the Smart Object it came from, then close it. */
  commitSmartObjectContents: () => Promise<'parent-source-changed' | void>;
  openImageFile: (file: File, mode?: 'open' | 'place', options?: OpenImageFileOptions) => Promise<boolean | void>;
  /**
   * Opens one image into an automation-owned transient tab and guarantees that
   * exact tab is discarded after the callback settles. Production callers must
   * already own the shared automation execution gate for the complete promise,
   * unless browser automation is unavailable and therefore fails closed.
   */
  withTransientImageDocument: NonNullable<AutomationCanvasActions['withTransientImageDocument']>;
  /** Runs a variant on an isolated document/history branch and restores it. */
  withRevertedDocumentState: <T>(callback: (lease: AutomationDocumentLease) => Promise<T>) => Promise<T>;
  /** An exact selected version opens as a fresh source without restoring a prior task grant. */
  openGeneralImageCollectionRevisionSource?: (request: CollectionRevisionSourceRequest, signal: AbortSignal) => Promise<OpenCollectionRevisionSourceResult>;
  /** An inactive member handoff opens its checked original without retrying collection execution. */
  openGeneralImageCollectionIndividualSource?: (request: CollectionIndividualSourceRequest, signal: AbortSignal) => Promise<OpenCollectionIndividualSourceResult>;
  /** A private draft-source handoff opens a new document without starting an ordinary image task. */
  openGeneralImageCollectionLearningSource?: (request: CollectionLearningSourceRequest, signal: AbortSignal) => Promise<OpenCollectionLearningSourceResult>;
  /** Route any dropped/picked file (image, .gimpshop, .ora, .psd/.psb) to the correct opener, placing images as layers in 'place' mode. */
  openFileByMode: (file: File, mode: 'open' | 'place', options?: OpenImageFileOptions, handle?: FileSystemFileHandle) => Promise<OpenFileResult>;
  /** Open every supported file in the list into its own document tab, stopping at the residency cap. */
  openFileList: (files: File[], options?: OpenFileListOptions, handles?: readonly (FileSystemFileHandle | null)[]) => Promise<void>;
  /** Reopens a file Recents lists, as the hub does; it asks for the file when nothing remembers where it was. */
  openRecentEntry?: (entry: RecentFileEntry) => Promise<void>;
  /** Import a folder of supported images (File System Access), falling back to the multi-file picker. */
  openFolderPicker: () => Promise<void>;
  /** Hydrate an already-constructed document (resources uploaded by the caller) into a new tab. */
  openDocumentInTab: (document: Document, title: string) => Promise<void>;
  /** Open an unsaved copy of a tab's document in a new tab, bringing that tab forward first. */
  duplicateDocumentTab?: (tabId: string) => Promise<void>;
  /** Capture the active document's exact GPU resources into a durable Library snapshot. */
  captureLibrarySnapshot: (
    fidelity: SnapshotFidelity,
    request?: string | LibrarySnapshotCaptureRequest,
  ) => Promise<AuthoritativeSavedProjectDocumentSnapshot>;
  /** Reopen a durable Library snapshot without a canvas/PNG conversion boundary. */
  openLibrarySnapshotInTab: (
    tileDocumentId: string,
    title: string,
    options?: { preserveHubOnOpen?: boolean; executionGateAlreadyOwned?: boolean },
  ) => Promise<OpenLibrarySnapshotResult>;
  // ── CR9 § 3A — exact editable transient lease ──────────────────────────────
  /**
   * Opens one durable Library snapshot into an automation-owned transient tab
   * through the exact editable path, and guarantees that tab is discarded
   * after the callback settles.
   *
   * `withTransientImageDocument` above is unchanged and still takes a `File`.
   * This exists because a cross-document rollout must read AND rewrite an
   * editable source: the `File` route would flatten every layer and mask before
   * the first edit and then save the result over the person's layered document.
   * A corrupt or incomplete snapshot refuses rather than degrading to a raster.
   */
  withTransientLibrarySnapshotDocument: <T>(
    request: { readonly tileDocumentId: string; readonly title: string },
    callback: (lease: AutomationTransientDocumentLease) => Promise<T>,
    options?: { isolateDocument?: boolean; preserveHubOnOpen?: boolean },
  ) => Promise<T>;
  // ── end CR9 § 3A ──────────────────────────────────────────────────────────
  openProjectFile: (file: File) => Promise<boolean | void>;
  openOpenRasterFile: (file: File) => Promise<boolean | void>;
  openPhotoshopFile: (file: File) => Promise<boolean | void>;
  createNewDocument: (request: NewDocumentRequest) => Promise<void>;
  createSample: () => Promise<boolean>;
  /** Opens the panel for the person's review. With a radius it applies that adjustment at once and answers with a receipt. */
  openSelectionRefinement: (kind: RefinementKind, radius?: number) => unknown;
  /**
   * `onRefusal` receives the sentence the save already computed for its toast.
   * A modal can show that reason above the toast stack. `onOutcome` observes
   * delivery after cleanup; browser arrival remains unconfirmed. Neither
   * observer replaces the Boolean that gates Save and Close.
   */
  saveProject: (fileName?: string, onRefusal?: (reason: string) => void, onOutcome?: ProjectSaveOutcomeObserver) => Promise<boolean>;
  canSaveCurrentDocumentInHub?: () => boolean;
  saveCurrentDocument?: () => Promise<boolean>;
  /** File ▸ Revert to Saved. Human-only: it never enters the automation action interface. */
  revertToSaved?: (follow?: import('@/ui/canvas/hooks/revertToSaved').FollowedProjectPhoto) => Promise<void>;
  /** The canvas holds work that is not in History yet: an open tool, a stroke, a preview, a cut-out being mended. */
  holdsCanvasWork?: () => boolean;
  leaveEditorForProjectHub?: (options?: import('@/lib/shell/projectHub').OpenProjectHubOptions) => Promise<void>;
  /** Read-only observations for this document visit; neither establishes disk arrival. */
  readProjectSaveDestination: (tabId?: string) => Readonly<ProjectSaveDestination>;
  readProjectSaveAttempt: () => Readonly<ProjectSaveAttempt> | null;
  exportOpenRaster: LayeredExportAction;
  exportFlattenedOpenRaster: LayeredExportAction;
  exportPhotoshop: LayeredExportAction;
  exportSvg?: LayeredExportAction;
  exportComposite: (request: ExportRequest) => Promise<void>;
  exportCompositeWithMetadata: (request: InteractiveExportRequest) => Promise<ExportDeliveryOutcome>;
  /** True when the engine can produce the 16-bit deep-color export (ADR 0017). */
  deepColorExportAvailable: () => boolean;
  /** Human-only cancellable readback; never exposed through the automation port. */
  readExportPreviewPixels?: import('@/ui/canvas/hooks/useCompositeExport').CompositeExportActions['readExportPreviewPixels'];
  prepareReviewedExport: (request: ReviewedExportPreparationRequest) => Promise<PreparedReviewedExport | null>;
  downloadPreparedExport: (handle: string, beforeDownload?: () => Promise<void>) => Promise<ReviewedExportDownloadResult>;
  discardPreparedExport: (handle: string) => void;
  placeDocumentCompositeCopy: (request: PlaceDocumentCompositeCopyRequest) => Promise<PlaceDocumentCompositeCopyResult>;
  snapshotComposite: (request?: CompositeSnapshotRequest) => Promise<CompositeSnapshot | null>;
  /** Captures only the exact currently-installed history state; never replays commands. */
  captureHistoryThumbnail: (request: { entryIndex: number; signal: AbortSignal }) => Promise<{ dataUrl: string } | null>;
  /** Displays a cached history composite above the canvas without publishing a document. */
  previewHistorySnapshot: (preview: HistoryScrubPreview | null) => void;
  /** Bounded local statistics from one scoped GPU readback; no image bytes leave this seam. */
  inspectImage: (request: AgentImageInspectionRequest) => Promise<AgentImageInspectionV1 | null>;
  /**
   * Each durable Jobs target gets an opaque handle to its own numeric
   * baseline. A concurrent capture cannot invalidate another target’s handle.
   *
   * The handle is unforgeable (a frozen null-prototype token held in a WeakMap
   * keyed by identity), non-serialisable, and ONE-USE: `diffPrivateCheckpoint`
   * consumes it whether or not it produces a result, so a token cannot be
   * written to a job record or replayed onto another target. It grants nothing:
   * holding one lets the holder read bounded numeric deltas about a transition
   * it already observed, and nothing else.
   *
   * Deliberately absent from `AutomationCanvasActions`, like `sampleMergedPixels`
   * and the Creative Studio review actions: no provider tool, recipe action or
   * automation adapter can reach it. Only the runtime host that already holds
   * the real `CanvasActions` can hand it to a local evidence port.
   */
  capturePrivateCheckpointBaseline: (
    request: AgentCheckpointDiffRequest,
  ) => Promise<PrivateCheckpointBaselineHandleV1 | null>;
  /** Consumes the handle and returns the bounded diff, or null. Never throws. */
  diffPrivateCheckpoint: (
    handle: PrivateCheckpointBaselineHandleV1,
    request: AgentCheckpointDiffRequest,
  ) => Promise<AgentCheckpointDiffResultV1 | null>;
  /** Drops a handle without diffing. Idempotent, and safe on an unknown token. */
  releasePrivateCheckpointBaseline: (handle: PrivateCheckpointBaselineHandleV1) => void;
  quickExportPng: () => Promise<void>;
  /** With no scope, the visible pixels in the selection, or the whole photo when nothing is selected. */
  copyCompositeToClipboard: (scale?: ClipboardImageScale, scope?: ClipboardCopyScope) => Promise<void>;
  cutPixelsToClipboard: (scale?: ClipboardImageScale) => Promise<void>;
  /** `into` masks the pasted photo to the selection. */
  pasteImageFromClipboard: (into?: boolean) => Promise<CanvasActionOutcome>;
  resizeCanvas: (request: SizeRequest, options?: CanvasMutationOptions) => void | Promise<unknown>;
  /** Canvas Size with a colored fill for the new space. The person's own dialog only, like Trim. */
  resizeCanvasWithFill?: (request: import('@/lib/document/canvasFrame').CanvasFillRequest) => void | Promise<unknown>;
  trimCanvas?: (rect: import('@/lib/document/trimScan').TrimRect) => void | Promise<unknown>;
  /** Turns the whole image clockwise by any angle; the canvas grows to hold it. */
  turnCanvas?: (degrees: number) => void;
  /** Grows the canvas to hold all of every visible layer. */
  revealAll?: () => void | Promise<unknown>;
  /** `dpi` sets the print resolution too, and alone when the size is the photo's own. `detail` is Image Size's Detail, 0 (natural) to 1 (crisp). */
  scaleImage: (request: SizeRequest & { dpi?: number; sampling?: 'nearest'; detail?: number }) => void | Promise<unknown>;
  contentAwareScale: (request: SizeRequest) => void | Promise<unknown>;
  contentAwareFill: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  smoothFill: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  /** Human-only selected-region red-eye repair; absent from AutomationCanvasActions and command catalogs. */
  redEyeRemoval: () => Promise<CanvasActionOutcome>;
  adaptiveEqualize: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  dehazeImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  surfaceBlur: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  pixelSortImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  quantizeColors: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  ditherImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  superpixelMosaic: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  lowPolyImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  inkSketch: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  isolateSubject?: import('@/lib/automation/agent/canvasPort').AutomationCanvasActions['isolateSubject'];
  denoiseImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  retinexImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  anisotropicSmooth: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  stippleImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  oilPaintImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  halftoneImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  cannyEdges: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  generateNormalMap: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  tvDenoise: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  crosshatchImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  medianDenoise: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  pixelArtImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  equalizeImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  matchColorToBelow: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  openMatchColorReference: () => void;
  /** What the Match Color window reads and keeps with, for a command that brings its values along. */
  matchColorTo: { readonly sample: (...args: [...Parameters<MatchColorSampler>, byAutomation?: boolean]) => ReturnType<MatchColorSampler>; readonly keep: (review: MatchColorReview, reference: MatchColorReference, asset: LutAsset, opacity: number, automation?: CanvasMutationOptions) => boolean };
  extractImagePalette: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  previewLayerBlendMode: (request: LayerBlendModePreviewRequest) => boolean;
  previewLookPreset: (request: LookPresetPreviewRequest) => boolean;
  /** Lends the renderer for small off-screen pictures of the photo (`requestSmallPhotoPictures`). Null until it is ready. */
  smallPhotoSource?: () => SmallPhotoSource | null;
  previewEffectSolo: (target: EffectSoloTarget | null) => boolean;
  /**
   * Shows one caller-supplied speculative `Document` on the live canvas, or
   * refuses. The Canvas mints the lease token, allocates the transient render
   * revision, and owns the fence; the caller supplies an already-derived
   * after-shape and gets back a closed result code. Nothing here writes the
   * store, History, or a receipt — the frame is compositor input and nothing
   * else, and it is agent-agnostic on purpose.
   */
  previewTransientDocument: (request: TransientDocumentPreviewRequest) => TransientDocumentPreviewActionResult;
  /**
   * CR7 Cut 0 — installs the GPU-side entries a speculative `Document` needs
   * in order to be an *exact* preview, or releases them.
   *
   * The Document lease above can show an effect on a layer that already
   * exists. It cannot show a layer the ResourceManager has never seen, or a
   * mask whose bytes exist only in a live selection: the compositor resolves
   * both through the resource bridge, so a preview document claiming
   * `hasMask: true` renders with no mask — the effect over the whole layer,
   * which is the opposite of the region under review.
   *
   * This action is keyed to the *same lease* `previewTransientDocument`
   * returned and is callable only between that show and its clear. It touches
   * the resource bridge and nothing else: no store write, no History entry, no
   * checkpoint, no receipt, and never an id the committed document names.
   * Holding a lease authorises nothing.
   */
  previewTransientResources: (
    request: TransientResourcePlaneRequestV1 | TransientResourcePlaneReleaseRequestV1,
  ) => TransientResourcePlaneResultV1;
  /**
   * CR3 — resolves once the compositor has actually **presented** the frame
   * this exact lease describes, or `null` when the lease ends first. A caller
   * must never be able to read back, or approve, a frame that was only
   * requested.
   */
  awaitDisplayedTransientFrame: (
    ownerToken: string,
    leaseToken: string,
  ) => Promise<DisplayedTransientFrameV1 | null>;
  /**
   * CR3 — one bounded readback of the exact displayed speculative frame,
   * captured in the same render callback that presented it. Document and
   * document-rect scopes only, and deliberately no fallback to the
   * store-bound `inspectImage`: a stale or replaced frame resolves `null`.
   */
  inspectDisplayedTransientFrame: (
    frame: DisplayedTransientFrameV1,
    request: DisplayedTransientFrameInspectionRequestV1,
  ) => Promise<AgentImageInspectionV1 | null>;
  /**
   * One scoped composite readback in 8-bit sRGB, for dialogs that need pixels
   * but have no compositor (Select > Color Range). Human/UI only: the bytes
   * never leave the device and this is deliberately absent from
   * AutomationCanvasActions.
   */
  sampleMergedPixels: (maxEdge?: number) => PixelBuffer | null;
  /**
   * Bounded 8-bit sRGB sample of the active unlocked raster layer for
   * interactive filter dialog previews. Human/UI only and deliberately absent
   * from AutomationCanvasActions.
   */
  sampleActiveLayerPixels?: (maxEdge?: number) => ActiveLayerSample | null;
  /**
   * The same layer at most `maxEdge` long, each pixel the mean of the pixels it covers, read while the window goes on.
   * Null at once where this device cannot average, or there is nothing to read; rejects when the graphics card has no
   * room for the reduced picture.
   */
  sampleActiveLayerPixelsAsync?: (maxEdge: number, signal: AbortSignal) => Promise<ActiveLayerSample | null> | null;
  /**
   * The active raster layer's own pixels in 8-bit sRGB, as a photo action reads them: the `rect` part, or all of it
   * for null. For the 1:1 view in filter dialogs. Human/UI only and deliberately absent from AutomationCanvasActions.
   */
  readActiveLayerPixels?: (
    rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null,
  ) => Promise<PixelBuffer | null>;
  /**
   * Off-main-thread Select ▸ Color Range evaluation over the GPU-witnessed
   * composite readback cache. Human/UI only; absent from AutomationCanvasActions.
   */
  computeColorRangeSelectionAsync?: (
    settings: ColorRangeSettings,
    signal: AbortSignal,
  ) => Promise<Selection | null>;
  /** Selects the cached subject/background directly; Sky opens local review. */
  openLocalSegmentationSelection: (kind?: 'subject' | 'background' | 'sky-estimate', mode?: import('@/model/Selection').SelectionCombineMode, reviewDetachedParts?: boolean) => unknown | Promise<unknown>;
  /** Keeps the subject of the photo a person sees, whichever layer is selected. */
  openBackgroundReplacement: () => void;
  /** Hides all but the subject of the chosen photo behind a mask, in one step. False when nothing was cut out. */
  cutOutSubject: () => Promise<boolean>;
  /** Opens the selection for mending by brush on the photo. */
  mendSelection: () => void;
  /** Masks the photo when the selected layer shows nothing a mask could hide, and names it; false leaves it to the selected layer. Use `addMaskWhereItShows`. */
  maskPhotoInstead: (fill: MaskFill) => Promise<boolean>;
  addContactShadow: () => Promise<void>;
  /** Opens the paired, human-reviewed SAM 3.1 selection workflow. */
  openSamSelection: () => void;
  /*
   * CR7 Cut 2 / Cut 3 — the single entry point into the local candidate
   * review, and the ONLY thing that crosses into the canvas for Circle It. It
   * is deliberately not an agent surface: the Agent Run composer is one caller,
   * the editor could be another, and nothing about the call names a provider,
   * a run, or a capability.
   *
   * What it can do: arm the ring, or offer the current selection to the local
   * matcher, and mount the already-lazy candidate host. What it cannot do:
   * change a selection, mutate a document, or return pixels. Acceptance stays
   * behind the host's own labelled press.
   */
  requestLocalSelectionCandidatePreview: (
    request: LocalSelectionCandidatePreviewRequestV1,
  ) => Promise<LocalSelectionCandidatePreviewResultV1>;
  /**
   * Presentation-only selection overlay used by dialog previews. It renders as
   * provisional marching ants and never touches document.selection or History.
   */
  previewSelectionOverlay: (selection: Selection | null) => void;
  cropToSelection: () => void;
  stampVisible: () => void;
  /** Exposure Fusion / Focus Stacking over the 2-8 selected raster layers (GIMP_ALGORITHMS.md 8). */
  runMultiLayerMerge: (kind: MultiLayerMergeKind) => Promise<void>;
  captureLayerPhotographicMerge: LayerPhotographicMergeActions['captureLayerPhotographicMerge'];
  runReviewedMultiLayerMerge: LayerPhotographicMergeActions['runReviewedMultiLayerMerge'];
  flattenImage: () => void;
  mergeDown: () => void;
  /** `keep` leaves the merged layers and puts the result above them: Stamp Selected Layers. */
  mergeLayers: (kind: LayerMergeSetKind, keep?: boolean) => void;
  showToast: ShowNotification;
  fitToWindow: () => void;
  actualSize: () => void;
  /** Starts the human-only, canvas-local annotation placement affordance. */
  beginAnnotationPlacement: () => void;
  /** Starts the human-only, one-shot read-only pixel provenance inspector. */
  beginPixelProvenanceInspection: () => void;
}

/*
 * CR8 §2.1 constraint 1 / north-star §11.19 item 1 — the editor coach's one
 * eligibility fact.
 *
 * The Guard speaks about hand edits made "outside any run", and v1 binds that
 * phrase to ONE thing: a session in which the operator has explicitly selected
 * the keyless local planner as the run source and still retains that choice.
 * It is never inferred from a missing key, an absent companion, a transport
 * failure, or a default — inference is how a provider seat would quietly grow a
 * surface it must not have (§2.1 constraint 1 forbids exactly those four).
 *
 * WHY THE SIGNAL LIVES HERE. The run-source choice is state inside the Agent
 * Run workspace, and the canvas may not import that graph. This is the eager,
 * agent-agnostic, canvas-owned contract file the workspace already consumes for
 * `useCanvasActions`, so the workspace can publish one boolean into it in one
 * line with no new edge in the forbidden direction.
 *
 * IT GRANTS NOTHING. The value can only make a local, advisory, measurement-
 * only surface appear; it cannot approve, keep, commit, arm, or spend anything,
 * and nothing reads it but the coach. It is session-only: never persisted,
 * never serialised, never in a request, a receipt, or a job record.
 */
let editorCoachKeylessSessionRetained = false;
const editorCoachKeylessSessionListeners = new Set<() => void>();

/**
 * Publishes the retained keyless choice. `false` — including on unmount, on a
 * source change, and on a cleared choice — synchronously removes the coach.
 */
export function publishEditorCoachKeylessSessionV1(retained: boolean): void {
  if (editorCoachKeylessSessionRetained === retained) return;
  editorCoachKeylessSessionRetained = retained;
  for (const listener of [...editorCoachKeylessSessionListeners]) listener();
}

export function editorCoachKeylessSessionRetainedV1(): boolean {
  return editorCoachKeylessSessionRetained;
}

export function subscribeEditorCoachKeylessSessionV1(listener: () => void): () => void {
  editorCoachKeylessSessionListeners.add(listener);
  return () => { editorCoachKeylessSessionListeners.delete(listener); };
}

/** Reads the fact in render. Fails closed: absent means the coach does not mount. */
export function useEditorCoachKeylessSessionV1(): boolean {
  return useSyncExternalStore(
    subscribeEditorCoachKeylessSessionV1,
    editorCoachKeylessSessionRetainedV1,
    () => false,
  );
}

/**
 * The closed request. `region` says where the geometry comes from: `'ring'`
 * arms Circle It's Lasso mode and waits for the person to draw one, and
 * `'current-selection'` offers the selection that already exists — the
 * keyboard-operable path, since canvas drawing is not keyboard-operable
 * (`docs/manual/accessibility.md`).
 *
 * There is no pixel, no mask, and no document snapshot in either direction.
 */
export interface LocalSelectionCandidatePreviewRequestV1 {
  readonly candidate: 'subject' | 'background' | 'skin' | 'sky-estimate';
  /**
   * `'inspect'` reads the document and mounts NOTHING — it is how a caller
   * learns whether this device can see the picture at all before it offers
   * anyone a region. `'ring'` arms Circle It's Lasso mode and waits for a drawn
   * path; `'current-selection'` offers the region that already exists, which is
   * the keyboard-operable path because canvas drawing is not
   * (`docs/manual/accessibility.md`).
   */
  readonly region: 'inspect' | 'ring' | 'current-selection';
  /** Echoed back so a caller can discard a completion it no longer wants. */
  readonly correlationId: string;
  readonly signal: AbortSignal;
}

/**
 * Facts only. The exact document binding is reported rather than supplied,
 * because the canvas is the only party that can read a revision, a generation
 * and a source digest honestly — a caller that invented them would be asserting
 * a binding it never observed.
 */
export interface LocalSelectionCandidatePreviewResultV1 {
  readonly correlationId: string;
  readonly status: 'shown' | 'awaiting-region' | 'inspected' | 'unavailable' | 'stale' | 'cancelled';
  readonly documentId: string | null;
  readonly revision: number | null;
  readonly generation: number | null;
  /**
   * The two-scope summary of one bounded readback: what is inside the current
   * region and what is outside it, as counts and means. It is the reading a
   * caller must have before it may offer a noun, and it is deliberately the
   * only thing here derived from pixels — the pixels themselves never leave.
   */
  readonly inspection: AgentSelectionInspectionPairV1 | null;
}

interface CanvasActionsRegistry {
  actions: CanvasActions | null;
  setActions: (actions: CanvasActions | null) => void;
  /**
   * Announces that the registered actions' live tab and renderer fields
   * (`documentTabs`, `activeDocumentTabId`, `documentTabsBusy`,
   * `canAddDocumentTab`, `documentTabsMemoryLabel`, `renderPrecision`,
   * `creativeStudioRendererGeneration`) changed. Only `useCanvasActionsView`
   * readers re-render. The canvas gateway used to publish a new actions object
   * instead, which re-rendered all ~45 context consumers (every panel under
   * `FullResolutionEditControls`) on each layer click, twice.
   */
  publishActionsView: () => void;
  subscribeActionsView: (listener: () => void) => () => void;
  readActionsViewRevision: () => number;
  /** Announces live style changes of an open inline text draft to bar readers without waking other context consumers. */
  publishInlineTextStyle: (style: TextContent | null, scope?: InlineTextStyleScope | null) => void;
  subscribeInlineTextStyle: (listener: () => void) => () => void;
  readInlineTextStyle: () => TextContent | null;
  readInlineTextScope: () => InlineTextStyleScope | null;
}

/** What a style choice made during a canvas text edit is for. */
export interface InlineTextStyleScope {
  /** The layer being edited; for text not placed yet, the id it will have. */
  readonly layerId: string;
  /** The selected letters, or null when the choice is for all of the text. */
  readonly range: { readonly start: number; readonly end: number } | null;
  /** The shadow or ground the words have in the draft. */
  readonly readable?: ReadableText | null;
}

/** A change shown on an open text draft while the pointer rests on its choice. */
export type InlineTextPreview = Readonly<{ fontFamily: string }> | Readonly<{ preset: TextStylePreset; photo: PhotoForTextStyle }>;

function sameInlineTextScope(left: InlineTextStyleScope | null, right: InlineTextStyleScope | null): boolean {
  return left?.layerId === right?.layerId && left?.range?.start === right?.range?.start && left?.range?.end === right?.range?.end
    && sameReadableText(left?.readable ?? null, right?.readable ?? null);
}

type CanvasActionsViewChannel = Pick<
  CanvasActionsRegistry,
  | 'publishActionsView'
  | 'subscribeActionsView'
  | 'readActionsViewRevision'
  | 'publishInlineTextStyle'
  | 'subscribeInlineTextStyle'
  | 'readInlineTextStyle'
  | 'readInlineTextScope'
>;

function createCanvasActionsViewChannel(): CanvasActionsViewChannel {
  let revision = 0;
  const listeners = new Set<() => void>();
  let inlineTextStyle: TextContent | null = null;
  let inlineTextScope: InlineTextStyleScope | null = null;
  const inlineTextStyleListeners = new Set<() => void>();
  return {
    publishActionsView: () => {
      revision += 1;
      for (const listener of [...listeners]) listener();
    },
    subscribeActionsView: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    readActionsViewRevision: () => revision,
    publishInlineTextStyle: (style, scope = null) => {
      const sameScope = sameInlineTextScope(inlineTextScope, scope);
      if (Object.is(inlineTextStyle, style) && sameScope) return;
      inlineTextStyle = style;
      if (!sameScope) inlineTextScope = scope;
      for (const listener of [...inlineTextStyleListeners]) listener();
    },
    subscribeInlineTextStyle: (listener) => {
      inlineTextStyleListeners.add(listener);
      return () => { inlineTextStyleListeners.delete(listener); };
    },
    readInlineTextStyle: () => inlineTextStyle,
    readInlineTextScope: () => inlineTextScope,
  };
}

const CanvasActionsContext = createContext<CanvasActionsRegistry | null>(null);

// The actions the mounted provider last published, for readers outside React (the test-only driver).
let publishedCanvasActions: CanvasActions | null = null;

/** The canvas actions currently published by the mounted provider, or null. Read-only; no new capability. */
export function peekPublishedCanvasActions(): CanvasActions | null {
  return publishedCanvasActions;
}

export function CanvasActionsProvider({ children }: { children: ReactNode }) {
  const [actions, setActions] = useState<CanvasActions | null>(null);
  const [view] = useState(createCanvasActionsViewChannel);
  const value = useMemo(() => ({ actions, setActions, ...view }), [actions, view]);
  useEffect(() => {
    publishedCanvasActions = actions;
    publishCanvasPresence(actions);
    return () => {
      if (publishedCanvasActions !== actions) return;
      publishedCanvasActions = null;
      publishCanvasPresence(null);
    };
  }, [actions]);

  return <CanvasActionsContext.Provider value={value}>{children}</CanvasActionsContext.Provider>;
}

/** Until the canvas has arrived these are `earlyCanvasActions`, here and in the hooks below. */
export function useCanvasActions(): CanvasActions | null {
  return useCanvasActionsRegistry().actions ?? earlyCanvasActions;
}

const NO_VIEW_SUBSCRIPTION = () => () => {};
const NO_VIEW_REVISION = () => 0;
const NO_INLINE_TEXT_STYLE = (): TextContent | null => null;
const NO_INLINE_TEXT_SCOPE = (): InlineTextStyleScope | null => null;

/**
 * The actions, for a component that RENDERS one of the live tab or renderer
 * fields listed on `publishActionsView` (tab strip, navigator, status bar
 * precision, studio generation). The actions object keeps its identity while
 * those fields change, so reading them through `useCanvasActions` in render
 * would paint stale values. Optional like `useOptionalCanvasActions`.
 */
export function useCanvasActionsView(): CanvasActions | null {
  const registry = useContext(CanvasActionsContext);
  useSyncExternalStore(
    registry?.subscribeActionsView ?? NO_VIEW_SUBSCRIPTION,
    registry?.readActionsViewRevision ?? NO_VIEW_REVISION,
    registry?.readActionsViewRevision ?? NO_VIEW_REVISION,
  );
  return registry ? registry.actions ?? earlyCanvasActions : null;
}

/** Which layer the open inline text draft belongs to and which of its letters are selected; null without a draft. */
export function useInlineTextScope(): InlineTextStyleScope | null {
  const registry = useContext(CanvasActionsContext);
  return useSyncExternalStore(
    registry?.subscribeInlineTextStyle ?? NO_VIEW_SUBSCRIPTION,
    registry?.readInlineTextScope ?? NO_INLINE_TEXT_SCOPE,
    NO_INLINE_TEXT_SCOPE,
  );
}

/** Live style of an open inline text draft; re-renders only its readers while a draft is edited. */
export function useInlineTextStyle(): TextContent | null {
  const registry = useContext(CanvasActionsContext);
  return useSyncExternalStore(
    registry?.subscribeInlineTextStyle ?? NO_VIEW_SUBSCRIPTION,
    registry?.readInlineTextStyle ?? NO_INLINE_TEXT_STYLE,
    NO_INLINE_TEXT_STYLE,
  );
}

/*
 * The same reading, for a surface that may legitimately render with no canvas
 * under it at all.
 *
 * `useCanvasActions` is for the editor shell, where a missing provider is a
 * wiring bug worth a loud throw. The Agent Run intake is not that: it is
 * mounted by the workspace, by the project hub's door and by the composer's own
 * suites, and a composer that hard-required the canvas registry would turn "no
 * canvas here" into a crash rather than into the absence it actually is.
 *
 * Absent means absent. There is no fallback registry and nothing to register
 * into, so a caller reading `null` must offer nothing — the same honest refusal
 * it already owes when the canvas is present but has settled no reading.
 */
export function useOptionalCanvasActions(): CanvasActions | null {
  const registry = useContext(CanvasActionsContext);
  return registry ? registry.actions ?? earlyCanvasActions : null;
}

export function useCanvasActionsRegistry(): CanvasActionsRegistry {
  const context = useContext(CanvasActionsContext);

  if (!context) {
    throw new Error('CanvasActionsProvider is missing.');
  }

  return context;
}
