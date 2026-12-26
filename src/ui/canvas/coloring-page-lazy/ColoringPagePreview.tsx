import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

import {
  computeColoringPagePdfLayout,
  computeNumberFontPt,
  computePaintLegendLayout,
} from '@/lib/coloringPage/coloringPagePdf';
import type { ColoringPagePaperSize, ColoringPageResult } from '@/lib/coloringPage/coloringPageTypes';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { svgPathData } from '@/lib/vector/svgPathData';

import { COLORING_PAGE_COPY as COPY } from './coloringPageCopy';

function drawRgbaToCanvas(canvas: HTMLCanvasElement, width: number, height: number, data: Uint8Array | Uint8ClampedArray): void {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx || typeof ImageData === 'undefined') return;
  const copy = new Uint8ClampedArray(width * height * 4);
  copy.set(data.subarray(0, copy.length));
  ctx.putImageData(new ImageData(copy, width, height), 0, 0);
}

interface ColoringPagePreviewProps {
  readonly result: ColoringPageResult | null;
  readonly sourcePixels: PixelBuffer | null;
  readonly paperSize: ColoringPagePaperSize;
  readonly showBefore: boolean;
  readonly printZoom: boolean;
  readonly pickMode: boolean;
  readonly onPickPoint: (nx: number, ny: number) => void;
}

/**
 * Live print-page preview showing the exact A4 or US Letter paper sheet inside a single print-point SVG
 * shared with `encodeColoringPagePdf`. Both `Fit page` and `100% print` scale the drawing, numbers,
 * finished picture, and color list identically with zero layout mismatch or portrait legend clipping.
 */
