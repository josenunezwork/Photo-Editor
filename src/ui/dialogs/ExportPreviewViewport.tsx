import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { clsx } from 'clsx';

import type { ExportPreviewBackdrop } from '@/lib/export/exportSizePresets';
import { exportPreviewLayout, exportPreviewPan, exportPreviewZoomAt, type ExportPreviewView, type PreviewBox } from './exportPreviewView';

/** Space kept round a fitted picture, px. */
const FIT_MARGIN = 16;
const SOLID = { white: '#ffffff', black: '#050505' } as const;
const NO_BOX: PreviewBox = { width: 0, height: 0 };

interface DecodedPicture { src: string; width: number; height: number }

/** The picture to draw: the last one stays until the next is decoded, so a new encode never flashes an empty frame. */
function useDecodedPicture(src: string | null): DecodedPicture | null {
  const [decoded, setDecoded] = useState<DecodedPicture | null>(null);
  const canDecode = typeof Image !== 'undefined' && typeof Image.prototype.decode === 'function';
  useLayoutEffect(() => {
    if (!canDecode) return;
    if (!src) {
      setDecoded(null);
      return;
    }
    let live = true;
    const image = new Image();
    image.src = src;
    image.decode().then(
      () => { if (live) setDecoded({ src, width: image.naturalWidth, height: image.naturalHeight }); },
      // A replaced picture's URL is revoked while it decodes; the next one is already on its way.
      () => undefined,
    );
    return () => { live = false; };
  }, [canDecode, src]);
  return canDecode ? decoded : src ? { src, width: 0, height: 0 } : null;
}

interface ExportPreviewViewportProps {
  view: ExportPreviewView;
  src: string | null;
  alt: string;
  label: string;
  /** Pixel size of the file the picture stands for; null takes the picture's own size. */
  size: PreviewBox | null;
  /** What shows through the picture's transparent parts; white and black fill the frame too. */
  backdrop: ExportPreviewBackdrop;
  /** The file's own fill, for a picture that stands in for it without one. */
  fill?: 'white' | 'black';
  updating?: boolean;
  /** The same picture before compression, drawn over this one while it is held. */
  original?: string | null;
  onError?: () => void;
  children?: ReactNode;
}

/** A picture that is fitted, zoomed at the pointer and dragged. Two viewports sharing one view show the same place. */
export function ExportPreviewViewport({ view, src, alt, label, size, backdrop, fill, updating = false, original = null, onError, children }: ExportPreviewViewportProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<PreviewBox>(NO_BOX);
  const [grabbing, setGrabbing] = useState(false);
  const state = useSyncExternalStore(view.subscribe, view.get);
  const picture = useDecodedPicture(src);
  const width = size?.width ?? picture?.width ?? 0;
  const height = size?.height ?? picture?.height ?? 0;
  const layout = exportPreviewLayout(state, frame, { width, height }, FIT_MARGIN);
  const live = useRef({ frame, picture: { width, height }, layout });
  live.current = { frame, picture: { width, height }, layout };

  useLayoutEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    const measure = () => setFrame((current) => current.width === element.clientWidth && current.height === element.clientHeight
      ? current : { width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => { view.setFitZoom(layout.fitZoom); }, [layout.fitZoom, view]);

  // React's own wheel listener is passive, and a pinch must not zoom the page.
  useEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      const { layout: at, frame: box, picture: of } = live.current;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const bounds = element.getBoundingClientRect();
        const step = Math.max(-30, Math.min(30, event.deltaY));
        view.set(exportPreviewZoomAt(at, box, of, at.zoom * Math.exp(-step * 0.01),
          { x: event.clientX - bounds.left, y: event.clientY - bounds.top }));
      } else if (at.pannable) {
        event.preventDefault();
        view.set(exportPreviewPan(at, box, of, -event.deltaX, -event.deltaY));
      }
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [view]);

  const pan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !layout.pannable) return;
    const element = event.currentTarget;
    const { pointerId } = event;
    let last = { x: event.clientX, y: event.clientY };
    element.setPointerCapture?.(pointerId);
    setGrabbing(true);
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      const { layout: at, frame: box, picture: of } = live.current;
      view.set(exportPreviewPan(at, box, of, next.clientX - last.x, next.clientY - last.y));
      last = { x: next.clientX, y: next.clientY };
    };
    const end = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      setGrabbing(false);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', end);
      element.removeEventListener('pointercancel', end);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
  };

  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
    const step = event.shiftKey ? 200 : 40;
    const pans: Record<string, readonly [number, number]> = {
      ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step],
    };
    const by = pans[event.key];
    const { frame: box, picture: of } = live.current;
    if (by) view.set(exportPreviewPan(layout, box, of, by[0], by[1]));
    else if (event.key === '+' || event.key === '=') view.zoomBy(1);
    else if (event.key === '-') view.zoomBy(-1);
    else if (event.key === '0') view.fit();
    else if (event.key === '1') view.actual();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const solid = fill ?? (backdrop === 'transparent' ? null : backdrop);
  // The squares keep their size on screen at any zoom.
  const square = 16 / layout.zoom;
  const pictureStyle: CSSProperties = solid ? { backgroundColor: SOLID[solid] } : {
    backgroundColor: '#f7f7f8',
    backgroundImage: 'repeating-conic-gradient(#d5d5d8 0% 25%, #f7f7f8 0% 50%)',
    backgroundSize: `${square}px ${square}px`,
  };
  const imageClass = clsx('absolute inset-0 h-full w-full max-w-none select-none object-contain', layout.zoom >= 2 && '[image-rendering:pixelated]');
  return (
    <div
      aria-label={label}
      className={clsx('focus-ring relative h-full w-full touch-none overflow-hidden rounded-floating bg-inset', layout.pannable && (grabbing ? 'cursor-grabbing' : 'cursor-grab'))}
      data-export-preview-frame="true"
      onDoubleClick={(event) => {
        if (state.mode === 'free') { view.fit(); return; }
        const bounds = event.currentTarget.getBoundingClientRect();
        view.set({ ...exportPreviewZoomAt(layout, frame, { width, height }, 1,
          { x: event.clientX - bounds.left, y: event.clientY - bounds.top }), glide: true });
      }}
      onKeyDown={key}
      onPointerDown={pan}
      ref={frameRef}
      role="region"
      style={backdrop === 'transparent' ? undefined : { backgroundColor: SOLID[backdrop] }}
      tabIndex={0}
    >
      <div
        className={clsx('absolute left-0 top-0 origin-top-left', state.glide && 'transition-transform duration-[var(--motion-glide)] ease-pro')}
        style={{
          width, height, transform: `translate(${layout.left}px, ${layout.top}px) scale(${layout.zoom})`,
        }}
      >
        {/* Half a screen pixel inside the picture, so no light line shows round its edge at a fractional zoom. */}
        {picture ? <div aria-hidden="true" className="absolute" style={{ ...pictureStyle, inset: 0.75 / layout.zoom }} /> : null}
        {picture ? <img alt={alt} className={imageClass} data-export-preview-updating={updating || undefined}
          decoding="sync" draggable={false} onError={onError} src={picture.src} /> : null}
        {/* The held original gets the same inset backing: a backing on the image itself paled its partly covered edge rows. */}
        {picture && original ? <div aria-hidden="true" className="absolute" style={{ ...pictureStyle, inset: 0.75 / layout.zoom }} /> : null}
        {picture && original ? <img alt="" className={imageClass} decoding="sync" draggable={false} src={original} /> : null}
      </div>
      {children}
    </div>
  );
}
