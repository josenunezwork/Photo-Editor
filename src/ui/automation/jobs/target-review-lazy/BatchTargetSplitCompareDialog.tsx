import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Minus,
  Plus,
  SplitSquareHorizontal,
  X,
} from 'lucide-react';

import type { BatchResultPreviewRecord } from '@/lib/automation/project/jobs/batchResultPreviews';
import type { AutomationJobTargetResult } from '@/lib/automation/project/jobs/targetResultsSnapshot';
import type { BatchTargetNativeSource } from '@/ui/automation/jobs/useAutomationJobTargetResults';
import {
  useVersionReviewViewport,
  type DetailPatchRect,
} from '@/ui/projects/version-review-lazy/useVersionReviewViewport';
import type { VersionReviewMetadata } from '@/ui/projects/version-review-lazy/versionReviewModel';

import {
  automationJobTargetResultReason,
} from '@/ui/automation/jobs/automationJobTargetResultsCopy';
import { TARGET_RESULTS_REVIEW_COPY as COPY, automationJobTargetResultStatus } from './targetResultsLabels';
import { automationJobTargetResultNeedsReview } from '@/ui/automation/jobs/automationJobTargetResults';

export type BatchCompareMode = 'split' | 'side-by-side' | 'before' | 'after';

export interface BatchTargetPreviewUrls {
  readonly beforeUrl: string | null;
  readonly afterUrl: string | null;
}

interface BatchTargetSplitCompareDialogProps {
  readonly open: boolean;
  readonly row: AutomationJobTargetResult | null;
  readonly urls: BatchTargetPreviewUrls;
  readonly previewRecord?: BatchResultPreviewRecord;
  readonly nativeSource?: BatchTargetNativeSource;
  readonly hasPrevious: boolean;
  readonly hasNext: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  readonly onClose: () => void;
  readonly onBack: () => void;
}

const CHECKERBOARD_STYLE: CSSProperties = {
  backgroundImage:
    'conic-gradient(var(--checker-tint) 25%, transparent 0 50%, var(--checker-tint) 0 75%, transparent 0)',
  backgroundSize: '16px 16px',
};

const CONTROL_BUTTON =
  'focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:min-h-11';
const SEGMENT_BUTTON =
  'focus-ring inline-flex min-h-7 items-center justify-center gap-1 rounded px-2 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:min-h-11';

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

export function BatchTargetStatusBadge({ row }: { readonly row: AutomationJobTargetResult }) {
  const needsReview = automationJobTargetResultNeedsReview(row);
  const isSkipped = row.evidence === 'matched' && row.status === 'skipped';
  const statusText = automationJobTargetResultStatus(row);

  if (needsReview && !isSkipped) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-danger bg-danger-surface px-2 py-0.5 text-[11px] font-medium text-primary">
        <AlertCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-danger" />
        <span>{statusText}</span>
      </span>
    );
  }
  if (isSkipped) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-warn-border bg-warn-surface px-2 py-0.5 text-[11px] font-medium text-primary">
        <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-warn" />
        <span>{statusText}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-success-border bg-success-surface px-2 py-0.5 text-[11px] font-medium text-primary">
      <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-success" />
      <span>{statusText}</span>
    </span>
  );
}

