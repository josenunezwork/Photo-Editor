import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { AlertCircle, AlertTriangle, Maximize2 } from 'lucide-react';

import type { BatchResultPreviewRecord } from '@/lib/automation/project/jobs/batchResultPreviews';
import type { AutomationJobTargetResult } from '@/lib/automation/project/jobs/targetResultsSnapshot';
import type { BatchTargetNativeSource } from '@/ui/automation/jobs/useAutomationJobTargetResults';
import { isLibraryThumbnailReference, storedThumbnailMimeType } from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';

import {
  BatchTargetSplitCompareDialog,
  BatchTargetStatusBadge,
  type BatchTargetPreviewUrls,
} from './BatchTargetSplitCompareDialog';
import {
  automationJobTargetResultShownReason,
} from '@/ui/automation/jobs/automationJobTargetResultsCopy';
import { TARGET_RESULTS_REVIEW_COPY as COPY } from './targetResultsLabels';
import { automationJobTargetResultNeedsReview } from '@/ui/automation/jobs/automationJobTargetResults';

const CHECKERBOARD_STYLE: CSSProperties = {
  backgroundImage:
    'conic-gradient(var(--checker-tint) 25%, transparent 0 50%, var(--checker-tint) 0 75%, transparent 0)',
  backgroundSize: '12px 12px',
};

function usePagePreviewUrls(
  rows: readonly AutomationJobTargetResult[],
  previews: ReadonlyMap<number, BatchResultPreviewRecord> | undefined,
  fallbackBeforeUrls: ReadonlyMap<number, string> | undefined,
): ReadonlyMap<number, BatchTargetPreviewUrls> {
  const [objectUrls, setObjectUrls] = useState<ReadonlyMap<number, BatchTargetPreviewUrls>>(
    () => new Map(),
  );

  const rowOrdinalsKey = useMemo(() => rows.map((row) => row.ordinal).join(','), [rows]);

  useEffect(() => {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return undefined;
    }
    const created: string[] = [];
    const next = new Map<number, BatchTargetPreviewUrls>();
    const storedBefore = new Map<number, string>();
    let active = true;

    for (const row of rows) {
      const record = previews?.get(row.ordinal);
      let beforeUrl: string | null = null;
      let afterUrl: string | null = null;
      if (record?.beforeBlob) {
        beforeUrl = URL.createObjectURL(record.beforeBlob);
        created.push(beforeUrl);
      } else {
        beforeUrl = fallbackBeforeUrls?.get(row.ordinal) ?? null;
        // A stored Library thumbnail is read only for the rows on this page.
        if (isLibraryThumbnailReference(beforeUrl)) {
          storedBefore.set(row.ordinal, beforeUrl);
          beforeUrl = null;
        }
      }
      if (record?.afterBlob) {
        afterUrl = URL.createObjectURL(record.afterBlob);
        created.push(afterUrl);
      }
      next.set(row.ordinal, { beforeUrl, afterUrl });
    }
    setObjectUrls(next);
    if (storedBefore.size > 0) {
      void readLibraryThumbnailRecords([...storedBefore.values()]).then((records) => {
        if (!active) return;
        const resolved = new Map(next);
        for (const [ordinal, reference] of storedBefore) {
          const record = records.get(reference);
          if (!record) continue;
          const url = URL.createObjectURL(new Blob([record.bytes], { type: storedThumbnailMimeType(record) }));
          created.push(url);
          resolved.set(ordinal, { beforeUrl: url, afterUrl: next.get(ordinal)?.afterUrl ?? null });
        }
        setObjectUrls(resolved);
      }).catch(() => undefined);
    }

    return () => {
      active = false;
      for (const url of created) {
        URL.revokeObjectURL(url);
      }
    };
  }, [fallbackBeforeUrls, previews, rowOrdinalsKey, rows]);

  return objectUrls;
}

