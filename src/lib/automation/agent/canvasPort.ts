/**
 * UI-neutral contract between automation and the canvas host.
 *
 * The canvas remains the authority for GPU resources and browser I/O.  This
 * module intentionally carries only the automation-facing portion of that
 * surface so automation code never needs to import a React UI module.
 */
import type { ExportMetadataPolicy } from '@/lib/export/exportFlowSettings';
import type { ExportPreset, ExportResize } from '@/lib/export/exportOptions';
import type { ExportFormat } from '@/lib/export/encode';
import type { Document } from '@/model/Document';
import type { CanvasAnchor } from '@/model/EditorValueTypes';
import type { DocumentIsolationToken } from '@/state/editorStore';
import type { AutomationExecutionAlreadyExclusive } from '@/lib/automation/recipe/executionGate';

import type { ExactAgentResourceCommandResult } from './execution/agentExactResourceCommand';
import type {
  AgentImageInspectionMetric,
  AgentImageInspectionRect,
  AgentImageInspectionScope,
  AgentImageInspectionV1,
} from './agentImageInspection';
import type { AgentCheckpointDiffImageResultV1 } from './agentCheckpointDiffImage';
import type { AgentCheckpointDiffResultV1 } from './agentObservationContractV2';
import type { AgentLayerBindingV1 } from './agentDocumentGraph';
import type { AgentRasterTransformV1 } from './agentRasterTransform';
import type { AgentDocumentGeometryV1 } from './recipe/agentRecipeActions';
import type { AgentDocumentGeometryExecutionResult } from './execution/agentExactDocumentGeometryCommand';
import type { AgentColorRangeSelectionV1 } from './selection/agentColorRangeSelection';
import type { Selection } from '@/model/Selection';
import type { AutomationPhotoActionMethod } from '@/lib/automation/recipe/recipeTypes';
import type { GeneralImageCanvasPort } from '@/lib/automation/generalImage/types';

export type ExportScope = 'active-layer' | 'document' | 'selection';

export interface ExportRequest {
  fileName?: string;
  format: ExportFormat;
  resize?: ExportResize;
  preset?: ExportPreset;
  metadataPolicy?: ExportMetadataPolicy;
  quality: number;
  scale?: number;
  background?: 'transparent' | 'white' | 'black';
  scope?: ExportScope;
  /** @internal Automation fence checked after encoding and before browser I/O. */
  beforeDownload?: () => Promise<void>;
}

/**
 * A reviewed export is encoded locally before the browser download boundary.
 * The handle is intentionally opaque: it cannot be reconstructed from a
 * filename or passed to a provider as a Blob capability.
 */
export interface ReviewedExportPreparationRequest extends ExportRequest {
  readonly expectedDocument: Document;
  readonly expectedRevision: number;
  readonly maxBytes: number;
  readonly maxPixels: number;
  readonly previewMaxBytes?: number;
  readonly previewMaxEdge?: number;
}

export interface PreparedReviewedExport {
  readonly byteLength: number;
  readonly digest: string;
  readonly fileName: string;
  readonly format: ExportFormat;
  readonly height: number;
  readonly preview: CompositeSnapshot | null;
  /** Digest of the exact encoded artifact the bounded visual preview represents. */
  readonly previewArtifactDigest: string;
  /** TIFF uses a local rasterized thumbnail because browsers commonly cannot decode it. */
  readonly previewKind: 'exact-artifact' | 'tiff-source-thumbnail';
  readonly receiptStatus: 'prepared';
  /** Opaque, process-local and one-use only. */
  readonly handle: string;
  readonly width: number;
}

export type ReviewedExportDownloadResult =
  | Readonly<{ status: 'download-requested'; fileName: string; digest: string }>
  | Readonly<{ status: 'stale' | 'consumed' | 'unavailable' }>;

export interface PlaceDocumentCompositeCopyRequest {
  /** One-shot caller liveness fence. It can only revoke this reviewed copy. */
  readonly assertCurrent?: () => boolean;
  readonly expectedSourceDocument: Document;
  readonly expectedSourceRevision: number;
  readonly expectedTargetDocument: Document;
  readonly expectedTargetRevision: number;
  /** Process-local tab generation from the reviewed target witness. */
  readonly expectedTargetGeneration: number;
  /** Local UI-only label; sanitized by the canvas before becoming a layer name. */
  readonly layerName?: string;
}