function TargetPreviewLayer({
  alt,
  url,
  meta,
  frameStyle,
  patch,
  patchCanvas,
  pixelated,
  onNaturalSize,
}: {
  readonly alt: string;
  readonly url: string;
  readonly meta: VersionReviewMetadata | undefined;
  readonly frameStyle: CSSProperties | undefined;
  readonly patch: DetailPatchRect | null;
  readonly patchCanvas: RefObject<HTMLCanvasElement>;
  readonly pixelated: boolean;
  readonly onNaturalSize: (width: number, height: number) => void;
}) {
  const positioned = meta !== undefined && frameStyle !== undefined;
  return (
    <div
      className="pointer-events-none absolute left-0 top-0 origin-top-left"
      data-batch-compare-layer="true"
      style={
        positioned
          ? frameStyle
          : { inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }
      }
    >
      <img
        alt={alt}
        className={positioned ? 'block h-full w-full max-w-none' : 'h-full w-full object-contain'}
        draggable={false}
        onLoad={(event) => {
          const img = event.currentTarget;
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            onNaturalSize(img.naturalWidth, img.naturalHeight);
          }
        }}
        src={url}
        style={pixelated ? { imageRendering: 'pixelated' } : undefined}
      />
      <canvas
        aria-hidden="true"
        className="pointer-events-none absolute block max-w-none"
        data-batch-compare-detail-patch={patch ? 'ready' : undefined}
        height={0}
        hidden={!positioned || patch === null}
        ref={patchCanvas}
        style={
          positioned && meta && patch
            ? {
                left: `${((patch.x / meta.width) * 100).toFixed(4)}%`,
                top: `${((patch.y / meta.height) * 100).toFixed(4)}%`,
                width: `${((patch.width / meta.width) * 100).toFixed(4)}%`,
                height: `${((patch.height / meta.height) * 100).toFixed(4)}%`,
                imageRendering: pixelated ? 'pixelated' : undefined,
              }
            : undefined
        }
        width={0}
      />
    </div>
  );
}

