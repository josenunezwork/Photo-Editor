import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';

import type { ManualPointPair } from '@/lib/align/manualAlignment';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import { LINE_UP_PHOTOS_COPY as COPY } from './lineUpPhotosCopy';

const MAX_PAIRS = 4;
const STAGE_MAX_HEIGHT = 340;

/**
 * Exact CSS box inside `(maxWidth, maxHeight)` that preserves `docWidth / docHeight` with zero
 * letterboxing so pointer clicks and pin percentages share the exact rendered image bounds.
 */
export function manualStageDisplaySize(
  docWidth: number,
  docHeight: number,
  maxWidth: number,
  maxHeight = STAGE_MAX_HEIGHT,
): { readonly width: number; readonly height: number } {
  const safeW = Math.max(1, docWidth);
  const safeH = Math.max(1, docHeight);
  const availW = Math.max(64, maxWidth);
  const availH = Math.max(64, maxHeight);
  const scale = Math.min(availW / safeW, availH / safeH);
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

interface PendingPoint {
  readonly refX: number;
  readonly refY: number;
}

export interface ManualPointsStageProps {
  readonly baseImage: RgbaImage;
  readonly movingImage: RgbaImage;
  readonly baseName: string;
  readonly movingName: string;
  /** Full-res document dimensions so displayed clicks convert accurately to full-res coordinates. */
  readonly docWidth: number;
  readonly docHeight: number;
  readonly pairs: readonly ManualPointPair[];
  readonly error: string | null;
  readonly onChangePairs: (next: readonly ManualPointPair[]) => void;
}

function drawPreviewCanvas(canvas: HTMLCanvasElement, img: RgbaImage): void {
  if (canvas.width !== img.width) canvas.width = img.width;
  if (canvas.height !== img.height) canvas.height = img.height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx) return;
  const copy = new Uint8ClampedArray(img.width * img.height * 4);
  copy.set(img.data);
  ctx.putImageData(new ImageData(copy, img.width, img.height), 0, 0);
}

/**
 * Calm side-by-side correspondence picker for setting 2–4 matching pairs of points by hand
 * when automatic alignment finds too little in common (or when the user wants manual control).
 */