export type PlaceDocumentCompositeCopyResult =
  | Readonly<{
      status: 'placed';
      historyLabel: string;
      sourceDigest: string;
    targetRevisionAfter: number;
    /** Synchronous Canvas-owned publication evidence; never read from tab mirrors. */
    publicationWitness: Readonly<{
      targetAfter: Document;
      documentId: string;
      revisionBefore: number;
      revisionAfter: number;
      generationBefore: number;
      generationAfter: number;
      historyEntryId: string;
    }>;
  }>
  | Readonly<{ status: 'stale' | 'limit-exceeded' | 'unavailable' | 'failed' | 'uncertain' }>;

export interface CompositeSnapshotRequest {
  background?: 'transparent' | 'white' | 'black';
  documentId?: string;
  expectedDocument?: Document;
  expectedRevision?: number;
  includeDataUrl?: boolean;
  /**
   * Locally computes a digest of the exact full-resolution composite before
   * bounded preview downsampling. This never returns raw pixels.
   */
  includeSourceRawDigest?: boolean;
  maxEdge?: number;
  maxBytes?: number;
  minEdge?: number;
  /**
   * ADR 0033 close-up crop: a document-space rectangle captured 1:1 (or capped
   * by `maxEdge`) via the bounded rect-sample readback. Canvas re-validates it
   * against the live document bounds and fails closed on any mismatch. Only
   * valid with `scope: 'document'` and a `maxBytes` bounded encode.
   */
  rect?: Readonly<{ x: number; y: number; width: number; height: number }>;
  scope?: ExportScope;
}

export interface CompositeSnapshot {
  blob: Blob;
  dataUrl: string;
  height: number;
  sourceHeight: number;
  sourceWidth: number;
  /** Present only when `includeSourceRawDigest` was requested and witnessed. */
  sourceRawDigest?: string;
  /** Revocable process-local display URL; never serialize or send to a provider. */
  objectUrl?: string;
  width: number;
}

export interface AgentImageInspectionRequest {
  documentId?: string;
  expectedDocument?: Document;
  expectedRevision?: number;
  metrics: readonly AgentImageInspectionMetric[];
  scope: AgentImageInspectionScope;
  rect?: AgentImageInspectionRect;
  /**
   * CR6 — a LOCAL-ONLY downward readback cap, in sampled RGBA pixels.
   *
   * The shipped ceiling is per call, so a caller that issues ten reads may
   * authorise ten times 65,536 pixels. A caller that wants a whole batch to
   * fit inside one 256 KiB envelope asks for less here. It can only narrow:
   * the host clamps it to the shipped cap and ignores anything larger, zero,
   * or non-integral. It is deliberately absent from the provider DTO parsers,
   * so no provider request can reach it.
   */
  maxReadbackSamples?: number;
}

export interface AgentCheckpointDiffRequest {
  documentId: string;
  expectedDocument: Document;
  expectedRevision: number;
  previewDigest: string;
  samplerVersion: string;
  scope: 'document';
  mode: 'capture' | 'diff';
}

/**
 * The visual checkpoint diff shares the metrics diff's request shape and
 * capture→mutate→diff lifecycle; it owns an independent baseline so neither
 * path can consume the other's one-use post-commit capability. The optional
 * `rasters` field opts in to the binary changed-pixel mask; by default only
 * the heatmap — the raster with a production consumer — is derived/encoded.
 */
export type AgentCheckpointDiffImageRequest = AgentCheckpointDiffRequest & {
  rasters?: 'heatmap' | 'both';
  /**
   * CR6 Cut B: also derive at most three change hotspots from the same two
   * sample buffers (`mode: 'diff'` only). Like `maxReadbackSamples` above it
   * is deliberately absent from every provider DTO parser, so no provider
   * request can reach it; the keyless run loop is its only caller.
   */
  hotspots?: boolean;
};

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

export interface AutomationDocumentLease {
  documentId: string;
  leaseId: string;
  sourceDocumentId: string | null;
  sourceTabId: string;
  tabId: string;
  assertActive: () => void;
}

export interface AutomationDocumentMutationAuthority {
  readonly isolationToken: DocumentIsolationToken;
  readonly assertActive: () => void;
}

/** A transient-owner-only marker for an enclosing execution-gate critical section. */
export type AutomationExecutionAuthority = AutomationExecutionAlreadyExclusive;

export interface AutomationTransientDocumentLease extends AutomationDocumentLease {
  readonly mutationAuthority: AutomationDocumentMutationAuthority;
}

export interface CanvasMutationOptions {
  readonly assertActive?: () => void;
  readonly mutationAuthority?: AutomationDocumentMutationAuthority;
  readonly signal?: AbortSignal;
  readonly onCheckedDocumentSuccessor?: (successor: Document) => void;
}

