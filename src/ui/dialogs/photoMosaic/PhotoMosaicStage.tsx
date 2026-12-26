import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Eye, Maximize2, Minus, Plus } from 'lucide-react';

import {
  applyPhotographicTileTint, computeCoverCropRect, hitTestMosaicTile, insetHexPixelVertices,
  insetTilePixelBox, MOSAIC_GAP_FILL, tileShapeAspect,
  type MosaicPhotoDescriptor, type MosaicPlan, type MosaicSettings,
} from '@/lib/image/photoMosaic/photoMosaicCore';
import { BUTTON_ICON, BUTTON_SECONDARY, BUTTON_TOGGLE } from '@/ui/primitives/buttonStyles';
import { ProgressFill } from '@/ui/primitives/ProgressFill';

import { decodeResizedBitmap, type MosaicSourcePhotoEntry } from './photoMosaicIO';

export interface StageThumbnail {
  readonly photoId: string; readonly width: number; readonly height: number;
  readonly getCanvas: () => OffscreenCanvas; readonly getDataUrl: () => string | null;
}

interface Props {
  readonly targetPreviewUrl: string | null; readonly targetWidth: number; readonly targetHeight: number;
  readonly plan: MosaicPlan | null; readonly photos: readonly MosaicPhotoDescriptor[];
  readonly thumbnailsById: ReadonlyMap<string, StageThumbnail>; readonly sourcesById: ReadonlyMap<string, MosaicSourcePhotoEntry>;
  readonly settings: MosaicSettings; readonly selectedTileIndex: number | null;
  readonly onSelectTile: (tileIndex: number | null) => void;
  readonly emptyMessage: string | null; readonly busyLabel: string | null;
  readonly busyFraction: number | null; readonly onStopBusy?: () => void;
}