export function BatchTargetResultsGrid({
  rows,
  previews,
  fallbackBeforeUrls,
  targetSources,
  onCloseReview,
}: {
  readonly onCloseReview?: () => void;
  readonly rows: readonly AutomationJobTargetResult[];
  readonly previews?: ReadonlyMap<number, BatchResultPreviewRecord>;
  readonly fallbackBeforeUrls?: ReadonlyMap<number, string>;
  readonly targetSources?: ReadonlyMap<number, BatchTargetNativeSource>;
}) {
  const urlsByOrdinal = usePagePreviewUrls(rows, previews, fallbackBeforeUrls);
  const [activeOrdinal, setActiveOrdinal] = useState<number | null>(null);

  const activeIndex =
    activeOrdinal === null ? -1 : rows.findIndex((row) => row.ordinal === activeOrdinal);
  const activeRow = activeIndex >= 0 ? rows[activeIndex] ?? null : null;
  const activeUrls =
    (activeRow ? urlsByOrdinal.get(activeRow.ordinal) : undefined) ?? {
      beforeUrl: null,
      afterUrl: null,
    };

  return (
    <>
      <div
        style={activeRow ? { display: 'none' } : undefined}
        aria-label={COPY.gridView}
        className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5"
        data-batch-target-results-grid="true"
        role="region"
      >
        {rows.map((row) => {
          const needsReview = automationJobTargetResultNeedsReview(row);
          const isSkipped = row.evidence === 'matched' && row.status === 'skipped';
          const isFailure = needsReview && !isSkipped;
          const urls = urlsByOrdinal.get(row.ordinal) ?? { beforeUrl: null, afterUrl: null };
          // The card is one button, so the saved text waits in the comparison it opens.
          const reason = automationJobTargetResultShownReason(row).text;

          const cardFrameClass = isFailure
            ? 'border-2 border-danger bg-danger-surface'
            : isSkipped
              ? 'border-2 border-warn-border bg-warn-surface'
              : 'border border-border bg-panel-raised';

          return (
            <article
              className={`flex min-w-0 flex-col rounded p-2 transition-colors duration-150 ease-pro ${cardFrameClass}`}
              data-batch-target-card={row.ordinal.toString()}
              data-batch-target-flagged={needsReview ? 'true' : undefined}
              key={row.ordinal}
            >
              <button
                aria-label={COPY.compareCardAction(row.name)}
                className="group focus-ring flex flex-col gap-2 rounded text-left"
                onClick={() => setActiveOrdinal(row.ordinal)}
                type="button"
              >
                <div className="grid grid-cols-2 gap-1.5">
                  <div
                    className="relative aspect-[4/3] overflow-hidden rounded border border-border bg-canvas"
                    style={CHECKERBOARD_STYLE}
                  >
                    {urls.beforeUrl ? (
                      <img
                        alt={`${COPY.before} — ${row.name}`}
                        className="h-full w-full object-contain"
                        loading="lazy"
                        src={urls.beforeUrl}
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center p-2 text-center text-[11px] text-on-canvas">
                        {COPY.noBeforePreview}
                      </div>
                    )}
                    <span className="pointer-events-none absolute left-1 top-1 rounded border border-border bg-panel-raised px-1.5 py-0.5 text-[11px] font-medium text-primary">
                      {COPY.before}
                    </span>
                  </div>

                  <div
                    className={`relative aspect-[4/3] overflow-hidden rounded border bg-canvas ${
                      isFailure
                        ? 'border-danger'
                        : isSkipped
                          ? 'border-warn-border'
                          : 'border-border'
                    }`}
                    style={CHECKERBOARD_STYLE}
                  >
                    {urls.afterUrl ? (
                      <img
                        alt={`${COPY.after} — ${row.name}`}
                        className="h-full w-full object-contain"
                        loading="lazy"
                        src={urls.afterUrl}
                      />
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center gap-1 p-2 text-center">
                        {isFailure ? (
                          <AlertCircle aria-hidden="true" className="h-4 w-4 text-danger" />
                        ) : isSkipped ? (
                          <AlertTriangle aria-hidden="true" className="h-4 w-4 text-warn" />
                        ) : null}
                        <span className="text-[11px] text-on-canvas">{COPY.noAfterPreview}</span>
                      </div>
                    )}
                    <span className="pointer-events-none absolute left-1 top-1 rounded border border-border bg-panel-raised px-1.5 py-0.5 text-[11px] font-medium text-primary">
                      {COPY.after}
                    </span>
                    <span className="pointer-events-none absolute bottom-1 right-1 inline-flex items-center gap-1 rounded border border-border bg-panel-raised px-1.5 py-0.5 text-[11px] text-secondary opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                      <Maximize2 aria-hidden="true" className="h-2.5 w-2.5" />
                      {COPY.compareHint}
                    </span>
                  </div>
                </div>

                <div className="flex min-w-0 items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] font-medium text-primary">
                      <span className="numeric mr-1 text-secondary">
                        #{(row.ordinal + 1).toLocaleString()}
                      </span>
                      {row.name}
                    </p>
                    <p className="numeric mt-0.5 text-[11px] text-secondary">
                      {COPY.downloadCountBadge(row.downloadRequestCount)}
                    </p>
                  </div>
                  <BatchTargetStatusBadge row={row} />
                </div>

                {needsReview || reason !== COPY.noReason ? (
                  <p className="line-clamp-2 break-words rounded border border-border bg-panel px-2 py-1 text-[11px] leading-4 text-primary">
                    {reason}
                  </p>
                ) : null}
              </button>
            </article>
          );
        })}
      </div>

      <BatchTargetSplitCompareDialog
        hasNext={activeIndex >= 0 && activeIndex < rows.length - 1}
        hasPrevious={activeIndex > 0}
        nativeSource={activeRow ? targetSources?.get(activeRow.ordinal) : undefined}
        onBack={() => {
          setActiveOrdinal(null);
          requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-batch-target-card="${activeOrdinal}"] button`)?.focus({ preventScroll: true }));
        }}
        onClose={onCloseReview ?? (() => setActiveOrdinal(null))}
        onNext={() => {
          const nextRow = rows[activeIndex + 1];
          if (nextRow) setActiveOrdinal(nextRow.ordinal);
        }}
        onPrevious={() => {
          const prevRow = rows[activeIndex - 1];
          if (prevRow) setActiveOrdinal(prevRow.ordinal);
        }}
        open={activeRow !== null}
        previewRecord={activeRow ? previews?.get(activeRow.ordinal) : undefined}
        row={activeRow}
        urls={activeUrls}
      />
    </>
  );
}