type AutomationPhotoActionPort = {
  [Method in AutomationPhotoActionMethod]: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
};

/** Only the Canvas-owned capabilities automation is permitted to request. */
export interface SubjectIsolationResult {
  readonly status: 'ready' | 'needs-check';
  readonly reason?: string;
  readonly outcome?: CanvasActionOutcome;
}

export interface AutomationCanvasActions extends Partial<AutomationPhotoActionPort> {
  isolateSubject?: (options?: CanvasMutationOptions, executionAuthority?: AutomationExecutionAlreadyExclusive) => Promise<SubjectIsolationResult>;
  /** Explicit capture and Keep boundary for detached general-image candidates. */
  generalImage?: GeneralImageCanvasPort;
  exportComposite: (request: ExportRequest) => Promise<void>;
  prepareReviewedExport: (request: ReviewedExportPreparationRequest) => Promise<PreparedReviewedExport | null>;
  downloadPreparedExport: (handle: string, beforeDownload?: () => Promise<void>) => Promise<ReviewedExportDownloadResult>;
  /** Releases an encoded artifact before browser I/O; safe to call repeatedly. */
  discardPreparedExport: (handle: string) => void;
  placeDocumentCompositeCopy: (request: PlaceDocumentCompositeCopyRequest) => Promise<PlaceDocumentCompositeCopyResult>;
  fitToWindow: () => void;
  resizeCanvas: (request: SizeRequest, options?: CanvasMutationOptions) => void;
  showToast?: (message: string, tone?: 'info' | 'success' | 'error', action?: { label: string; run: () => void }) => void;
  withRevertedDocumentState?: <T>(callback: (lease: AutomationDocumentLease) => Promise<T>) => Promise<T>;
  withTransientImageDocument?: <T>(file: File, callback: (lease: AutomationTransientDocumentLease) => Promise<T>, options?: { isolateDocument?: boolean; allowTextureLimitResize?: boolean; preserveHubOnOpen?: boolean }) => Promise<T>;
  /**
   * Reopens one exact editable Library snapshot in an automation-owned
   * transient tab. The durable capture capability remains Canvas-only.
   */
  withTransientLibrarySnapshotDocument?: <T>(
    request: { readonly tileDocumentId: string; readonly title: string },
    callback: (lease: AutomationTransientDocumentLease) => Promise<T>,
    options?: { isolateDocument?: boolean; preserveHubOnOpen?: boolean },
  ) => Promise<T>;
  snapshotComposite: (request?: CompositeSnapshotRequest) => Promise<CompositeSnapshot | null>;
  inspectImage: (request: AgentImageInspectionRequest) => Promise<AgentImageInspectionV1 | null>;
  /** Computes a color-range selection locally; it never returns raw pixels or sampling metadata. */
  computeAgentColorRangeSelection: (request: AgentColorRangeSelectionV1, options: Readonly<{ expectedDocument: Document; expectedRevision: number }>) => Promise<Selection | null>;
  checkpointDiff: (request: AgentCheckpointDiffRequest) => Promise<AgentCheckpointDiffResultV1 | null>;
  /** Browser-local visual checkpoint diff: bounded mask/heatmap PNG data URLs, never raw samples. */
  checkpointDiffImage: (request: AgentCheckpointDiffImageRequest) => Promise<AgentCheckpointDiffImageResultV1 | null>;
  executeAgentRasterTransform: (
    request: AgentRasterTransformV1,
    options: Readonly<{ expectedDocument: Document; binding: AgentLayerBindingV1; signal?: AbortSignal; assertActive?: () => boolean; onCheckedDocumentSuccessor?: (successor: Document) => void }>,
  ) => Promise<ExactAgentResourceCommandResult>;
  executeAgentDocumentGeometry: (
    request: AgentDocumentGeometryV1,
    options: Readonly<{
      expectedDocument: Document;
      expectedRevision: number;
      signal?: AbortSignal;
      assertActive?: () => boolean;
      onCheckedDocumentSuccessor?: (successor: Document) => void;
    }>,
  ) => Promise<AgentDocumentGeometryExecutionResult>;
  assessAgentCanvasCapability: (
    request: Readonly<
      | { readonly kind: 'resize'; readonly width: number; readonly height: number }
      | { readonly kind: 'text'; readonly width: number; readonly height: number }
    >,
    expectedDocument: Document,
  ) => 'ok' | 'capability-unavailable' | 'unsafe';
}