export function ColoringPagePreview({
  result,
  sourcePixels,
  paperSize,
  showBefore,
  printZoom,
  pickMode,
  onPickPoint,
}: ColoringPagePreviewProps) {
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const panStateRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);
  const [panning, setPanning] = useState(false);
  const [thumbDataUrl, setThumbDataUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!sourcePixels || !originalCanvasRef.current) return;
    if (!showBefore && !pickMode) return;
    drawRgbaToCanvas(originalCanvasRef.current, sourcePixels.width, sourcePixels.height, sourcePixels.data);
  }, [sourcePixels, showBefore, pickMode]);

  useEffect(() => {
    const ref = result?.referenceImage;
    if (!ref || ref.width <= 0 || ref.height <= 0 || typeof document === 'undefined') {
      setThumbDataUrl(null);
      return;
    }
    const canvas = document.createElement('canvas');
    drawRgbaToCanvas(canvas, ref.width, ref.height, ref.rgba);
    try {
      setThumbDataUrl(canvas.toDataURL('image/png'));
    } catch {
      setThumbDataUrl(null);
    }
  }, [result?.referenceImage]);

  const layout = useMemo(() => {
    if (!result) return null;
    return computeColoringPagePdfLayout(result, paperSize);
  }, [result, paperSize]);

  const legend = useMemo(() => {
    if (!result || !layout || result.kind !== 'paint-by-numbers' || result.palette.length === 0) return null;
    const refSize = result.referenceImage && result.referenceImage.width > 0 && result.referenceImage.height > 0
      ? { width: result.referenceImage.width, height: result.referenceImage.height }
      : null;
    return computePaintLegendLayout(layout, result.palette, refSize);
  }, [result, layout]);

  const outerPaths = useMemo(
    () => (result ? result.outerLines.shapes.map((s) => ({ id: s.id, d: svgPathData(s.path) })) : []),
    [result],
  );
  const innerPaths = useMemo(
    () => (result ? result.innerLines.shapes.map((s) => ({ id: s.id, d: svgPathData(s.path) })) : []),
    [result],
  );

  const handlePhotoClick = (event: MouseEvent<HTMLCanvasElement>) => {
    if (!pickMode) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    onPickPoint(nx, ny);
  };

  if (showBefore || pickMode) {
    return (
      <div className="relative flex h-full w-full items-center justify-center overflow-auto rounded-floating bg-canvas p-4">
        <div className="relative flex max-h-full max-w-full items-center justify-center">
          <canvas
            className={
              'max-h-[410px] max-w-full rounded object-contain shadow-floating '
              + (pickMode ? 'cursor-crosshair ring-2 ring-accent' : '')
            }
            data-coloring-preview-photo=""
            onClick={handlePhotoClick}
            ref={originalCanvasRef}
          />
          {pickMode ? (
            <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-panel px-3 py-1 text-[12px] font-medium text-primary shadow-floating">
              {COPY.pickThingActive}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  if (!result || !layout) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-floating bg-canvas p-6 text-[12px] text-secondary">
        {COPY.preparing}
      </div>
    );
  }

  const handlePanStart = (event: PointerEvent<HTMLDivElement>) => {
    if (!printZoom || event.button !== 0 || !stageRef.current) return;
    panStateRef.current = {
      x: event.clientX,
      y: event.clientY,
      scrollLeft: stageRef.current.scrollLeft,
      scrollTop: stageRef.current.scrollTop,
    };
    setPanning(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePanMove = (event: PointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    if (!pan || !stageRef.current) return;
    stageRef.current.scrollLeft = pan.scrollLeft - (event.clientX - pan.x);
    stageRef.current.scrollTop = pan.scrollTop - (event.clientY - pan.y);
  };

  const handlePanEnd = () => {
    if (!panStateRef.current) return;
    panStateRef.current = null;
    setPanning(false);
  };

  // Exact CSS pixels for 100% print scale (96 CSS px per 72 PDF pt = 1.3333x).
  const cssPrintW = Math.round((layout.pageWidthPt * 96) / 72);
  const cssPrintH = Math.round((layout.pageHeightPt * 96) / 72);
  const aspectRatio = `${layout.pageWidthPt.toFixed(2)} / ${layout.pageHeightPt.toFixed(2)}`;
  const scale = layout.artRectPt.width / Math.max(1, result.width);
  const outerPt = Math.max(0.95, Math.min(3.4, result.outerStrokeWidth * scale));
  const innerPt = Math.max(0.55, Math.min(2.1, result.innerStrokeWidth * scale));
  const artTopPt = layout.pageHeightPt - layout.artRectPt.y - layout.artRectPt.height;

  return (
    <div
      className={
        'flex h-full w-full rounded-floating bg-canvas p-4 '
        + (printZoom
          ? `items-start justify-start overflow-auto select-none ${panning ? 'cursor-grabbing' : 'cursor-grab'}`
          : 'items-center justify-center overflow-hidden')
      }
      data-coloring-paper-stage={paperSize}
      onPointerCancel={handlePanEnd}
      onPointerDown={handlePanStart}
      onPointerMove={handlePanMove}
      onPointerUp={handlePanEnd}
      ref={stageRef}
    >
      <div
        className="relative shrink-0 overflow-hidden rounded-[2px] bg-[#ffffff] text-[#141416] shadow-floating"
        data-coloring-paper-sheet=""
        style={
          printZoom
            ? { width: `${cssPrintW.toString()}px`, height: `${cssPrintH.toString()}px` }
            : {
              aspectRatio,
              height: layout.landscape ? 'auto' : '100%',
              maxHeight: '100%',
              maxWidth: '100%',
              width: layout.landscape ? '100%' : 'auto',
            }
        }
      >
        <svg
          aria-label={result.kind === 'paint-by-numbers' ? COPY.kindPaintByNumbers : COPY.kindColoring}
          className="block h-full w-full"
          data-coloring-preview-svg=""
          viewBox={`0 0 ${layout.pageWidthPt.toFixed(2)} ${layout.pageHeightPt.toFixed(2)}`}
        >
          <rect fill="#ffffff" height={layout.pageHeightPt} width={layout.pageWidthPt} x={0} y={0} />

          {/* Crisp pure-vector line drawing mapped identically to PDF coordinates */}
          <g transform={`translate(${layout.artRectPt.x.toFixed(3)}, ${artTopPt.toFixed(3)}) scale(${scale.toFixed(6)})`}>
            <g fill="none" stroke="#000000" strokeLinecap="round" strokeLinejoin="round" strokeWidth={innerPt / scale}>
              {innerPaths.map((p) => <path d={p.d} key={p.id} />)}
            </g>
            <g fill="none" stroke="#000000" strokeLinecap="round" strokeLinejoin="round" strokeWidth={outerPt / scale}>
              {outerPaths.map((p) => <path d={p.d} key={p.id} />)}
            </g>
          </g>

          {/* Paint-by-Numbers field numbers strictly bounded inside each region */}
          {result.kind === 'paint-by-numbers' ? (
            <g fill="#222224" fontFamily="Helvetica, Arial, ui-sans-serif, system-ui, sans-serif" fontWeight="500" textAnchor="middle">
              {result.numbers.map((item, idx) => {
                const fontPt = computeNumberFontPt(item, scale, outerPt);
                return (
                  <text
                    dominantBaseline="central"
                    fontSize={fontPt}
                    key={`${item.colorNumber.toString()}-${idx.toString()}`}
                    x={layout.artRectPt.x + item.x * scale}
                    y={artTopPt + item.y * scale}
                  >
                    {item.colorNumber}
                  </text>
                );
              })}
            </g>
          ) : null}

          {/* Paint-by-Numbers bottom legend in exact print-point coordinates */}
          {legend ? (
            <g data-coloring-pbn-legend="" fontFamily="Helvetica, Arial, ui-sans-serif, system-ui, sans-serif">
              <line
                stroke="#d0d0d4"
                strokeWidth={0.5}
                x1={legend.dividerX0}
                x2={legend.dividerX1}
                y1={legend.dividerYTop}
                y2={legend.dividerYTop}
              />

              {legend.thumb && thumbDataUrl ? (
                <g data-coloring-pbn-reference="">
                  <text fill="#59595c" fontSize={7.5} fontWeight="700" x={legend.thumb.x} y={legend.thumb.labelYTop}>
                    {COPY.finishedPicture}
                  </text>
                  <image
                    height={legend.thumb.height}
                    href={thumbDataUrl}
                    preserveAspectRatio="none"
                    width={legend.thumb.width}
                    x={legend.thumb.x}
                    y={legend.thumb.yTop}
                  />
                  <rect
                    fill="none"
                    height={legend.thumb.height}
                    stroke="#b8b8bc"
                    strokeWidth={0.5}
                    width={legend.thumb.width}
                    x={legend.thumb.x}
                    y={legend.thumb.yTop}
                  />
                </g>
              ) : null}

              <text fill="#59595c" fontSize={7.5} fontWeight="700" x={legend.titleX} y={legend.titleYTop}>
                {COPY.colorListTitle}
              </text>

              {legend.items.map((item) => (
                <g key={item.entry.number}>
                  <rect
                    fill={item.entry.hex}
                    height={item.swatchSize}
                    stroke="#a4a4a8"
                    strokeWidth={0.45}
                    width={item.swatchSize}
                    x={item.swatchX}
                    y={item.swatchYTop}
                  />
                  <text
                    dominantBaseline="central"
                    fill="#18181a"
                    fontSize={item.numFontPt}
                    fontWeight="700"
                    x={item.numX}
                    y={item.centerYTop}
                  >
                    {item.entry.number}
                  </text>
                  <text
                    dominantBaseline="central"
                    fill="#18181a"
                    fontSize={item.nameFontPt}
                    x={item.nameX}
                    y={item.centerYTop}
                  >
                    {item.displayName}
                  </text>
                </g>
              ))}
            </g>
          ) : null}
        </svg>
      </div>
    </div>
  );
}
