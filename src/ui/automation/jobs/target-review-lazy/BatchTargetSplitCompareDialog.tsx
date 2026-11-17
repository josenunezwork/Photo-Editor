import { useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns2,
  SplitSquareHorizontal,
  X,
} from 'lucide-react';

import type { AutomationJobTargetResult } from '@/lib/automation/project/jobs/targetResultsSnapshot';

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
  readonly hasPrevious: boolean;
  readonly hasNext: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  readonly onClose: () => void;
}

const CHECKERBOARD_STYLE: CSSProperties = {
  backgroundImage:
    'conic-gradient(var(--checker-tint) 25%, transparent 0 50%, var(--checker-tint) 0 75%, transparent 0)',
  backgroundSize: '16px 16px',
};

const CONTROL_BUTTON =
  'focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:min-h-11';
const SEGMENT_BUTTON =
  'focus-ring inline-flex min-h-7 items-center justify-center gap-1 rounded px-2.5 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-hover [@media(pointer:coarse)]:min-h-11';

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

export function BatchTargetSplitCompareDialog({
  open,
  row,
  urls,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
  onClose,
}: BatchTargetSplitCompareDialogProps) {
  const [mode, setMode] = useState<BatchCompareMode>('split');
  const [splitPercent, setSplitPercent] = useState(50);
  const draggingPointerRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  if (!row) return null;

  const needsReview = automationJobTargetResultNeedsReview(row);
  const reason = automationJobTargetResultReason(row);
  const canSplit = Boolean(urls.beforeUrl && urls.afterUrl);
  const effectiveMode: BatchCompareMode =
    mode === 'split' && !canSplit ? 'side-by-side' : mode;

  const updateSplitFromClientX = (clientX: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width > 0) {
      setSplitPercent(clampPercent(((clientX - rect.left) / rect.width) * 100));
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || effectiveMode !== 'split') return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    draggingPointerRef.current = event.pointerId;
    updateSplitFromClientX(event.clientX);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (draggingPointerRef.current !== event.pointerId) return;
    updateSplitFromClientX(event.clientX);
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (draggingPointerRef.current === event.pointerId) {
      draggingPointerRef.current = null;
    }
  };

  return (
    <Dialog.Root
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      open={open}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/70" />
        <Dialog.Content
          className="fixed inset-0 z-[60] flex flex-col overflow-hidden border border-border bg-panel text-primary shadow-2xl shadow-black/50 outline-none sm:inset-auto sm:left-1/2 sm:top-1/2 sm:h-[calc(100dvh-32px)] sm:w-[min(1340px,calc(100vw-32px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-panel"
          data-batch-target-compare-dialog="true"
          data-gimpshop-focus-layer="true"
        >
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-panel-raised px-4 py-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Dialog.Title className="truncate text-[14px] font-medium text-primary">
                {COPY.compareDialogTitle(row.ordinal + 1, row.name)}
              </Dialog.Title>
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
                  className={`${SEGMENT_BUTTON} ${effectiveMode === 'split' ? 'bg-panel-raised font-medium' : 'text-secondary'} disabled:opacity-40`}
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

              <Dialog.Close asChild>
                <button aria-label={COPY.close} className={CONTROL_BUTTON} type="button">
                  <X aria-hidden="true" className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
          </header>

          <Dialog.Description className="sr-only">
            {COPY.compareDialogDescription}
          </Dialog.Description>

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
                  className="relative min-h-0 flex-1 cursor-ew-resize select-none overflow-hidden rounded border border-border bg-canvas"
                  data-batch-compare-split-stage="true"
                  onPointerCancel={handlePointerUp}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  ref={stageRef}
                  style={CHECKERBOARD_STYLE}
                >
                  <img
                    alt={`${COPY.after} — ${row.name}`}
                    className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                    draggable={false}
                    src={urls.afterUrl}
                  />
                  <div
                    className="pointer-events-none absolute inset-0 overflow-hidden"
                    data-batch-compare-before-clip="true"
                    style={{ clipPath: `inset(0 ${(100 - splitPercent).toFixed(2)}% 0 0)` }}
                  >
                    <img
                      alt={`${COPY.before} — ${row.name}`}
                      className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                      draggable={false}
                      src={urls.beforeUrl}
                    />
                  </div>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 z-10 w-6 -translate-x-1/2"
                    data-batch-compare-split-divider="true"
                    style={{ left: `${splitPercent.toFixed(2)}%` }}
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
                <div className="flex shrink-0 items-center gap-3 px-2">
                  <span className="text-[11px] font-medium text-secondary">{COPY.before}</span>
                  <input
                    aria-label={COPY.splitSliderLabel}
                    aria-valuetext={COPY.splitValueText(splitPercent)}
                    className="focus-ring h-7 flex-1 accent-accent"
                    max={100}
                    min={0}
                    onChange={(event) => setSplitPercent(clampPercent(Number(event.currentTarget.value)))}
                    type="range"
                    value={Math.round(splitPercent)}
                  />
                  <span className="text-[11px] font-medium text-secondary">{COPY.after}</span>
                </div>
              </>
            ) : effectiveMode === 'side-by-side' ? (
              <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
                <div
                  className="relative flex min-h-0 items-center justify-center overflow-hidden rounded border border-border bg-canvas"
                  style={CHECKERBOARD_STYLE}
                >
                  {urls.beforeUrl ? (
                    <img
                      alt={`${COPY.before} — ${row.name}`}
                      className="h-full w-full object-contain"
                      src={urls.beforeUrl}
                    />
                  ) : (
                    <p className="p-4 text-[12px] text-on-canvas">{COPY.noBeforePreview}</p>
                  )}
                  <span className="pointer-events-none absolute left-3 top-3 rounded border border-border bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-primary">
                    {COPY.before}
                  </span>
                </div>
                <div
                  className={`relative flex min-h-0 items-center justify-center overflow-hidden rounded border bg-canvas ${
                    needsReview ? 'border-danger' : 'border-border'
                  }`}
                  style={CHECKERBOARD_STYLE}
                >
                  {urls.afterUrl ? (
                    <img
                      alt={`${COPY.after} — ${row.name}`}
                      className="h-full w-full object-contain"
                      src={urls.afterUrl}
                    />
                  ) : (
                    <p className="p-4 text-[13px] font-medium text-on-canvas">{COPY.noAfterPreview}</p>
                  )}
                  <span className="pointer-events-none absolute left-3 top-3 rounded border border-border bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-primary">
                    {COPY.after}
                  </span>
                </div>
              </div>
            ) : (
              <div
                className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded border border-border bg-canvas"
                style={CHECKERBOARD_STYLE}
              >
                {effectiveMode === 'before' ? (
                  urls.beforeUrl ? (
                    <img
                      alt={`${COPY.before} — ${row.name}`}
                      className="h-full w-full object-contain"
                      src={urls.beforeUrl}
                    />
                  ) : (
                    <p className="p-4 text-[12px] text-on-canvas">{COPY.noBeforePreview}</p>
                  )
                ) : urls.afterUrl ? (
                  <img
                    alt={`${COPY.after} — ${row.name}`}
                    className="h-full w-full object-contain"
                    src={urls.afterUrl}
                  />
                ) : (
                  <p className="p-4 text-[12px] text-on-canvas">{COPY.noAfterPreview}</p>
                )}
                <span className="pointer-events-none absolute left-3 top-3 rounded border border-border bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-primary">
                  {effectiveMode === 'before' ? COPY.before : COPY.after}
                </span>
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
