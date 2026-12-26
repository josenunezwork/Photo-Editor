import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { crispPan, photoPixelsMeetWithinScreenPixels } from '@/engine/crispPan';
import type { Document } from '@/model/Document';
import { AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE } from '@/lib/shell/shortcutBoundaries';
import { useEditorStore } from '@/state/editorStore';
import {
  SPLIT_COMPARE_DRAG_SLOP_PX, SPLIT_COMPARE_HANDLE, splitCompareBeforeClip, splitCompareFractionAt, splitCompareHandleLeft,
  splitCompareKeyFraction, splitComparePhotoRect, splitCompareRelease, splitCompareToggle,
  splitCompareVisibleSpan, splitCompareX,
} from './resultSplitGeometry';
import { drawEvenPixels, wholeScreenPixelBox } from './evenPhotoPixels';
import { RULER_LEFT_WIDTH, RULER_TOP_HEIGHT } from './overlayPainters';
import { RESULT_SPLIT_COMPARE_COPY as COPY } from './resultSplitCompareCopy';
import { CompareGripGlyph } from '@/ui/primitives/compareSplit';
import { MOTION_MS } from '@/ui/primitives/motion';

const CANVAS_AREA_ID = 'canvas-workspace';
/** A press on the handle glides the divider to its place; a drag and a view change never wait for it. */
const SETTLE_MS = MOTION_MS.swap;
/** The grip's grow under the pointer. */
const GROW_MS = MOTION_MS.swap;
const SETTLE_EASING = 'var(--ease-out)';
/** The one-time peek: the divider sweeps out to 40 % and back, 600 ms in all, to show Before and After. */
const PEEK_OPEN = 0.4;
const PEEK_DELAY_MS = 300;
const PEEK_GLIDE_MS = 300;
const PEEK_HOLD_MS = 0;
/** The pills sit at the photo's top corners; a pill fades out over FADE_PX as the divider comes within reach of it. */
const PILL_INSET_PX = 8;
const PILL_WIDTH_PX = { before: 56, after: 48 } as const;
const PILL_FADE_PX = 28;
/** The grip is one 28 px disc that grows to 1.2x under the pointer and 1.3x while dragged (not at all under reduced motion). */
const GRIP_GROW = { idle: 1, hover: 1.2, drag: 1.3 } as const;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** The photo without the result, as a picture of the whole photo. The caller owns `image` and may close it once replaced. */
export interface ResultSplitCompareBefore {
  readonly image: ImageBitmap;
  readonly width: number;
  readonly height: number;
  /** True while the picture still shows the photo as it is. Asked once, when the picture is handed over. */
  isCurrent(): boolean;
}

interface AcceptedPicture {
  readonly before: ResultSplitCompareBefore;
  /** The photo the picture was read from; a different object means the photo has changed since. */
  readonly document: Document;
}

function reducedMotion(): boolean {
  try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; }
}

function useCanvasArea(): Readonly<{ host: HTMLElement | null; width: number; height: number }> {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => { setHost(globalThis.document.getElementById(CANVAS_AREA_ID)); }, []);
  useLayoutEffect(() => {
    if (!host) return undefined;
    const measure = () => setSize(previous => previous.width === host.clientWidth && previous.height === host.clientHeight
      ? previous : { width: host.clientWidth, height: host.clientHeight });
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [host]);
  return { host, ...size };
}

/**
 * The canvas is the reply: a divider on the photo itself, with the photo as it was on its left and the result on its
 * right. It rests at the photo's left edge, so nothing covers the result until the person drags it, presses it, or
 * moves it with the arrow keys.
 *
 * Display only. The result side is the live canvas; the before side is one picture, drawn once when it is handed over
 * and then only re-placed and clipped in CSS (between whole zooms, the part in view is drawn from it), so dragging,
 * zooming and panning read nothing back from the GPU. Only the handle takes the pointer; everywhere else the photo stays
 * the active tool's.
 */
