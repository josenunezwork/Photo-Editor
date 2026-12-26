import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';

import { formatExportBytes } from '@/lib/export/exportByteText';
import { formatByteSavingsPercent } from '@/lib/export/convertPhotos/convertPhotosModel';
import { decodeOriginalForCompare } from '@/lib/export/convertPhotos/convertPhotosPool';
import { BUTTON_GHOST, BUTTON_ICON } from '@/ui/primitives/buttonStyles';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { CONVERT_PHOTOS_COPY as COPY } from './convertPhotosCopy';

export interface ComparePhotoItem {
  readonly file: File;
  readonly outputName: string;
  readonly outputBlob: Blob;
  readonly previewBlob?: Blob;
  readonly isPdfPage?: boolean;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly hasTransparency: boolean;
  readonly flattenedTransparency: boolean;
  readonly fittedQuality: number | null;
  readonly resizedForCap: boolean;
  readonly overCap: boolean;
  readonly hadExif?: boolean;
  readonly exifPreserved?: boolean;
}

export interface ConvertPhotosCompareProps {
  readonly item: ComparePhotoItem;
  readonly position: number;
  readonly total: number;
  readonly maxKb?: number;
  readonly stale?: boolean;
  readonly onBack: () => void;
  readonly onStep: (delta: -1 | 1) => void;
}

export const CHECKER_STYLE = {
  backgroundImage:
    'linear-gradient(45deg, var(--checker-tint) 25%, transparent 25%), '
    + 'linear-gradient(-45deg, var(--checker-tint) 25%, transparent 25%), '
    + 'linear-gradient(45deg, transparent 75%, var(--checker-tint) 75%), '
    + 'linear-gradient(-45deg, transparent 75%, var(--checker-tint) 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
} as const;

function isInteractiveArrowTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="slider"], [role="radiogroup"]'));
}

function centerPaneScroll(pane: HTMLDivElement | null): void {
  if (!pane) return;
  const maxX = Math.max(0, pane.scrollWidth - pane.clientWidth);
  const maxY = Math.max(0, pane.scrollHeight - pane.clientHeight);
  pane.scrollLeft = Math.round(maxX / 2);
  pane.scrollTop = Math.round(maxY / 2);
}

