/**
 * Interactive zoom-and-pan viewport for Photo Mosaic.
 *
 * Draws the mosaic tiles on a base `<canvas>` and hover/selection highlights on a lightweight
 * stacked overlay `<canvas>` so pointer motion never re-tints or redraws visible tiles.
 * Progressively upgrades ONLY visible zoomed-in tiles via a concurrency-bounded header-probed
 * decode queue (capped at 3 concurrent decodes and a bounded LRU cache).
 */

import {
  useCallback, useEffect, useMemo, useRef, useState,
  type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent,
} from 'react';
import { Eye, Maximize2, Minus, Plus } from 'lucide-react';

import { decodeResizedImageBitmap } from '@/lib/image/photoMosaic/photoMosaicDecode';
import {
  computeCoverCropRect,
  hitTestMosaicTile,
  insetHexPixelVertices,
  insetTilePixelBox,
  tileShapeAspect,
} from '@/lib/image/photoMosaic/photoMosaicGeometry';
import { applyPhotographicTileTint } from '@/lib/image/photoMosaic/photoMosaicTint';
import {
  mosaicGapRgb,
  type MosaicPhotoDescriptor,
  type MosaicPlan,
  type MosaicSettings,
} from '@/lib/image/photoMosaic/photoMosaicTypes';

import { PHOTO_MOSAIC_COPY as COPY } from './photoMosaicCopy';
import type { MosaicSourcePhotoEntry } from './photoMosaicSources';

const MIN_ZOOM = 1;
const MAX_ZOOM = 12;
const SHARP_TILE_TRIGGER_PX = 42;
const SHARP_DECODE_MAX_EDGE = 512;
const MAX_SHARP_CACHE = 120;
const MAX_CONCURRENT_SHARP_DECODES = 3;

export interface StageThumbnail {
  readonly photoId: string;
  readonly width: number;
  readonly height: number;
  readonly canvas: HTMLCanvasElement;
  /** Lazily encodes and caches a JPEG preview data URL so tile-panel renders never re-encode. */
  readonly getDataUrl: () => string | null;
}

interface PhotoMosaicStageProps {
  readonly targetPreviewUrl: string | null;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly plan: MosaicPlan | null;
  readonly photos: readonly MosaicPhotoDescriptor[];
  readonly thumbnailsById: ReadonlyMap<string, StageThumbnail>;
  readonly sourcesById: ReadonlyMap<string, MosaicSourcePhotoEntry>;
  readonly settings: MosaicSettings;
  readonly selectedTileIndex: number | null;
  readonly onSelectTile: (tileIndex: number | null) => void;
  readonly emptyMessage: string | null;
  readonly busyLabel: string | null;
  readonly busyFraction: number | null;
  readonly onStopBusy?: () => void;
}

interface ViewTransform {
  /** Zoom multiplier relative to fit-in-stage (1 = fit whole mosaic). */
  readonly zoom: number;
  /** Pan offset in CSS pixels from centered fit position. */
  readonly panX: number;
  readonly panY: number;
}

function clampPan(
  panX: number,
  panY: number,
  zoom: number,
  fitW: number,
  fitH: number,
  stageW: number,
  stageH: number,
): { readonly panX: number; readonly panY: number } {
  const scaledW = fitW * zoom;
  const scaledH = fitH * zoom;
  const maxX = Math.max(0, (scaledW - stageW) * 0.5 + 48);
  const maxY = Math.max(0, (scaledH - stageH) * 0.5 + 48);
  return {
    panX: Math.max(-maxX, Math.min(maxX, panX)),
    panY: Math.max(-maxY, Math.min(maxY, panY)),
  };
}

