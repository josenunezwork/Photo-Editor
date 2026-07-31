import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import type { ExportFormat } from '@/lib/export/encode';
import type { EffectSoloTarget } from '@/lib/effectSoloPreview';
import type { BlendMode } from '@/model/types';
import type { LookPresetPreviewRequest } from '@/lib/lookPresetPreview';
import type { DocumentTabSummary } from '@/lib/documentTabs';
import type { Document } from '@/model/Document';
import type { CanvasAnchor, DocumentIsolationToken, NewDocumentFill } from '@/state/editorStore';
import type { AuthoritativeSavedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { SnapshotFidelity } from '@/lib/library/types';
import type { SpatialContentAwareFillRequest } from './spatialContentAwareFill';
import type { SpatialOpaqueCoverRequest } from './spatialOpaqueCover';
import type { SpatialRegionalGaussianBlurApprovedRequest, SpatialRegionalGaussianBlurRequest } from './spatialRegionalGaussianBlur';
import type { AgentImageInspectionMetric, AgentImageInspectionRect, AgentImageInspectionScope, AgentImageInspectionV1 } from '@/lib/automation/agentImageInspection';
import type { AgentRasterTransformV1 } from '@/lib/automation/agentRasterTransform';
import type { AgentLayerBindingV1 } from '@/lib/automation/agentDocumentGraph';
import type { ExactAgentResourceCommandResult } from '@/lib/automation/agentExactResourceCommand';
import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agentObservationContractV2';

export interface NewDocumentRequest {
  width: number;
  height: number;
  dpi: number;
  fill: NewDocumentFill;
}

export interface ExportRequest {
  fileName?: string;
  format: ExportFormat;
  quality: number;
  scale?: number;
  background?: 'transparent' | 'white' | 'black';
  scope?: ExportScope;
  /** @internal Automation fence checked after encoding and before browser I/O. */
  beforeDownload?: () => Promise<void>;
}

export type ExportScope = 'active-layer' | 'document' | 'selection';

export interface CompositeSnapshotRequest {
  background?: 'transparent' | 'white' | 'black';
  /** Reject the capture if another document becomes active before readback. */
  documentId?: string;
  /** Require the live document to remain this exact object through encoding. */
  expectedDocument?: Document;
  /**
   * Reject the capture unless it still belongs to this exact committed
   * document revision. This binds reviewed automation output to its own
   * history command rather than whichever revision happens to be live later.
   */
  expectedRevision?: number;
  /** Omit the Base64 copy when the caller consumes only the encoded Blob. */
  includeDataUrl?: boolean;
  maxEdge?: number;
  /**
   * Keep reducing a reviewed PNG until its encoded bytes fit this limit.
   * The canvas is read back once; later candidates reuse those pixels.
   */
  maxBytes?: number;
  /** Smallest longest edge considered while satisfying `maxBytes`. */
  minEdge?: number;
  scope?: ExportScope;
}

/**
 * Fences a durable Library capture to one committed editor document revision.
 * `documentId` remains available for legacy callers that only need an ID check.
 */
export interface LibrarySnapshotCaptureRequest {
  documentId?: string;
  expectedDocument?: Document;
  expectedRevision?: number;
}

export interface CompositeSnapshot {
  blob: Blob;
  /** Empty only when the request explicitly sets `includeDataUrl: false`. */
  dataUrl: string;
  height: number;
  sourceHeight: number;
  sourceWidth: number;
  width: number;
}

/** A local-only numerical readback. It intentionally cannot return raw pixels. */
export interface AgentImageInspectionRequest {
  documentId?: string;
  expectedDocument?: Document;
  expectedRevision?: number;
  metrics: readonly AgentImageInspectionMetric[];
  scope: AgentImageInspectionScope;
  rect?: AgentImageInspectionRect;
}
export interface AgentCheckpointDiffRequest {
  documentId: string;
  expectedDocument: Document;
  expectedRevision: number;
  previewDigest: string;
  samplerVersion: string;
  /** Only document scope is implemented by the checkpoint sampler. */
  scope: 'document';
  mode: 'capture' | 'diff';
}

export interface SizeRequest {
  width: number;
  height: number;
  anchor?: CanvasAnchor;
}

export interface CanvasActionOutcome {
  documentRevisionAfter: number | null;
  documentRevisionBefore: number | null;
  historyLabel?: string;
  reason?: string;
  sideEffect: 'document' | 'workspace';
  status: 'applied' | 'no-op';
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
  | { opened: false; reason: string };

export interface OpenImageFileOptions {
  confirmDiscard?: boolean;
  /** Automation-owned transient sources must not pollute the operator's Recents. */
  recordRecent?: boolean;
  /** @internal The caller already owns automationExecutionGate. */
  executionGateAlreadyOwned?: boolean;
}

export interface OpenFileListOptions {
  /** @internal The caller already owns automationExecutionGate. */
  executionGateAlreadyOwned?: boolean;
}

/** Identity proof for an automation-owned document lifetime. */
export interface AutomationDocumentLease {
  documentId: string;
  leaseId: string;
  sourceDocumentId: string | null;
  sourceTabId: string;
  tabId: string;
  /** Throws when asynchronous work has lost the leased active document. */
  assertActive: () => void;
}

/** Exact, short-lived authority for mutations inside a reviewed transient lease. */
export interface AutomationDocumentMutationAuthority {
  readonly isolationToken: DocumentIsolationToken;
  readonly assertActive: () => void;
}

export interface AutomationTransientDocumentLease extends AutomationDocumentLease {
  /** Present only for a transient document; never retained after lease cleanup. */
  readonly mutationAuthority: AutomationDocumentMutationAuthority;
}

export interface CanvasMutationOptions {
  /**
   * Optional run-local liveness fence for a queued canvas mutation. This is
   * separate from a transient-document authority: ordinary documents also
   * need to fail closed when their owning Agent Run is stopped.
   */
  readonly assertActive?: () => void;
  readonly mutationAuthority?: AutomationDocumentMutationAuthority;
  /** Cooperates with browser cancellation while expensive work is deferred. */
  readonly signal?: AbortSignal;
}

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface CanvasActions {
  /** Actual render-target precision negotiated with this browser's WebGL2 context. */
  renderPrecision: 'float16' | 'uint8' | null;
  documentTabs: DocumentTabSummary[];
  activeDocumentTabId: string;
  documentTabsBusy: boolean;
  canAddDocumentTab: boolean;
  documentTabsMemoryLabel: string;
  switchDocumentTab: (tabId: string) => Promise<void>;
  closeDocumentTab: (tabId: string) => Promise<void>;
  openFilePicker: () => Promise<void>;
  placeFilePicker: () => void;
  openImageFile: (file: File, mode?: 'open' | 'place', options?: OpenImageFileOptions) => Promise<void>;
  /**
   * Opens one image into an automation-owned transient tab and guarantees that
   * exact tab is discarded after the callback settles. Production callers must
   * already own the shared automation execution gate for the complete promise,
   * unless browser automation is unavailable and therefore fails closed.
   */
  withTransientImageDocument: <T>(
    file: File,
    callback: (lease: AutomationTransientDocumentLease) => Promise<T>,
    options?: { isolateDocument?: boolean },
  ) => Promise<T>;
  /** Runs a variant on an isolated document/history branch and restores it. */
  withRevertedDocumentState: <T>(callback: (lease: AutomationDocumentLease) => Promise<T>) => Promise<T>;
  /** Route any dropped/picked file (image, .gimpshop, .ora, .psd/.psb) to the correct opener, placing images as layers in 'place' mode. */
  openFileByMode: (file: File, mode: 'open' | 'place', options?: OpenImageFileOptions) => Promise<void>;
  /** Open every supported file in the list into its own document tab, stopping at the residency cap. */
  openFileList: (files: File[], options?: OpenFileListOptions) => Promise<void>;
  /** Import a folder of supported images (File System Access), falling back to the multi-file picker. */
  openFolderPicker: () => Promise<void>;
  /** Hydrate an already-constructed document (resources uploaded by the caller) into a new tab. */
  openDocumentInTab: (document: Document, title: string) => Promise<void>;
  /** Capture the active document's exact GPU resources into a durable Library snapshot. */
  captureLibrarySnapshot: (
    fidelity: SnapshotFidelity,
    request?: string | LibrarySnapshotCaptureRequest,
  ) => Promise<AuthoritativeSavedProjectDocumentSnapshot>;
  /** Reopen a durable Library snapshot without a canvas/PNG conversion boundary. */
  openLibrarySnapshotInTab: (tileDocumentId: string, title: string) => Promise<OpenLibrarySnapshotResult>;
  openProjectFile: (file: File) => Promise<void>;
  openOpenRasterFile: (file: File) => Promise<void>;
  openPhotoshopFile: (file: File) => Promise<void>;
  createNewDocument: (request: NewDocumentRequest) => Promise<void>;
  createSample: () => Promise<boolean>;
  saveProject: (fileName?: string) => Promise<void>;
  exportOpenRaster: (fileName?: string) => Promise<void>;
  exportFlattenedOpenRaster: (fileName?: string) => Promise<void>;
  exportPhotoshop: (fileName?: string) => Promise<void>;
  exportComposite: (request: ExportRequest) => Promise<void>;
  snapshotComposite: (request?: CompositeSnapshotRequest) => Promise<CompositeSnapshot | null>;
  /** Bounded local statistics from one scoped GPU readback; no image bytes leave this seam. */
  inspectImage: (request: AgentImageInspectionRequest) => Promise<AgentImageInspectionV1 | null>;
  /** Browser-local checkpoint baseline/diff; returns no raw sample or identity. */
  checkpointDiff: (request: AgentCheckpointDiffRequest) => Promise<AgentCheckpointDiffResultV1 | null>;
  /**
   * Applies a closed, reviewed raster flip through Canvas-owned checked GPU
   * resources. Provider values remain limited to an opaque layer handle and
   * operation; this result is intentionally only an inert execution receipt.
   */
  executeAgentRasterTransform: (
    request: AgentRasterTransformV1,
    options: Readonly<{
      expectedDocument: Document;
      binding: AgentLayerBindingV1;
      signal?: AbortSignal;
      assertActive?: () => boolean;
    }>,
  ) => Promise<ExactAgentResourceCommandResult>;
  /**
   * Synchronously admits an Agent resize/text action against this exact live
   * document and its current WebGL working-set limits. The result is only an
   * executor control code: it never exposes GPU details to a provider.
   */
  assessAgentCanvasCapability: (
    request: Readonly<
      | { readonly kind: 'resize'; readonly width: number; readonly height: number }
      | { readonly kind: 'text'; readonly width: number; readonly height: number }
    >,
    expectedDocument: Document,
  ) => 'ok' | 'capability-unavailable' | 'unsafe';
  quickExportPng: () => Promise<void>;
  copyCompositeToClipboard: () => Promise<void>;
  cutPixelsToClipboard: () => Promise<void>;
  pasteImageFromClipboard: () => Promise<void>;
  resizeCanvas: (request: SizeRequest, options?: CanvasMutationOptions) => void;
  scaleImage: (request: SizeRequest) => void;
  contentAwareScale: (request: SizeRequest) => void;
  contentAwareFill: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  /** Applies a reviewed, document-space alpha8 mask without replacing the live selection. */
  contentAwareFillReviewedMask: (request: SpatialContentAwareFillRequest) => Promise<CanvasActionOutcome>;
  /** Locally replaces reviewed source pixels with opaque black after exact GPU readback verification. */
  opaqueCoverReviewedMask: (request: SpatialOpaqueCoverRequest) => Promise<CanvasActionOutcome>;
  /** Applies a fixed sigma-8 reviewed blur to the transient working copy only. */
  regionalGaussianBlurReviewedMask: (request: SpatialRegionalGaussianBlurRequest) => Promise<CanvasActionOutcome>;
  regionalGaussianBlurApprovedMask: (request: SpatialRegionalGaussianBlurApprovedRequest) => Promise<CanvasActionOutcome>;
  smoothFill: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  adaptiveEqualize: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  dehazeImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  surfaceBlur: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  pixelSortImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  quantizeColors: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  ditherImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  superpixelMosaic: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  lowPolyImage: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  inkSketch: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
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
  extractImagePalette: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
  previewLayerBlendMode: (layerId: string, blendMode: BlendMode | null) => void;
  previewLookPreset: (request: LookPresetPreviewRequest) => boolean;
  previewEffectSolo: (target: EffectSoloTarget | null) => boolean;
  cropToSelection: () => void;
  stampVisible: () => void;
  flattenImage: () => void;
  mergeDown: () => void;
  showToast: (message: string, tone?: ToastTone, action?: ToastAction) => void;
  fitToWindow: () => void;
  actualSize: () => void;
}

interface CanvasActionsRegistry {
  actions: CanvasActions | null;
  setActions: (actions: CanvasActions | null) => void;
}

const CanvasActionsContext = createContext<CanvasActionsRegistry | null>(null);

export function CanvasActionsProvider({ children }: { children: ReactNode }) {
  const [actions, setActions] = useState<CanvasActions | null>(null);
  const value = useMemo(() => ({ actions, setActions }), [actions]);

  return <CanvasActionsContext.Provider value={value}>{children}</CanvasActionsContext.Provider>;
}

export function useCanvasActions(): CanvasActions | null {
  return useCanvasActionsRegistry().actions;
}

export function useCanvasActionsRegistry(): CanvasActionsRegistry {
  const context = useContext(CanvasActionsContext);

  if (!context) {
    throw new Error('CanvasActionsProvider is missing.');
  }

  return context;
}