export function ManualPointsStage({
  baseImage,
  movingImage,
  baseName,
  movingName,
  docWidth,
  docHeight,
  pairs,
  error,
  onChangePairs,
}: ManualPointsStageProps) {
  const [pendingRef, setPendingRef] = useState<PendingPoint | null>(null);
  const [draggingPin, setDraggingPin] = useState<{ side: 'ref' | 'src'; index: number; pointerId: number } | null>(null);
  const [paneWidth, setPaneWidth] = useState(380);
  const refFrameRef = useRef<HTMLDivElement | null>(null);
  const refCanvas = useRef<HTMLCanvasElement | null>(null);
  const srcCanvas = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const node = refFrameRef.current;
    if (!node) return undefined;
    const measure = () => {
      const next = Math.max(120, Math.floor(node.clientWidth) - 2);
      setPaneWidth((prev) => (Math.abs(prev - next) <= 1 ? prev : next));
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  useLayoutEffect(() => {
    if (refCanvas.current) drawPreviewCanvas(refCanvas.current, baseImage);
  }, [baseImage]);

  useLayoutEffect(() => {
    if (srcCanvas.current) drawPreviewCanvas(srcCanvas.current, movingImage);
  }, [movingImage]);

  const displayBox = manualStageDisplaySize(docWidth, docHeight, paneWidth, STAGE_MAX_HEIGHT);

  const eventToDoc = (canvas: HTMLCanvasElement, clientX: number, clientY: number): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    const u = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const v = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x: u * docWidth, y: v * docHeight };
  };

  const handleClickSide = (side: 'ref' | 'src', event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || draggingPin) return;
    const canvas = side === 'ref' ? refCanvas.current : srcCanvas.current;
    if (!canvas) return;
    const pt = eventToDoc(canvas, event.clientX, event.clientY);

    if (side === 'ref') {
      if (pairs.length >= MAX_PAIRS && !pendingRef) return;
      setPendingRef({ refX: pt.x, refY: pt.y });
    } else if (pendingRef) {
      const next: ManualPointPair = {
        refX: pendingRef.refX,
        refY: pendingRef.refY,
        srcX: pt.x,
        srcY: pt.y,
      };
      setPendingRef(null);
      onChangePairs([...pairs, next]);
    }
  };

  const handlePinDown = (side: 'ref' | 'src', index: number, event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
    setDraggingPin({ side, index, pointerId: event.pointerId });
  };

  const handlePinMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (!draggingPin || draggingPin.pointerId !== event.pointerId) return;
    const canvas = draggingPin.side === 'ref' ? refCanvas.current : srcCanvas.current;
    if (!canvas) return;
    const pt = eventToDoc(canvas, event.clientX, event.clientY);
    onChangePairs(pairs.map((pair, idx) => (idx === draggingPin.index
      ? (draggingPin.side === 'ref' ? { ...pair, refX: pt.x, refY: pt.y } : { ...pair, srcX: pt.x, srcY: pt.y })
      : pair)));
  };

  const handlePinUp = (event: PointerEvent<HTMLButtonElement>) => {
    if (draggingPin && draggingPin.pointerId === event.pointerId) {
      setDraggingPin(null);
    }
  };

  const promptText = pendingRef
    ? COPY.manualStepRight(pairs.length + 1)
    : pairs.length < MAX_PAIRS
      ? COPY.manualStepLeft(pairs.length + 1)
      : COPY.manualHintFour;

  const progressHint = pairs.length < 2
    ? COPY.manualHintFew
    : pairs.length === 2
      ? COPY.manualHintTwo
      : pairs.length === 3
        ? COPY.manualHintThree
        : COPY.manualHintFour;

  const renderPane = (side: 'ref' | 'src', label: string, canvasElRef: typeof refCanvas, waiting: boolean) => (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-[12px]">
        <span className="truncate font-medium text-primary">{label}</span>
        <span className="shrink-0 text-muted">{side === 'ref' ? 'Stays still' : 'Lines up'}</span>
      </div>
      <div
        className={
          'flex min-h-[180px] items-center justify-center overflow-hidden rounded-lg border bg-control-fill select-none '
          + (waiting ? 'border-[var(--door)]' : 'border-hairline')
        }
        ref={side === 'ref' ? refFrameRef : undefined}
      >
        <div
          className="relative shrink-0 cursor-crosshair select-none"
          data-manual-points-pane={side}
          onPointerDown={(e) => handleClickSide(side, e)}
          style={{ width: displayBox.width, height: displayBox.height }}
        >
          <canvas
            className="block h-full w-full"
            ref={canvasElRef}
          />
          {pairs.map((pair, idx) => {
            const leftPct = ((side === 'ref' ? pair.refX : pair.srcX) / Math.max(1, docWidth)) * 100;
            const topPct = ((side === 'ref' ? pair.refY : pair.srcY) / Math.max(1, docHeight)) * 100;
            return (
              <button
                aria-label={`Point ${idx + 1} on ${label}`}
                className="absolute flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center rounded-full border-2 border-white text-[11px] font-semibold text-white shadow-md active:cursor-grabbing"
                data-manual-pin={`${side}-${idx + 1}`}
                key={`${side}-${idx}`}
                onPointerCancel={handlePinUp}
                onPointerDown={(e) => handlePinDown(side, idx, e)}
                onPointerMove={handlePinMove}
                onPointerUp={handlePinUp}
                style={{ left: `${leftPct}%`, top: `${topPct}%`, background: 'var(--door)' }}
                type="button"
              >
                {idx + 1}
              </button>
            );
          })}
          {side === 'ref' && pendingRef ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-black/80 text-[11px] font-semibold text-white shadow-md"
              style={{
                left: `${(pendingRef.refX / Math.max(1, docWidth)) * 100}%`,
                top: `${(pendingRef.refY / Math.max(1, docHeight)) * 100}%`,
              }}
            >
              {pairs.length + 1}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-3" data-line-up-manual-stage="true">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[13px] font-medium text-primary">{promptText}</p>
        <p className="text-[12px] text-secondary">{progressHint}</p>
      </div>
      <div className="flex gap-3">
        {renderPane('ref', baseName, refCanvas, !pendingRef && pairs.length < MAX_PAIRS)}
        {renderPane('src', movingName, srcCanvas, Boolean(pendingRef))}
      </div>
      {error ? (
        <p className="rounded-floating border border-[var(--door)]/45 bg-control-fill px-3 py-2 text-[12px] text-primary" role="status">
          {error}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <button
          className="btn btn-ghost min-h-8 rounded px-2.5 text-[12px] text-secondary hover:bg-button-fill hover:text-primary disabled:opacity-40"
          disabled={pairs.length === 0 && !pendingRef}
          onClick={() => {
            if (pendingRef) setPendingRef(null);
            else if (pairs.length > 0) onChangePairs(pairs.slice(0, -1));
          }}
          type="button"
        >
          {COPY.manualUndoPoint}
        </button>
        <button
          className="btn btn-ghost min-h-8 rounded px-2.5 text-[12px] text-secondary hover:bg-button-fill hover:text-primary disabled:opacity-40"
          disabled={pairs.length === 0 && !pendingRef}
          onClick={() => { setPendingRef(null); onChangePairs([]); }}
          type="button"
        >
          {COPY.manualClear}
        </button>
      </div>
    </div>
  );
}
