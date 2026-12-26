import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';

import type { ManualPointPair } from '@/lib/align/photoAlign';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { BUTTON_GHOST } from '@/ui/primitives/buttonStyles';

export function manualStageDisplaySize(docW: number, docH: number, maxW: number, maxH = 340) {
  const s = Math.min(Math.max(64, maxW) / Math.max(1, docW), Math.max(64, maxH) / Math.max(1, docH));
  return { width: Math.max(1, Math.round(Math.max(1, docW) * s)), height: Math.max(1, Math.round(Math.max(1, docH) * s)) };
}

function drawPreview(canvas: HTMLCanvasElement, img: RgbaImage) {
  canvas.width = img.width; canvas.height = img.height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (ctx) ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
}

export function ManualPointsStage({ baseImage, movingImage, baseName, movingName, docWidth, docHeight, pairs, error, onChangePairs }: Readonly<{
  baseImage: RgbaImage; movingImage: RgbaImage; baseName: string; movingName: string;
  docWidth: number; docHeight: number; pairs: readonly ManualPointPair[]; error: string | null;
  onChangePairs: (next: readonly ManualPointPair[]) => void;
}>) {
  const [pending, setPending] = useState<{ refX: number; refY: number } | null>(null);
  const [drag, setDrag] = useState<{ side: 'ref' | 'src'; index: number; id: number } | null>(null);
  const [paneW, setPaneW] = useState(380);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const refCv = useRef<HTMLCanvasElement | null>(null);
  const srcCv = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return undefined;
    const measure = () => setPaneW((p) => { const n = Math.max(120, Math.floor(el.clientWidth) - 2); return Math.abs(p - n) <= 1 ? p : n; });
    measure();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    ro?.observe(el); window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, []);
  useLayoutEffect(() => { if (refCv.current) drawPreview(refCv.current, baseImage); }, [baseImage]);
  useLayoutEffect(() => { if (srcCv.current) drawPreview(srcCv.current, movingImage); }, [movingImage]);

  const box = manualStageDisplaySize(docWidth, docHeight, paneW);
  const toDoc = (cv: HTMLCanvasElement, cx: number, cy: number) => {
    const r = cv.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (cx - r.left) / Math.max(1, r.width))) * docWidth, y: Math.max(0, Math.min(1, (cy - r.top) / Math.max(1, r.height))) * docHeight };
  };
  const onClick = (side: 'ref' | 'src', e: PointerEvent<HTMLDivElement>) => {
    const cv = side === 'ref' ? refCv.current : srcCv.current;
    if (e.button !== 0 || drag || !cv) return;
    const pt = toDoc(cv, e.clientX, e.clientY);
    if (side === 'ref') { if (pairs.length < 4 || pending) setPending({ refX: pt.x, refY: pt.y }); }
    else if (pending) { setPending(null); onChangePairs([...pairs, { refX: pending.refX, refY: pending.refY, srcX: pt.x, srcY: pt.y }]); }
  };
  const onPinMove = (e: PointerEvent<HTMLButtonElement>) => {
    const cv = drag?.side === 'ref' ? refCv.current : srcCv.current;
    if (!drag || drag.id !== e.pointerId || !cv) return;
    const pt = toDoc(cv, e.clientX, e.clientY);
    onChangePairs(pairs.map((p, i) => (i === drag.index ? (drag.side === 'ref' ? { ...p, refX: pt.x, refY: pt.y } : { ...p, srcX: pt.x, srcY: pt.y }) : p)));
  };

  const prompt = pending ? `Click the same spot (${pairs.length + 1}) on the right photo.`
    : pairs.length < 4 ? `Click point ${pairs.length + 1} on the left photo.` : '4 pairs set perspective tilt. Drag any pin to adjust.';
  const hint = ['Set 2 to 4 matching pairs of points.', 'Set 2 to 4 matching pairs of points.', '2 pairs align move, turn, and scale. Add a 3rd or 4th for tilt.', '3 pairs add slant. Add a 4th for perspective tilt.', '4 pairs set perspective tilt. Drag any pin to adjust.'][Math.min(4, pairs.length)];

  const pane = (side: 'ref' | 'src', label: string, ref: typeof refCv, wait: boolean) => (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-[12px]">
        <span className="truncate font-medium text-primary">{label}</span>
        <span className="shrink-0 text-muted">{side === 'ref' ? 'Stays still' : 'Lines up'}</span>
      </div>
      <div className={'flex min-h-[180px] items-center justify-center overflow-hidden rounded-lg border bg-control-fill select-none ' + (wait ? 'border-primary' : 'border-hairline')} ref={side === 'ref' ? frameRef : undefined}>
        <div className="relative shrink-0 cursor-crosshair select-none" data-manual-points-pane={side} onPointerDown={(e) => onClick(side, e)} style={box}>
          <canvas className="block h-full w-full" ref={ref} />
          {pairs.map((pair, idx) => (
            <button aria-label={`Point ${idx + 1} on ${label}`} className="absolute flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center rounded-full border border-black/85 bg-white text-[11px] font-semibold text-black shadow-[0_1px_3px_rgba(0,0,0,0.55)] active:cursor-grabbing"
              data-manual-pin={`${side}-${idx + 1}`} key={`${side}-${idx}`}
              onPointerCancel={() => setDrag(null)} onPointerUp={() => setDrag(null)} onPointerMove={onPinMove}
              onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic */ } setDrag({ side, index: idx, id: e.pointerId }); }}
              style={{ left: `${((side === 'ref' ? pair.refX : pair.srcX) / Math.max(1, docWidth)) * 100}%`, top: `${((side === 'ref' ? pair.refY : pair.srcY) / Math.max(1, docHeight)) * 100}%` }} type="button">{idx + 1}</button>
          ))}
          {side === 'ref' && pending ? (
            <span aria-hidden="true" className="pointer-events-none absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/95 bg-black/80 text-[11px] font-semibold text-white shadow-[0_0_0_1px_rgba(0,0,0,0.75)]"
              style={{ left: `${(pending.refX / Math.max(1, docWidth)) * 100}%`, top: `${(pending.refY / Math.max(1, docHeight)) * 100}%` }}>{pairs.length + 1}</span>
          ) : null}
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-3" data-line-up-manual-stage="true">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[13px] font-medium text-primary">{prompt}</p>
        <p className="text-[12px] text-secondary">{hint}</p>
      </div>
      <div className="flex gap-3">{pane('ref', baseName, refCv, !pending && pairs.length < 4)}{pane('src', movingName, srcCv, Boolean(pending))}</div>
      {error ? <p className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-5 text-primary" role="status">{error}</p> : null}
      <div className="flex items-center gap-2">
        <button className={BUTTON_GHOST} disabled={pairs.length === 0 && !pending} onClick={() => { if (pending) setPending(null); else onChangePairs(pairs.slice(0, -1)); }} type="button">Undo point</button>
        <button className={BUTTON_GHOST} disabled={pairs.length === 0 && !pending} onClick={() => { setPending(null); onChangePairs([]); }} type="button">Clear points</button>
      </div>
    </div>
  );
}