export function ResultSplitCompare({
  before, paused = false, peek = false, onPeek, labelsWhenOpen = false,
  initialFraction = 0, beforeLabel = COPY.before, afterLabel = COPY.after,
  accentColor = 'var(--ask)', captureBackdrop = false, showDivider = true, overlay,
}: Readonly<{
  before: ResultSplitCompareBefore | null;
  /** Another before view owns the photo for now (Before is held, or the arrival wipe is playing). */
  paused?: boolean;
  /** Open to 35 % and back once, the first time the divider shows, so the person sees what it does. */
  peek?: boolean;
  /** The peek has started; the caller records that it was shown. */
  onPeek?: () => void;
  /** Show the Before and After pills only while the divider is off the edge; at rest the photo carries no badge. */
  labelsWhenOpen?: boolean;
  initialFraction?: number;
  beforeLabel?: string;
  afterLabel?: string;
  accentColor?: string;
  /** Forward pointer drags on a transparent `.photo-sheet-backdrop` while a floating tool sheet is open. */
  captureBackdrop?: boolean;
  showDivider?: boolean;
  overlay?: (photo: ReturnType<typeof splitComparePhotoRect>) => ReactNode;
}>) {
  const area = useCanvasArea();
  const document = useEditorStore(state => state.document);
  const viewport = useEditorStore(state => state.viewport);
  const showRulers = useEditorStore(state => state.showRulers);
  const dpr = useEditorStore(state => state.canvasSize.dpr);
  const [accepted, setAccepted] = useState<AcceptedPicture | null>(null);
  const [fraction, setFraction] = useState(initialFraction);
  const [dragging, setDragging] = useState(false);
  const [settling, setSettling] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [glideMs, setGlideMs] = useState<number>(SETTLE_MS);
  const peekState = useRef<'idle' | 'running' | 'done'>('idle');
  const stopPeek = useRef<(() => void) | null>(null);
  const onPeekRef = useRef(onPeek);
  onPeekRef.current = onPeek;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const evenRef = useRef<HTMLCanvasElement | null>(null);
  const drag = useRef<{ pointerId: number; startX: number; moved: boolean } | null>(null);

  useLayoutEffect(() => {
    if (!before) { setAccepted(null); return; }
    const live = useEditorStore.getState().document;
    if (live && before.isCurrent()) setAccepted({ before, document: live });
  }, [before]);

  const picture = accepted && document !== null && accepted.document === document ? accepted.before : null;
  const photo = useMemo(() => {
    const [panX, panY] = crispPan(viewport, dpr);
    return document ? splitComparePhotoRect({ zoom: viewport.zoom, panX, panY }, document) : null;
  }, [document, dpr, viewport]);
  const span = useMemo(() => photo && area.host ? splitCompareVisibleSpan(photo, { width: area.width, height: area.height },
    showRulers ? { left: RULER_LEFT_WIDTH, top: RULER_TOP_HEIGHT } : undefined) : null, [area.height, area.host, area.width, photo, showRulers]);
  const showing = showDivider && picture !== null && span !== null && !paused;
  const open = initialFraction > 0 || fraction > 0;
  // From 100% on the canvas shows the photo's own pixels as squares; a smoothed Before beside them would read as a softer photo.
  const squares = viewport.zoom >= 1 && picture !== null && picture.width === document?.width;
  const even = squares && photoPixelsMeetWithinScreenPixels(viewport.zoom, dpr);
  const evenBox = useMemo(() => even && span ? wholeScreenPixelBox(span, dpr) : null, [dpr, even, span]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!showing || !canvas || !picture) return;
    try {
      canvas.width = picture.width;
      canvas.height = picture.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2D context');
      context.drawImage(picture.image, 0, 0, picture.width, picture.height);
    } catch {
      // The picture was closed or cannot be drawn: offer nothing rather than a blank Before.
      setAccepted(current => current?.before === picture ? null : current);
    }
  }, [picture, showing]);
  useLayoutEffect(() => {
    if (open && showing && photo && evenBox && canvasRef.current && evenRef.current) drawEvenPixels(evenRef.current, canvasRef.current, photo, evenBox, dpr);
  }, [dpr, evenBox, open, photo, picture, showing]);

  useEffect(() => {
    if (!settling) return undefined;
    const timer = window.setTimeout(() => { setSettling(false); setGlideMs(SETTLE_MS); }, glideMs);
    return () => window.clearTimeout(timer);
  }, [settling, fraction, glideMs]);
  useEffect(() => {
    if (!peek || !showing || peekState.current !== 'idle' || reducedMotion()) return undefined;
    peekState.current = 'running';
    onPeekRef.current?.();
    const timers: number[] = [];
    const glide = (to: number) => { setGlideMs(PEEK_GLIDE_MS); setSettling(true); setFraction(to); };
    timers.push(window.setTimeout(() => {
      glide(PEEK_OPEN);
      timers.push(window.setTimeout(() => {
        glide(0);
        timers.push(window.setTimeout(() => { peekState.current = 'done'; stopPeek.current = null; }, PEEK_GLIDE_MS));
      }, PEEK_GLIDE_MS + PEEK_HOLD_MS));
    }, PEEK_DELAY_MS));
    const stop = () => {
      for (const timer of timers) window.clearTimeout(timer);
      if (peekState.current === 'running') { setSettling(false); setGlideMs(SETTLE_MS); setFraction(0); }
      peekState.current = 'done';
      stopPeek.current = null;
    };
    stopPeek.current = stop;
    return stop;
  }, [peek, showing]);
  // A hold or a lost photo ends any drag in flight.
  useEffect(() => { if (!showing) { drag.current = null; setDragging(false); setHovering(false); } }, [showing]);

  const liveRef = useRef({ host: area.host, span, fraction });
  liveRef.current = { host: area.host, span, fraction };
  useEffect(() => {
    if (!captureBackdrop || !showing) return undefined;
    const isBackdrop = (t: EventTarget | null): t is HTMLElement => t instanceof HTMLElement && t.classList.contains('photo-sheet-backdrop');
    const hitSpan = (cx: number, cy: number) => {
      const { host, span: s } = liveRef.current;
      if (!host || !s) return null;
      const r = host.getBoundingClientRect(), lx = cx - r.left, ly = cy - r.top;
      return lx >= s.left - 22 && lx <= s.left + s.width + 22 && ly >= s.top && ly <= s.top + s.height ? { lx, s } : null;
    };
    const onDown = (e: globalThis.PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary || drag.current || !isBackdrop(e.target)) return;
      const h = hitSpan(e.clientX, e.clientY);
      if (!h) return;
      e.preventDefault(); e.stopPropagation();
      const near = Math.abs(h.lx - splitCompareX(h.s, liveRef.current.fraction)) <= 24;
      drag.current = { pointerId: e.pointerId, startX: e.clientX, moved: !near };
      setSettling(false); setDragging(true);
      if (!near) setFraction(splitCompareFractionAt(h.s, h.lx));
    };
    const onMove = (e: globalThis.PointerEvent) => {
      const cur = drag.current, { host, span: s, fraction: f } = liveRef.current;
      if (cur) {
        if (cur.pointerId !== e.pointerId || !host || !s) return;
        if (!cur.moved && Math.abs(e.clientX - cur.startX) < SPLIT_COMPARE_DRAG_SLOP_PX) return;
        cur.moved = true; setFraction(splitCompareFractionAt(s, e.clientX - host.getBoundingClientRect().left));
      } else if (isBackdrop(e.target)) {
        const h = hitSpan(e.clientX, e.clientY);
        const near = h !== null && Math.abs(h.lx - splitCompareX(h.s, f)) <= 24;
        setHovering(near); e.target.style.cursor = near ? 'ew-resize' : '';
      }
    };
    const onEnd = (e: globalThis.PointerEvent, commit: boolean) => {
      const cur = drag.current;
      if (!cur || cur.pointerId !== e.pointerId) return;
      drag.current = null; setDragging(false);
      const { host, span: s, fraction: f } = liveRef.current;
      if (commit && host && s) setFraction(cur.moved ? splitCompareRelease(s, splitCompareFractionAt(s, e.clientX - host.getBoundingClientRect().left)) : splitCompareToggle(f));
    };
    const onUp = (e: globalThis.PointerEvent) => onEnd(e, true);
    const onCancel = (e: globalThis.PointerEvent) => onEnd(e, false);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
    };
  }, [captureBackdrop, showing]);

  if (!area.host || !photo || !span || (!showing && !overlay)) return null;

  const x = splitCompareX(span, fraction);
  const glide = (properties: string): CSSProperties => settling && !dragging
    ? { transition: properties.split(' ').map(property => `${property} ${String(glideMs)}ms ${SETTLE_EASING}`).join(', ') } : {};
  const settleTo = (next: number) => { setGlideMs(SETTLE_MS); setSettling(!reducedMotion()); setFraction(next); };
  const pointerFraction = (clientX: number) => splitCompareFractionAt(span, clientX - area.host!.getBoundingClientRect().left);

  const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button > 0) return;
    // The person takes the divider: a peek in flight stops where it began.
    stopPeek.current?.();
    event.preventDefault();
    event.stopPropagation();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* A synthetic pointer has no capture; release still ends the drag. */ }
    event.currentTarget.focus({ preventScroll: true });
    drag.current = { pointerId: event.pointerId, startX: event.clientX, moved: false };
    setSettling(false);
    setDragging(true);
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!current.moved && Math.abs(event.clientX - current.startX) < SPLIT_COMPARE_DRAG_SLOP_PX) return;
    current.moved = true;
    setFraction(pointerFraction(event.clientX));
  };
  const pointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (current.moved) setFraction(splitCompareRelease(span, pointerFraction(event.clientX)));
    else settleTo(splitCompareToggle(fraction));
  };
  const pointerLost = () => { drag.current = null; setDragging(false); };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
    stopPeek.current?.();
    let next: number | null;
    if (event.key === 'Enter' || event.key === ' ') next = event.repeat ? fraction : splitCompareToggle(fraction);
    else if (event.key === 'Escape') next = open ? initialFraction : null;
    else next = splitCompareKeyFraction(fraction, event.key, event.shiftKey);
    if (next === null) return;
    // The divider's own keys: an arrow must not nudge a layer, nor Escape discard the result it is comparing.
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Escape') settleTo(next);
    else { setSettling(false); setFraction(next); }
  };

  const percent = Math.round(fraction * 100);
  // Under reduced motion the grip never moves or grows; hover and drag show as a tinted disc instead.
  const still = reducedMotion();
  const engaged = dragging || hovering;
  const handleLeft = splitCompareHandleLeft(span, x);
  const handleTop = span.top + (span.height - SPLIT_COMPARE_HANDLE.height) / 2;
  const labelClass = 'pointer-events-none absolute max-w-[160px] truncate select-none whitespace-nowrap rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-medium leading-4 text-white';
  const boundary = { [AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE]: 'true' };
  const isNeutral = accentColor === 'neutral';
  const isCustom = !isNeutral && accentColor !== 'var(--ask)';
  return createPortal(<section aria-label={COPY.region} data-result-split-compare={open ? 'open' : 'rest'} {...boundary}
    className="pointer-events-none absolute inset-0 z-[8] overflow-hidden">
    {showing ? <><canvas ref={canvasRef} aria-hidden="true" data-result-split-compare-before="true" className="pointer-events-none absolute select-none"
      style={{ left: photo.left, top: photo.top, width: photo.width, height: photo.height, clipPath: splitCompareBeforeClip(photo, x),
        imageRendering: squares ? 'pixelated' : undefined, visibility: evenBox ? 'hidden' : undefined, ...glide('clip-path') }} />
    {evenBox ? <canvas ref={evenRef} aria-hidden="true" data-result-split-compare-even="true" className="pointer-events-none absolute select-none"
      style={{ ...evenBox, clipPath: splitCompareBeforeClip(evenBox, open ? x : 0), ...glide('clip-path') }} /> : null}</> : null}
    {overlay ? overlay(photo) : null}
    {showing ? <>{open ? <div aria-hidden="true" data-result-split-compare-line="true" className="pointer-events-none absolute w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
      style={{ left: x - 1, top: span.top, height: span.height, ...glide('left') }} /> : null}
    {labelsWhenOpen && !open ? null : <><span aria-hidden="true" data-result-split-compare-label="before" className={labelClass}
      style={{ left: span.left + PILL_INSET_PX, top: span.top + 8,
        opacity: clamp01((x - (span.left + PILL_INSET_PX + PILL_WIDTH_PX.before)) / PILL_FADE_PX), ...glide('opacity') }}>{beforeLabel}</span>
    <span aria-hidden="true" data-result-split-compare-label="after" className={labelClass}
      style={{ right: area.width - (span.left + span.width) + PILL_INSET_PX, top: span.top + 8,
        opacity: clamp01((span.left + span.width - PILL_INSET_PX - PILL_WIDTH_PX.after - x) / PILL_FADE_PX), ...glide('opacity') }}>
      {isNeutral ? null : <span data-result-split-compare-pill-dot="true" className="mr-1.5 inline-block size-1.5 rounded-full align-middle" style={{ background: accentColor }} />}{afterLabel}
    </span></>}
    {open ? null : <div aria-hidden="true" data-result-split-compare-stub="true"
      className="pointer-events-none absolute w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
      style={{ left: handleLeft + SPLIT_COMPARE_HANDLE.width / 2 - 1, top: span.top, height: span.height }} />}
    <div role="slider" tabIndex={0} aria-label={COPY.handle} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
      aria-valuetext={percent <= 0 ? COPY.valueRest : percent >= 100 ? COPY.valueAll : COPY.value(percent)} title={COPY.handleTitle}
      data-result-split-compare-handle={dragging ? 'dragging' : 'idle'}
      className="group pointer-events-auto absolute flex outline-none cursor-ew-resize touch-none select-none items-center justify-center rounded-full text-primary [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:-inset-2.5 [@media(pointer:coarse)]:before:content-['']"
      style={{ left: handleLeft, top: handleTop,
        width: SPLIT_COMPARE_HANDLE.width, height: SPLIT_COMPARE_HANDLE.height, ...glide('left') }}
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerLost} onLostPointerCapture={pointerLost}
      onPointerEnter={() => setHovering(true)} onPointerLeave={() => setHovering(false)}
      onKeyDown={keyDown} onContextMenu={event => event.preventDefault()}>
      <span aria-hidden="true" data-result-split-compare-grip={dragging ? 'drag' : hovering ? 'hover' : 'idle'}
        className={'pointer-events-none flex size-7 items-center justify-center rounded-full shadow-raised ' + (isNeutral ? 'border border-black/75 bg-white text-black group-focus-visible:ring-2 group-focus-visible:ring-white/90 group-focus-visible:ring-offset-1 group-focus-visible:ring-offset-black' : 'text-[var(--ask)] group-focus-visible:ring-2 group-focus-visible:ring-[var(--ask-hover)] group-focus-visible:ring-offset-1 group-focus-visible:ring-offset-app')}
        style={{ background: isNeutral ? '#ffffff' : engaged ? (isCustom ? accentColor : 'var(--ask-muted)') : 'var(--bg-panel-raised)',
          color: isNeutral ? '#111111' : isCustom ? (engaged ? '#ffffff' : 'var(--text-primary)') : undefined,
          transform: still ? undefined : `scale(${String(GRIP_GROW[dragging ? 'drag' : hovering ? 'hover' : 'idle'])})`,
          transition: still ? undefined : `transform ${String(GROW_MS)}ms ${SETTLE_EASING}, background-color ${String(GROW_MS)}ms ${SETTLE_EASING}` }}>
        <CompareGripGlyph hook="data-result-split-compare-glyph" />
      </span>
    </div></> : null}
  </section>, area.host);
}
