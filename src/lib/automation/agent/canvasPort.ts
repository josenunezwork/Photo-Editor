/**
 * UI-neutral contract between automation and the canvas host.
 *
 * The canvas remains the authority for GPU resources and browser I/O.  This
 * module intentionally carries only the automation-facing portion of that
 * surface so automation code never needs to import a React UI module.
 */
import type { ExportFormat } from '@/lib/export/encode';
import type { Document } from '@/model/Document';
import type { CanvasAnchor } from '@/model/EditorValueTypes';
import type { DocumentIsolationToken } from '@/state/editorStore';
import type { AutomationExecutionAlreadyExclusive } from '../recipe/executionGate';

import type { ExactAgentResourceCommandResult } from './agentExactResourceCommand';
import type {
  AgentImageInspectionMetric,
  AgentImageInspectionRect,
  AgentImageInspectionScope,
  AgentImageInspectionV1,
} from './agentImageInspection';
import type { AgentCheckpointDiffResultV1 } from './agentObservationContractV2';
import type { AgentLayerBindingV1 } from './agentDocumentGraph';
import type { AgentRasterTransformV1 } from './agentRasterTransform';
import type { AutomationPhotoActionMethod } from '../recipe/recipes';

export type ExportScope = 'active-layer' | 'document' | 'selection';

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

export interface CompositeSnapshotRequest {
  background?: 'transparent' | 'white' | 'black';
  documentId?: string;
  expectedDocument?: Document;
  expectedRevision?: number;
  includeDataUrl?: boolean;
  maxEdge?: number;
  maxBytes?: number;
  minEdge?: number;
  scope?: ExportScope;
}

export interface CompositeSnapshot {
  blob: Blob;
  dataUrl: string;
  height: number;
  sourceHeight: number;
  sourceWidth: number;
  width: number;
}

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
}

type AutomationPhotoActionPort = {
  [Method in AutomationPhotoActionMethod]: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
};

/** Only the Canvas-owned capabilities automation is permitted to request. */
export interface AutomationCanvasActions extends Partial<AutomationPhotoActionPort> {
  exportComposite: (request: ExportRequest) => Promise<void>;
  fitToWindow: () => void;
  resizeCanvas: (request: SizeRequest, options?: CanvasMutationOptions) => void;
  showToast?: (message: string, tone?: 'info' | 'success' | 'error', action?: { label: string; run: () => void }) => void;
  withRevertedDocumentState?: <T>(callback: (lease: AutomationDocumentLease) => Promise<T>) => Promise<T>;
  withTransientImageDocument?: <T>(file: File, callback: (lease: AutomationTransientDocumentLease) => Promise<T>, options?: { isolateDocument?: boolean }) => Promise<T>;
  snapshotComposite: (request?: CompositeSnapshotRequest) => Promise<CompositeSnapshot | null>;
  inspectImage: (request: AgentImageInspectionRequest) => Promise<AgentImageInspectionV1 | null>;
  checkpointDiff: (request: AgentCheckpointDiffRequest) => Promise<AgentCheckpointDiffResultV1 | null>;
  executeAgentRasterTransform: (
    request: AgentRasterTransformV1,
    options: Readonly<{ expectedDocument: Document; binding: AgentLayerBindingV1; signal?: AbortSignal; assertActive?: () => boolean }>,
  ) => Promise<ExactAgentResourceCommandResult>;
  assessAgentCanvasCapability: (
    request: Readonly<
      | { readonly kind: 'resize'; readonly width: number; readonly height: number }
      | { readonly kind: 'text'; readonly width: number; readonly height: number }
    >,
    expectedDocument: Document,
  ) => 'ok' | 'capability-unavailable' | 'unsafe';
}