export function BatchTargetSplitCompareDialog({
  open,
  row,
  urls,
  previewRecord,
  nativeSource,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
  onClose,
  onBack,
}: BatchTargetSplitCompareDialogProps) {
  const surfaceRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const hidden: { element: HTMLElement; inert: boolean; ariaHidden: string | null }[] = [];
    let branch = surfaceRef.current;
    // Comparison replaces the grid inside its one dialog; keyboard focus stays on the visible view.
    while (branch?.parentElement && branch.getAttribute('role') !== 'dialog') {
      for (const sibling of branch.parentElement.children) {
        if (sibling === branch || !(sibling instanceof HTMLElement)) continue;
        hidden.push({ element: sibling, inert: sibling.inert, ariaHidden: sibling.getAttribute('aria-hidden') });
        sibling.inert = true;
        sibling.setAttribute('aria-hidden', 'true');
      }
      branch = branch.parentElement;
    }
    return () => {
      for (const entry of hidden) {
        entry.element.inert = entry.inert;
        if (entry.ariaHidden === null) entry.element.removeAttribute('aria-hidden');
        else entry.element.setAttribute('aria-hidden', entry.ariaHidden);
      }
    };
  }, [open]);
  const [mode, setMode] = useState<BatchCompareMode>('split');
  const [naturalDims, setNaturalDims] = useState<{ ordinal: number; width: number; height: number } | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  const canSplit = Boolean(urls.beforeUrl && urls.afterUrl);
  const effectiveMode: BatchCompareMode =
    mode === 'split' && !canSplit ? 'side-by-side' : mode;

  const fallbackDims = row && naturalDims?.ordinal === row.ordinal ? naturalDims : null;
  const rawWidth = previewRecord?.width ?? nativeSource?.width ?? fallbackDims?.width ?? 0;
  const rawHeight = previewRecord?.height ?? nativeSource?.height ?? fallbackDims?.height ?? 0;
  const meta: VersionReviewMetadata | undefined =
    rawWidth > 0 && rawHeight > 0
      ? { width: rawWidth, height: rawHeight, fidelity: 'flattened' }
      : undefined;

  const viewport = useVersionReviewViewport({
    headTileId: nativeSource?.afterTileId ?? '',
    versionTileId: nativeSource?.beforeTileId ?? '',
    headPreview: urls.afterUrl && meta ? { status: 'ready', metadata: meta } : { status: 'loading' },
    versionPreview: urls.beforeUrl && meta ? { status: 'ready', metadata: meta } : { status: 'loading' },
    current: () => openRef.current,
    prepare: (task) => {
      void task();
    },
    layoutKey: `${effectiveMode}:${(row?.ordinal ?? -1).toString()}`,
  });

  const prevOrdinalRef = useRef<number | null>(row?.ordinal ?? null);
  const { setZoomToFit } = viewport;
  useLayoutEffect(() => {
    const nextOrdinal = row?.ordinal ?? null;
    if (nextOrdinal !== prevOrdinalRef.current) {
      prevOrdinalRef.current = nextOrdinal;
      setZoomToFit();
    }
  }, [row?.ordinal, setZoomToFit]);

  useLayoutEffect(() => {
    viewport.repaintPatches();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Repaint only when layout mode swaps stage elements.
  }, [effectiveMode]);

  if (!row) return null;

  const needsReview = automationJobTargetResultNeedsReview(row);
  const reason = automationJobTargetResultReason(row);
  const hasAnyPreview = Boolean(urls.beforeUrl || urls.afterUrl);
  const pannable = viewport.zoomMode !== 'fit';
  const pixelated = viewport.effectiveScale > 1.05;
  const frameStyle = viewport.frameTransform(meta);

  const recordNaturalSize = (width: number, height: number) => {
    setNaturalDims((current) =>
      current?.ordinal === row.ordinal && current.width === width && current.height === height
        ? current
        : { ordinal: row.ordinal, width, height },
    );
  };

  return (
    <section
          ref={surfaceRef}
          aria-label={COPY.compareDialogTitle(row.ordinal + 1, row.name)}
          className="fixed inset-0 z-[60] flex flex-col overflow-hidden bg-panel text-primary outline-none"
          data-batch-compare-detail-state={viewport.detailState}
          data-batch-target-compare-dialog="true"
          data-gimpshop-focus-layer="true"
        >
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-panel-raised px-4 py-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="truncate text-[14px] font-medium text-primary">
                {COPY.compareDialogTitle(row.ordinal + 1, row.name)}
              </h2>
              <BatchTargetStatusBadge row={row} />
              <span className="numeric text-[11px] text-secondary">
                {COPY.downloadCountBadge(row.downloadRequestCount)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                aria-label={COPY.compareModeLabel}
                className="inline-flex items-center gap-0.5 rounded bg-inset p-0.5"
                role="group"
              >
                <button
                  aria-pressed={effectiveMode === 'split'}
                  className={`${SEGMENT_BUTTON} ${effectiveMode === 'split' ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
                  disabled={!canSplit}
                  onClick={() => setMode('split')}
                  type="button"
                >
                  <SplitSquareHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
                  {COPY.compareSplit}
                </button>
                <button
                  aria-pressed={effectiveMode === 'side-by-side'}
                  className={`${SEGMENT_BUTTON} ${effectiveMode === 'side-by-side' ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
                  onClick={() => setMode('side-by-side')}
                  type="button"
                >
                  <Columns2 aria-hidden="true" className="h-3.5 w-3.5" />
                  {COPY.compareSideBySide}
                </button>
                <button
                  aria-pressed={effectiveMode === 'before'}
                  className={`${SEGMENT_BUTTON} ${effectiveMode === 'before' ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
                  onClick={() => setMode('before')}
                  type="button"
                >
                  {COPY.compareBeforeOnly}
                </button>
                <button
                  aria-pressed={effectiveMode === 'after'}
                  className={`${SEGMENT_BUTTON} ${effectiveMode === 'after' ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
                  onClick={() => setMode('after')}
                  type="button"
                >
                  {COPY.compareAfterOnly}
                </button>
              </div>

              <div
                aria-label={COPY.zoomGroupLabel}
                className="inline-flex items-center gap-0.5 rounded bg-inset p-0.5"
                role="group"
              >
                <button
                  aria-label={COPY.zoomOut}
                  className={SEGMENT_BUTTON}
                  disabled={!hasAnyPreview || !meta}
                  onClick={() => viewport.stepZoom(-1)}
                  type="button"
                >
                  <Minus aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
                <span
                  className="numeric min-w-[4.25rem] px-1 text-center text-[11px] font-medium text-primary"
                  data-batch-compare-zoom-readout="true"
                >
                  {COPY.zoomPercent(viewport.effectiveScale, viewport.zoomMode === 'fit')}
                </span>
                <button
                  aria-label={COPY.zoomIn}
                  className={SEGMENT_BUTTON}
                  disabled={!hasAnyPreview || !meta}
                  onClick={() => viewport.stepZoom(1)}
                  type="button"
                >
                  <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
                <button
                  aria-pressed={viewport.zoomMode === 'fit'}
                  className={`${SEGMENT_BUTTON} ${viewport.zoomMode === 'fit' ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
                  disabled={!hasAnyPreview || !meta}
                  onClick={viewport.setZoomToFit}
                  type="button"
                >
                  {COPY.fit}
                </button>
                <button
                  aria-pressed={viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 1) < 0.01}
                  className={`${SEGMENT_BUTTON} numeric ${viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 1) < 0.01 ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
                  data-batch-compare-zoom-100="true"
                  disabled={!hasAnyPreview || !meta}
                  onClick={() => viewport.setZoomScale(1)}
                  type="button"
                >
                  {COPY.actualSize}
                </button>
                <button
                  aria-pressed={viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 2) < 0.01}
                  className={`${SEGMENT_BUTTON} numeric ${viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 2) < 0.01 ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
                  disabled={!hasAnyPreview || !meta}
                  onClick={() => viewport.setZoomScale(2)}
                  type="button"
                >
                  {COPY.doubleSize}
                </button>
                {viewport.isPanned ? (
                  <button className={SEGMENT_BUTTON} onClick={viewport.resetPan} type="button">
                    {COPY.centerView}
                  </button>
                ) : null}
              </div>

              <div className="flex items-center gap-1">
                <button
                  aria-label={COPY.previousTarget}
                  className={CONTROL_BUTTON}
                  disabled={!hasPrevious}
                  onClick={onPrevious}
                  type="button"
                >
                  <ChevronLeft aria-hidden="true" className="h-4 w-4" />
                </button>
                <button
                  aria-label={COPY.nextTarget}
                  className={CONTROL_BUTTON}
                  disabled={!hasNext}
                  onClick={onNext}
                  type="button"
                >
                  <ChevronRight aria-hidden="true" className="h-4 w-4" />
                </button>
              </div>

              <button className={CONTROL_BUTTON} onClick={onBack} type="button">{COPY.gridView}</button>
                <button autoFocus aria-label={COPY.close} className={CONTROL_BUTTON} onClick={onClose} type="button">
                  <X aria-hidden="true" className="h-4 w-4" />
                </button>
            </div>
          </header>

          <p className="sr-only">
            {COPY.compareDialogDescription}
          </p>

          {needsReview || reason !== COPY.noReason ? (
            <div
              className={`shrink-0 border-b px-4 py-2 text-[12px] text-primary ${
                needsReview && !(row.evidence === 'matched' && row.status === 'skipped')
                  ? 'border-danger bg-danger-surface'
                  : needsReview
                    ? 'border-warn-border bg-warn-surface'
                    : 'border-border bg-panel'
              }`}
              role="status"
            >
              {reason}
            </div>
          ) : null}

          <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
            {effectiveMode === 'split' && urls.beforeUrl && urls.afterUrl ? (
              <>
                <div
                  aria-label={COPY.compareModeLabel}
                  className={`focus-ring relative min-h-0 flex-1 select-none overflow-hidden rounded border border-border bg-canvas ${
                    pannable ? 'cursor-grab active:cursor-grabbing' : 'cursor-ew-resize'
                  }`}
                  data-batch-compare-split-stage="true"
                  data-batch-compare-stage="split"
                  onKeyDown={viewport.handleStageKeyDown}
                  onPointerCancel={viewport.handlePointerUp}
                  onPointerDown={pannable ? viewport.handlePanPointerDown : viewport.handleSplitPointerDown}
                  onPointerMove={viewport.handlePointerMove}
                  onPointerUp={viewport.handlePointerUp}
                  onWheel={viewport.handleStageWheel}
                  ref={viewport.stageRef}
                  role="region"
                  style={CHECKERBOARD_STYLE}
                  tabIndex={0}
                >
                  <TargetPreviewLayer
                    alt={`${COPY.after} — ${row.name}`}
                    frameStyle={frameStyle}
                    meta={meta}
                    onNaturalSize={recordNaturalSize}
                    patch={viewport.headPatch}
                    patchCanvas={viewport.headPatchCanvas}
                    pixelated={pixelated}
                    url={urls.afterUrl}
                  />
                  <div
                    className="pointer-events-none absolute inset-0 overflow-hidden"
                    data-batch-compare-before-clip="true"
                    style={{ clipPath: `inset(0 ${(100 - viewport.splitPercent).toFixed(2)}% 0 0)` }}
                  >
                    <TargetPreviewLayer
                      alt={`${COPY.before} — ${row.name}`}
                      frameStyle={frameStyle}
                      meta={meta}
                      onNaturalSize={recordNaturalSize}
                      patch={viewport.versionPatch}
                      patchCanvas={viewport.versionPatchCanvas}
                      pixelated={pixelated}
                      url={urls.beforeUrl}
                    />
                  </div>
                  <div
                    aria-hidden="true"
                    className="absolute inset-y-0 z-10 w-6 -translate-x-1/2 cursor-ew-resize"
                    data-batch-compare-split-divider="true"
                    onPointerDown={viewport.handleSplitPointerDown}
                    style={{ left: `${viewport.splitPercent.toFixed(2)}%` }}
                  >
                    <div className="mx-auto h-full w-0.5 bg-primary shadow-sm" />
                    <div className="absolute left-1/2 top-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-control bg-panel-raised text-[11px] text-primary shadow-md">
                      ↔
                    </div>
                  </div>
                  <span className="pointer-events-none absolute left-3 top-3 z-10 rounded border border-border bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-primary">
                    {COPY.before}
                  </span>
                  <span className="pointer-events-none absolute right-3 top-3 z-10 rounded border border-border bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-primary">
                    {COPY.after}
                  </span>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-2">
                  <div className="flex min-w-[200px] flex-1 items-center gap-3">
                    <span className="text-[11px] font-medium text-secondary">{COPY.before}</span>
                    <input
                      aria-label={COPY.splitSliderLabel}
                      aria-valuetext={COPY.splitValueText(viewport.splitPercent)}
                      className="focus-ring h-7 flex-1 accent-accent"
                      max={100}
                      min={0}
                      onChange={(event) => viewport.setSplitPercent(clampPercent(Number(event.currentTarget.value)))}
                      type="range"
                      value={Math.round(viewport.splitPercent)}
                    />
                    <span className="text-[11px] font-medium text-secondary">{COPY.after}</span>
                  </div>
                  {pannable ? (
                    <span className="text-[11px] text-secondary">{COPY.panHint}</span>
                  ) : null}
                </div>
              </>
            ) : effectiveMode === 'side-by-side' ? (
              <>
                <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
                  <div
                    aria-label={COPY.before}
                    className={`focus-ring relative flex min-h-0 select-none items-center justify-center overflow-hidden rounded border border-border bg-canvas ${
                      pannable ? 'cursor-grab active:cursor-grabbing' : ''
                    }`}
                    data-batch-compare-stage="before"
                    onKeyDown={viewport.handleStageKeyDown}
                    onPointerCancel={viewport.handlePointerUp}
                    onPointerDown={viewport.handlePanPointerDown}
                    onPointerMove={viewport.handlePointerMove}
                    onPointerUp={viewport.handlePointerUp}
                    onWheel={viewport.handleStageWheel}
                    ref={viewport.stageRef}
                    role="region"
                    style={CHECKERBOARD_STYLE}
                    tabIndex={0}
                  >
                    {urls.beforeUrl ? (
                      <TargetPreviewLayer
                        alt={`${COPY.before} — ${row.name}`}
                        frameStyle={frameStyle}
                        meta={meta}
                        onNaturalSize={recordNaturalSize}
                        patch={viewport.versionPatch}
                        patchCanvas={viewport.versionPatchCanvas}
                        pixelated={pixelated}
                        url={urls.beforeUrl}
                      />
                    ) : (
                      <p className="p-4 text-[12px] text-on-canvas">{COPY.noBeforePreview}</p>
                    )}
                    <span className="pointer-events-none absolute left-3 top-3 z-10 rounded border border-border bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-primary">
                      {COPY.before}
                    </span>
                  </div>
                  <div
                    aria-label={COPY.after}
                    className={`focus-ring relative flex min-h-0 select-none items-center justify-center overflow-hidden rounded border bg-canvas ${
                      needsReview ? 'border-danger' : 'border-border'
                    } ${pannable ? 'cursor-grab active:cursor-grabbing' : ''}`}
                    data-batch-compare-stage="after"
                    onKeyDown={viewport.handleStageKeyDown}
                    onPointerCancel={viewport.handlePointerUp}
                    onPointerDown={viewport.handlePanPointerDown}
                    onPointerMove={viewport.handlePointerMove}
                    onPointerUp={viewport.handlePointerUp}
                    onWheel={viewport.handleStageWheel}
                    role="region"
                    style={CHECKERBOARD_STYLE}
                    tabIndex={0}
                  >
                    {urls.afterUrl ? (
                      <TargetPreviewLayer
                        alt={`${COPY.after} — ${row.name}`}
                        frameStyle={frameStyle}
                        meta={meta}
                        onNaturalSize={recordNaturalSize}
                        patch={viewport.headPatch}
                        patchCanvas={viewport.headPatchCanvas}
                        pixelated={pixelated}
                        url={urls.afterUrl}
                      />
                    ) : (
                      <p className="p-4 text-[13px] font-medium text-on-canvas">{COPY.noAfterPreview}</p>
                    )}
                    <span className="pointer-events-none absolute left-3 top-3 z-10 rounded border border-border bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-primary">
                      {COPY.after}
                    </span>
                  </div>
                </div>
                {pannable ? (
                  <p className="shrink-0 px-1 text-[11px] text-secondary">{COPY.panHint}</p>
                ) : null}
              </>
            ) : (
              <>
                <div
                  aria-label={effectiveMode === 'before' ? COPY.before : COPY.after}
                  className={`focus-ring relative flex min-h-0 flex-1 select-none items-center justify-center overflow-hidden rounded border border-border bg-canvas ${
                    pannable ? 'cursor-grab active:cursor-grabbing' : ''
                  }`}
                  data-batch-compare-stage={effectiveMode}
                  onKeyDown={viewport.handleStageKeyDown}
                  onPointerCancel={viewport.handlePointerUp}
                  onPointerDown={viewport.handlePanPointerDown}
                  onPointerMove={viewport.handlePointerMove}
                  onPointerUp={viewport.handlePointerUp}
                  onWheel={viewport.handleStageWheel}
                  ref={viewport.stageRef}
                  role="region"
                  style={CHECKERBOARD_STYLE}
                  tabIndex={0}
                >
                  {effectiveMode === 'before' ? (
                    urls.beforeUrl ? (
                      <TargetPreviewLayer
                        alt={`${COPY.before} — ${row.name}`}
                        frameStyle={frameStyle}
                        meta={meta}
                        onNaturalSize={recordNaturalSize}
                        patch={viewport.versionPatch}
                        patchCanvas={viewport.versionPatchCanvas}
                        pixelated={pixelated}
                        url={urls.beforeUrl}
                      />
                    ) : (
                      <p className="p-4 text-[12px] text-on-canvas">{COPY.noBeforePreview}</p>
                    )
                  ) : urls.afterUrl ? (
                    <TargetPreviewLayer
                      alt={`${COPY.after} — ${row.name}`}
                      frameStyle={frameStyle}
                      meta={meta}
                      onNaturalSize={recordNaturalSize}
                      patch={viewport.headPatch}
                      patchCanvas={viewport.headPatchCanvas}
                      pixelated={pixelated}
                      url={urls.afterUrl}
                    />
                  ) : (
                    <p className="p-4 text-[12px] text-on-canvas">{COPY.noAfterPreview}</p>
                  )}
                  <span className="pointer-events-none absolute left-3 top-3 z-10 rounded border border-border bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-primary">
                    {effectiveMode === 'before' ? COPY.before : COPY.after}
                  </span>
                </div>
                {pannable ? (
                  <p className="shrink-0 px-1 text-[11px] text-secondary">{COPY.panHint}</p>
                ) : null}
              </>
            )}
          </div>
    </section>
  );
}