export function ConvertPhotosCompare({
  item,
  position,
  total,
  maxKb,
  stale = false,
  onBack,
  onStep,
}: ConvertPhotosCompareProps) {
  const [zoom, setZoom] = useState<'fit' | 'actual'>('fit');
  const [beforeUrl, setBeforeUrl] = useState<string | null>(null);
  const [beforeError, setBeforeError] = useState(false);
  const [afterUrl, setAfterUrl] = useState<string | null>(null);

  const leftPaneRef = useRef<HTMLDivElement>(null);
  const rightPaneRef = useRef<HTMLDivElement>(null);
  const syncingRef = useRef(false);
  const userPannedRef = useRef(false);
  const dragRef = useRef<{ pane: HTMLDivElement; startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null);

  useEffect(() => {
    const displayBlob = item.previewBlob ?? item.outputBlob;
    const url = URL.createObjectURL(displayBlob);
    setAfterUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [item.outputBlob, item.previewBlob]);

  useEffect(() => {
    let active = true;
    let ownedUrl: string | null = null;
    const controller = new AbortController();
    setBeforeUrl(null);
    setBeforeError(false);

    void decodeOriginalForCompare(item.file, controller.signal).then(
      ({ blob }) => {
        if (!active) return;
        ownedUrl = URL.createObjectURL(blob);
        setBeforeUrl(ownedUrl);
      },
      (error: unknown) => {
        if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
        setBeforeError(true);
      },
    );

    return () => {
      active = false;
      controller.abort();
      if (ownedUrl) URL.revokeObjectURL(ownedUrl);
    };
  }, [item.file]);

  const alignPanes = useCallback((source: HTMLDivElement, target: HTMLDivElement | null) => {
    if (!target || syncingRef.current) return;
    syncingRef.current = true;
    const maxSrcX = Math.max(1, source.scrollWidth - source.clientWidth);
    const maxSrcY = Math.max(1, source.scrollHeight - source.clientHeight);
    const maxDstX = Math.max(0, target.scrollWidth - target.clientWidth);
    const maxDstY = Math.max(0, target.scrollHeight - target.clientHeight);
    target.scrollLeft = Math.round((source.scrollLeft / maxSrcX) * maxDstX);
    target.scrollTop = Math.round((source.scrollTop / maxSrcY) * maxDstY);
    window.requestAnimationFrame(() => { syncingRef.current = false; });
  }, []);

  // Land in the center of the photo whenever switching to 100% or stepping to another photo at 100%.
  useEffect(() => {
    userPannedRef.current = false;
    if (zoom !== 'actual') return undefined;
    const frame = window.requestAnimationFrame(() => {
      syncingRef.current = true;
      centerPaneScroll(leftPaneRef.current);
      centerPaneScroll(rightPaneRef.current);
      window.requestAnimationFrame(() => { syncingRef.current = false; });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [item.file, zoom]);

  // Capture Escape so it leaves side-by-side comparison without closing the dialog.
  // Never hijack ArrowLeft / ArrowRight when typing in left-rail inputs, sliders, or toggle groups.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onBack();
      } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && total > 1) {
        if (event.altKey || event.ctrlKey || event.metaKey || isInteractiveArrowTarget(event.target)) return;
        event.preventDefault();
        onStep(event.key === 'ArrowLeft' ? -1 : 1);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onBack, onStep, total]);

  const syncScroll = (source: HTMLDivElement, target: HTMLDivElement | null) => {
    if (zoom !== 'actual' || syncingRef.current) return;
    userPannedRef.current = true;
    alignPanes(source, target);
  };

  const handleBeforeLoad = () => {
    if (zoom !== 'actual') return;
    window.requestAnimationFrame(() => {
      if (userPannedRef.current && rightPaneRef.current) {
        alignPanes(rightPaneRef.current, leftPaneRef.current);
      } else {
        syncingRef.current = true;
        centerPaneScroll(leftPaneRef.current);
        window.requestAnimationFrame(() => { syncingRef.current = false; });
      }
    });
  };

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (zoom !== 'actual' || event.button !== 0) return;
    const pane = event.currentTarget;
    pane.setPointerCapture(event.pointerId);
    dragRef.current = {
      pane,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: pane.scrollLeft,
      scrollTop: pane.scrollTop,
    };
  };

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pane !== event.currentTarget) return;
    userPannedRef.current = true;
    drag.pane.scrollLeft = drag.scrollLeft - (event.clientX - drag.startX);
    drag.pane.scrollTop = drag.scrollTop - (event.clientY - drag.startY);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pane === event.currentTarget) {
      dragRef.current = null;
    }
  };

  const savings = item.isPdfPage ? null : formatByteSavingsPercent(item.file.size, item.outputBlob.size);
  const notes: string[] = [];
  if (item.fittedQuality !== null) notes.push(COPY.rowQuality(item.fittedQuality));
  if (item.flattenedTransparency) notes.push(COPY.rowTransparencyNote);
  if (item.hadExif && !item.exifPreserved) notes.push(COPY.rowMetadataNotKept);
  if (item.resizedForCap && maxKb !== undefined) notes.push(COPY.rowResizedForCap(maxKb));
  if (item.overCap && maxKb !== undefined) notes.push(COPY.rowOverCap(maxKb));

  const paneClass = zoom === 'fit'
    ? 'min-h-0 flex-1 overflow-auto bg-canvas flex items-center justify-center p-2'
    : 'min-h-0 flex-1 overflow-auto bg-canvas flex cursor-grab active:cursor-grabbing';

  return (
    <div data-convert-compare="" className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BUTTON_GHOST} onClick={onBack} data-convert-compare-back="">
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
          {COPY.compareBack}
        </button>
        {total > 1 ? (
          <div className="flex items-center gap-1">
            <Tooltip content={COPY.comparePrev} side="bottom">
              <button type="button" className={BUTTON_ICON} aria-label={COPY.comparePrev} onClick={() => onStep(-1)}>
                <ChevronLeft aria-hidden="true" className="h-4 w-4" />
              </button>
            </Tooltip>
            <span data-convert-compare-position="" className="px-1 text-[12px] tabular-nums text-secondary">
              {COPY.comparePosition(position, total)}
            </span>
            <Tooltip content={COPY.compareNext} side="bottom">
              <button type="button" className={BUTTON_ICON} aria-label={COPY.compareNext} onClick={() => onStep(1)}>
                <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </button>
            </Tooltip>
          </div>
        ) : null}
        <div className="ml-auto">
          <ToggleGroup
            label={COPY.compareZoomLabel}
            value={zoom}
            items={[
              { value: 'fit', label: COPY.compareFit },
              { value: 'actual', label: COPY.compareActual },
            ]}
            onValueChange={(next) => setZoom(next === 'actual' ? 'actual' : 'fit')}
          />
        </div>
      </div>

      {stale ? (
        <p role="status" data-convert-stale-note="" className="rounded-floating bg-control-fill px-3 py-1.5 text-[11px] text-secondary">
          {COPY.settingsChangedNote}
        </p>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-2">
        <div className="flex min-h-0 flex-col overflow-hidden rounded-floating border border-hairline bg-control-fill">
          <div className="flex items-baseline justify-between gap-2 border-b border-hairline px-3 py-2 text-[12px]">
            <span className="min-w-0 truncate font-medium text-primary" title={item.file.name}>
              {COPY.compareBefore} · {item.file.name}
            </span>
            <span className="shrink-0 tabular-nums text-secondary">
              {COPY.dimensions(item.sourceWidth, item.sourceHeight)} · {formatExportBytes(item.file.size)}
            </span>
          </div>
          <div
            ref={leftPaneRef}
            data-convert-compare-pane="before"
            onScroll={(event) => syncScroll(event.currentTarget, rightPaneRef.current)}
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            style={item.hasTransparency ? CHECKER_STYLE : undefined}
            className={paneClass}
          >
            {beforeUrl ? (
              <img
                src={beforeUrl}
                alt={`${COPY.compareBefore}: ${item.file.name}`}
                draggable={false}
                width={item.sourceWidth}
                height={item.sourceHeight}
                onLoad={handleBeforeLoad}
                className={zoom === 'fit' ? 'max-h-full max-w-full object-contain' : 'm-auto max-w-none shrink-0'}
                style={zoom === 'actual' ? { width: item.sourceWidth, height: item.sourceHeight } : { width: 'auto', height: 'auto' }}
              />
            ) : (
              <p className="m-auto p-4 text-[12px] text-secondary">
                {beforeError ? COPY.compareFailed : COPY.compareLoading}
              </p>
            )}
          </div>
        </div>

        <div className="flex min-h-0 flex-col overflow-hidden rounded-floating border border-hairline bg-control-fill">
          <div className="flex items-baseline justify-between gap-2 border-b border-hairline px-3 py-2 text-[12px]">
            <span className="min-w-0 truncate font-medium text-primary" title={item.isPdfPage ? item.file.name : item.outputName}>
              {item.isPdfPage ? `${COPY.compareAfterPdfPage} · ${item.file.name}` : `${COPY.compareAfter} · ${item.outputName}`}
            </span>
            <span className="shrink-0 tabular-nums text-secondary">
              {COPY.dimensions(item.outputWidth, item.outputHeight)} · {formatExportBytes(item.outputBlob.size)}
              {savings ? ` (${savings})` : ''}
            </span>
          </div>
          <div
            ref={rightPaneRef}
            data-convert-compare-pane="after"
            onScroll={(event) => syncScroll(event.currentTarget, leftPaneRef.current)}
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            style={item.hasTransparency && !item.flattenedTransparency ? CHECKER_STYLE : undefined}
            className={paneClass}
          >
            {afterUrl ? (
              <img
                src={afterUrl}
                alt={`${COPY.compareAfter}: ${item.outputName}`}
                draggable={false}
                width={item.outputWidth}
                height={item.outputHeight}
                className={zoom === 'fit' ? 'max-h-full max-w-full object-contain' : 'm-auto max-w-none shrink-0'}
                style={zoom === 'actual' ? { width: item.outputWidth, height: item.outputHeight } : { width: 'auto', height: 'auto' }}
              />
            ) : null}
          </div>
        </div>
      </div>

      {notes.length > 0 ? (
        <p className="text-[11px] text-secondary">{notes.join(' · ')}</p>
      ) : null}
    </div>
  );
}
