import { useCallback, useEffect, useRef, useState } from 'react';
import type { GeneralImageCapture, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import type { AreaEditRect } from '@/lib/automation/generalImage/areaEdit';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { useEditorStore } from '@/state/editorStore';
import { useScrollViewportPan } from '@/ui/hooks/useScrollViewportPan';
import { renderGeneralImageInspectionPair } from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';
import { GENERAL_IMAGE_INSPECTOR_COPY as COPY } from './generalImageInspectorCopy';

/** Both scrollports address one native rectangle; only that visible region is decoded, never the whole photo. */
export function GeneralImageNativeInspection({ capture, candidate }: Readonly<{ capture: GeneralImageCapture; candidate: GeneralImagePixels }>) {
  const before = useRef<HTMLDivElement>(null), after = useRef<HTMLDivElement>(null);
  const document = useEditorStore(state => state.document);
  const [rect, setRect] = useState<AreaEditRect | null>(null);
  const [loaded, setLoaded] = useState<Readonly<{ rect: AreaEditRect; candidate: GeneralImagePixels; document: typeof document; before: string; after: string }> | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const plan = capture.scaledPhoto!;
  const panBefore = useScrollViewportPan(before, true), panAfter = useScrollViewportPan(after, true);
  const synchronize = useCallback((viewport: HTMLDivElement, other: HTMLDivElement | null) => {
    if (other) { other.scrollLeft = viewport.scrollLeft; other.scrollTop = viewport.scrollTop; }
    const x = Math.min(plan.documentWidth - 1, Math.max(0, Math.floor(viewport.scrollLeft)));
    const y = Math.min(plan.documentHeight - 1, Math.max(0, Math.floor(viewport.scrollTop)));
    const width = Math.min(1600, viewport.clientWidth || 480, plan.documentWidth - x);
    const height = Math.min(1600, viewport.clientHeight || 300, plan.documentHeight - y);
    setRect(previous => previous?.x === x && previous.y === y && previous.width === width && previous.height === height ? previous : { x, y, width, height });
  }, [plan.documentWidth, plan.documentHeight]);
  useEffect(() => {
    const viewport = before.current;
    if (!viewport) return undefined;
    const measure = () => synchronize(viewport, after.current);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(viewport);
    return () => observer?.disconnect();
  }, [synchronize]);
  useEffect(() => {
    if (!rect) return undefined;
    let current = true;
    const urls: string[] = [];
    setUnavailable(false);
    setLoaded(null);
    const timer = setTimeout(() => {
      void renderGeneralImageInspectionPair(capture, candidate, rect).then(pair => {
        if (!current) return;
        if (!pair) { setUnavailable(true); return; }
        for (const png of [pair.before, pair.after]) urls.push(URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(png)], { type: 'image/png' })));
        setLoaded({ rect, candidate, document, before: urls[0]!, after: urls[1]! });
      }, () => { if (current) setUnavailable(true); });
    }, 100);
    return () => { current = false; clearTimeout(timer); urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [capture, candidate, rect, document]);
  const pair = loaded?.rect === rect && loaded.candidate === candidate && loaded.document === document ? loaded : null;
  return <div className="grid gap-2">
    <p className="text-[12px] text-secondary">{COPY.nativeDetail}</p>
    <div className="grid min-w-0 grid-cols-2 gap-2">
      {([['before', before, after, panBefore, COPY.before], ['after', after, before, panAfter, COPY.after]] as const).map(([side, ref, other, pan, label]) => <figure key={side} className="grid min-w-0 gap-1">
        <figcaption className="text-[12px] text-primary">{label}</figcaption>
        <div ref={ref} role="region" aria-label={label} tabIndex={0} onPointerDown={event => { event.currentTarget.focus(); pan.onPointerDown(event); }} onPointerMove={pan.onPointerMove} onPointerUp={pan.onPointerUp} onPointerCancel={pan.onPointerCancel} onScroll={event => synchronize(event.currentTarget, other.current)} className="focus-ring h-[40svh] min-w-0 touch-none overflow-auto border border-border">
          <div className="relative" style={{ width: plan.documentWidth, height: plan.documentHeight }}>
            {pair && rect ? <img draggable={false} alt={label} src={pair[side]} className="absolute max-w-none" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }} /> : null}
          </div>
        </div>
      </figure>)}
    </div>
    {!pair ? <p role="status" className="text-[12px] text-secondary">{unavailable ? COPY.nativeUnavailable : COPY.nativeLoading}</p> : null}
  </div>;
}