export function PhotoMosaicStage({
  busyFraction, busyLabel, emptyMessage, onSelectTile, onStopBusy, photos, plan,
  selectedTileIndex, settings, sourcesById, targetHeight, targetPreviewUrl, targetWidth, thumbnailsById,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const [stage, setStage] = useState({ w: 680, h: 520 });
  const [view, setView] = useState({ zoom: 1, panX: 0, panY: 0 });
  const [showOriginal, setShowOriginal] = useState(false);
  const [hoveredTile, setHoveredTile] = useState<number | null>(null);
  const [tick, setTick] = useState(0);

  const activePlan = plan && plan.assignments.length > 0 && plan.targetWidth === targetWidth && plan.targetHeight === targetHeight ? plan : null;
  const sharpCacheRef = useRef(new Map<string, ImageBitmap>());
  const inFlightRef = useRef(new Set<string>());
  const queueRef = useRef<string[]>([]);
  const tickTimerRef = useRef<number | null>(null);
  const sourcesRef = useRef(sourcesById);
  sourcesRef.current = sourcesById;
  const scratchRef = useRef<OffscreenCanvas | null>(null);
  const backRef = useRef<OffscreenCanvas | null>(null);
  const targetImgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ id: number; sx: number; sy: number; px: number; py: number; moved: boolean } | null>(null);

  useEffect(() => {
    for (const [id, bmp] of sharpCacheRef.current) {
      if (!sourcesById.has(id)) { sharpCacheRef.current.delete(id); try { bmp.close(); } catch { /* closed */ } }
    }
  }, [sourcesById]);

  useEffect(() => {
    const cache = sharpCacheRef.current, inflight = inFlightRef.current, queue = queueRef.current;
    return () => {
      if (tickTimerRef.current !== null) { window.clearTimeout(tickTimerRef.current); tickTimerRef.current = null; }
      for (const bmp of cache.values()) { try { bmp.close(); } catch { /* closed */ } }
      cache.clear(); inflight.clear(); queue.length = 0;
    };
  }, []);

  useEffect(() => {
    setView({ zoom: 1, panX: 0, panY: 0 }); setShowOriginal(false); setHoveredTile(null);
    if (!targetPreviewUrl) { targetImgRef.current = null; return; }
    let cancelled = false;
    const img = new Image();
    img.onload = () => { if (!cancelled) { targetImgRef.current = img; setTick((v) => v + 1); } };
    img.src = targetPreviewUrl;
    return () => { cancelled = true; };
  }, [targetPreviewUrl]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => { const r = el.getBoundingClientRect(); if (r.width > 40 && r.height > 40) setStage({ w: Math.round(r.width), h: Math.round(r.height) }); };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const fit = useMemo(() => {
    const aw = Math.max(80, stage.w - 40), ah = Math.max(80, stage.h - 40), aspect = Math.max(0.1, targetWidth / Math.max(1, targetHeight));
    const w = aw / aspect > ah ? ah * aspect : aw;
    return { w, h: w / aspect };
  }, [stage.h, stage.w, targetHeight, targetWidth]);

  const drawRect = useMemo(() => {
    const w = fit.w * view.zoom, h = fit.h * view.zoom;
    return { x: (stage.w - w) * 0.5 + view.panX, y: (stage.h - h) * 0.5 + view.panY, w, h };
  }, [fit.h, fit.w, stage.h, stage.w, view]);

  const clampPan = useCallback((px: number, py: number, z: number) => {
    const mx = Math.max(0, (fit.w * z - stage.w) * 0.5 + 48), my = Math.max(0, (fit.h * z - stage.h) * 0.5 + 48);
    return { panX: Math.max(-mx, Math.min(mx, px)), panY: Math.max(-my, Math.min(my, py)) };
  }, [fit.h, fit.w, stage.h, stage.w]);

  const zoomTo = useCallback((next: number, pivotX?: number, pivotY?: number) => {
    const z = Math.max(1, Math.min(12, next));
    setView((prev) => {
      if (z <= 1.001) return { zoom: 1, panX: 0, panY: 0 };
      const ratio = z / prev.zoom, cx = (pivotX ?? stage.w * 0.5) - stage.w * 0.5, cy = (pivotY ?? stage.h * 0.5) - stage.h * 0.5;
      return { zoom: z, ...clampPan(cx - (cx - prev.panX) * ratio, cy - (cy - prev.panY) * ratio, z) };
    });
  }, [clampPan, stage.h, stage.w]);

  const scheduleSharpRepaint = useCallback(() => {
    if (tickTimerRef.current !== null) return;
    tickTimerRef.current = window.setTimeout(() => {
      tickTimerRef.current = null;
      setTick((v) => v + 1);
    }, 64);
  }, []);

  const pumpSharp = useCallback(() => {
    const cache = sharpCacheRef.current, inflight = inFlightRef.current, queue = queueRef.current;
    while (inflight.size < 3 && queue.length > 0) {
      const id = queue.shift()!;
      if (cache.has(id) || inflight.has(id)) continue;
      const src = sourcesRef.current.get(id);
      if (!src) continue;
      inflight.add(id);
      void src.loadFullBlob().then((blob) => decodeResizedBitmap(blob, 512)).then(({ bitmap }) => {
        if (sourcesRef.current.get(id) !== src) { bitmap.close(); return; }
        cache.set(id, bitmap);
        while (cache.size > 120) { const old = cache.keys().next().value; if (!old) break; const b = cache.get(old); cache.delete(old); try { b?.close(); } catch { /* closed */ } }
        scheduleSharpRepaint();
      }).catch(() => undefined).finally(() => { inflight.delete(id); pumpSharp(); });
    }
  }, [scheduleSharpRepaint]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.max(1, Math.round(stage.w * dpr)), ph = Math.max(1, Math.round(stage.h * dpr));
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) return;
    if (!activePlan || (showOriginal && targetImgRef.current)) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, stage.w, stage.h);
      if (targetImgRef.current) ctx.drawImage(targetImgRef.current, drawRect.x, drawRect.y, drawRect.w, drawRect.h);
      return;
    }

    if (!backRef.current) backRef.current = new OffscreenCanvas(pw, ph);
    const back = backRef.current;
    if (back.width !== pw || back.height !== ph) { back.width = pw; back.height = ph; }
    const bCtx = back.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
    if (!bCtx) return;

    bCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bCtx.clearRect(0, 0, stage.w, stage.h);
    bCtx.save();
    bCtx.beginPath(); bCtx.rect(drawRect.x, drawRect.y, drawRect.w, drawRect.h); bCtx.clip();
    bCtx.fillStyle = MOSAIC_GAP_FILL; bCtx.fillRect(drawRect.x, drawRect.y, drawRect.w, drawRect.h);

    if (!scratchRef.current) scratchRef.current = new OffscreenCanvas(4, 4);
    const scratch = scratchRef.current, sCtx = scratch.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
    const aspect = tileShapeAspect(settings.shape), wantSharp: string[] = [], wantSet = new Set<string>();
    const visible: number[] = [];
    for (let i = 0; i < activePlan.cells.length; i += 1) {
      const cell = activePlan.cells[i]!, cx = drawRect.x + cell.x * drawRect.w, cy = drawRect.y + cell.y * drawRect.h;
      if (cx + cell.w * drawRect.w < -2 || cx > stage.w + 2 || cy + cell.h * drawRect.h < -2 || cy > stage.h + 2) continue;
      visible.push(i);
    }

    let cursor = 0, cancelled = false, rafId = 0, clipped = true;
    const endClip = () => { if (clipped) { clipped = false; bCtx.restore(); } };
    const drawBatch = () => {
      if (cancelled) return;
      const t0 = performance.now();
      const startCursor = cursor;
      while (cursor < visible.length) {
        const i = visible[cursor++]!;
        const cell = activePlan.cells[i]!, cx = drawRect.x + cell.x * drawRect.w, cy = drawRect.y + cell.y * drawRect.h;
        const cw = cell.w * drawRect.w, ch = cell.h * drawRect.h;
        const photo = photos[activePlan.assignments[i]!.photoIndex], target = activePlan.targetTiles[i];
        if (!photo || !target) continue;

        const deviceEdge = Math.max(cw, ch) * dpr, sharpBmp = sharpCacheRef.current.get(photo.photoId);
        if (sharpBmp) { sharpCacheRef.current.delete(photo.photoId); sharpCacheRef.current.set(photo.photoId, sharpBmp); }
        else if (deviceEdge >= 42 && !wantSet.has(photo.photoId) && wantSharp.length < 48) { wantSet.add(photo.photoId); wantSharp.push(photo.photoId); }

        const thumb = thumbnailsById.get(photo.photoId), drawable: CanvasImageSource | null = sharpBmp ?? thumb?.getCanvas() ?? null;
        const srcW = sharpBmp ? sharpBmp.width : (thumb?.width ?? 0), srcH = sharpBmp ? sharpBmp.height : (thumb?.height ?? 0);
        if (!drawable || srcW < 1 || srcH < 1) continue;
        const crop = computeCoverCropRect(srcW, srcH, aspect, photo.cropX, photo.cropY);

        let tileSrc: CanvasImageSource = drawable, tinted = false, rw = 0, rh = 0;
        if (settings.tintStrength > 0.001 && sCtx) {
          rw = Math.max(4, Math.min(420, Math.ceil(cw * dpr)));
          rh = Math.max(4, Math.min(420, Math.ceil(ch * dpr)));
          if (scratch.width !== rw || scratch.height !== rh) { scratch.width = rw; scratch.height = rh; }
          else sCtx.clearRect(0, 0, rw, rh);
          sCtx.imageSmoothingEnabled = true; sCtx.imageSmoothingQuality = deviceEdge >= 42 ? 'high' : 'medium';
          sCtx.drawImage(drawable, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, rw, rh);
          const img = sCtx.getImageData(0, 0, rw, rh);
          applyPhotographicTileTint(img.data, rw, rh, target.srgb3x3, settings.tintStrength);
          sCtx.putImageData(img, 0, 0); tileSrc = scratch; tinted = true;
        }

        if (settings.shape === 'hexagon') {
          const verts = insetHexPixelVertices(cell, drawRect.w, drawRect.h, settings.gapRatio);
          if (verts.length === 6) {
            bCtx.save(); bCtx.beginPath(); bCtx.moveTo(drawRect.x + verts[0]!.x, drawRect.y + verts[0]!.y);
            for (let v = 1; v < 6; v += 1) bCtx.lineTo(drawRect.x + verts[v]!.x, drawRect.y + verts[v]!.y);
            bCtx.closePath(); bCtx.clip();
            if (tinted) bCtx.drawImage(tileSrc, 0, 0, rw, rh, cx, cy, cw, ch);
            else bCtx.drawImage(tileSrc, crop.sx, crop.sy, crop.sw, crop.sh, cx, cy, cw, ch);
            bCtx.restore();
          }
        } else {
          const box = insetTilePixelBox(cell, drawRect.w, drawRect.h, settings.gapRatio);
          if (tinted) bCtx.drawImage(tileSrc, 0, 0, rw, rh, drawRect.x + box.x, drawRect.y + box.y, box.w, box.h);
          else bCtx.drawImage(tileSrc, crop.sx, crop.sy, crop.sw, crop.sh, drawRect.x + box.x, drawRect.y + box.y, box.w, box.h);
        }
        if (cursor - startCursor >= 16 && performance.now() - t0 >= 16) break;
      }
      if (cursor < visible.length) {
        rafId = window.requestAnimationFrame(drawBatch);
        return;
      }
      endClip();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, pw, ph);
      ctx.drawImage(back, 0, 0);
      queueRef.current = wantSharp;
      if (wantSharp.length > 0) pumpSharp();
    };

    drawBatch();
    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      endClip();
    };
  }, [activePlan, drawRect, photos, pumpSharp, settings, showOriginal, stage.h, stage.w, thumbnailsById, tick]);

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    overlay.width = Math.max(1, Math.round(stage.w * dpr)); overlay.height = Math.max(1, Math.round(stage.h * dpr));
    const ctx = overlay.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, stage.w, stage.h);
    if (!activePlan || showOriginal) return;

    ctx.save(); ctx.beginPath(); ctx.rect(drawRect.x, drawRect.y, drawRect.w, drawRect.h); ctx.clip();
    const outline = (idx: number, selected: boolean) => {
      const cell = activePlan.cells[idx];
      if (!cell) return;
      ctx.save();
      if (settings.shape === 'hexagon') {
        const verts = insetHexPixelVertices(cell, drawRect.w, drawRect.h, settings.gapRatio);
        if (verts.length !== 6) { ctx.restore(); return; }
        ctx.beginPath(); ctx.moveTo(drawRect.x + verts[0]!.x, drawRect.y + verts[0]!.y);
        for (let v = 1; v < 6; v += 1) ctx.lineTo(drawRect.x + verts[v]!.x, drawRect.y + verts[v]!.y);
        ctx.closePath();
      } else {
        const box = insetTilePixelBox(cell, drawRect.w, drawRect.h, settings.gapRatio);
        ctx.beginPath(); ctx.rect(drawRect.x + box.x + 0.5, drawRect.y + box.y + 0.5, Math.max(1, box.w - 1), Math.max(1, box.h - 1));
      }
      ctx.strokeStyle = selected ? 'rgba(0,0,0,0.72)' : 'rgba(0,0,0,0.5)'; ctx.lineWidth = selected ? 4 : 2.5; ctx.stroke();
      ctx.strokeStyle = selected ? 'rgba(255,255,255,0.96)' : 'rgba(255,255,255,0.78)'; ctx.lineWidth = selected ? 2 : 1.25; ctx.stroke();
      ctx.restore();
    };
    if (hoveredTile !== null && hoveredTile !== selectedTileIndex) outline(hoveredTile, false);
    if (selectedTileIndex !== null) outline(selectedTileIndex, true);
    ctx.restore();
  }, [activePlan, drawRect, hoveredTile, selectedTileIndex, settings.gapRatio, settings.shape, showOriginal, stage.h, stage.w]);

  const tileAt = useCallback((clientX: number, clientY: number) => {
    if (!activePlan || !containerRef.current) return null;
    const b = containerRef.current.getBoundingClientRect();
    const idx = hitTestMosaicTile(activePlan.cells, (clientX - b.left - drawRect.x) / drawRect.w, (clientY - b.top - drawRect.y) / drawRect.h, settings.shape);
    return idx >= 0 ? idx : null;
  }, [activePlan, drawRect, settings.shape]);

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !activePlan || busyLabel || e.target !== canvasRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, px: view.panX, py: view.panY, moved: false };
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (d && d.id === e.pointerId) {
      const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
      if (Math.hypot(dx, dy) > 4) d.moved = true;
      if (d.moved && view.zoom > 1.01) setView((p) => ({ ...p, ...clampPan(d.px + dx, d.py + dy, p.zoom) }));
      return;
    }
    setHoveredTile(activePlan && !showOriginal ? tileAt(e.clientX, e.clientY) : null);
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current; dragRef.current = null;
    if (d && d.id === e.pointerId && !d.moved && activePlan && !showOriginal) onSelectTile(tileAt(e.clientX, e.clientY));
  };
  // React listens to the wheel passively, and a passive listener cannot keep the page itself from zooming under a pinch.
  const wheelRef = useRef<((e: WheelEvent) => void) | null>(null);
  useEffect(() => {
    wheelRef.current = (e) => {
      if (!activePlan || !containerRef.current) return;
      e.preventDefault();
      const b = containerRef.current.getBoundingClientRect();
      zoomTo(view.zoom * (e.deltaY < 0 ? 1.25 : 0.8), e.clientX - b.left, e.clientY - b.top);
    };
  });
  useEffect(() => {
    const box = containerRef.current, turn = (e: WheelEvent) => wheelRef.current?.(e);
    box?.addEventListener('wheel', turn, { passive: false });
    return () => box?.removeEventListener('wheel', turn);
  }, []);

  const hasMosaic = Boolean(activePlan);
  const pct = busyFraction === null ? 38 : Math.max(5, Math.min(100, Math.round(busyFraction * 100)));

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button aria-label="Zoom out" className={BUTTON_ICON} data-mosaic-zoom-out="" disabled={!hasMosaic || view.zoom <= 1.01} onClick={() => zoomTo(view.zoom / 1.75)} type="button"><Minus aria-hidden size={14} /></button>
          <span className="numeric min-w-[36px] text-center text-[12px] text-secondary" data-mosaic-zoom-label="">{view.zoom <= 1.02 ? '1×' : `${(Math.round(view.zoom * 10) / 10).toString()}×`}</span>
          <button aria-label="Zoom in" className={BUTTON_ICON} data-mosaic-zoom-in="" disabled={!hasMosaic || view.zoom >= 11.99} onClick={() => zoomTo(view.zoom * 1.75)} type="button"><Plus aria-hidden size={14} /></button>
          <button className={BUTTON_SECONDARY + ' ml-1'} data-mosaic-zoom-fit="" disabled={!hasMosaic || view.zoom <= 1.02} onClick={() => zoomTo(1)} type="button"><Maximize2 aria-hidden size={12} />Fit</button>
          <button aria-pressed={showOriginal} className={BUTTON_TOGGLE + ' ml-1'} data-mosaic-original="" disabled={!hasMosaic} onClick={() => setShowOriginal((v) => !v)} type="button"><Eye aria-hidden size={13} />Original</button>
        </div>
        {hasMosaic ? <span className="truncate text-[12px] text-secondary" data-mosaic-stage-status="">Click any tile to inspect or swap it</span> : null}
      </div>

      <div aria-label="Photo mosaic preview" className={'relative min-h-0 flex-1 overflow-hidden rounded-floating bg-canvas shadow-[inset_0_0_0_1px_var(--hairline)] ' + (hasMosaic ? (view.zoom > 1.02 ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer') : '')}
        data-mosaic-stage="" onPointerDown={onDown} onPointerLeave={() => setHoveredTile(null)} onPointerMove={onMove} onPointerUp={onUp} ref={containerRef} role="group">
        <canvas className="block h-full w-full" data-mosaic-canvas="" ref={canvasRef} />
        <canvas aria-hidden="true" className="pointer-events-none absolute inset-0 block h-full w-full" data-mosaic-overlay="" ref={overlayRef} />
        {!hasMosaic && emptyMessage && !busyLabel ? (
          <div className="pointer-events-none absolute inset-x-4 bottom-4 flex justify-center">
            <div className="rounded-floating bg-elevated px-3.5 py-2 text-[12px] text-primary shadow-raised" data-mosaic-empty-pill="">{emptyMessage}</div>
          </div>
        ) : null}
        {busyLabel ? (
          <div className="absolute inset-0 flex items-center justify-center bg-[color-mix(in_srgb,var(--bg-canvas)_72%,transparent)]" data-mosaic-busy-scrim="" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
            <div className="w-full max-w-xs space-y-2.5 rounded-floating bg-elevated p-4 shadow-floating">
              <div className="flex items-baseline justify-between gap-2 text-[12px]">
                <span className="truncate text-primary">{busyLabel}</span>
                {busyFraction !== null ? <span className="numeric text-secondary">{Math.round(busyFraction * 100)}%</span> : null}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-control-fill"><ProgressFill percent={pct} /></div>
              {onStopBusy ? <div className="flex justify-end"><button className={BUTTON_SECONDARY} data-mosaic-stop-busy="" onClick={onStopBusy} type="button">Stop</button></div> : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