export function PhotoMosaicStage({
  busyFraction,
  busyLabel,
  emptyMessage,
  onSelectTile,
  onStopBusy,
  photos,
  plan,
  selectedTileIndex,
  settings,
  sourcesById,
  targetHeight,
  targetPreviewUrl,
  targetWidth,
  thumbnailsById,
}: PhotoMosaicStageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const [stageSize, setStageSize] = useState({ w: 680, h: 520 });
  const [view, setView] = useState<ViewTransform>({ zoom: 1, panX: 0, panY: 0 });
  const [showOriginal, setShowOriginal] = useState(false);
  const [hoveredTile, setHoveredTile] = useState<number | null>(null);
  const [sharpVersion, setSharpVersion] = useState(0);

  // Bounded LRU cache and concurrency-capped decode queue for zoomed-in tiles.
  const sharpCacheRef = useRef<Map<string, ImageBitmap>>(new Map());
  const inFlightRef = useRef<Set<string>>(new Set());
  const queuedSharpRef = useRef<string[]>([]);
  const sourcesRef = useRef(sourcesById);
  sourcesRef.current = sourcesById;

  const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetImageRef = useRef<HTMLImageElement | null>(null);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    moved: boolean;
  } | null>(null);

  // Dispose sharp bitmaps that are no longer in the active source map (while retaining cached bitmaps when appending).
  useEffect(() => {
    const cache = sharpCacheRef.current;
    for (const [id, bmp] of cache) {
      if (!sourcesById.has(id)) {
        cache.delete(id);
        try { bmp.close(); } catch { /* Already closed. */ }
      }
    }
  }, [sourcesById]);

  // Dispose all sharp bitmaps when the stage unmounts.
  useEffect(() => {
    const cache = sharpCacheRef.current;
    const inFlight = inFlightRef.current;
    const queued = queuedSharpRef.current;
    return () => {
      for (const bmp of cache.values()) {
        try { bmp.close(); } catch { /* Already closed. */ }
      }
      cache.clear();
      inFlight.clear();
      queued.length = 0;
    };
  }, []);

  // Keep target HTMLImageElement loaded for the Original comparison toggle.
  useEffect(() => {
    if (!targetPreviewUrl) {
      targetImageRef.current = null;
      return;
    }
    const img = new Image();
    img.onload = () => {
      targetImageRef.current = img;
      setSharpVersion((v) => v + 1);
    };
    img.src = targetPreviewUrl;
  }, [targetPreviewUrl]);

  // Observe stage box dimensions cleanly.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setStageSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Compute fitted mosaic display rect inside stageSize.
  const fitBox = useMemo(() => {
    const pad = 20;
    const availW = Math.max(80, stageSize.w - pad * 2);
    const availH = Math.max(80, stageSize.h - pad * 2);
    const aspect = Math.max(0.1, targetWidth / Math.max(1, targetHeight));
    let w = availW;
    let h = w / aspect;
    if (h > availH) {
      h = availH;
      w = h * aspect;
    }
    return { w, h };
  }, [stageSize.h, stageSize.w, targetHeight, targetWidth]);

  // Draw rect of the mosaic in CSS coordinates inside the stage.
  const drawRect = useMemo(() => {
    const w = fitBox.w * view.zoom;
    const h = fitBox.h * view.zoom;
    const x = (stageSize.w - w) * 0.5 + view.panX;
    const y = (stageSize.h - h) * 0.5 + view.panY;
    return { x, y, w, h };
  }, [fitBox.h, fitBox.w, stageSize.h, stageSize.w, view.panX, view.panY, view.zoom]);

  const setZoomCentered = useCallback((nextZoom: number, pivotX?: number, pivotY?: number) => {
    const clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    setView((prev) => {
      if (clampedZoom <= 1.001) return { zoom: 1, panX: 0, panY: 0 };
      const ratio = clampedZoom / prev.zoom;
      const cx = (pivotX ?? stageSize.w * 0.5) - stageSize.w * 0.5;
      const cy = (pivotY ?? stageSize.h * 0.5) - stageSize.h * 0.5;
      const rawPanX = cx - (cx - prev.panX) * ratio;
      const rawPanY = cy - (cy - prev.panY) * ratio;
      const clamped = clampPan(rawPanX, rawPanY, clampedZoom, fitBox.w, fitBox.h, stageSize.w, stageSize.h);
      return { zoom: clampedZoom, panX: clamped.panX, panY: clamped.panY };
    });
  }, [fitBox.h, fitBox.w, stageSize.h, stageSize.w]);

  const pumpSharpDecodeQueue = useCallback(() => {
    const cache = sharpCacheRef.current;
    const inFlight = inFlightRef.current;
    const queue = queuedSharpRef.current;

    while (inFlight.size < MAX_CONCURRENT_SHARP_DECODES && queue.length > 0) {
      const photoId = queue.shift()!;
      if (cache.has(photoId) || inFlight.has(photoId)) continue;
      const src = sourcesRef.current.get(photoId);
      if (!src) continue;

      inFlight.add(photoId);
      void src.loadFullBlob().then(async (loaded) => {
        const decoded = await decodeResizedImageBitmap(loaded.blob, SHARP_DECODE_MAX_EDGE);
        if (sourcesRef.current.get(photoId) !== src) {
          decoded.bitmap.close();
          return;
        }
        cache.set(photoId, decoded.bitmap);
        while (cache.size > MAX_SHARP_CACHE) {
          const oldest = cache.keys().next().value;
          if (oldest === undefined) break;
          const evicted = cache.get(oldest);
          cache.delete(oldest);
          if (evicted) {
            try { evicted.close(); } catch { /* Already closed. */ }
          }
        }
        setSharpVersion((v) => v + 1);
      }).catch(() => {
        /* Fall back silently to fast thumbnail. */
      }).finally(() => {
        inFlight.delete(photoId);
        pumpSharpDecodeQueue();
      });
    }
  }, []);

  // Base mosaic render effect: redraws tiles ONLY when layout, settings, plan, zoom/pan, or decoded sharp tiles change.
  // Pointer hover and selection highlights live on `overlayCanvasRef` so hovering costs 0 ms of tile work.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.round(stageSize.w * dpr));
    const ch = Math.max(1, Math.round(stageSize.h * dpr));
    if (canvas.width !== cw) canvas.width = cw;
    if (canvas.height !== ch) canvas.height = ch;

    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, stageSize.w, stageSize.h);

    if (!plan || plan.assignments.length === 0) {
      const img = targetImageRef.current;
      if (img) {
        ctx.drawImage(img, drawRect.x, drawRect.y, drawRect.w, drawRect.h);
      }
      ctx.restore();
      return;
    }

    // Clip to the mosaic canvas boundary so boundary hexagons trim flush to the frame.
    ctx.save();
    ctx.beginPath();
    ctx.rect(drawRect.x, drawRect.y, drawRect.w, drawRect.h);
    ctx.clip();

    if (showOriginal && targetImageRef.current) {
      ctx.drawImage(targetImageRef.current, drawRect.x, drawRect.y, drawRect.w, drawRect.h);
      ctx.restore();
      ctx.restore();
      return;
    }

    const [gr, gg, gb] = mosaicGapRgb(settings.gapColor);
    ctx.fillStyle = `rgb(${gr.toString()}, ${gg.toString()}, ${gb.toString()})`;
    ctx.fillRect(drawRect.x, drawRect.y, drawRect.w, drawRect.h);

    if (!scratchCanvasRef.current) {
      scratchCanvasRef.current = document.createElement('canvas');
    }
    const scratch = scratchCanvasRef.current;
    const scratchCtx = scratch.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });

    const aspect = tileShapeAspect(settings.shape);
    const sharpCache = sharpCacheRef.current;
    const wantSharpIds: string[] = [];
    const wantSharpSet = new Set<string>();

    for (let i = 0; i < plan.cells.length; i += 1) {
      const cell = plan.cells[i]!;
      const cellX = drawRect.x + cell.x * drawRect.w;
      const cellY = drawRect.y + cell.y * drawRect.h;
      const cellW = cell.w * drawRect.w;
      const cellH = cell.h * drawRect.h;

      // Viewport culling: skip every tile outside the visible stage rect.
      if (cellX + cellW < -2 || cellX > stageSize.w + 2 || cellY + cellH < -2 || cellY > stageSize.h + 2) {
        continue;
      }

      const assignment = plan.assignments[i]!;
      const photo = photos[assignment.photoIndex];
      const target = plan.targetTiles[i];
      if (!photo || !target) continue;

      const deviceEdge = Math.max(cellW, cellH) * dpr;
      const sharpBmp = sharpCache.get(photo.photoId);
      if (sharpBmp) {
        // Touch LRU entry.
        sharpCache.delete(photo.photoId);
        sharpCache.set(photo.photoId, sharpBmp);
      } else if (deviceEdge >= SHARP_TILE_TRIGGER_PX && !wantSharpSet.has(photo.photoId) && wantSharpIds.length < 48) {
        wantSharpSet.add(photo.photoId);
        wantSharpIds.push(photo.photoId);
      }

      const thumb = thumbnailsById.get(photo.photoId);
      const drawable: CanvasImageSource | null = sharpBmp ?? thumb?.canvas ?? null;
      const srcW = sharpBmp ? sharpBmp.width : (thumb?.width ?? 0);
      const srcH = sharpBmp ? sharpBmp.height : (thumb?.height ?? 0);
      if (!drawable || srcW < 1 || srcH < 1) continue;

      const crop = computeCoverCropRect(srcW, srcH, aspect, photo.cropX, photo.cropY);

      const tileRenderW = Math.max(4, Math.min(420, Math.ceil(cellW * dpr)));
      const tileRenderH = Math.max(4, Math.min(420, Math.ceil(cellH * dpr)));
      let tileSource: CanvasImageSource = drawable;
      let useWholeTile = false;

      if (settings.tintStrength > 0.001 && scratchCtx) {
        if (scratch.width !== tileRenderW) scratch.width = tileRenderW;
        if (scratch.height !== tileRenderH) scratch.height = tileRenderH;
        scratchCtx.clearRect(0, 0, tileRenderW, tileRenderH);
        scratchCtx.imageSmoothingEnabled = true;
        scratchCtx.imageSmoothingQuality = deviceEdge >= SHARP_TILE_TRIGGER_PX ? 'high' : 'medium';
        scratchCtx.drawImage(drawable, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, tileRenderW, tileRenderH);
        const imgData = scratchCtx.getImageData(0, 0, tileRenderW, tileRenderH);
        applyPhotographicTileTint(imgData.data, tileRenderW, tileRenderH, target.srgb3x3, settings.tintStrength);
        scratchCtx.putImageData(imgData, 0, 0);
        tileSource = scratch;
        useWholeTile = true;
      }

      if (settings.shape === 'hexagon') {
        const verts = insetHexPixelVertices(cell, drawRect.w, drawRect.h, settings.gapRatio);
        if (verts.length === 6) {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(drawRect.x + verts[0]!.x, drawRect.y + verts[0]!.y);
          for (let v = 1; v < 6; v += 1) {
            ctx.lineTo(drawRect.x + verts[v]!.x, drawRect.y + verts[v]!.y);
          }
          ctx.closePath();
          ctx.clip();
          if (useWholeTile) {
            ctx.drawImage(tileSource, cellX, cellY, cellW, cellH);
          } else {
            ctx.drawImage(tileSource, crop.sx, crop.sy, crop.sw, crop.sh, cellX, cellY, cellW, cellH);
          }
          ctx.restore();
        }
      } else {
        const box = insetTilePixelBox(cell, drawRect.w, drawRect.h, settings.gapRatio);
        const dx = drawRect.x + box.x;
        const dy = drawRect.y + box.y;
        if (useWholeTile) {
          ctx.drawImage(tileSource, dx, dy, box.w, box.h);
        } else {
          ctx.drawImage(tileSource, crop.sx, crop.sy, crop.sw, crop.sh, dx, dy, box.w, box.h);
        }
      }
    }

    ctx.restore();
    ctx.restore();

    // Replace queued sharp decodes with the currently visible set so panning prioritizes on-screen tiles.
    queuedSharpRef.current = wantSharpIds;
    if (wantSharpIds.length > 0) {
      pumpSharpDecodeQueue();
    }
  }, [
    drawRect,
    photos,
    plan,
    pumpSharpDecodeQueue,
    settings.gapColor,
    settings.gapRatio,
    settings.shape,
    settings.tintStrength,
    sharpVersion,
    showOriginal,
    stageSize.h,
    stageSize.w,
    thumbnailsById,
  ]);

  // Lightweight overlay effect: paints ONLY the hover/selected tile coral outline (--door) in < 1 ms.
  useEffect(() => {
    const overlay = overlayCanvasRef.current;
    if (!overlay) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.round(stageSize.w * dpr));
    const ch = Math.max(1, Math.round(stageSize.h * dpr));
    if (overlay.width !== cw) overlay.width = cw;
    if (overlay.height !== ch) overlay.height = ch;

    const ctx = overlay.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, stageSize.w, stageSize.h);

    if (!plan || plan.assignments.length === 0 || showOriginal) {
      ctx.restore();
      return;
    }

    const doorColor = getComputedStyle(overlay).getPropertyValue('--door').trim() || '#e6574a';

    ctx.save();
    ctx.beginPath();
    ctx.rect(drawRect.x, drawRect.y, drawRect.w, drawRect.h);
    ctx.clip();

    const drawOutline = (tileIdx: number, isSelected: boolean) => {
      const cell = plan.cells[tileIdx];
      if (!cell) return;
      ctx.save();
      if (settings.shape === 'hexagon') {
        const verts = insetHexPixelVertices(cell, drawRect.w, drawRect.h, settings.gapRatio);
        if (verts.length !== 6) { ctx.restore(); return; }
        ctx.beginPath();
        ctx.moveTo(drawRect.x + verts[0]!.x, drawRect.y + verts[0]!.y);
        for (let v = 1; v < 6; v += 1) ctx.lineTo(drawRect.x + verts[v]!.x, drawRect.y + verts[v]!.y);
        ctx.closePath();
      } else {
        const box = insetTilePixelBox(cell, drawRect.w, drawRect.h, settings.gapRatio);
        ctx.beginPath();
        ctx.rect(drawRect.x + box.x + 0.5, drawRect.y + box.y + 0.5, Math.max(1, box.w - 1), Math.max(1, box.h - 1));
      }
      ctx.strokeStyle = isSelected ? 'rgba(255, 255, 255, 0.9)' : 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = isSelected ? 3.5 : 2;
      ctx.stroke();
      ctx.globalAlpha = isSelected ? 1 : 0.78;
      ctx.strokeStyle = doorColor;
      ctx.lineWidth = isSelected ? 2 : 1.25;
      ctx.stroke();
      ctx.restore();
    };

    if (hoveredTile !== null && hoveredTile !== selectedTileIndex) {
      drawOutline(hoveredTile, false);
    }
    if (selectedTileIndex !== null) {
      drawOutline(selectedTileIndex, true);
    }

    ctx.restore();
    ctx.restore();
  }, [
    drawRect,
    hoveredTile,
    plan,
    selectedTileIndex,
    settings.gapRatio,
    settings.shape,
    showOriginal,
    stageSize.h,
    stageSize.w,
  ]);

  const tileAtClientPoint = useCallback((clientX: number, clientY: number): number | null => {
    if (!plan || !containerRef.current) return null;
    const box = containerRef.current.getBoundingClientRect();
    const lx = clientX - box.left;
    const ly = clientY - box.top;
    const nx = (lx - drawRect.x) / drawRect.w;
    const ny = (ly - drawRect.y) / drawRect.h;
    const idx = hitTestMosaicTile(plan.cells, nx, ny, settings.shape);
    return idx >= 0 ? idx : null;
  }, [drawRect.h, drawRect.w, drawRect.x, drawRect.y, plan, settings.shape]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !plan || busyLabel || event.target !== canvasRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startPanX: view.panX,
      startPanY: view.panY,
      moved: false,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId) {
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      if (drag.moved && view.zoom > 1.01) {
        const clamped = clampPan(
          drag.startPanX + dx,
          drag.startPanY + dy,
          view.zoom,
          fitBox.w,
          fitBox.h,
          stageSize.w,
          stageSize.h,
        );
        setView((prev) => ({ ...prev, panX: clamped.panX, panY: clamped.panY }));
      }
      return;
    }
    if (!plan || showOriginal) {
      if (hoveredTile !== null) setHoveredTile(null);
      return;
    }
    const idx = tileAtClientPoint(event.clientX, event.clientY);
    if (idx !== hoveredTile) setHoveredTile(idx);
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved && plan && !showOriginal) {
      const idx = tileAtClientPoint(event.clientX, event.clientY);
      onSelectTile(idx);
    }
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!plan || !containerRef.current) return;
    event.preventDefault();
    const box = containerRef.current.getBoundingClientRect();
    const pivotX = event.clientX - box.left;
    const pivotY = event.clientY - box.top;
    const factor = event.deltaY < 0 ? 1.25 : 0.8;
    setZoomCentered(view.zoom * factor, pivotX, pivotY);
  };

  const zoomLabel = `${Math.round(view.zoom * 100).toString()}%`;
  const hasMosaic = Boolean(plan && plan.assignments.length > 0);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      {/* Quiet viewport toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            aria-label={COPY.zoomOut}
            className="focus-ring grid h-7 w-7 place-items-center rounded-inner bg-button-fill text-primary transition-colors duration-[var(--mo-hover)] ease-pro enabled:hover:bg-button-fill-hover disabled:opacity-45"
            data-mosaic-zoom-out=""
            disabled={!hasMosaic || view.zoom <= MIN_ZOOM + 0.01}
            onClick={() => setZoomCentered(view.zoom / 1.5)}
            type="button"
          >
            <Minus aria-hidden size={14} />
          </button>
          <span className="numeric min-w-[44px] text-center text-[12px] text-secondary" data-mosaic-zoom-label="">
            {zoomLabel}
          </span>
          <button
            aria-label={COPY.zoomIn}
            className="focus-ring grid h-7 w-7 place-items-center rounded-inner bg-button-fill text-primary transition-colors duration-[var(--mo-hover)] ease-pro enabled:hover:bg-button-fill-hover disabled:opacity-45"
            data-mosaic-zoom-in=""
            disabled={!hasMosaic || view.zoom >= MAX_ZOOM - 0.01}
            onClick={() => setZoomCentered(view.zoom * 1.6)}
            type="button"
          >
            <Plus aria-hidden size={14} />
          </button>
          <button
            className="focus-ring ml-1 inline-flex h-7 items-center gap-1 rounded-inner bg-button-fill px-2 text-[12px] text-primary transition-colors duration-[var(--mo-hover)] ease-pro enabled:hover:bg-button-fill-hover disabled:opacity-45"
            data-mosaic-zoom-fit=""
            disabled={!hasMosaic || view.zoom <= 1.02}
            onClick={() => setZoomCentered(1)}
            type="button"
          >
            <Maximize2 aria-hidden size={12} />
            {COPY.fitView}
          </button>
          <button
            className="focus-ring inline-flex h-7 items-center rounded-inner bg-button-fill px-2 text-[12px] text-secondary transition-colors duration-[var(--mo-hover)] ease-pro enabled:hover:bg-button-fill-hover enabled:hover:text-primary disabled:opacity-45"
            data-mosaic-zoom-mid=""
            disabled={!hasMosaic}
            onClick={() => setZoomCentered(3)}
            type="button"
          >
            3×
          </button>
          <button
            className="focus-ring inline-flex h-7 items-center rounded-inner bg-button-fill px-2 text-[12px] text-secondary transition-colors duration-[var(--mo-hover)] ease-pro enabled:hover:bg-button-fill-hover enabled:hover:text-primary disabled:opacity-45"
            data-mosaic-zoom-near=""
            disabled={!hasMosaic}
            onClick={() => setZoomCentered(7)}
            type="button"
          >
            7×
          </button>
          <button
            aria-pressed={showOriginal}
            className={'focus-ring ml-1 inline-flex h-7 items-center gap-1.5 rounded-inner px-2.5 text-[12px] transition-colors duration-[var(--mo-hover)] ease-pro disabled:opacity-45 '
              + (showOriginal
                ? 'bg-accent-surface text-primary shadow-[inset_0_0_0_1px_var(--door)]'
                : 'bg-button-fill text-primary enabled:hover:bg-button-fill-hover')}
            data-mosaic-original=""
            disabled={!hasMosaic}
            onClick={() => setShowOriginal((v) => !v)}
            type="button"
          >
            <Eye aria-hidden size={13} />
            {COPY.compareOriginal}
          </button>
        </div>

        <span className="truncate text-[12px] text-secondary" data-mosaic-stage-status="">
          {hasMosaic ? COPY.clickTileHint : COPY.subtitleDefault}
        </span>
      </div>

      {/* Main interactive stage */}
      <div
        aria-label="Photo mosaic preview"
        className={'relative min-h-[420px] flex-1 overflow-hidden rounded-floating bg-canvas shadow-[inset_0_0_0_1px_var(--hairline)] '
          + (hasMosaic ? (view.zoom > 1.02 ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer') : '')}
        data-mosaic-stage=""
        onPointerDown={handlePointerDown}
        onPointerLeave={() => setHoveredTile(null)}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
        ref={containerRef}
        role="group"
      >
        <canvas className="block h-full w-full" data-mosaic-canvas="" ref={canvasRef} />
        <canvas
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 block h-full w-full"
          data-mosaic-overlay=""
          ref={overlayCanvasRef}
        />

        {/* Quiet guidance overlay when waiting for target photo or >= 30 photos */}
        {!hasMosaic && emptyMessage && !busyLabel ? (
          <div className="pointer-events-none absolute inset-x-4 bottom-4 flex justify-center">
            <div className="rounded-floating bg-elevated px-3.5 py-2 text-[12px] text-primary shadow-raised" data-mosaic-empty-pill="">
              {emptyMessage}
            </div>
          </div>
        ) : null}

        {/* Calm progress pill for long worker operations */}
        {busyLabel ? (
          <div
            className="absolute inset-0 flex items-center justify-center bg-[color-mix(in_srgb,var(--bg-canvas)_72%,transparent)]"
            data-mosaic-busy-scrim=""
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
          >
            <div className="w-full max-w-xs space-y-2.5 rounded-floating bg-elevated p-4 shadow-floating">
              <div className="flex items-baseline justify-between gap-2 text-[12px]">
                <span className="truncate text-primary">{busyLabel}</span>
                {busyFraction !== null ? (
                  <span className="numeric text-secondary">{Math.round(busyFraction * 100)}%</span>
                ) : null}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-control-fill">
                <div
                  className="h-full rounded-full bg-[var(--door)] transition-[width] duration-[var(--mo-swap)] ease-pro"
                  style={{ width: `${Math.max(5, Math.min(100, Math.round((busyFraction ?? 0.2) * 100))).toString()}%` }}
                />
              </div>
              {onStopBusy ? (
                <div className="flex justify-end pt-0.5">
                  <button
                    className="focus-ring rounded-inner bg-button-fill px-2.5 py-1 text-[12px] text-primary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-button-fill-hover"
                    data-mosaic-stop-busy=""
                    onClick={onStopBusy}
                    type="button"
                  >
                    {COPY.stop}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
