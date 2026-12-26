import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { isRenderableQuad } from '@/lib/homography';
import type { PageCorners, PagePoint } from '@/lib/pixelOps/pageGeometry';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import { CLEAN_PAGE_COPY as COPY } from './cleanPageCopy';

interface CleanPageCornerStageProps {
  readonly previewSrc: RgbaImage | null;
  readonly corners: PageCorners;
  readonly detectedCorners: PageCorners;
  readonly disabled: boolean;
  readonly found: boolean;
  readonly compact: boolean;
  readonly loadingText: string;
  readonly onCornersChange: (next: PageCorners) => void;
  readonly onResetAuto: () => void;
  readonly onFullFrame: () => void;
  readonly onDragActiveChange: (active: boolean) => void;
}

const STAGE_PAD = 18;
const CORNER_OVERHANG = 0.08;
const MAGNIFIER_SIZE = 112;
const MAGNIFIER_ZOOM = 4;
const MAGNIFIER_OFFSET = 76;
const STAGE_BTN_CLASS = 'focus-ring inline-flex h-6 items-center rounded bg-control-fill px-2 text-[11px] font-medium text-secondary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-control-fill-hover hover:text-primary disabled:opacity-45';

function clampCorner(pt: PagePoint): PagePoint {
  return {
    x: Math.max(-CORNER_OVERHANG, Math.min(1 + CORNER_OVERHANG, pt.x)),
    y: Math.max(-CORNER_OVERHANG, Math.min(1 + CORNER_OVERHANG, pt.y)),
  };
}

function cornersValid(corners: PageCorners): boolean {
  // Check convexity in a 1000x1000 space so `isRenderableQuad`'s 1 px^2 area threshold works in normalized units.
  const scaled = [
    { x: corners[0].x * 1000, y: corners[0].y * 1000 },
    { x: corners[1].x * 1000, y: corners[1].y * 1000 },
    { x: corners[2].x * 1000, y: corners[2].y * 1000 },
    { x: corners[3].x * 1000, y: corners[3].y * 1000 },
  ] as const;
  return isRenderableQuad(scaled);
}

/**
 * Interactive source photo with four draggable page corners, edge nudging, keyboard support,
 * Escape-to-revert mid-drag, and a live circular magnifier offset cleanly beside the pointer while dragging.
 */
