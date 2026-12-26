import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';

import type { RenderedCleanCrop } from '@/lib/pixelOps/cleanPageWorkerClient';
import type { PageShapeEstimate } from '@/lib/pixelOps/pageGeometry';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { dimensionText } from '@/lib/shell/copyFormat';

import { CLEAN_PAGE_COPY as COPY } from './cleanPageCopy';

export interface ActualCropViewport {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface CleanPagePreviewPaneProps {
  readonly pageId: string;
  readonly previewOut: RgbaImage | null;
  readonly actualCrop: RenderedCleanCrop | null;
  readonly shape: PageShapeEstimate | null;
  readonly rendering: boolean;
  readonly onActualViewportChange: (viewport: ActualCropViewport | null) => void;
}

const PREVIEW_PAD = 18;
const CROP_OVERDRAW = 72;

/**
 * Displays the live flattened, cleaned page on a calm neutral stage, with a Fit / 100% zoom toggle
 * that fetches true native-resolution viewport crops from the worker so 7-point writing can be inspected at 1:1.
 */
export function CleanPagePreviewPane({
  actualCrop,
  onActualViewportChange,
  pageId,
  previewOut,
  rendering,
  shape,
}: CleanPagePreviewPaneProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cropCanvasRef = useRef<HTMLCanvasElement>(null);
  const [stageSize, setStageSize] = useState({ width: 460, height: 404 });
  const [actualSize, setActualSize] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ readonly startX: number; readonly startY: number; readonly ox: number; readonly oy: number } | null>(null);

