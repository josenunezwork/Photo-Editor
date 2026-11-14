import { retryableLazy } from '@/lib/platform/retryableLazy';
import { Component, Suspense, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { decodeBlobToImageData, downloadBlob } from '@/lib/export/encode';
import {
  assertLocalSpatialReviewSourceCurrent,
  hashReviewedSpatialCleanupPng,
  localSpatialReviewLoadFailureCode,
  materializeLocalSpatialReviewSource,
  type LocalSpatialReviewMaterialization,
} from '@/lib/automation/spatial/localSpatialReview';
import { localSpatialReviewSourceDigest } from '@/lib/automation/spatial/regionSuggestionProvenance';
import type {
  AcceptedLocalSegmentationMask,
  LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';
import { readAcceptedLocalSegmentationAlpha8 } from '@/lib/automation/spatial/localSegmentationAcceptedStore';
import {
  addLocalRegionCleanupRegion,
  createLastApprovedLocalRegionDraft,
  LOCAL_REGION_CLEANUP_BASIS_POINTS,
  LOCAL_REGION_CLEANUP_MAX_REGIONS,
  LOCAL_REGION_TREATMENT_SELECTION_REQUIRED,
  LOCAL_REGION_TREATMENT_COVERAGE_LIMIT,
  localRegionCleanupLoadFailureMessage,
  localRegionCleanupPercentFromBasisPoints,
  localRegionCleanupPercentTextToBasisPoints,
  localRegionTreatmentPreviewBlocker,
  localRegionTreatmentPngFilename,
  prepareLocalRegionCleanupMask,
  removeLocalRegionCleanupRegion,
  reuseLastApprovedLocalRegionDraft,
  type LastApprovedLocalRegionDraft,
  type LocalRegionCleanupRect,
  type LocalRegionTreatment,
  updateLocalRegionCleanupRegion,
} from './localRegionCleanupModel';
import {
  createSpatialCleanupMaskDescriptorV1,
  createSpatialCleanupApprovalV1,
  createSpatialCleanupExecutionReceiptV1,
  verifySpatialCleanupExecutionReceiptV1,
  type SpatialCleanupApprovalV1,
  type SpatialCleanupExecutionReceiptV1,
  type SpatialCleanupOperationV1,
} from '@/lib/automation/spatial/spatialCleanup';
import { SpatialMaskStore } from '@/lib/automation/spatial/spatialMaskStore';
import {
  createSpatialCleanupReceiptExportV1,
  type SpatialCleanupReceiptExportV1,
} from '@/lib/automation/spatial/spatialCleanupReceiptExport';
import {
  createSpatialTreatmentApprovalV2,
  createSpatialTreatmentExecutionReceiptV2,
  verifySpatialTreatmentExecutionReceiptV2,
  type SpatialTreatmentApprovalV2,
  type SpatialTreatmentExecutionReceiptV2,
  type SpatialTreatmentOperationV2,
} from '@/lib/automation/spatial/spatialTreatment';
import {
  createSpatialTreatmentReceiptExportV2,
  type SpatialTreatmentReceiptExportV2,
} from '@/lib/automation/spatial/spatialTreatmentReceiptExport';
import {
  createSpatialTreatmentApprovalV3,
  createSpatialTreatmentExecutionReceiptV3,
  verifySpatialTreatmentExecutionReceiptV3,
  fingerprintSpatialTreatmentV3,
  type SpatialTreatmentApprovalV3,
  type SpatialTreatmentExecutionReceiptV3,
  type SpatialTreatmentOperationV3,
} from '@/lib/automation/spatial/spatialTreatmentV3';
import {
  createSpatialTreatmentApprovalV4,
  createSpatialTreatmentExecutionReceiptV4,
  type SpatialTreatmentApprovalV4,
  type SpatialTreatmentExecutionReceiptV4,
  type SpatialTreatmentV4,
} from '@/lib/automation/spatial/spatialTreatmentV4';
import { createSpatialTreatmentReceiptExportV4 } from '@/lib/automation/spatial/spatialTreatmentReceiptExportV4';
import {
  digestMaskAuthorityV1,
  digestMaskAuthorityV2,
  mintApprovedMaskCapabilityV1,
  mintApprovedMaskCapabilityV2,
  mintApprovedMaskReviewTokenV1,
  mintApprovedMaskReviewTokenV2,
  parseApprovedMaskAuthorityV1,
} from '@/lib/automation/spatial/approvedMaskAuthority';
import { sha256SpatialMask } from '@/lib/automation/spatial/spatialMaskStore';
import {
  createSpatialTreatmentReceiptExportV3,
  type SpatialTreatmentReceiptExportV3,
} from '@/lib/automation/spatial/spatialTreatmentReceiptExportV3';
import {
  verifyRegionalBlurFullResolutionPngIntegrity,
  type RegionalBlurFullResolutionIntegrityEvidence,
} from '@/lib/automation/spatial/regionalBlurFullResolutionIntegrity';
import {
  SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS,
  regionalGaussianBlurSourceFitsBound,
} from '@/lib/automation/spatial/regionalBlurSourceBound';
import type { LocalSpatialTreatment } from '@/lib/automation/spatial/localSpatialGoalPreflight';
import type { LibraryProject } from '@/lib/library/types';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useEditorStore } from '@/state/editorStore';
import { isModulePreloadError } from '@/lib/platform/errorLog';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { LocalRegionSuggestionPanel } from './LocalRegionSuggestionPanel';
import { validRegionSuggestionQuery } from './regionSuggestionUiModel';
import {
  automationExecutionGate,
  type AutomationExecutionCapability,
} from '@/lib/automation/recipe/executionGate';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Failure Policy and Notices      — Fixed refusal copy and source-bound helpers keep local-review failures consistent.
//   2. Treatment and Load Boundaries   — Regional Blur selection and lazy segmentation recovery share the reviewed entry path.
//   3. Execution and Handoff Contracts — Capability modes, workspace state, and goal handoff define the closed authority seam.
//   4. Result and Geometry Contracts   — Reviewed result variants and coverage math preserve one receipt-ready region model.
//   5. Local Region Workspace Closure  — Target loading, mask authoring, preview, approval, receipts, and JSX share one lifecycle.
// Search for "── N." to jump. Readers that parse this file as text: shared/qr1ExhaustiveDeps.behavior.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Failure Policy and Notices ──────────────────────────────────────────────

const FIXED_ERROR =
  'Local region treatment could not be completed. Review the source and regions, then try again.';
const RESOLUTION_ERROR =
  'This device cannot prepare this Source at its full resolution. Use a device with sufficient graphics capability.';
const SOURCE_PREVIEW_PENDING_ERROR =
  'The Source preview is still loading. Wait for it to finish before preparing a local result.';
const REGIONAL_BLUR_CAPACITY_ERROR =
  'This device cannot prepare the reviewed Regional Blur at this full resolution.';
const REGIONAL_BLUR_SOURCE_LIMIT_ERROR =
  `Regional Blur is limited to Sources of ${SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS.toLocaleString('en-US')} pixels. Content-Aware Fill and Opaque Cover use a larger shared mask limit; try one of those, or use a smaller copy of this photo.`;
const LAST_APPROVED_DRAFT_ERROR =
  'Last approved regions could not be reused for this Source. Start fresh and mark regions locally.';

/**
 * Pure, render-safe restatement of the fixed Regional Blur source bound. Null
 * while the Source preview has not reported its natural size, and null when the
 * Source fits — so a pending preview never shows a refusal it cannot justify.
 */
export function regionalBlurSourceLimitNotice(
  sourceWidth: number,
  sourceHeight: number,
): string | null {
  if (
    !Number.isSafeInteger(sourceWidth) ||
    !Number.isSafeInteger(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  )
    return null;
  return regionalGaussianBlurSourceFitsBound(sourceWidth, sourceHeight)
    ? null
    : REGIONAL_BLUR_SOURCE_LIMIT_ERROR;
}

export interface LocalRegionCleanupPreviewFailure {
  readonly clearAcceptedSegmentationMask: boolean;
  readonly message: string;
  readonly restoreAcceptedSegmentationMask: boolean;
}

/** Pure error routing keeps the fixed source fence ahead of Background-mask recovery. */
export function localRegionCleanupPreviewFailure(
  error: unknown,
  hasAcceptedBackgroundMask: boolean,
): LocalRegionCleanupPreviewFailure {
  if (
    error instanceof Error &&
    error.message === REGIONAL_BLUR_SOURCE_LIMIT_ERROR
  ) {
    return {
      clearAcceptedSegmentationMask: false,
      message: error.message,
      restoreAcceptedSegmentationMask: hasAcceptedBackgroundMask,
    };
  }
  if (hasAcceptedBackgroundMask) {
    return {
      clearAcceptedSegmentationMask: true,
      message:
        'The accepted Background mask could not complete its reviewed preview. Generate and accept a fresh local mask before retrying.',
      restoreAcceptedSegmentationMask: false,
    };
  }
  return {
    clearAcceptedSegmentationMask: false,
    message:
      error instanceof Error &&
      (error.message === RESOLUTION_ERROR ||
        error.message === SOURCE_PREVIEW_PENDING_ERROR ||
        error.message === REGIONAL_BLUR_CAPACITY_ERROR)
        ? error.message
        : FIXED_ERROR,
    restoreAcceptedSegmentationMask: false,
  };
}

// ── 2. Treatment and Load Boundaries ──────────────────────────────────────────

export interface RegionalBlurTreatmentOptionProps {
  readonly advisoryTreatment?: LocalSpatialTreatment | null;
  readonly busy: boolean;
  readonly checked: boolean;
  readonly onChange: () => void;
  readonly sourceHeight: number;
  readonly sourceWidth: number;
}

/** The bounded option stays mounted as one grid cell so its notice remains visually associated. */
export function RegionalBlurTreatmentOption({
  advisoryTreatment,
  busy,
  checked,
  onChange,
  sourceHeight,
  sourceWidth,
}: RegionalBlurTreatmentOptionProps): ReactNode {
  const sourceLimitMessage = regionalBlurSourceLimitNotice(
    sourceWidth,
    sourceHeight,
  );
  return (
    <div>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded border border-border bg-panel px-3 hover:bg-hover has-[:checked]:border-accent has-[:checked]:bg-accent-surface has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45">
        <input
          aria-describedby={sourceLimitMessage
            ? 'regional-blur-warning regional-blur-source-limit'
            : 'regional-blur-warning'}
          checked={checked}
          className="focus-ring"
          disabled={busy}
          name="local-region-treatment"
          onChange={onChange}
          type="radio"
          value="regional-gaussian-blur"
        />
        <span>Regional Blur — cosmetic only, not redaction</span>
        {String(advisoryTreatment) === 'regional-gaussian-blur' ? (
          <span className="rounded border border-accent px-2 py-0.5 text-[10px] text-primary">
            Suggested From Your Local Goal
          </span>
        ) : null}
      </label>
      {sourceLimitMessage ? (
        <p
          className="mt-2 rounded border border-danger bg-danger-surface p-2 text-[11px] leading-4 text-primary"
          id="regional-blur-source-limit"
        >
          {sourceLimitMessage}
        </p>
      ) : null}
    </div>
  );
}

export class LocalSegmentationPanelLoadBoundary extends Component<{
  readonly children: ReactNode;
  readonly retryKey: number;
  readonly onRetry: () => void;
}, { readonly error: Error | null }> {
  state: { readonly error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { readonly error: Error } {
    return { error };
  }

  componentDidUpdate(previous: Readonly<{ retryKey: number }>): void {
    if (previous.retryKey !== this.props.retryKey && this.state.error) this.setState({ error: null });
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    if (!isModulePreloadError(this.state.error)) throw this.state.error;
    return (
      <section aria-live="polite" className="mt-3 rounded border border-warn-border bg-warn-surface p-3" role="status">
        <p className="text-[11px] leading-4 text-secondary">Local segmentation needs to load once while you’re online. No segmentation candidate was generated; no pixels were changed or left this device. Your manual rectangle regions remain available.</p>
        <button className="focus-ring mt-2 min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={this.props.onRetry} type="button">Try Local Segmentation Again</button>
      </section>
    );
  }
}

// ── 3. Execution and Handoff Contracts ────────────────────────────────────────

export type LocalRegionExecutionGateMode = 'blocked' | 'exclusive' | 'local-only';

/**
 * Manual local review remains usable when cross-tab automation never existed,
 * but a rejected advertised lock is sticky and must never become an unlocked
 * retry path.
 */
export function localRegionExecutionGateMode(
  capability: AutomationExecutionCapability,
): LocalRegionExecutionGateMode {
  if (capability.available) return 'exclusive';
  return capability.reason === 'web-locks-rejected' ? 'blocked' : 'local-only';
}

export interface LocalRegionCleanupWorkspaceProps {
  project: LibraryProject;
  selectedDocumentRefIds: readonly string[];
  /** Parent-provided local goal advice. It is display-only and never authorizes treatment. */
  advisoryTreatment?: LocalSpatialTreatment | null;
  /** Exact reviewed local goal retained in this browser view; it never authorizes treatment or a provider request. */
  reviewedLocalGoal?: string | null;
  /** A reviewed, in-memory query that may seed the optional suggestion panel. */
  initialRegionSuggestionQuery?: string | null;
  /** Display-only Agent Run rectangle; only an explicit click can add a local draft. */
  initialSuggestedRegion?: Readonly<{ rect: Readonly<{ x: number; y: number; width: number; height: number }>; selectionMutation: false }> | null;
  /**
   * OAS M2 (ADR 0088): the rung is a pause, not a takeover. Settlement is the
   * lane reaching its completion screen and the person leaving it deliberately;
   * cancellation is the discard path. The host — Agent Run's region pause or AI
   * Treatment's entry — decides what a settled or cancelled pause means to it.
   * Neither callback carries mask, treatment, approval or execution authority:
   * those stay inside this workspace, exactly as they did under `onClose`.
   */
  onPauseSettled: (settlement: LocalRegionPauseSettlement) => void;
  onPauseCancelled: () => void;
  /** The settlement button's label; hosts name their own return destination. */
  settleLabel?: string;
  onStateChange?: (state: LocalRegionCleanupWorkspaceState) => void;
}

/** What a settled region pause reports back: counts only, never pixels or authority. */
export interface LocalRegionPauseSettlement {
  readonly completedCount: number;
  readonly skippedCount: number;
}

/** Whether this dev-only local lane currently exposes a separately consented remote preview option. */
export interface LocalRegionCleanupWorkspaceState {
  active: boolean;
  busy: boolean;
  dirty: boolean;
  remotePreviewSuggestionAvailable: boolean;
  remoteSuggestionBusy: boolean;
}

export interface ReviewedLocalGoalSuggestionHandoff {
  readonly goal: string;
  readonly canSeedOptionalSuggestion: boolean;
}

/**
 * The local treatment lane can preserve the fuller reviewed goal, while the
 * separately consented provider query remains intentionally capped at 512.
 */
export function reviewedLocalGoalSuggestionHandoff(
  reviewedGoal: string | null | undefined,
): ReviewedLocalGoalSuggestionHandoff | null {
  if (!reviewedGoal) return null;
  return Object.freeze({
    goal: reviewedGoal,
    canSeedOptionalSuggestion: validRegionSuggestionQuery(reviewedGoal),
  });
}

// ── 4. Result and Geometry Contracts ──────────────────────────────────────────

type ReviewedResultBase = {
  blob: Blob;
  digest: string;
  maskHash: string;
  /** The Library/source identity that was current when this exact PNG was rendered. */
  binding: {
    projectId: string;
    projectUpdatedAt: number;
    documentRefId: string;
    source: LocalSpatialReviewMaterialization['source'];
  };
  revisionBefore: number;
  revisionAfter: number;
  executedAt: string;
  runtimeDocumentId: string;
  runtimeLayerId: string;
};
type ContentAwareReviewedResult = ReviewedResultBase & {
  kind: 'content-aware-fill';
  operation: SpatialCleanupOperationV1;
  approval: SpatialCleanupApprovalV1 | null;
  receipt: SpatialCleanupExecutionReceiptV1 | null;
  receiptExport: SpatialCleanupReceiptExportV1 | null;
};
type OpaqueCoverReviewedResult = ReviewedResultBase & {
  kind: 'opaque-cover';
  operation: SpatialTreatmentOperationV2;
  approval: SpatialTreatmentApprovalV2 | null;
  receipt: SpatialTreatmentExecutionReceiptV2 | null;
  receiptExport: SpatialTreatmentReceiptExportV2 | null;
};
type RegionalBlurV3ReviewedResult = ReviewedResultBase & {
  kind: 'regional-gaussian-blur';
  operation: SpatialTreatmentOperationV3;
  approval: SpatialTreatmentApprovalV3 | null;
  receipt: SpatialTreatmentExecutionReceiptV3 | null;
  receiptExport: SpatialTreatmentReceiptExportV3 | null;
  evidence: {
    renderPrecision: 'float16' | 'uint8';
    outputEncoding: 'png-srgb8';
    unselectedSrgb8Verified: true;
    verificationBasis: 'pre-post-full-resolution-composite-png-decoded-rgba8-v1';
  };
};
type RegionalBlurV4ReviewedResult = ReviewedResultBase & {
  kind: 'regional-gaussian-blur'; operation: SpatialTreatmentV4; approval: SpatialTreatmentApprovalV4 | null;
  receipt: SpatialTreatmentExecutionReceiptV4 | null; receiptExport: Awaited<ReturnType<typeof createSpatialTreatmentReceiptExportV4>> | null;
  segmentation: AcceptedLocalSegmentationMask;
  evidence: Omit<RegionalBlurV3ReviewedResult['evidence'], 'verificationBasis'> & {
    verificationBasis: 'pre-post-full-resolution-composite-png-decoded-rgba8-background-complement-v2';
  };
};
type RegionalBlurReviewedResult = RegionalBlurV3ReviewedResult | RegionalBlurV4ReviewedResult;
type ReviewedResult =
  | ContentAwareReviewedResult
  | OpaqueCoverReviewedResult
  | RegionalBlurReviewedResult;
export interface LocalCleanupContainedImageFrame {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The drawable frame inside an object-contain box; letterboxing is never authorable. */
export function localCleanupContainedImageFrame(
  boxWidth: number,
  boxHeight: number,
  imageWidth: number,
  imageHeight: number,
): LocalCleanupContainedImageFrame | null {
  const dimensions: readonly number[] = [
    boxWidth,
    boxHeight,
    imageWidth,
    imageHeight,
  ];
  if (!dimensions.every((value) => Number.isFinite(value) && value > 0))
    return null;
  const scale = Math.min(boxWidth / imageWidth, boxHeight / imageHeight);
  const width = imageWidth * scale,
    height = imageHeight * scale;
  return {
    left: (boxWidth - width) / 2,
    top: (boxHeight - height) / 2,
    width,
    height,
  };
}

export const LOCAL_REGION_CLEANUP_MAX_COVERAGE_PERCENT = 50;

/** Exact union coverage in basis points; overlapping regions do not inflate the safety cap. */
export function localRegionCleanupCoveragePercent(
  regions: readonly LocalRegionCleanupRect[],
): number {
  if (!regions.length) return 0;
  const edges = [
    ...new Set(regions.flatMap((region) => [region.leftBp, region.rightBp])),
  ].sort((a, b) => a - b);
  let area = 0;
  for (let index = 0; index < edges.length - 1; index += 1) {
    const left = edges[index]!,
      right = edges[index + 1]!;
    if (right <= left) continue;
    const spans = regions
      .filter((region) => region.leftBp < right && region.rightBp > left)
      .map((region) => [region.topBp, region.bottomBp] as const)
      .sort((a, b) => a[0] - b[0]);
    let covered = 0,
      end = -1;
    for (const [top, bottom] of spans) {
      if (bottom > end) {
        covered += bottom - Math.max(top, end);
        end = bottom;
      }
    }
    area += (right - left) * covered;
  }
  return (
    (area /
      LOCAL_REGION_CLEANUP_BASIS_POINTS /
      LOCAL_REGION_CLEANUP_BASIS_POINTS) *
    100
  );
}

function displayName(project: LibraryProject, id: string): string {
  return (
    project.documents.find((document) => document.id === id)?.title ??
    'Selected target'
  );
}

function localTreatmentLabel(treatment: LocalRegionTreatment): string {
  return treatment === 'opaque-cover'
    ? 'Opaque Cover'
    : treatment === 'regional-gaussian-blur'
      ? 'Regional Blur'
      : 'Content-Aware Fill';
}

/** A human-only, per-target alternative when grid coordinates cannot be authoritative. */
// ── 5. Local Region Workspace Closure ─────────────────────────────────────────

export function LocalRegionCleanupWorkspace({
  project,
  selectedDocumentRefIds,
  advisoryTreatment = null,
  reviewedLocalGoal = null,
  initialRegionSuggestionQuery = null,
  initialSuggestedRegion = null,
  onPauseCancelled,
  onPauseSettled,
  onStateChange,
  settleLabel = 'Return to AI Treatment',
}: LocalRegionCleanupWorkspaceProps) {
  const actions = useCanvasActions();
  const reviewedGoalHandoff = reviewedLocalGoalSuggestionHandoff(reviewedLocalGoal);
  const [cursor, setCursor] = useState(0);
  /** Freeze the explicit rollout at lane entry; library reorder cannot retarget human work. */
  const [laneTargetIds] = useState(() => [...new Set(selectedDocumentRefIds)]);
  const [materialization, setMaterialization] =
    useState<LocalSpatialReviewMaterialization | null>(null);
  const [regions, setRegions] = useState<readonly LocalRegionCleanupRect[]>([]);
  const [suggestedRegionAdded, setSuggestedRegionAdded] = useState(false);
  const [treatment, setTreatment] = useState<LocalRegionTreatment | null>(null);
  const [result, setResult] = useState<ReviewedResult | null>(null);
  const [approved, setApproved] = useState(false);
  const [downloadRequested, setDownloadRequested] = useState(false);
  const [receiptDownloadRequested, setReceiptDownloadRequested] =
    useState(false);
  const [operationBusy, setBusy] = useState(false);
  const [suggestionBusy, setSuggestionBusy] = useState(false);
  const [remoteSuggestionBusy, setRemoteSuggestionBusy] = useState(false);
  const [suggestionDraftDirty, setSuggestionDraftDirty] = useState(false);
  // Query state intentionally outlives a per-target panel unmount. It stays
  // memory-only and is cleared with this lane when it closes.
  const [regionSuggestionQuery, setRegionSuggestionQuery] = useState(() =>
    initialRegionSuggestionQuery &&
    validRegionSuggestionQuery(initialRegionSuggestionQuery)
      ? initialRegionSuggestionQuery
      : '',
  );
  const [regionSuggestionQueryCarried, setRegionSuggestionQueryCarried] =
    useState(
      () =>
        initialRegionSuggestionQuery !== null &&
        validRegionSuggestionQuery(initialRegionSuggestionQuery),
    );
  const [regionSuggestionsAvailable, setRegionSuggestionsAvailable] =
    useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [maskFrame, setMaskFrame] =
    useState<LocalCleanupContainedImageFrame | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [skipConfirmOpen, setSkipConfirmOpen] = useState(false);
  const [skippedIds, setSkippedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [completedIds, setCompletedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [targetStatus, setTargetStatus] = useState<string | null>(null);
  const [lastApprovedRegionsDraft, setLastApprovedRegionsDraft] =
    useState<LastApprovedLocalRegionDraft | null>(null);
  const [segmentationMask, setSegmentationMask] =
    useState<AcceptedLocalSegmentationMask | null>(null);
  const [segmentationBinding, setSegmentationBinding] =
    useState<LocalSegmentationSourceBinding | null>(null);
  const [segmentationPanelAttempt, setSegmentationPanelAttempt] = useState(0);
  const LocalSegmentationMaskPanel = useMemo(() => {
    // The attempt is a behavior-bearing invalidation token: a rejected lazy
    // import caches its rejection, so Try Again must mint a fresh lazy payload.
    void segmentationPanelAttempt;
    return retryableLazy(async () => ({
      default: (await import('./LocalSegmentationMaskPanel')).LocalSegmentationMaskPanel,
    }));
  }, [segmentationPanelAttempt]);
  const stagedMaskRef = useRef<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const storeRef = useRef(new SpatialMaskStore());
  const titleRef = useRef<HTMLHeadingElement>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const approvalStatusRef = useRef<HTMLParagraphElement>(null);
  const regionsHeadingRef = useRef<HTMLHeadingElement>(null);
  const targetStatusRef = useRef<HTMLParagraphElement>(null);
  const completionStatusRef = useRef<HTMLParagraphElement>(null);
  const maskBoxRef = useRef<HTMLDivElement>(null);
  const maskImageRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<{ left: number; top: number } | null>(null);
  const generationRef = useRef(0);
  const segmentationGenerationRef = useRef(0);
  const operationRef = useRef(0);
  const targetId = laneTargetIds[cursor] ?? null;
  const target = targetId
    ? (project.documents.find((document) => document.id === targetId) ?? null)
    : null;
  // Do not wait for the reset effect below before withdrawing an approved
  // export. A parent can rerender this lane with a newer project or target
  // before that effect runs, and the reviewed PNG/receipt must never be
  // credited to that new target.
  const resultIsCurrent = Boolean(
    result &&
      materialization &&
      target &&
      result.binding.projectId === project.id &&
      result.binding.projectUpdatedAt === project.updatedAt &&
      result.binding.documentRefId === target.id &&
      result.binding.source === materialization.source,
  );
  const coverage = useMemo(
    () => localRegionCleanupCoveragePercent(regions),
    [regions],
  );
  const currentSourceWidth = maskImageRef.current?.naturalWidth ?? 0;
  const currentSourceHeight = maskImageRef.current?.naturalHeight ?? 0;
  const lastApprovedDraftOffer =
    materialization &&
    !regions.length &&
    currentSourceWidth > 0 &&
    currentSourceHeight > 0
      ? lastApprovedRegionsDraft
      : null;
  const busy = operationBusy || suggestionBusy;
  // Draft text has not yet produced a validated rectangle. Treat even valid-looking
  // text as uncommitted until blur/Enter commits it, so Preview cannot run the
  // previous canonical geometry while a coordinate edit is visible.
  const hasUncommittedCoordinateDraft = Object.keys(drafts).length > 0;
  const previewBlocker = localRegionTreatmentPreviewBlocker({
    busy,
    coveragePercent: coverage,
    hasUncommittedCoordinateDraft,
    hasActions: Boolean(actions),
    regionCount: segmentationMask ? 1 : regions.length,
    treatment,
  });
  const addSuggestedRegionFromAgentReview = () => {
    if (busy || suggestedRegionAdded || !initialSuggestedRegion || !materialization) return;
    const sourceWidth = maskImageRef.current?.naturalWidth ?? 0;
    const sourceHeight = maskImageRef.current?.naturalHeight ?? 0;
    const { x, y, width, height } = initialSuggestedRegion.rect;
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
      || x < 0 || y < 0 || width < 1 || height < 1 || x + width > sourceWidth || y + height > sourceHeight) {
      setMessage('The suggested region does not fit this exact local Source. Mark a region locally instead.');
      return;
    }
    try {
      updateRegions(addLocalRegionCleanupRegion(regions, {
        leftBp: Math.ceil((x / sourceWidth) * LOCAL_REGION_CLEANUP_BASIS_POINTS),
        topBp: Math.ceil((y / sourceHeight) * LOCAL_REGION_CLEANUP_BASIS_POINTS),
        rightBp: Math.floor(((x + width) / sourceWidth) * LOCAL_REGION_CLEANUP_BASIS_POINTS),
        bottomBp: Math.floor(((y + height) / sourceHeight) * LOCAL_REGION_CLEANUP_BASIS_POINTS),
      }));
      setSuggestedRegionAdded(true);
    } catch {
      setMessage(FIXED_ERROR);
    }
  };
  const dirty =
    treatment !== null ||
    regions.length > 0 ||
    result !== null ||
    suggestionDraftDirty;

  useEffect(() => {
    onStateChange?.({
      active: true,
      busy,
      dirty,
      remotePreviewSuggestionAvailable: regionSuggestionsAvailable,
      remoteSuggestionBusy,
    });
    return () =>
      onStateChange?.({
        active: false,
        busy: false,
        dirty: false,
        remotePreviewSuggestionAvailable: false,
        remoteSuggestionBusy: false,
      });
  }, [
    busy,
    dirty,
    onStateChange,
    regionSuggestionsAvailable,
    remoteSuggestionBusy,
  ]);
  const messageIsStatus = Boolean(
    message?.includes(' selected.') ||
    message?.startsWith('Authored regions cleared.') ||
    message?.startsWith(
      'Last approved regions copied as target-local drafts.',
    ) ||
    message?.startsWith('Last approved region draft dismissed.'),
  );
  useEffect(() => {
    if (message && !messageIsStatus) messageRef.current?.focus();
  }, [message, messageIsStatus]);
  const refreshMaskFrame = useCallback(() => {
    const box = maskBoxRef.current;
    const image = maskImageRef.current;
    if (!box || !image?.naturalWidth || !image.naturalHeight) return;
    setMaskFrame(
      localCleanupContainedImageFrame(
        box.clientWidth,
        box.clientHeight,
        image.naturalWidth,
        image.naturalHeight,
      ),
    );
  }, []);
  const captureSegmentationBinding = useCallback(() => {
    const image = maskImageRef.current;
    if (!materialization || !target || !image?.naturalWidth || !image.naturalHeight)
      return;
    const revision = project.updatedAt;
    if (!Number.isSafeInteger(revision) || revision < 0) return;
    setSegmentationBinding({
      source: materialization,
      document: target,
      documentId: target.id,
      revision,
      generation: segmentationGenerationRef.current,
      sourceDigest: localSpatialReviewSourceDigest(materialization),
      width: image.naturalWidth,
      height: image.naturalHeight,
    });
  }, [materialization, project.updatedAt, target]);
  useEffect(() => {
    const box = maskBoxRef.current;
    if (!box || !globalThis.ResizeObserver) return;
    const observer = new ResizeObserver(refreshMaskFrame);
    observer.observe(box);
    refreshMaskFrame();
    return () => observer.disconnect();
  }, [materialization, refreshMaskFrame]);

  const discardReviewed = useCallback(() => {
    // A Background V2 preview lane is one-use. Once its reviewed artifact is
    // revised/discarded, never leave the accepted handle around for a doomed
    // second preview; require a fresh local generation and human acceptance.
    setSegmentationMask(null);
    setResult(null);
    setApproved(false);
    setDownloadRequested(false);
    setReceiptDownloadRequested(false);
    if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    resultUrlRef.current = null;
    setResultUrl(null);
    const hash = stagedMaskRef.current;
    stagedMaskRef.current = null;
    if (hash)
      void storeRef.current
        .delete(hash, { referencedSha256s: [] })
        .catch(() => undefined);
  }, []);

  useEffect(() => {
    // Capture the mount-owned store once so cleanup cannot observe a later ref
    // value after React begins tearing this workspace down.
    const store = storeRef.current;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      operationRef.current += 1;
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
      const hash = stagedMaskRef.current;
      if (hash)
        void store
          .delete(hash, { referencedSha256s: [] })
          .catch(() => undefined);
    };
  }, []);
  useEffect(() => {
    generationRef.current += 1;
    operationRef.current += 1;
    setBusy(false);
    setSuggestionBusy(false);
    setRemoteSuggestionBusy(false);
    setSuggestionDraftDirty(false);
    discardReviewed();
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPreviewUrl(null);
    setMaterialization(null);
    setSegmentationMask(null);
    setSegmentationBinding(null);
    segmentationGenerationRef.current += 1;
    setTreatment(null);
    setRegions([]);
    setDrafts({});
    setFieldErrors({});
    setMaskFrame(null);
    setMessage(null);
  }, [targetId, project.id, project.updatedAt, discardReviewed]);
  useEffect(() => {
    setLastApprovedRegionsDraft(null);
  }, [project.id, project.updatedAt]);
  useEffect(() => {
    if (targetStatus && target) targetStatusRef.current?.focus();
  }, [target, targetStatus]);
  useEffect(() => {
    if (!target && cursor >= laneTargetIds.length)
      window.requestAnimationFrame(() => completionStatusRef.current?.focus());
  }, [cursor, laneTargetIds.length, target]);
  useEffect(() => {
    if (targetId && !target && !busy) {
      setLastApprovedRegionsDraft(null);
      setSkippedIds((current) => new Set(current).add(targetId));
      setCursor((value) => value + 1);
    }
  }, [busy, target, targetId]);
  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const invalidate = useCallback(() => {
    generationRef.current += 1;
    discardReviewed();
    setMessage(null);
  }, [discardReviewed]);
  const treatmentSelectionMessage: Readonly<
    Record<LocalRegionTreatment, string>
  > = {
    'content-aware-fill':
      'Content-Aware Fill selected. Preview and approve a fresh local result before downloading.',
    'opaque-cover':
      'Opaque Cover selected. Preview and approve a fresh local result before downloading.',
    'regional-gaussian-blur':
      'Regional Blur selected. Preview and approve a fresh local result before downloading.',
  };

  const changeTreatment = (next: LocalRegionTreatment) => {
    if (busy || next === treatment) return;
    invalidate();
    setSegmentationMask(null);
    setTreatment(next);
    setMessage(treatmentSelectionMessage[next]);
  };
  const updateRegions = (next: readonly LocalRegionCleanupRect[]) => {
    invalidate();
    setSegmentationMask(null);
    setLastApprovedRegionsDraft(null);
    setRegions(next);
    setDrafts({});
    setFieldErrors({});
  };
  const clearAuthoredRegions = () => {
    if (busy || !regions.length) return;
    updateRegions([]);
    setMessage(
      'Authored regions cleared. Mark smaller local regions before previewing.',
    );
    window.requestAnimationFrame(() => regionsHeadingRef.current?.focus());
  };
  const addSuggestedRegion = (region: LocalRegionCleanupRect) => {
    try {
      const next = addLocalRegionCleanupRegion(regions, region);
      if (localRegionCleanupCoveragePercent(next) >
        LOCAL_REGION_CLEANUP_MAX_COVERAGE_PERCENT
      )
        throw new Error('coverage');
      updateRegions(next);
      return true;
    } catch {
      setMessage(
        `Suggested regions cannot exceed ${LOCAL_REGION_CLEANUP_MAX_COVERAGE_PERCENT}% of the Source. Edit or remove a local region first.`,
      );
      return false;
    }
  };

  const loadTarget = async () => {
    if (!target || busy) return;
    invalidate();
    const generation = generationRef.current;
    const operation = ++operationRef.current;
    setBusy(true);
    setMessage(null);
    try {
      const next = await materializeLocalSpatialReviewSource(target);
      if (
        generation !== generationRef.current ||
        operation !== operationRef.current ||
        target.id !== targetId
      )
        return;
      setMaterialization(next);
      segmentationGenerationRef.current += 1;
      setSegmentationBinding(null);
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = URL.createObjectURL(next.file);
      setPreviewUrl(previewUrlRef.current);
      setRegions([]);
      setDrafts({});
      titleRef.current?.focus();
    } catch (error) {
      if (
        generation === generationRef.current &&
        operation === operationRef.current &&
        mountedRef.current
      ) {
        setMessage(
          localRegionCleanupLoadFailureMessage(
            localSpatialReviewLoadFailureCode(error),
          ),
        );
      }
    } finally {
      if (operation === operationRef.current && mountedRef.current)
        setBusy(false);
    }
  };

  const authorPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!materialization || busy) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!maskFrame) return;
    const point = (clientX: number, clientY: number) => ({
      left: Math.max(
        0,
        Math.min(
          LOCAL_REGION_CLEANUP_BASIS_POINTS,
          Math.round(
            ((clientX - bounds.left - maskFrame.left) / maskFrame.width) *
              LOCAL_REGION_CLEANUP_BASIS_POINTS,
          ),
        ),
      ),
      top: Math.max(
        0,
        Math.min(
          LOCAL_REGION_CLEANUP_BASIS_POINTS,
          Math.round(
            ((clientY - bounds.top - maskFrame.top) / maskFrame.height) *
              LOCAL_REGION_CLEANUP_BASIS_POINTS,
          ),
        ),
      ),
    });
    if (
      event.clientX < bounds.left + maskFrame.left ||
      event.clientX > bounds.left + maskFrame.left + maskFrame.width ||
      event.clientY < bounds.top + maskFrame.top ||
      event.clientY > bounds.top + maskFrame.top + maskFrame.height
    )
      return;
    const start = point(event.clientX, event.clientY);
    dragRef.current = start;
    event.currentTarget.setPointerCapture(event.pointerId);
    const finish = (finishEvent: PointerEvent) => {
      const origin = dragRef.current;
      dragRef.current = null;
      if (!origin) return;
      const end = point(finishEvent.clientX, finishEvent.clientY);
      if (
        origin.left === end.left ||
        origin.top === end.top ||
        regions.length >= LOCAL_REGION_CLEANUP_MAX_REGIONS
      )
        return;
      try {
        updateRegions(
          addLocalRegionCleanupRegion(regions, {
            leftBp: Math.min(origin.left, end.left),
            topBp: Math.min(origin.top, end.top),
            rightBp: Math.max(origin.left, end.left),
            bottomBp: Math.max(origin.top, end.top),
          }),
        );
      } catch {
        setMessage(FIXED_ERROR);
      }
    };
    event.currentTarget.addEventListener('pointerup', finish, { once: true });
  };

  const previewResult = async () => {
    if (
      previewBlocker ||
      !actions ||
      !target ||
      !materialization ||
      (!regions.length && !segmentationMask) ||
      !treatment ||
      busy
    )
      return;
    const selectedTreatment = treatment;
    const selectedSegmentationMask = segmentationMask;
    const sourceLimitMessage = selectedTreatment === 'regional-gaussian-blur'
      ? regionalBlurSourceLimitNotice(
          maskImageRef.current?.naturalWidth ?? 0,
          maskImageRef.current?.naturalHeight ?? 0,
        )
      : null;
    if (sourceLimitMessage) {
      setMessage(sourceLimitMessage);
      return;
    }
    invalidate();
    const generation = generationRef.current;
    const operationToken = ++operationRef.current;
    let stagedHash: string | null = null;
    const assertCurrent = () => {
      if (
        !mountedRef.current ||
        generation !== generationRef.current ||
        operationToken !== operationRef.current
      )
        throw new Error('stale local treatment operation');
    };
    setBusy(true);
    setMessage(null);
    try {
      await assertLocalSpatialReviewSourceCurrent(materialization);
      assertCurrent();
      const runTransientReview = () =>
        actions.withTransientImageDocument(
          materialization.file,
          async (lease) => {
          assertCurrent();
          lease.assertActive();
          const document = useEditorStore.getState().document;
          if (
            !document ||
            document.id !== lease.documentId ||
            !document.activeLayerId
          )
            throw new Error('missing document');
          const sourceWidth = maskImageRef.current?.naturalWidth ?? 0,
            sourceHeight = maskImageRef.current?.naturalHeight ?? 0;
          if (!sourceWidth || !sourceHeight)
            throw new Error(SOURCE_PREVIEW_PENDING_ERROR);
          if (
            selectedTreatment === 'regional-gaussian-blur' &&
            !regionalGaussianBlurSourceFitsBound(sourceWidth, sourceHeight)
          )
            throw new Error(REGIONAL_BLUR_SOURCE_LIMIT_ERROR);
          if (
            document.width !== sourceWidth ||
            document.height !== sourceHeight
          )
            throw new Error(RESOLUTION_ERROR);
          const prepared = selectedSegmentationMask
            ? await (async () => {
                const descriptor = selectedSegmentationMask.descriptor;
                if (
                  descriptor.documentId !== target.id ||
                  descriptor.revision !== project.updatedAt ||
                  descriptor.generation !== segmentationGenerationRef.current ||
                  descriptor.sourceDigest !== localSpatialReviewSourceDigest(materialization) ||
                  descriptor.width !== document.width ||
                  descriptor.height !== document.height
                )
                  throw new Error('stale local segmentation mask');
                if (
                  descriptor.invertStoredSubject &&
                  selectedTreatment !== 'regional-gaussian-blur'
                )
                  throw new Error('background inversion requires regional blur');
                // The only persisted/requested bytes are subject alpha8.
                // Background polarity is later derived exclusively by V2.
                const acceptedBytes = readAcceptedLocalSegmentationAlpha8(selectedSegmentationMask);
                if (!acceptedBytes) throw new Error('accepted local segmentation mask is no longer available');
                const alpha8 = acceptedBytes;
                const selectedPixelCount = alpha8.reduce(
                  (total, value) => total + (value > 127 ? 1 : 0),
                  0,
                );
                return {
                  raster: {
                    alpha8,
                    width: document.width,
                    height: document.height,
                    selectedPixelCount,
                  },
                  descriptor: await createSpatialCleanupMaskDescriptorV1(
                    alpha8,
                    document.width,
                    document.height,
                  ),
                };
              })()
            : await prepareLocalRegionCleanupMask(
                regions,
                document.width,
                document.height,
              );
          assertCurrent();
          const staged = await storeRef.current.stage({
            width: prepared.raster.width,
            height: prepared.raster.height,
            bytes: prepared.raster.alpha8,
          });
          stagedHash = staged.mask.sha256;
          const verified = await storeRef.current.get(staged.mask.sha256);
          assertCurrent();
          if (!verified || verified.sha256 !== staged.mask.sha256)
            throw new Error('mask verification');
          await assertLocalSpatialReviewSourceCurrent(materialization);
          assertCurrent();
          const request = {
            alpha8: prepared.raster.alpha8,
            width: prepared.raster.width,
            height: prepared.raster.height,
            expectedDocumentId: document.id,
            expectedDocumentRevision: document.revision,
            activeRasterLayerId: document.activeLayerId,
            lease,
          };
          if (
            selectedTreatment === 'regional-gaussian-blur' &&
            !actions.renderPrecision
          )
            throw new Error(REGIONAL_BLUR_CAPACITY_ERROR);
          let preTreatmentPixels: ImageData | null = null;
          if (selectedTreatment === 'regional-gaussian-blur') {
            const preTreatmentComposite = await actions.snapshotComposite({
              documentId: lease.documentId,
              expectedRevision: document.revision,
              includeDataUrl: false,
              maxEdge: Math.max(document.width, document.height),
            });
            assertCurrent();
            if (
              !preTreatmentComposite ||
              preTreatmentComposite.blob.type !== 'image/png' ||
              preTreatmentComposite.width !== document.width ||
              preTreatmentComposite.height !== document.height ||
              preTreatmentComposite.sourceWidth !== document.width ||
              preTreatmentComposite.sourceHeight !== document.height
            )
              throw new Error(REGIONAL_BLUR_CAPACITY_ERROR);
            try {
              preTreatmentPixels = await decodeBlobToImageData(
                preTreatmentComposite.blob,
              );
            } catch {
              throw new Error(REGIONAL_BLUR_CAPACITY_ERROR);
            }
            assertCurrent();
          }
          let backgroundPreviewAuthority: import('@/ui/canvas/pixelOps/spatialRegionalGaussianBlur').SpatialRegionalGaussianBlurApprovedAuthorityV2 | undefined;
          if (selectedTreatment === 'regional-gaussian-blur' && selectedSegmentationMask?.descriptor.invertStoredSubject) {
            if (!target) throw new Error('missing local review target');
            const [targetDigest, sourceDigest] = await Promise.all([fingerprintSpatialTreatmentV3({ projectId: project.id, documentRefId: target.id, targetLayer: 'materialized-source-raster-v1' }), fingerprintSpatialTreatmentV3(materialization.source)]);
            const unsigned = { version: 'approved-mask-authority-v2' as const, authorityDigest: '0'.repeat(64), storedSubjectMaskDigest: staged.mask.sha256, acceptedProvenanceDigest: selectedSegmentationMask.descriptor.alpha8Digest, targetDigest, sourceDigest, candidateSourceDigest: localSpatialReviewSourceDigest(materialization), previewDigest: localSpatialReviewSourceDigest(materialization), candidateDocumentId: selectedSegmentationMask.descriptor.documentId, candidateRevision: selectedSegmentationMask.descriptor.revision, candidateGeneration: selectedSegmentationMask.descriptor.generation, candidateWidth: selectedSegmentationMask.descriptor.width, candidateHeight: selectedSegmentationMask.descriptor.height, revision: document.revision, generation, operation: { family: 'regional-gaussian-blur' as const, stdDev: 8 as const, polarity: 'stored-subject-to-background-complement-v1' as const }, remainingUses: 1 as const };
            const descriptor = { ...unsigned, authorityDigest: await digestMaskAuthorityV2(unsigned) };
            const hashMask = (bytes: Uint8Array, width: number, height: number) => sha256SpatialMask(width, height, bytes);
            const token = await mintApprovedMaskReviewTokenV2({ acceptedSegmentation: selectedSegmentationMask, authorityPhase: 'preview', source: materialization, project: project as unknown as object, document: target as unknown as object, descriptor, alpha8: prepared.raster.alpha8, width: prepared.raster.width, height: prepared.raster.height, previewDigest: unsigned.previewDigest, hashMask });
            const capability = token ? await mintApprovedMaskCapabilityV2({ trustedHumanReviewToken: token, project: project as unknown as object, document: target as unknown as object, descriptor, alpha8: prepared.raster.alpha8, width: prepared.raster.width, height: prepared.raster.height, hashMask }) : null;
            if (!capability) throw new Error('could not mint accepted segmentation authority');
            backgroundPreviewAuthority = { capability, hashMask, context: { project: project as unknown as object, document: target as unknown as object, generation, revision: document.revision, targetDigest, sourceDigest, previewDigest: unsigned.previewDigest, acceptedProvenanceDigest: unsigned.acceptedProvenanceDigest } };
          }
          const outcome =
            selectedTreatment === 'content-aware-fill'
              ? await actions.contentAwareFillReviewedMask(request)
              : selectedTreatment === 'opaque-cover'
                ? await actions.opaqueCoverReviewedMask(request)
                : backgroundPreviewAuthority
                  ? await actions.regionalGaussianBlurApprovedMask({ ...request, approvedMaskAuthority: backgroundPreviewAuthority })
                  : await actions.regionalGaussianBlurReviewedMask(request);
          assertCurrent();
          if (
            outcome.status !== 'applied' ||
            outcome.documentRevisionBefore !== document.revision ||
            outcome.documentRevisionAfter !== document.revision + 1
          ) {
            throw new Error(
              selectedTreatment === 'regional-gaussian-blur'
                ? REGIONAL_BLUR_CAPACITY_ERROR
                : 'treatment was not applied',
            );
          }
          lease.assertActive();
          const snapshot = await actions.snapshotComposite({
            documentId: lease.documentId,
            expectedRevision: outcome.documentRevisionAfter,
            includeDataUrl: false,
            maxEdge: Math.max(document.width, document.height),
          });
          assertCurrent();
          if (!snapshot || snapshot.blob.type !== 'image/png')
            throw new Error('snapshot');
          let regionalBlurIntegrityEvidence: RegionalBlurFullResolutionIntegrityEvidence | null = null;
          if (selectedTreatment === 'regional-gaussian-blur') {
            if (!preTreatmentPixels) throw new Error(REGIONAL_BLUR_CAPACITY_ERROR);
            if (
              snapshot.width !== document.width ||
              snapshot.height !== document.height ||
              snapshot.sourceWidth !== document.width ||
              snapshot.sourceHeight !== document.height
            )
              throw new Error(REGIONAL_BLUR_CAPACITY_ERROR);
            let afterPixels: ImageData;
            try {
              afterPixels = await decodeBlobToImageData(snapshot.blob);
            } catch {
              throw new Error(REGIONAL_BLUR_CAPACITY_ERROR);
            }
            assertCurrent();
            const verifiedIntegrity = verifyRegionalBlurFullResolutionPngIntegrity(
              preTreatmentPixels,
              afterPixels,
              prepared.raster.alpha8,
              document.width,
              document.height,
              selectedSegmentationMask?.descriptor.invertStoredSubject
                ? 'stored-subject-alpha8-to-background-binary-complement-v1'
                : 'stored-alpha8-direct-v1',
            );
            if (!verifiedIntegrity)
              throw new Error(REGIONAL_BLUR_CAPACITY_ERROR);
            regionalBlurIntegrityEvidence = verifiedIntegrity;
            preTreatmentPixels = null;
          }
          const digest = await hashReviewedSpatialCleanupPng(snapshot.blob);
          assertCurrent();
          const common = {
            blob: snapshot.blob,
            digest,
            maskHash: staged.mask.sha256,
            binding: {
              projectId: project.id,
              projectUpdatedAt: project.updatedAt,
              documentRefId: target.id,
              source: materialization.source,
            },
            revisionBefore: document.revision,
            revisionAfter: outcome.documentRevisionAfter,
            executedAt: new Date().toISOString(),
            runtimeDocumentId: lease.documentId,
            runtimeLayerId: document.activeLayerId,
          };
          if (selectedTreatment === 'content-aware-fill') {
            const operation: SpatialCleanupOperationV1 = {
              kind: 'spatial-cleanup-operation',
              version: 1,
              target: {
                projectId: project.id,
                documentRefId: target.id,
                targetLayer: 'materialized-source-raster-v1',
              },
              source: materialization.source,
              mask: prepared.descriptor,
              action: 'content-aware-fill',
              output: 'new-png',
              requiresHumanReview: true,
            };
            return {
              ...common,
              kind: 'content-aware-fill' as const,
              operation,
              approval: null,
              receipt: null,
              receiptExport: null,
            };
          }
          if (selectedTreatment === 'opaque-cover') {
            const operation: SpatialTreatmentOperationV2 = {
              kind: 'spatial-treatment-operation',
              version: 2,
              target: {
                projectId: project.id,
                documentRefId: target.id,
                targetLayer: 'materialized-source-raster-v1',
              },
              source: materialization.source,
              mask: prepared.descriptor,
              treatment: {
                kind: 'opaque-cover-v1',
                colorSrgb8: '#000000',
                alpha: 255,
              },
              output: 'new-png',
              requiresHumanReview: true,
            };
            return {
              ...common,
              kind: 'opaque-cover' as const,
              operation,
              approval: null,
              receipt: null,
              receiptExport: null,
            };
          }
          const renderPrecision = actions.renderPrecision;
          if (!renderPrecision) throw new Error(REGIONAL_BLUR_CAPACITY_ERROR);
          if (!regionalBlurIntegrityEvidence)
            throw new Error(REGIONAL_BLUR_CAPACITY_ERROR);
          const operationBase: SpatialTreatmentOperationV3 = {
            kind: 'spatial-treatment-operation',
            version: 3,
            target: {
              projectId: project.id,
              documentRefId: target.id,
              targetLayer: 'materialized-source-raster-v1',
            },
            source: materialization.source,
            mask: prepared.descriptor,
            treatment: {
              kind: 'regional-gaussian-blur-v1',
              stdDevXSourcePx: 8,
              stdDevYSourcePx: 8,
              kernel: 'gegl-fir-normalized-v1',
              edgeMode: 'clamp',
              colorSpace: 'linear-srgb',
              alphaMode: 'premultiplied',
              maskBlend: 'document-alpha8-source-center-premultiplied-v1',
              privacyClass: 'cosmetic-only-not-redaction',
            },
            output: 'new-png',
            requiresHumanReview: true,
          };
          if (selectedSegmentationMask?.descriptor.invertStoredSubject) {
            const subject = prepared.raster.alpha8; let selected = 0; let left = document.width, top = document.height, right = 0, bottom = 0;
            for (let y = 0; y < document.height; y += 1) for (let x = 0; x < document.width; x += 1) if (subject[y * document.width + x] === 0) { selected += 1; left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1); }
            if (selected === 0 || selected * 2 <= subject.length) throw new Error('background complement did not exceed the reviewed coverage threshold');
            const operation: SpatialTreatmentV4 = { ...operationBase, version: 4, segmentation: { storedSubjectMaskDigest: staged.mask.sha256, acceptedProvenanceDigest: selectedSegmentationMask.descriptor.alpha8Digest, application: 'stored-subject-alpha8-to-background-binary-complement-v1', derivedSelectedPixelCount: selected, derivedCoverage: selected / subject.length, derivedBounds: { left, top, right, bottom }, verificationBasis: 'pre-post-full-resolution-composite-png-decoded-rgba8-background-complement-v2' } };
            return { ...common, kind: 'regional-gaussian-blur' as const, operation, approval: null, receipt: null, receiptExport: null, segmentation: selectedSegmentationMask, evidence: { renderPrecision, outputEncoding: 'png-srgb8' as const, unselectedSrgb8Verified: true as const, verificationBasis: 'pre-post-full-resolution-composite-png-decoded-rgba8-background-complement-v2' as const } } satisfies RegionalBlurV4ReviewedResult;
          }
          return {
            ...common,
            kind: 'regional-gaussian-blur' as const,
            operation: operationBase,
            approval: null,
            receipt: null,
            receiptExport: null,
            evidence: { renderPrecision, outputEncoding: 'png-srgb8' as const, unselectedSrgb8Verified: true as const, verificationBasis: 'pre-post-full-resolution-composite-png-decoded-rgba8-v1' as const },
          } satisfies RegionalBlurV3ReviewedResult;
          },
          { isolateDocument: true },
        );
      const executionMode = localRegionExecutionGateMode(
        automationExecutionGate.getCapability(),
      );
      // When browser automation is unavailable, its supported mutation
      // entrypoints already fail closed; keep this provider-free local lane
      // usable. If an advertised Web Lock later rejects, the sticky blocked
      // mode throws and this review never falls back unsafely.
      if (executionMode === 'blocked') {
        automationExecutionGate.assertAvailable();
        throw new Error(FIXED_ERROR);
      }
      const reviewed = executionMode === 'exclusive'
        ? await automationExecutionGate.runExclusive(runTransientReview)
        : await runTransientReview();
      if (
        generation !== generationRef.current ||
        operationToken !== operationRef.current ||
        !mountedRef.current
      ) {
        void storeRef.current
          .delete(reviewed.maskHash, { referencedSha256s: [] })
          .catch(() => undefined);
        return;
      }
      stagedMaskRef.current = reviewed.maskHash;
      const nextResultUrl = URL.createObjectURL(reviewed.blob);
      resultUrlRef.current = nextResultUrl;
      setResult(reviewed);
      setResultUrl(nextResultUrl);
      window.requestAnimationFrame(() => resultHeadingRef.current?.focus());
    } catch (error) {
      if (stagedHash)
        void storeRef.current
          .delete(stagedHash, { referencedSha256s: [] })
          .catch(() => undefined);
      if (
        generation === generationRef.current &&
        operationToken === operationRef.current &&
        mountedRef.current
      ) {
        const failure = localRegionCleanupPreviewFailure(
          error,
          selectedSegmentationMask?.descriptor.invertStoredSubject === true,
        );
        if (failure.restoreAcceptedSegmentationMask && selectedSegmentationMask) {
          setSegmentationMask(selectedSegmentationMask);
        } else if (failure.clearAcceptedSegmentationMask) {
          setSegmentationMask(null);
        }
        setMessage(failure.message);
      }
    } finally {
      if (operationToken === operationRef.current && mountedRef.current)
        setBusy(false);
    }
  };

  const approve = async () => {
    if (!result || !materialization || busy || !resultIsCurrent) return;
    const generation = generationRef.current;
    const operation = ++operationRef.current;
    const resultIdentity = result.digest;
    const assertCurrent = () => {
      if (
        !mountedRef.current ||
        generation !== generationRef.current ||
        operation !== operationRef.current ||
        resultIdentity !== result.digest
      )
        throw new Error('stale local treatment approval');
    };
    setBusy(true);
    setMessage(null);
    try {
      await assertLocalSpatialReviewSourceCurrent(materialization);
      assertCurrent();
      if (result.kind === 'content-aware-fill') {
        const approval = await createSpatialCleanupApprovalV1({
          operation: result.operation,
          reviewedResultDigest: result.digest,
          approvedAt: new Date().toISOString(),
        });
        assertCurrent();
        const receipt = await createSpatialCleanupExecutionReceiptV1({
          operation: result.operation,
          approval,
          revisionBefore: result.revisionBefore,
          revisionAfter: result.revisionAfter,
          outputDigest: result.digest,
          executedAt: result.executedAt,
          runtimeDocumentId: result.runtimeDocumentId,
          runtimeLayerId: result.runtimeLayerId,
        });
        assertCurrent();
        await verifySpatialCleanupExecutionReceiptV1(
          receipt,
          result.operation,
          approval,
        );
        assertCurrent();
        const receiptExport = await createSpatialCleanupReceiptExportV1(
          result.operation,
          approval,
          receipt,
          target?.title ?? 'Selected target',
        );
        assertCurrent();
        setResult({ ...result, approval, receipt, receiptExport });
      } else if (result.kind === 'opaque-cover') {
        const approval = await createSpatialTreatmentApprovalV2({
          operation: result.operation,
          reviewedResultDigest: result.digest,
          approvedAt: new Date().toISOString(),
        });
        assertCurrent();
        const receipt = await createSpatialTreatmentExecutionReceiptV2({
          operation: result.operation,
          approval,
          revisionBefore: result.revisionBefore,
          revisionAfter: result.revisionAfter,
          outputDigest: result.digest,
          executedAt: result.executedAt,
          runtimeDocumentId: result.runtimeDocumentId,
          runtimeLayerId: result.runtimeLayerId,
        });
        assertCurrent();
        await verifySpatialTreatmentExecutionReceiptV2(
          receipt,
          result.operation,
          approval,
        );
        assertCurrent();
        const receiptExport = await createSpatialTreatmentReceiptExportV2(
          result.operation,
          approval,
          receipt,
          target?.title ?? 'Selected target',
        );
        assertCurrent();
        setResult({ ...result, approval, receipt, receiptExport });
      } else {
        if (!target) throw new Error('missing local review target');
        if ('segmentation' in result) {
          const storedMask = await storeRef.current.get(result.maskHash);
          assertCurrent();
          if (!storedMask || storedMask.sha256 !== result.operation.segmentation.storedSubjectMaskDigest) throw new Error('missing accepted subject mask');
          const runBackgroundReplay = () => actions?.withTransientImageDocument(materialization.file, async (lease) => {
            assertCurrent(); lease.assertActive();
            const document = useEditorStore.getState().document;
            if (!document || !document.activeLayerId) throw new Error('stale reviewed source');
            const [targetDigest, sourceDigest] = await Promise.all([fingerprintSpatialTreatmentV3(result.operation.target), fingerprintSpatialTreatmentV3(result.operation.source)]);
            assertCurrent(); lease.assertActive();
            const unsigned = { version: 'approved-mask-authority-v2' as const, authorityDigest: '0'.repeat(64), storedSubjectMaskDigest: storedMask.sha256, acceptedProvenanceDigest: result.operation.segmentation.acceptedProvenanceDigest, targetDigest, sourceDigest, candidateSourceDigest: result.segmentation.descriptor.sourceDigest, previewDigest: result.digest, candidateDocumentId: result.segmentation.descriptor.documentId, candidateRevision: result.segmentation.descriptor.revision, candidateGeneration: result.segmentation.descriptor.generation, candidateWidth: result.segmentation.descriptor.width, candidateHeight: result.segmentation.descriptor.height, revision: document.revision, generation, operation: { family: 'regional-gaussian-blur' as const, stdDev: 8 as const, polarity: 'stored-subject-to-background-complement-v1' as const }, remainingUses: 1 as const };
            const descriptor = { ...unsigned, authorityDigest: await digestMaskAuthorityV2(unsigned) };
            assertCurrent(); lease.assertActive();
            const hashMask = (bytes: Uint8Array, width: number, height: number) => sha256SpatialMask(width, height, bytes);
            const token = await mintApprovedMaskReviewTokenV2({ acceptedSegmentation: result.segmentation, authorityPhase: 'commit', source: materialization, project: project as unknown as object, document: target as unknown as object, descriptor, alpha8: storedMask.bytes, width: storedMask.width, height: storedMask.height, previewDigest: result.digest, hashMask });
            assertCurrent(); lease.assertActive();
            const capability = token ? await mintApprovedMaskCapabilityV2({ trustedHumanReviewToken: token, project: project as unknown as object, document: target as unknown as object, descriptor, alpha8: storedMask.bytes, width: storedMask.width, height: storedMask.height, hashMask }) : null;
            assertCurrent(); lease.assertActive();
            if (!capability) throw new Error('could not mint accepted segmentation capability');
            const outcome = await actions.regionalGaussianBlurApprovedMask({ alpha8: storedMask.bytes, width: storedMask.width, height: storedMask.height, expectedDocumentId: document.id, expectedDocumentRevision: document.revision, activeRasterLayerId: document.activeLayerId, lease, approvedMaskAuthority: { capability, hashMask, context: { project: project as unknown as object, document: target as unknown as object, generation, revision: document.revision, targetDigest, sourceDigest, previewDigest: result.digest, acceptedProvenanceDigest: result.operation.segmentation.acceptedProvenanceDigest } } });
            assertCurrent(); lease.assertActive();
            if (outcome.status !== 'applied' || outcome.documentRevisionAfter !== document.revision + 1) throw new Error(outcome.reason ?? 'approved background blur failed');
            const snapshot = await actions.snapshotComposite({ documentId: lease.documentId, expectedRevision: outcome.documentRevisionAfter, includeDataUrl: false, maxEdge: Math.max(document.width, document.height) });
            assertCurrent(); lease.assertActive();
            const replayDigest = snapshot && snapshot.blob.type === 'image/png' ? await hashReviewedSpatialCleanupPng(snapshot.blob) : null;
            assertCurrent(); lease.assertActive();
            if (!snapshot || replayDigest !== result.digest) throw new Error('approved background blur preview drifted');
            return outcome;
          }, { isolateDocument: true });
          const replayed = localRegionExecutionGateMode(automationExecutionGate.getCapability()) === 'exclusive' ? await automationExecutionGate.runExclusive(runBackgroundReplay) : await runBackgroundReplay();
          assertCurrent();
          if (!replayed) throw new Error('approved background blur replay failed');
          const approval = await createSpatialTreatmentApprovalV4({ operation: result.operation, reviewedResultDigest: result.digest, approvedAt: new Date().toISOString() });
          assertCurrent();
          const receipt = await createSpatialTreatmentExecutionReceiptV4({ operation: result.operation, approval, revisionBefore: result.revisionBefore, revisionAfter: result.revisionAfter, outputDigest: result.digest, executedAt: result.executedAt });
          assertCurrent();
          const receiptExport = await createSpatialTreatmentReceiptExportV4(result.operation, approval, receipt);
          assertCurrent();
          setResult({ ...result, approval, receipt, receiptExport });
          setApproved(true); window.requestAnimationFrame(() => approvalStatusRef.current?.focus()); return;
        }
        const storedMask = await storeRef.current.get(result.maskHash);
        assertCurrent();
        if (!storedMask || storedMask.sha256 !== result.maskHash) throw new Error('missing reviewed mask');
        const runApprovedReplay = () => actions?.withTransientImageDocument(materialization.file, async (lease) => {
          const document = useEditorStore.getState().document;
          if (!document || document.id !== lease.documentId || !document.activeLayerId
            || document.width !== storedMask.width || document.height !== storedMask.height) throw new Error('stale reviewed source');
          const [targetDigest, sourceDigest, projectDigest, documentDigest, intentFingerprint, proposalFingerprint, observationFingerprint, treatmentPolicyFingerprint] = await Promise.all([
            fingerprintSpatialTreatmentV3(result.operation.target),
            fingerprintSpatialTreatmentV3(result.operation.source),
            fingerprintSpatialTreatmentV3({ id: project.id, updatedAt: project.updatedAt }),
            fingerprintSpatialTreatmentV3({ id: target.id, source: materialization.source }),
            fingerprintSpatialTreatmentV3({ kind: 'local-region-treatment-intent-v1', target: result.operation.target }),
            fingerprintSpatialTreatmentV3({ kind: 'human-authored-regions-v1', mask: result.operation.mask }),
            fingerprintSpatialTreatmentV3({ kind: 'full-resolution-local-preview-v1', digest: result.digest }),
            fingerprintSpatialTreatmentV3(result.operation.treatment),
          ]);
          const unsigned = {
            version: 'approved-mask-authority-v1' as const,
            authorityDigest: '0'.repeat(64), maskDigest: storedMask.sha256,
            targetDigest, sourceDigest, projectDigest, documentDigest,
            intentFingerprint, proposalFingerprint, observationFingerprint,
            treatmentPolicyFingerprint, previewDigest: result.digest,
            revision: document.revision, generation,
            operation: { family: 'regional-gaussian-blur' as const, stdDevMin: 8, stdDevMax: 8 }, remainingUses: 1 as const,
          };
          const parsedUnsigned = parseApprovedMaskAuthorityV1(unsigned);
          if (!parsedUnsigned) throw new Error('invalid reviewed authority');
          const descriptor = { ...unsigned, authorityDigest: await digestMaskAuthorityV1(parsedUnsigned) };
          const hashMask = (bytes: Uint8Array, width: number, height: number) => sha256SpatialMask(width, height, bytes);
          const reviewToken = await mintApprovedMaskReviewTokenV1({ project: project as unknown as object, document: target as unknown as object, descriptor, alpha8: storedMask.bytes, width: storedMask.width, height: storedMask.height, previewDigest: result.digest, hashMask });
          if (!reviewToken) throw new Error('could not mint reviewed mask token');
          const capability = await mintApprovedMaskCapabilityV1({ trustedHumanReviewToken: reviewToken, project: project as unknown as object, document: target as unknown as object, descriptor, alpha8: storedMask.bytes, width: storedMask.width, height: storedMask.height, hashMask });
          if (!capability) throw new Error('could not mint reviewed mask capability');
          const outcome = await actions.regionalGaussianBlurApprovedMask({
            alpha8: storedMask.bytes, width: storedMask.width, height: storedMask.height,
            expectedDocumentId: document.id, expectedDocumentRevision: document.revision,
            activeRasterLayerId: document.activeLayerId, lease,
            approvedMaskAuthority: { capability, hashMask, context: {
              project: project as unknown as object, document: target as unknown as object,
              generation, revision: document.revision, targetDigest, sourceDigest, projectDigest,
              documentDigest, intentFingerprint, proposalFingerprint, observationFingerprint,
              treatmentPolicyFingerprint, previewDigest: result.digest,
            } },
          });
          if (outcome.status !== 'applied' || outcome.documentRevisionBefore !== document.revision || outcome.documentRevisionAfter !== document.revision + 1) throw new Error(outcome.reason ?? 'approved blur was not applied');
          const snapshot = await actions.snapshotComposite({ documentId: lease.documentId, expectedRevision: outcome.documentRevisionAfter, includeDataUrl: false, maxEdge: Math.max(document.width, document.height) });
          if (!snapshot || snapshot.blob.type !== 'image/png' || await hashReviewedSpatialCleanupPng(snapshot.blob) !== result.digest) throw new Error('approved blur preview drifted');
          return outcome;
        }, { isolateDocument: true });
        const approvedReplayMode = localRegionExecutionGateMode(automationExecutionGate.getCapability());
        if (approvedReplayMode === 'blocked') {
          automationExecutionGate.assertAvailable();
          throw new Error(FIXED_ERROR);
        }
        const replayed = approvedReplayMode === 'exclusive'
          ? await automationExecutionGate.runExclusive(runApprovedReplay)
          : await runApprovedReplay();
        assertCurrent();
        if (!replayed) throw new Error('approved blur replay failed');
        const approval = await createSpatialTreatmentApprovalV3({
          operation: result.operation,
          reviewedResultDigest: result.digest,
          approvedAt: new Date().toISOString(),
        });
        assertCurrent();
        const receipt = await createSpatialTreatmentExecutionReceiptV3({
          operation: result.operation,
          approval,
          revisionBefore: result.revisionBefore,
          revisionAfter: result.revisionAfter,
          outputDigest: result.digest,
          executedAt: result.executedAt,
          evidence: result.evidence,
          runtimeDocumentId: result.runtimeDocumentId,
          runtimeLayerId: result.runtimeLayerId,
        });
        assertCurrent();
        await verifySpatialTreatmentExecutionReceiptV3(
          receipt,
          result.operation,
          approval,
        );
        assertCurrent();
        const receiptExport = await createSpatialTreatmentReceiptExportV3(
          result.operation,
          approval,
          receipt,
          target?.title ?? 'Selected target',
        );
        assertCurrent();
        setResult({ ...result, approval, receipt, receiptExport });
      }
      setApproved(true);
      window.requestAnimationFrame(() => approvalStatusRef.current?.focus());
    } catch (_error) {
      // The failure is reported to the user as a fixed message rather than the
      // thrown detail: approval/receipt failures must not leak internals.
      if (mountedRef.current && operation === operationRef.current) {
        discardReviewed();
        if ('segmentation' in result) {
          setSegmentationMask(null);
          setMessage('The accepted Background mask could not complete its reviewed approval. Generate and accept a fresh local mask before retrying.');
        } else setMessage(FIXED_ERROR);
      }
    } finally {
      if (mountedRef.current && operation === operationRef.current)
        setBusy(false);
    }
  };
  const advance = (captureLastApprovedDraft = false) => {
    if (busy || (captureLastApprovedDraft && !resultIsCurrent)) return;
    const nextCursor = cursor + 1;
    const nextTargetId = laneTargetIds[nextCursor] ?? null;
    const nextTarget = nextTargetId
      ? (project.documents.find((document) => document.id === nextTargetId) ??
        null)
      : null;
    const canCaptureLastApprovedDraft =
      captureLastApprovedDraft &&
      downloadRequested &&
      approved &&
      resultIsCurrent &&
      result &&
      result.approval &&
      result.receipt &&
      materialization &&
      target &&
      currentSourceWidth > 0 &&
      currentSourceHeight > 0;
    const nextLastApprovedDraft = canCaptureLastApprovedDraft
      ? (() => {
          try {
            return createLastApprovedLocalRegionDraft({
              regions,
              sourceHeight: currentSourceHeight,
              sourceTitle: target.title,
              sourceWidth: currentSourceWidth,
              treatment: result.kind,
            });
          } catch {
            return null;
          }
        })()
      : null;
    generationRef.current += 1;
    operationRef.current += 1;
    discardReviewed();
    setMaterialization(null);
    setTreatment(null);
    setRegions([]);
    setDrafts({});
    setFieldErrors({});
    setMaskFrame(null);
    setMessage(null);
    setLastApprovedRegionsDraft(nextLastApprovedDraft);
    setTargetStatus(
      nextTarget
        ? `Target ${nextCursor + 1} of ${laneTargetIds.length}: ${displayName(project, nextTarget.id)}. Treatment and regions reset for this photo.`
        : null,
    );
    setCursor(nextCursor);
  };
  const reuseLastApprovedRegionsAsDrafts = () => {
    if (!lastApprovedDraftOffer || busy || remoteSuggestionBusy) return;
    try {
      const next = reuseLastApprovedLocalRegionDraft(
        lastApprovedDraftOffer,
        currentSourceWidth,
        currentSourceHeight,
      );
      setTreatment(null);
      updateRegions(next);
      setMessage(
        'Last approved regions copied as target-local drafts. Choose a local treatment, then preview this photo.',
      );
      window.requestAnimationFrame(() => regionsHeadingRef.current?.focus());
    } catch {
      setMessage(LAST_APPROVED_DRAFT_ERROR);
    }
  };
  const startFreshLastApprovedRegions = () => {
    if (busy || remoteSuggestionBusy) return;
    setLastApprovedRegionsDraft(null);
    setMessage(
      'Last approved region draft dismissed. Mark regions locally for this photo.',
    );
    window.requestAnimationFrame(() => regionsHeadingRef.current?.focus());
  };
  const skip = () => {
    if (!targetId || busy) return;
    if (dirty) {
      setSkipConfirmOpen(true);
      return;
    }
    setSkippedIds((current) => new Set(current).add(targetId));
    advance();
  };
  const close = () => {
    if (busy) return;
    if (dirty) {
      setCloseConfirmOpen(true);
      return;
    }
    onPauseCancelled();
  };
  const commitField = (
    region: LocalRegionCleanupRect,
    label: 'X' | 'Y' | 'Width' | 'Height',
  ) => {
    const key = `${region.id}-${label}`;
    const text =
      drafts[key] ??
      localRegionCleanupPercentFromBasisPoints(
        label === 'X'
          ? region.leftBp
          : label === 'Y'
            ? region.topBp
            : label === 'Width'
              ? region.rightBp - region.leftBp
              : region.bottomBp - region.topBp,
      ).replace('%', '');
    try {
      const value = localRegionCleanupPercentTextToBasisPoints(text);
      const width = region.rightBp - region.leftBp,
        height = region.bottomBp - region.topBp;
      const patch =
        label === 'X'
          ? {
              leftBp: value,
              rightBp: value + width,
              topBp: region.topBp,
              bottomBp: region.bottomBp,
            }
          : label === 'Y'
            ? {
                leftBp: region.leftBp,
                rightBp: region.rightBp,
                topBp: value,
                bottomBp: value + height,
              }
            : label === 'Width'
              ? {
                  leftBp: region.leftBp,
                  rightBp: region.leftBp + value,
                  topBp: region.topBp,
                  bottomBp: region.bottomBp,
                }
              : {
                  leftBp: region.leftBp,
                  rightBp: region.rightBp,
                  topBp: region.topBp,
                  bottomBp: region.topBp + value,
                };
      updateRegions(updateLocalRegionCleanupRegion(regions, region.id, patch));
    } catch {
      setFieldErrors((current) => ({
        ...current,
        [key]: 'Enter a valid value that keeps this region inside the source.',
      }));
    }
  };
  if (!target)
    return (
      <section
        className="rounded border border-border bg-panel p-4"
        role="status"
      >
        <h2 className="font-medium text-primary">Local Region Treatment</h2>
        <p
          aria-live="polite"
          className="mt-2 text-secondary"
          ref={completionStatusRef}
          tabIndex={-1}
        >
          Local review complete: {completedIds.size}{' '}
          {completedIds.size === 1 ? 'download request' : 'download requests'} ·{' '}
          {skippedIds.size} skipped.
        </p>
        <button
          className="focus-ring mt-3 min-h-11 rounded border border-border px-3 hover:bg-hover"
          disabled={busy}
          onClick={() =>
            onPauseSettled({
              completedCount: completedIds.size,
              skippedCount: skippedIds.size,
            })
          }
          type="button"
        >
          {settleLabel}
        </button>
      </section>
    );

  return (
    <section
      aria-labelledby="local-region-treatment-title"
      className="rounded border border-border bg-panel p-4 text-[12px] text-secondary"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2
            className="font-medium text-primary"
            id="local-region-treatment-title"
            ref={titleRef}
            tabIndex={-1}
          >
            Local Region Treatment
          </h2>
          <div className="mt-2 flex flex-wrap gap-2">
            <span className="rounded border border-border px-2 py-0.5">
              {regionSuggestionsAvailable
                ? 'Manual Treatment Local'
                : 'Local Only'}
            </span>
            <span className="rounded border border-border px-2 py-0.5">
              {regionSuggestionsAvailable
                ? 'Optional Consent Required'
                : 'No Provider Upload'}
            </span>
          </div>
        </div>
        <button
          className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover disabled:opacity-45"
          disabled={busy}
          onClick={close}
          type="button"
        >
          Close Local Treatment
        </button>
      </div>
      <p className="mt-3 leading-5">
        Manual treatment and its reviewed result stay local. No Before/After or
        example images are needed. The original and Library project stay
        unchanged; only a new flattened PNG copy can download.
      </p>
      {reviewedGoalHandoff ? (
        <section
          aria-labelledby="local-region-reviewed-goal-title"
          className="mt-3 rounded border border-border bg-input p-3"
        >
          <h3
            className="font-medium text-primary"
            id="local-region-reviewed-goal-title"
          >
            Reviewed Local Goal
          </h3>
          <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere] [tab-size:2] text-muted">
            {reviewedGoalHandoff.goal}
          </p>
          {!reviewedGoalHandoff.canSeedOptionalSuggestion ? (
            <p className="mt-2 text-muted">
              This reviewed goal is longer than 512 characters, so it was not
              entered into Optional Region Suggestions. Enter a shorter locator
              query there if you choose to request optional suggestions.
            </p>
          ) : null}
        </section>
      ) : null}
      {regionSuggestionsAvailable ? (
        <p className="mt-2 text-muted">
          Optional Gemini suggestions remain separately consented rectangles
          only. They cannot choose a treatment or color, execute, approve, or
          create Jobs.
        </p>
      ) : null}
      <p className="mt-2 text-muted">
        Target {cursor + 1} of {laneTargetIds.length}:{' '}
        {displayName(project, target.id)} · {completedIds.size}{' '}
        {completedIds.size === 1 ? 'download request' : 'download requests'} ·{' '}
        {skippedIds.size} skipped.
      </p>
      {targetStatus ? (
        <p
          className="mt-2 rounded border border-border bg-panel-raised p-3 text-primary"
          ref={targetStatusRef}
          role="status"
          tabIndex={-1}
        >
          {targetStatus}
        </p>
      ) : null}
      {message ? (
        <p
          className={
            messageIsStatus
              ? 'mt-3 rounded border border-border bg-panel-raised p-3 text-primary'
              : 'mt-3 rounded border border-danger bg-danger-surface p-3 text-primary'
          }
          ref={messageRef}
          role={messageIsStatus ? 'status' : 'alert'}
          tabIndex={-1}
        >
          {message}
        </p>
      ) : null}
      {!materialization ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            className="focus-ring min-h-11 rounded bg-primary px-4 text-app hover:bg-secondary disabled:opacity-45"
            disabled={busy}
            onClick={() => void loadTarget()}
            type="button"
          >
            {busy ? 'Loading Source Locally…' : 'Load Source Locally'}
          </button>
          <button
            className="focus-ring min-h-11 rounded border border-border px-4 hover:bg-hover disabled:opacity-45"
            disabled={busy}
            onClick={skip}
            type="button"
          >
            Skip Target
          </button>
        </div>
      ) : (
        <>
          <div className="mt-3 grid gap-3 lg:grid-cols-3">
            <div>
              <h3 className="font-medium text-primary">Source</h3>
              <img
                alt={`Source: ${target.title}`}
                className="mt-2 max-h-72 w-full rounded border border-border object-contain"
                src={previewUrl ?? undefined}
              />
            </div>
            <div>
              <h3 className="font-medium text-primary">Mask</h3>
              <div
                aria-label="Draw treatment regions on the exact local preview"
                className="relative mt-2 aspect-video touch-none overflow-hidden rounded border border-border bg-canvas"
                onPointerDown={authorPointer}
                ref={maskBoxRef}
                role="group"
              >
                {previewUrl ? (
                  <img
                    alt="Exact local source preview"
                    className="h-full w-full object-contain opacity-50"
                    onLoad={() => {
                      refreshMaskFrame();
                      captureSegmentationBinding();
                    }}
                    ref={maskImageRef}
                    src={previewUrl}
                  />
                ) : null}
                {maskFrame
                  ? regions.map((region) => (
                      <span
                        className="pointer-events-none absolute border-2 border-accent bg-accent-veil"
                        key={region.id}
                        style={{
                          left:
                            maskFrame.left +
                            (region.leftBp /
                              LOCAL_REGION_CLEANUP_BASIS_POINTS) *
                              maskFrame.width,
                          top:
                            maskFrame.top +
                            (region.topBp / LOCAL_REGION_CLEANUP_BASIS_POINTS) *
                              maskFrame.height,
                          width:
                            ((region.rightBp - region.leftBp) /
                              LOCAL_REGION_CLEANUP_BASIS_POINTS) *
                            maskFrame.width,
                          height:
                            ((region.bottomBp - region.topBp) /
                              LOCAL_REGION_CLEANUP_BASIS_POINTS) *
                            maskFrame.height,
                        }}
                      />
                    ))
                  : null}
                {maskFrame && lastApprovedDraftOffer
                  ? lastApprovedDraftOffer.regions.map((region) => (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute border-2 border-dashed border-accent bg-transparent"
                        key={`last-approved-${region.id}`}
                        style={{
                          left:
                            maskFrame.left +
                            (region.leftBp /
                              LOCAL_REGION_CLEANUP_BASIS_POINTS) *
                              maskFrame.width,
                          top:
                            maskFrame.top +
                            (region.topBp / LOCAL_REGION_CLEANUP_BASIS_POINTS) *
                              maskFrame.height,
                          width:
                            ((region.rightBp - region.leftBp) /
                              LOCAL_REGION_CLEANUP_BASIS_POINTS) *
                            maskFrame.width,
                          height:
                            ((region.bottomBp - region.topBp) /
                              LOCAL_REGION_CLEANUP_BASIS_POINTS) *
                            maskFrame.height,
                        }}
                      />
                    ))
                  : null}
              </div>
            </div>
            <div>
              <h3
                className="font-medium text-primary"
                ref={resultHeadingRef}
                tabIndex={-1}
              >
                Result
              </h3>
              {resultUrl ? (
                <img
                  alt="Reviewed local treatment result"
                  className="mt-2 max-h-72 w-full rounded border border-border object-contain"
                  src={resultUrl}
                />
              ) : (
                <p className="mt-2 rounded border border-border p-3 text-muted">
                  Preview a local result after marking regions.
                </p>
              )}
            </div>
          </div>
          {lastApprovedDraftOffer ? (
            <section
              aria-label="Last Approved Region Draft"
              className="mt-3 rounded border border-accent bg-accent-surface p-3"
            >
              <h3 className="font-medium text-primary">
                Last Approved Region Draft
              </h3>
              <p className="mt-1 text-[11px] leading-4 text-secondary">
                Previous: {lastApprovedDraftOffer.sourceTitle} ·{' '}
                {lastApprovedDraftOffer.sourceWidth} ×{' '}
                {lastApprovedDraftOffer.sourceHeight} ·{' '}
                {localTreatmentLabel(lastApprovedDraftOffer.treatment)}.
                Current: {currentSourceWidth} × {currentSourceHeight}. These
                dashed regions are percentage-position drafts, not semantic
                localization for this photo.
              </p>
              <p className="mt-1 text-[11px] leading-4 text-muted">
                Reuse copies editable local drafts only. It does not carry a
                treatment, preview, approval, download, receipt, or provider
                authority.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  className="focus-ring min-h-11 rounded bg-primary px-3 text-app hover:bg-secondary"
                  disabled={busy || remoteSuggestionBusy}
                  onClick={reuseLastApprovedRegionsAsDrafts}
                  type="button"
                >
                  Reuse as Drafts
                </button>
                <button
                  className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover"
                  disabled={busy || remoteSuggestionBusy}
                  onClick={startFreshLastApprovedRegions}
                  type="button"
                >
                  Start Fresh
                </button>
              </div>
            </section>
          ) : null}
          <fieldset className="mt-3 rounded border border-border bg-input p-3">
            <legend className="font-medium text-primary">
              Choose Local Treatment
            </legend>
            <p className="mt-1 text-[11px] text-muted">
              Choose one before previewing. This is a human decision; no model
              or provider can select it.
            </p>
            {advisoryTreatment ? (
              <p className="mt-1 text-[11px] text-muted">
                A local goal advisory is local advice only; choose yourself.
              </p>
            ) : null}
            <p
              className="mt-2 rounded border border-danger bg-danger-surface p-2 text-[11px] leading-4 text-primary"
              id="regional-blur-warning"
            >
              Regional Blur is cosmetic only, not redaction: details can remain
              recognizable or recoverable. Use Opaque Cover for sensitive
              information.
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded border border-border bg-panel px-3 hover:bg-hover has-[:checked]:border-accent has-[:checked]:bg-accent-surface has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45">
                <input
                  checked={treatment === 'content-aware-fill'}
                  className="focus-ring"
                  disabled={busy}
                  name="local-region-treatment"
                  onChange={() => changeTreatment('content-aware-fill')}
                  type="radio"
                  value="content-aware-fill"
                />
                <span>Content-Aware Fill — reconstruct nearby texture</span>
                {advisoryTreatment === 'content-aware-fill' ? (
                  <span className="rounded border border-accent px-2 py-0.5 text-[10px] text-primary">
                    Suggested From Your Local Goal
                  </span>
                ) : null}
              </label>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded border border-border bg-panel px-3 hover:bg-hover has-[:checked]:border-accent has-[:checked]:bg-accent-surface has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45">
                <input
                  checked={treatment === 'opaque-cover'}
                  className="focus-ring"
                  disabled={busy}
                  name="local-region-treatment"
                  onChange={() => changeTreatment('opaque-cover')}
                  type="radio"
                  value="opaque-cover"
                />
                <span>Opaque Cover — paint solid black</span>
                {advisoryTreatment === 'opaque-cover' ? (
                  <span className="rounded border border-accent px-2 py-0.5 text-[10px] text-primary">
                    Suggested From Your Local Goal
                  </span>
                ) : null}
              </label>
              <RegionalBlurTreatmentOption
                advisoryTreatment={advisoryTreatment}
                busy={busy}
                checked={treatment === 'regional-gaussian-blur'}
                onChange={() => changeTreatment('regional-gaussian-blur')}
                sourceHeight={currentSourceHeight}
                sourceWidth={currentSourceWidth}
              />
            </div>
            <p className="mt-2 text-[11px] leading-4 text-muted">
              {treatment === 'opaque-cover'
                ? 'Selected output pixels become exact black at full opacity in a new flattened PNG copy. This covers pixels only; it does not delete the original.'
                : treatment === 'regional-gaussian-blur'
                  ? 'Fixed full-resolution Gaussian blur is cosmetic only, not secure redaction: details can remain recognizable or recoverable. Use Opaque Cover for sensitive information, then review the exact PNG.'
                  : treatment === 'content-aware-fill'
                    ? 'Content-Aware Fill reconstructs nearby texture in a new flattened PNG copy. Approve the exact local result before downloading.'
                    : LOCAL_REGION_TREATMENT_SELECTION_REQUIRED}
            </p>
          </fieldset>
          {segmentationBinding ? (
            <LocalSegmentationPanelLoadBoundary onRetry={() => setSegmentationPanelAttempt((value) => value + 1)} retryKey={segmentationPanelAttempt}>
              <Suspense fallback={<p className="mt-3 text-[11px] text-muted" role="status">Loading the local segmentation review…</p>}>
                <LocalSegmentationMaskPanel
                  binding={segmentationBinding}
                  disabled={busy}
                  onAccepted={(acceptedMask) => {
                    discardReviewed();
                    setLastApprovedRegionsDraft(null);
                    setRegions([]);
                    setDrafts({});
                    setFieldErrors({});
                    setSegmentationMask(acceptedMask);
                    setMessage('Local segmentation mask accepted. Choose Preview Local Result to review the exact treatment.');
                  }}
                  source={materialization.file}
                  treatment={treatment}
                />
              </Suspense>
            </LocalSegmentationPanelLoadBoundary>
          ) : (
            <p className="mt-3 text-[11px] text-muted" role="status">
              Local segmentation becomes available after the exact Source preview finishes loading. Manual rectangle regions remain available.
            </p>
          )}
          {segmentationMask ? (
            <section aria-label="Accepted Local Segmentation Mask" className="mt-3 rounded border border-accent bg-accent-surface p-3">
              <p className="text-[11px] leading-4 text-secondary">
                Accepted local {segmentationMask.descriptor.candidate === 'sky-estimate' ? 'Experimental Sky Estimate' : segmentationMask.descriptor.candidate} mask for this exact Source. It is in memory only and replaces manual regions for the next preview.
              </p>
              <button
                className="focus-ring mt-2 min-h-11 rounded border border-border px-3 hover:bg-hover disabled:opacity-45"
                disabled={busy}
                onClick={() => {
                  discardReviewed();
                  setSegmentationMask(null);
                  setMessage('Using manual regions again. Draw or add a rectangle before previewing.');
                }}
                type="button"
              >
                Use Manual Regions
              </button>
            </section>
          ) : null}
          <div className="mt-3 rounded border border-border bg-input p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3
                className="font-medium text-primary"
                ref={regionsHeadingRef}
                tabIndex={-1}
              >
                Regions ({regions.length}/{LOCAL_REGION_CLEANUP_MAX_REGIONS}) ·{' '}
                {coverage.toFixed(1)}% coverage
              </h3>
              <button
                className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover disabled:opacity-45"
                disabled={
                  regions.length >= LOCAL_REGION_CLEANUP_MAX_REGIONS || busy
                }
                onClick={() => {
                  try {
                    updateRegions(addLocalRegionCleanupRegion(regions));
                  } catch {
                    setMessage(FIXED_ERROR);
                  }
                }}
                type="button"
              >
                Add Region
              </button>
            </div>
            <p className="mt-1 text-[11px] text-muted">
              Treatment regions are capped at{' '}
              {LOCAL_REGION_CLEANUP_MAX_COVERAGE_PERCENT}% of the Source before
              preview.
            </p>
            {initialSuggestedRegion && !suggestedRegionAdded ? (
              <section aria-label="Agent Suggested Region" className="mt-3 rounded border border-accent bg-accent-surface p-3">
                <p className="text-[11px] leading-4 text-secondary">
                  Agent suggestion: x {initialSuggestedRegion.rect.x}, y {initialSuggestedRegion.rect.y}, width {initialSuggestedRegion.rect.width}, height {initialSuggestedRegion.rect.height}. It is display-only advice, not a selection, mask, treatment, approval, or execution authority.
                </p>
                <button
                  className="focus-ring mt-2 min-h-11 rounded border border-accent px-3 hover:bg-accent-surface-strong disabled:opacity-45"
                  disabled={busy || regions.length >= LOCAL_REGION_CLEANUP_MAX_REGIONS}
                  onClick={addSuggestedRegionFromAgentReview}
                  type="button"
                >
                  Add Suggested Region
                </button>
              </section>
            ) : null}
            {coverage > LOCAL_REGION_CLEANUP_MAX_COVERAGE_PERCENT ? (
              <div
                className="mt-2 flex flex-wrap items-center gap-2 rounded border border-danger bg-danger-surface p-2"
                role="status"
              >
                <p className="text-primary">
                  {LOCAL_REGION_TREATMENT_COVERAGE_LIMIT}
                </p>
                <button
                  className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover"
                  disabled={busy}
                  onClick={clearAuthoredRegions}
                  type="button"
                >
                  Clear Authored Regions
                </button>
              </div>
            ) : null}
            {regions.length ? (
              regions.map((region) => (
                <div
                  className="mt-3 grid gap-2 sm:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
                  key={region.id}
                >
                  {(
                    [
                      { label: 'X', value: region.leftBp },
                      { label: 'Y', value: region.topBp },
                      { label: 'Width', value: region.rightBp - region.leftBp },
                      {
                        label: 'Height',
                        value: region.bottomBp - region.topBp,
                      },
                    ] as const
                  ).map((field) => {
                    const key = `${region.id}-${field.label}`;
                    const error = fieldErrors[key];
                    return (
                      <label className="grid gap-1" key={field.label}>
                        <span>{field.label} %</span>
                        <input
                          aria-describedby={error ? `${key}-error` : undefined}
                          aria-invalid={Boolean(error)}
                          aria-label={`${region.id} ${field.label}`}
                          className="min-h-11 rounded border border-border bg-panel px-2 tabular-nums"
                          disabled={busy}
                          inputMode="decimal"
                          onBlur={() => commitField(region, field.label)}
                          onChange={(event) => {
                            setDrafts((current) => ({
                              ...current,
                              [key]: event.target.value,
                            }));
                            setFieldErrors((current) => ({
                              ...current,
                              [key]: '',
                            }));
                            invalidate();
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              commitField(region, field.label);
                            }
                          }}
                          type="text"
                          value={
                            drafts[key] ??
                            localRegionCleanupPercentFromBasisPoints(
                              field.value,
                            ).replace('%', '')
                          }
                        />
                        {error ? (
                          <span
                            className="text-[11px] text-primary"
                            id={`${key}-error`}
                          >
                            {error}
                          </span>
                        ) : null}
                      </label>
                    );
                  })}
                  <button
                    aria-label={`Remove ${region.id}`}
                    className="focus-ring min-h-11 rounded border border-danger px-3 text-primary hover:bg-danger-surface disabled:opacity-45"
                    disabled={busy}
                    onClick={() =>
                      updateRegions(
                        removeLocalRegionCleanupRegion(regions, region.id),
                      )
                    }
                    type="button"
                  >
                    Remove
                  </button>
                </div>
              ))
            ) : (
              <p className="mt-2 text-muted">
                Draw on the local preview or add a region with the
                keyboard-accessible X, Y, Width, and Height fields.
              </p>
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              aria-describedby="local-treatment-preview-blocker"
              className="focus-ring min-h-11 rounded bg-primary px-4 text-app hover:bg-secondary disabled:opacity-45"
              disabled={previewBlocker !== null || result !== null}
              onClick={() => void previewResult()}
              type="button"
            >
              {busy ? 'Preparing Local Preview…' : 'Preview Local Result'}
            </button>
            {result ? (
              <p
                className="basis-full text-[11px] text-muted"
                id="local-treatment-preview-blocker"
                role="status"
              >
                Revise the reviewed result or approve it before preparing another preview.
              </p>
            ) : previewBlocker ? (
              <p
                className="basis-full text-[11px] text-muted"
                id="local-treatment-preview-blocker"
                role="status"
              >
                {previewBlocker}
              </p>
            ) : (
              <p className="sr-only" id="local-treatment-preview-blocker">
                Preview is ready.
              </p>
            )}
            <button
              className="focus-ring min-h-11 rounded border border-border px-4 hover:bg-hover disabled:opacity-45"
              disabled={busy}
              onClick={skip}
              type="button"
            >
              Skip Target
            </button>
            {result ? (
              <>
                <p className="basis-full text-[11px] text-muted">
                  Reviewed treatment:{' '}
                  {result.kind === 'opaque-cover'
                    ? 'Opaque Cover — exact black, full opacity'
                    : result.kind === 'regional-gaussian-blur'
                      ? 'Regional Blur — cosmetic only, not redaction'
                      : 'Content-Aware Fill — reconstructed nearby texture'}
                  .
                </p>
                <button
                  className="focus-ring min-h-11 rounded border border-border px-4 hover:bg-hover"
                  disabled={busy}
                  onClick={() => discardReviewed()}
                  type="button"
                >
                  Revise Regions
                </button>
                <button
                  className="focus-ring min-h-11 rounded border border-accent px-4 hover:bg-accent-surface-strong disabled:opacity-45"
                  disabled={busy || approved || !resultIsCurrent}
                  onClick={() => void approve()}
                  type="button"
                >
                  {approved ? 'Result Approved' : 'Approve Result'}
                </button>
                {approved && resultIsCurrent ? (
                  <p
                    className="basis-full text-secondary"
                    ref={approvalStatusRef}
                    role="status"
                    tabIndex={-1}
                  >
                    Result approved. Download the reviewed copy when ready.
                  </p>
                ) : null}
                {resultIsCurrent &&
                approved &&
                result.approval &&
                result.receipt &&
                result.receiptExport ? (
                  <>
                    <button
                      className="focus-ring min-h-11 rounded bg-primary px-4 text-app hover:bg-secondary"
                      onClick={() => {
                        if (!resultIsCurrent) return;
                        try {
                          downloadBlob(
                            result.blob,
                            localRegionTreatmentPngFilename(
                              materialization.file.name,
                              result.kind,
                            ),
                          );
                          setDownloadRequested(true);
                          setCompletedIds((current) =>
                            new Set(current).add(target.id),
                          );
                        } catch {
                          setMessage(FIXED_ERROR);
                        }
                      }}
                      type="button"
                    >
                      {downloadRequested
                        ? 'Download Again'
                        : 'Download Approved Copy'}
                    </button>
                    <button
                      className="focus-ring min-h-11 rounded border border-border px-4 hover:bg-hover"
                      onClick={() => {
                        if (!resultIsCurrent) return;
                        const receiptExport = result.receiptExport;
                        if (!receiptExport) return;
                        try {
                          downloadBlob(
                            new Blob([receiptExport.text], {
                              type: receiptExport.mimeType,
                            }),
                            receiptExport.filename,
                          );
                          setReceiptDownloadRequested(true);
                        } catch {
                          setMessage(FIXED_ERROR);
                        }
                      }}
                      type="button"
                    >
                      {receiptDownloadRequested
                        ? 'Download Review Receipt Again'
                        : 'Download Review Receipt'}
                    </button>
                    <p className="basis-full text-[11px] leading-4 text-muted">
                      The receipt contains local project/document identifiers
                      and cryptographic binding metadata, but no source pixels,
                      mask bytes, paths, prompts, provider output, credentials,
                      or hidden reasoning.
                    </p>
                    {receiptDownloadRequested ? (
                      <p className="basis-full text-secondary" role="status">
                        Receipt download requested. Keep the review receipt open
                        until you confirm it saved.
                      </p>
                    ) : null}
                  </>
                ) : null}
                {downloadRequested && resultIsCurrent ? (
                  <>
                    <p className="basis-full text-secondary" role="status">
                      Download requested. Keep this reviewed copy open until you
                      confirm it saved.
                    </p>
                    <button
                      className="focus-ring min-h-11 rounded border border-border px-4 hover:bg-hover disabled:opacity-45"
                      disabled={busy}
                      onClick={() => {
                        if (!resultIsCurrent) return;
                        advance(true);
                      }}
                      type="button"
                    >
                      {cursor + 1 < laneTargetIds.length
                        ? 'Confirmed Saved — Next Photo'
                        : 'Confirmed Saved — Finish'}
                    </button>
                  </>
                ) : null}
              </>
            ) : null}
          </div>
          <details className="mt-3 rounded border border-border bg-input p-3">
            <summary className="focus-ring min-h-11 cursor-pointer rounded px-1 py-3 font-medium text-primary hover:bg-hover">
              Help Me Locate Regions With Gemini…
            </summary>
            <p className="mt-2 text-[11px] leading-4 text-muted">
              Optional suggestions can add reviewed local drafts only. They
              never choose a treatment, preview, approve, download, or execute
              a result.
            </p>
            <LocalRegionSuggestionPanel
              materialization={materialization}
              onAddRegion={addSuggestedRegion}
              onAvailabilityChange={setRegionSuggestionsAvailable}
              onBusyChange={setSuggestionBusy}
              onQueryChange={(value) => {
                setRegionSuggestionQuery(value);
                setRegionSuggestionQueryCarried(false);
              }}
              onRemoteRequestBusyChange={setRemoteSuggestionBusy}
              onSuggestionDraftDirtyChange={setSuggestionDraftDirty}
              project={project}
              query={regionSuggestionQuery}
              queryCarriedFromReviewedGoal={regionSuggestionQueryCarried}
              regions={regions}
              sourceHeight={maskImageRef.current?.naturalHeight ?? 0}
              sourceWidth={maskImageRef.current?.naturalWidth ?? 0}
              target={target}
            />
          </details>
        </>
      )}
      <ConfirmDialog
        body="This discards the current local regions, proposals, and reviewed result. Downloaded copies are unchanged. Content already sent for an optional suggestion cannot be retracted."
        cancelLabel="Keep Editing"
        confirmLabel="Discard Local Work"
        onConfirm={onPauseCancelled}
        onOpenChange={setCloseConfirmOpen}
        open={closeConfirmOpen}
        title="Discard Local Work?"
      />
      <ConfirmDialog
        body="This discards the current local regions, proposals, and reviewed result for this target. Downloaded copies are unchanged. Content already sent for an optional suggestion cannot be retracted."
        cancelLabel="Keep Editing"
        confirmLabel="Skip Target"
        onConfirm={() => {
          if (targetId)
            setSkippedIds((current) => new Set(current).add(targetId));
          advance();
        }}
        onOpenChange={setSkipConfirmOpen}
        open={skipConfirmOpen}
        title="Skip This Target?"
      />
    </section>
  );
}