export function CleanPageCornerStage({
  compact,
  corners,
  detectedCorners,
  disabled,
  found,
  loadingText,
  onCornersChange,
  onDragActiveChange,
  onFullFrame,
  onResetAuto,
  previewSrc,
}: CleanPageCornerStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const srcCanvasRef = useRef<HTMLCanvasElement>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null);
  const dragStartCornersRef = useRef<PageCorners | null>(null);
  const [stageSize, setStageSize] = useState({ width: 460, height: 420 });
  const [draggingCorner, setDraggingCorner] = useState<number | null>(null);
  const [draggingEdge, setDraggingEdge] = useState<{ readonly index: number; readonly startPt: PagePoint; readonly startCorners: PageCorners } | null>(null);

  const isDragging = draggingCorner !== null || draggingEdge !== null;

  useEffect(() => {
    onDragActiveChange(isDragging);
  }, [isDragging, onDragActiveChange]);

  // Pressing Escape while dragging a corner or edge reverts that drag without closing the dialog.
  useEffect(() => {
    if (!isDragging) return undefined;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      const before = dragStartCornersRef.current;
      dragStartCornersRef.current = null;
      setDraggingCorner(null);
      setDraggingEdge(null);
      if (before) onCornersChange(before);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isDragging, onCornersChange]);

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

  // Draw the source preview image into the visible canvas whenever the page changes.
  useEffect(() => {
    const canvas = srcCanvasRef.current;
    if (!canvas || !previewSrc) return;
    canvas.width = previewSrc.width;
    canvas.height = previewSrc.height;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(previewSrc.data), previewSrc.width, previewSrc.height), 0, 0);
  }, [previewSrc]);

  const imgW = previewSrc?.width ?? 1;
  const imgH = previewSrc?.height ?? 1;
  const availW = Math.max(40, stageSize.width - STAGE_PAD * 2);
  const availH = Math.max(40, stageSize.height - STAGE_PAD * 2);
  const fitScale = Math.min(availW / imgW, availH / imgH);
  const drawW = imgW * fitScale;
  const drawH = imgH * fitScale;
  const drawX = (stageSize.width - drawW) * 0.5;
  const drawY = (stageSize.height - drawH) * 0.5;

  const toStage = useCallback((pt: PagePoint): PagePoint => ({
    x: drawX + pt.x * drawW,
    y: drawY + pt.y * drawH,
  }), [drawH, drawW, drawX, drawY]);

  const toNorm = useCallback((clientX: number, clientY: number): PagePoint => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || drawW <= 0 || drawH <= 0) return { x: 0.5, y: 0.5 };
    return {
      x: (clientX - rect.left - drawX) / drawW,
      y: (clientY - rect.top - drawY) / drawH,
    };
  }, [drawH, drawW, drawX, drawY]);

  // Paint live 4x magnified pixels around the actively dragged corner.
  useEffect(() => {
    if (draggingCorner === null || !previewSrc) return;
    const loupe = loupeCanvasRef.current;
    const srcCanvas = srcCanvasRef.current;
    if (!loupe || !srcCanvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pxSize = Math.round(MAGNIFIER_SIZE * dpr);
    if (loupe.width !== pxSize || loupe.height !== pxSize) {
      loupe.width = pxSize;
      loupe.height = pxSize;
    }
    const ctx = loupe.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) return;

    const pt = corners[draggingCorner]!;
    const cx = pt.x * previewSrc.width;
    const cy = pt.y * previewSrc.height;
    const viewSrcSpan = MAGNIFIER_SIZE / (fitScale * MAGNIFIER_ZOOM);
    const halfSpan = viewSrcSpan * 0.5;

    const style = stageRef.current ? getComputedStyle(stageRef.current) : null;
    const bgCanvas = style?.getPropertyValue('--bg-canvas').trim() || 'rgb(24, 24, 26)';
    const inkColor = style?.getPropertyValue('--canvas-ink').trim() || 'rgb(255, 255, 255)';
    const casingColor = style?.getPropertyValue('--canvas-ink-casing').trim() || 'rgba(14, 14, 16, 0.72)';
    const doorColor = style?.getPropertyValue('--door').trim() || inkColor;

    ctx.save();
    ctx.fillStyle = bgCanvas;
    ctx.fillRect(0, 0, pxSize, pxSize);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(
      srcCanvas,
      cx - halfSpan,
      cy - halfSpan,
      viewSrcSpan,
      viewSrcSpan,
      0,
      0,
      pxSize,
      pxSize,
    );

    // Draw the two adjacent page edges entering the corner inside the loupe so alignment is exact to a sub-pixel.
    const prevPt = corners[(draggingCorner + 3) % 4]!;
    const nextPt = corners[(draggingCorner + 1) % 4]!;
    const mapToLoupe = (p: PagePoint) => ({
      x: ((p.x * previewSrc.width - (cx - halfSpan)) / viewSrcSpan) * pxSize,
      y: ((p.y * previewSrc.height - (cy - halfSpan)) / viewSrcSpan) * pxSize,
    });
    const pPrev = mapToLoupe(prevPt);
    const pCur = { x: pxSize * 0.5, y: pxSize * 0.5 };
    const pNext = mapToLoupe(nextPt);

    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pPrev.x, pPrev.y);
    ctx.lineTo(pCur.x, pCur.y);
    ctx.lineTo(pNext.x, pNext.y);
    ctx.strokeStyle = casingColor;
    ctx.lineWidth = 3.5 * dpr;
    ctx.stroke();
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 1.5 * dpr;
    ctx.stroke();

    // Precision crosshair centered at the exact corner vertex.
    const mid = pxSize * 0.5;
    const arm = 12 * dpr;
    const gap = 3 * dpr;
    ctx.strokeStyle = casingColor;
    ctx.lineWidth = 3 * dpr;
    ctx.beginPath();
    ctx.moveTo(mid - arm, mid); ctx.lineTo(mid - gap, mid);
    ctx.moveTo(mid + gap, mid); ctx.lineTo(mid + arm, mid);
    ctx.moveTo(mid, mid - arm); ctx.lineTo(mid, mid - gap);
    ctx.moveTo(mid, mid + gap); ctx.lineTo(mid, mid + arm);
    ctx.stroke();

    ctx.strokeStyle = doorColor;
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath();
    ctx.moveTo(mid - arm, mid); ctx.lineTo(mid - gap, mid);
    ctx.moveTo(mid + gap, mid); ctx.lineTo(mid + arm, mid);
    ctx.moveTo(mid, mid - arm); ctx.lineTo(mid, mid - gap);
    ctx.moveTo(mid, mid + gap); ctx.lineTo(mid, mid + arm);
    ctx.stroke();
    ctx.restore();
  }, [corners, draggingCorner, fitScale, previewSrc]);

  const updateCorner = (index: number, pt: PagePoint) => {
    const clamped = clampCorner(pt);
    const next = corners.map((c, i) => (i === index ? clamped : c)) as unknown as PageCorners;
    if (cornersValid(next)) onCornersChange(next);
  };

  const handleCornerPointerDown = (index: number) => (event: PointerEvent<SVGGElement>) => {
    if (disabled) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStartCornersRef.current = corners;
    setDraggingCorner(index);
  };

  const handleCornerPointerMove = (index: number) => (event: PointerEvent<SVGGElement>) => {
    if (draggingCorner !== index || disabled) return;
    event.preventDefault();
    updateCorner(index, toNorm(event.clientX, event.clientY));
  };

  const handleCornerPointerUp = (index: number) => (event: PointerEvent<SVGGElement>) => {
    if (draggingCorner !== index) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragStartCornersRef.current = null;
    setDraggingCorner(null);
  };

  const handleEdgePointerDown = (index: number) => (event: PointerEvent<SVGLineElement>) => {
    if (disabled) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStartCornersRef.current = corners;
    setDraggingEdge({ index, startPt: toNorm(event.clientX, event.clientY), startCorners: corners });
  };

  const handleEdgePointerMove = (index: number) => (event: PointerEvent<SVGLineElement>) => {
    if (!draggingEdge || draggingEdge.index !== index || disabled) return;
    event.preventDefault();
    const now = toNorm(event.clientX, event.clientY);
    const dx = now.x - draggingEdge.startPt.x;
    const dy = now.y - draggingEdge.startPt.y;
    const i1 = index;
    const i2 = (index + 1) % 4;
    const next = draggingEdge.startCorners.map((c, i) => (
      i === i1 || i === i2 ? clampCorner({ x: c.x + dx, y: c.y + dy }) : c
    )) as unknown as PageCorners;
    if (cornersValid(next)) onCornersChange(next);
  };

  const handleEdgePointerUp = (index: number) => (event: PointerEvent<SVGLineElement>) => {
    if (!draggingEdge || draggingEdge.index !== index) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragStartCornersRef.current = null;
    setDraggingEdge(null);
  };

  const handleCornerKeyDown = (index: number) => (event: KeyboardEvent<SVGGElement>) => {
    if (disabled) return;
    const step = event.shiftKey ? 0.02 : 0.004;
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = -step;
    else if (event.key === 'ArrowRight') dx = step;
    else if (event.key === 'ArrowUp') dy = -step;
    else if (event.key === 'ArrowDown') dy = step;
    else return;
    event.preventDefault();
    const cur = corners[index]!;
    updateCorner(index, { x: cur.x + dx, y: cur.y + dy });
  };

  const stagePts = corners.map(toStage) as [PagePoint, PagePoint, PagePoint, PagePoint];
  const polyPoints = stagePts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const outerMaskPath = `M 0 0 H ${stageSize.width} V ${stageSize.height} H 0 Z `
    + `M ${stagePts[0].x.toFixed(1)} ${stagePts[0].y.toFixed(1)} `
    + `L ${stagePts[1].x.toFixed(1)} ${stagePts[1].y.toFixed(1)} `
    + `L ${stagePts[2].x.toFixed(1)} ${stagePts[2].y.toFixed(1)} `
    + `L ${stagePts[3].x.toFixed(1)} ${stagePts[3].y.toFixed(1)} Z`;

  // Place the magnifier beside the dragged corner, flipping side so it stays inside the stage and clear of the pointer.
  let loupeLeft = 0;
  let loupeTop = 0;
  if (draggingCorner !== null) {
    const pt = stagePts[draggingCorner]!;
    const preferRight = pt.x < stageSize.width * 0.52;
    const preferAbove = pt.y > stageSize.height * 0.38;
    const rawLeft = preferRight ? pt.x + MAGNIFIER_OFFSET - MAGNIFIER_SIZE * 0.3 : pt.x - MAGNIFIER_OFFSET - MAGNIFIER_SIZE * 0.7;
    const rawTop = preferAbove ? pt.y - MAGNIFIER_OFFSET - MAGNIFIER_SIZE * 0.65 : pt.y + MAGNIFIER_OFFSET - MAGNIFIER_SIZE * 0.35;
    loupeLeft = Math.max(10, Math.min(stageSize.width - MAGNIFIER_SIZE - 10, rawLeft));
    loupeTop = Math.max(10, Math.min(stageSize.height - MAGNIFIER_SIZE - 10, rawTop));
  }

  const cornersAtAuto = corners.every((c, i) => (
    Math.abs(c.x - detectedCorners[i]!.x) < 0.002 && Math.abs(c.y - detectedCorners[i]!.y) < 0.002
  ));

  const heightClass = compact
    ? 'h-[min(390px,calc(100dvh-356px))] min-h-[220px]'
    : 'h-[min(456px,calc(100dvh-256px))] min-h-[260px]';

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-secondary">{COPY.sourceHeading}</span>
        <div className="flex items-center gap-1.5">
          {found ? (
            <button
              className={STAGE_BTN_CLASS}
              disabled={disabled || cornersAtAuto}
              onClick={onResetAuto}
              type="button"
            >
              {COPY.findCorners}
            </button>
          ) : null}
          <button
            className={STAGE_BTN_CLASS}
            disabled={disabled}
            onClick={onFullFrame}
            type="button"
          >
            {COPY.fullPhoto}
          </button>
        </div>
      </div>

      <div
        className={`relative ${heightClass} w-full select-none overflow-hidden rounded-floating bg-canvas`}
        data-clean-page-source-stage=""
        ref={stageRef}
      >
        <canvas
          className="pointer-events-none absolute block"
          ref={srcCanvasRef}
          style={{
            left: drawX,
            top: drawY,
            width: drawW,
            height: drawH,
            visibility: previewSrc ? 'visible' : 'hidden',
          }}
        />

        {previewSrc ? (
          <svg
            aria-label={COPY.sourceHeading}
            className="absolute inset-0 h-full w-full touch-none"
            height={stageSize.height}
            width={stageSize.width}
          >
            <path d={outerMaskPath} fill="rgba(0, 0, 0, 0.48)" fillRule="evenodd" />
            <polygon
              fill="none"
              points={polyPoints}
              stroke="var(--canvas-ink-casing)"
              strokeLinejoin="round"
              strokeWidth={3.5}
            />
            <polygon
              fill="none"
              points={polyPoints}
              stroke="var(--canvas-ink)"
              strokeLinejoin="round"
              strokeWidth={1.5}
            />

            {[0, 1, 2, 3].map((side) => {
              const a = stagePts[side]!;
              const b = stagePts[(side + 1) % 4]!;
              return (
                <line
                  className={disabled ? '' : 'cursor-grab active:cursor-grabbing'}
                  key={`edge-${side.toString()}`}
                  onPointerCancel={handleEdgePointerUp(side)}
                  onPointerDown={handleEdgePointerDown(side)}
                  onPointerMove={handleEdgePointerMove(side)}
                  onPointerUp={handleEdgePointerUp(side)}
                  stroke="transparent"
                  strokeWidth={14}
                  x1={a.x}
                  x2={b.x}
                  y1={a.y}
                  y2={b.y}
                />
              );
            })}

            {stagePts.map((pt, index) => {
              const active = draggingCorner === index;
              return (
                <g
                  aria-label={COPY.cornerNames[index]}
                  className={disabled ? 'outline-none' : 'cursor-grab outline-none active:cursor-grabbing'}
                  data-clean-page-corner={index.toString()}
                  key={`corner-${index.toString()}`}
                  onKeyDown={handleCornerKeyDown(index)}
                  onPointerCancel={handleCornerPointerUp(index)}
                  onPointerDown={handleCornerPointerDown(index)}
                  onPointerMove={handleCornerPointerMove(index)}
                  onPointerUp={handleCornerPointerUp(index)}
                  role="slider"
                  tabIndex={disabled ? -1 : 0}
                  transform={`translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`}
                >
                  <circle fill="transparent" r={16} />
                  <circle
                    fill={active ? 'var(--door)' : 'var(--canvas-ink)'}
                    r={active ? 7 : 6}
                    stroke="var(--canvas-ink-casing)"
                    strokeWidth={2}
                  />
                  <circle
                    fill={active ? 'var(--canvas-ink)' : 'transparent'}
                    r={2}
                  />
                </g>
              );
            })}
          </svg>
        ) : (
          <div className="grid h-full w-full place-items-center text-[12px] text-on-canvas">
            {loadingText}
          </div>
        )}

        {draggingCorner !== null && previewSrc ? (
          <div
            aria-label={COPY.magnifierLabel}
            className="pointer-events-none absolute overflow-hidden rounded-full border-2 border-[var(--canvas-ink)] shadow-floating"
            data-clean-page-magnifier=""
            role="img"
            style={{
              left: loupeLeft,
              top: loupeTop,
              width: MAGNIFIER_SIZE,
              height: MAGNIFIER_SIZE,
            }}
          >
            <canvas className="block h-full w-full" ref={loupeCanvasRef} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