  // Reset pan cleanly when switching between pages in the strip.
  useEffect(() => {
    setPan({ x: 0, y: 0 });
    dragRef.current = null;
  }, [pageId]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !previewOut) return;
    canvas.width = previewOut.width;
    canvas.height = previewOut.height;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(previewOut.data), previewOut.width, previewOut.height), 0, 0);
  }, [previewOut]);

  const outW = previewOut?.width ?? 1;
  const outH = previewOut?.height ?? 1;
  const fullW = shape?.width ?? outW;
  const fullH = shape?.height ?? outH;

  const clampPan = useCallback((px: number, py: number) => {
    const maxPanX = Math.max(0, (fullW - stageSize.width) * 0.5 + PREVIEW_PAD);
    const maxPanY = Math.max(0, (fullH - stageSize.height) * 0.5 + PREVIEW_PAD);
    return {
      x: Math.max(-maxPanX, Math.min(maxPanX, px)),
      y: Math.max(-maxPanY, Math.min(maxPanY, py)),
    };
  }, [fullH, fullW, stageSize.height, stageSize.width]);

  const clampedPan = actualSize ? clampPan(pan.x, pan.y) : { x: 0, y: 0 };

  const availW = Math.max(40, stageSize.width - PREVIEW_PAD * 2);
  const availH = Math.max(40, stageSize.height - PREVIEW_PAD * 2);
  const fitScale = Math.min(availW / fullW, availH / fullH);
  const fitW = Math.max(1, fullW * fitScale);
  const fitH = Math.max(1, fullH * fitScale);
  const drawW = actualSize ? fullW : fitW;
  const drawH = actualSize ? fullH : fitH;
  const drawX = (stageSize.width - drawW) * 0.5 + clampedPan.x;
  const drawY = (stageSize.height - drawH) * 0.5 + clampedPan.y;

  const needsFullResCrop = actualSize && Boolean(previewOut) && (fullW > outW || fullH > outH);
  const matchingCrop =
    needsFullResCrop
    && actualCrop
    && actualCrop.pageId === pageId
    && actualCrop.shape.width === fullW
    && actualCrop.shape.height === fullH
      ? actualCrop
      : null;

  // Paint the full-resolution 1:1 viewport tile whenever it arrives from the worker.
  useEffect(() => {
    const canvas = cropCanvasRef.current;
    if (!canvas || !matchingCrop) return;
    canvas.width = matchingCrop.image.width;
    canvas.height = matchingCrop.image.height;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) return;
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(matchingCrop.image.data), matchingCrop.image.width, matchingCrop.image.height),
      0,
      0,
    );
  }, [matchingCrop]);

  // Ask the worker for a native 1:1 viewport crop whenever 100% view is active and the stage moves past the cached tile.
  useEffect(() => {
    if (!needsFullResCrop || !shape) {
      onActualViewportChange(null);
      return;
    }
    const visX0 = Math.max(0, Math.floor(-drawX));
    const visY0 = Math.max(0, Math.floor(-drawY));
    const visX1 = Math.min(fullW, Math.ceil(stageSize.width - drawX));
    const visY1 = Math.min(fullH, Math.ceil(stageSize.height - drawY));

    if (
      matchingCrop
      && visX0 >= matchingCrop.cropX
      && visY0 >= matchingCrop.cropY
      && visX1 <= matchingCrop.cropX + matchingCrop.image.width
      && visY1 <= matchingCrop.cropY + matchingCrop.image.height
    ) {
      return;
    }

    const reqX0 = Math.max(0, visX0 - CROP_OVERDRAW);
    const reqY0 = Math.max(0, visY0 - CROP_OVERDRAW);
    const reqX1 = Math.min(fullW, visX1 + CROP_OVERDRAW);
    const reqY1 = Math.min(fullH, visY1 + CROP_OVERDRAW);
    onActualViewportChange({
      x: reqX0,
      y: reqY0,
      width: Math.max(1, reqX1 - reqX0),
      height: Math.max(1, reqY1 - reqY0),
    });
  }, [
    drawX,
    drawY,
    fullH,
    fullW,
    matchingCrop,
    needsFullResCrop,
    onActualViewportChange,
    shape,
    stageSize.height,
    stageSize.width,
  ]);

  const toggleZoom = () => {
    setActualSize((prev) => {
      if (prev) setPan({ x: 0, y: 0 });
      return !prev;
    });
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!actualSize) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: event.clientX, startY: event.clientY, ox: clampedPan.x, oy: clampedPan.y };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    setPan(clampPan(
      dragRef.current.ox + (event.clientX - dragRef.current.startX),
      dragRef.current.oy + (event.clientY - dragRef.current.startY),
    ));
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
  };

  const shapeCaption = shape
    ? `${shape.matched ? `${COPY.shapeName(shape.matched)} · ` : ''}${dimensionText(shape.width, shape.height)}`
    : '';

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="text-[12px] font-medium text-primary">{COPY.resultHeading}</span>
          {shapeCaption ? (
            <span className="numeric truncate text-[11px] text-secondary" data-clean-page-shape-summary="">
              {shapeCaption}
            </span>
          ) : null}
        </div>
        <button
          aria-pressed={actualSize}
          className="focus-ring inline-flex h-6 items-center gap-1 rounded-inner bg-button-fill px-2 text-[11px] text-secondary transition-colors duration-[var(--motion-fast)] hover:bg-button-fill-hover hover:text-primary disabled:opacity-50"
          data-clean-page-zoom=""
          disabled={!previewOut}
          onClick={toggleZoom}
          type="button"
        >
          {actualSize ? <ZoomOut aria-hidden size={12} /> : <ZoomIn aria-hidden size={12} />}
          <span>{actualSize ? COPY.zoomFit : COPY.zoomActual}</span>
        </button>
      </div>

      <div
        className={`relative h-[min(404px,calc(100dvh-356px))] min-h-[240px] w-full select-none overflow-hidden rounded-floating bg-canvas ${actualSize ? 'cursor-grab active:cursor-grabbing' : ''}`}
        data-clean-page-result-stage=""
        onPointerCancel={endDrag}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        ref={stageRef}
      >
        <canvas
          className={`pointer-events-none absolute block bg-white shadow-floating transition-opacity duration-[var(--motion-fast)] ${rendering ? 'opacity-80' : 'opacity-100'}`}
          ref={canvasRef}
          style={{
            left: drawX,
            top: drawY,
            width: drawW,
            height: drawH,
            maxWidth: 'none',
            maxHeight: 'none',
            visibility: previewOut ? 'visible' : 'hidden',
          }}
        />
        {matchingCrop ? (
          <canvas
            className="pointer-events-none absolute block"
            data-clean-page-actual-crop=""
            ref={cropCanvasRef}
            style={{
              left: drawX + matchingCrop.cropX,
              top: drawY + matchingCrop.cropY,
              width: matchingCrop.image.width,
              height: matchingCrop.image.height,
              maxWidth: 'none',
              maxHeight: 'none',
            }}
          />
        ) : null}
        {!previewOut ? (
          <div className="grid h-full w-full place-items-center text-[12px] text-on-canvas">
            {COPY.loadingOpen}
          </div>
        ) : null}
      </div>
    </div>
  );
}
