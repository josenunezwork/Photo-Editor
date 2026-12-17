import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Document } from '@/model/Document';
import { AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE } from '@/lib/shell/shortcutBoundaries';
import { useEditorStore } from '@/state/editorStore';
import {
  SPLIT_COMPARE_DRAG_SLOP_PX, SPLIT_COMPARE_HANDLE, splitCompareBeforeClip, splitCompareFractionAt, splitCompareHandleLeft,
  splitCompareKeyFraction, splitComparePhotoRect, splitCompareRelease, splitCompareToggle,
  splitCompareVisibleSpan, splitCompareX,
} from './resultSplitGeometry';
import { RULER_LEFT_WIDTH, RULER_TOP_HEIGHT } from './overlayPainters';
import { RESULT_SPLIT_COMPARE_COPY as COPY } from './resultSplitCompareCopy';

const CANVAS_AREA_ID = 'canvas-workspace';
/** A press on the handle glides the divider to its place; a drag and a view change never wait for it. */
const SETTLE_MS = 180;
/** The grip's grow under the pointer. */
const GROW_MS = 160;
const SETTLE_EASING = 'var(--ease-pro, cubic-bezier(0.2, 0, 0, 1))';
/** The one-time peek: the divider sweeps out to 40 % and back, 600 ms in all, to show Before and After. */
const PEEK_OPEN = 0.4;
const PEEK_DELAY_MS = 300;
const PEEK_GLIDE_MS = 300;
const PEEK_HOLD_MS = 0;
/** The pills sit at the photo's top corners; a pill fades out over FADE_PX as the divider comes within reach of it. */
const PILL_INSET_PX = 8;
const PILL_WIDTH_PX = { before: 56, after: 48 } as const;
const PILL_FADE_PX = 28;
/** The grip is one 24 px circle that grows to 1.2x under the pointer and 1.3x while dragged (not at all under reduced motion). */
const GRIP_GROW = { idle: 1, hover: 1.2, drag: 1.3 } as const;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** The grip's glyph on a 16-unit grid, 1.5 px strokes: a chevron each way around a centre bar. */
function GripGlyph() {
  return <svg aria-hidden="true" data-result-split-compare-glyph="true" width="16" height="16" viewBox="0 0 16 16" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5.5 5 2.5 8l3 3" />
    <path d="M8 4v8" />
    <path d="M10.5 5 13.5 8l-3 3" />
  </svg>;
}
/** The resting handle carries a short stretch of the divider line above and below it. */
const STUB_PX = 14;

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
 * and then only re-placed and clipped in CSS, so dragging, zooming and panning read nothing back from the GPU. Only
 * the handle takes the pointer; everywhere else the photo stays the active tool's.
 */
export function ResultSplitCompare({ before, paused = false, peek = false, onPeek }: Readonly<{
  before: ResultSplitCompareBefore | null;
  /** Another before view owns the photo for now (Before is held, or the arrival wipe is playing). */
  paused?: boolean;
  /** Open to 35 % and back once, the first time the divider shows, so the person sees what it does. */
  peek?: boolean;
  /** The peek has started; the caller records that it was shown. */
  onPeek?: () => void;
}>) {
  const area = useCanvasArea();
  const document = useEditorStore(state => state.document);
  const viewport = useEditorStore(state => state.viewport);
  const showRulers = useEditorStore(state => state.showRulers);
  const [accepted, setAccepted] = useState<AcceptedPicture | null>(null);
  const [fraction, setFraction] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [settling, setSettling] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [glideMs, setGlideMs] = useState(SETTLE_MS);
  const peekState = useRef<'idle' | 'running' | 'done'>('idle');
  const stopPeek = useRef<(() => void) | null>(null);
  const onPeekRef = useRef(onPeek);
  onPeekRef.current = onPeek;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drag = useRef<{ pointerId: number; startX: number; moved: boolean } | null>(null);

  useLayoutEffect(() => {
    if (!before) { setAccepted(null); return; }
    const live = useEditorStore.getState().document;
    if (live && before.isCurrent()) setAccepted({ before, document: live });
  }, [before]);

  const picture = accepted && document !== null && accepted.document === document ? accepted.before : null;
  const photo = document ? splitComparePhotoRect(viewport, document) : null;
  const span = photo && area.host
    ? splitCompareVisibleSpan(photo, area, showRulers ? { left: RULER_LEFT_WIDTH, top: RULER_TOP_HEIGHT } : undefined) : null;
  const showing = picture !== null && span !== null && !paused;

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
  useEffect(() => { if (!showing) { drag.current = null; setDragging(false); } }, [showing]);

  if (!showing || !photo || !span || !area.host) return null;

  const x = splitCompareX(span, fraction);
  const open = fraction > 0;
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
    else if (event.key === 'Escape') next = open ? 0 : null;
    else next = splitCompareKeyFraction(fraction, event.key, event.shiftKey);
    if (next === null) return;
    // The divider's own keys: an arrow must not nudge a layer, nor Escape discard the result it is comparing.
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Escape') settleTo(next);
    else { setSettling(false); setFraction(next); }
  };

  const percent = Math.round(fraction * 100);
  // Under reduced motion the grip never moves or grows; hover and drag show as a heavier, Ask-coloured ring instead.
  const still = reducedMotion();
  const engaged = dragging || hovering;
  const handleLeft = splitCompareHandleLeft(span, x);
  const handleTop = span.top + (span.height - SPLIT_COMPARE_HANDLE.height) / 2;
  const labelClass = 'pointer-events-none absolute select-none whitespace-nowrap rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-medium leading-4 text-white';
  const boundary = { [AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE]: 'true' };
  return createPortal(<section aria-label={COPY.region} data-result-split-compare={open ? 'open' : 'rest'} {...boundary}
    className="pointer-events-none absolute inset-0 z-[8] overflow-hidden">
    <canvas ref={canvasRef} aria-hidden="true" data-result-split-compare-before="true" className="pointer-events-none absolute select-none"
      style={{ left: photo.left, top: photo.top, width: photo.width, height: photo.height, clipPath: splitCompareBeforeClip(photo, x),
        // Past 100% the canvas shows the photo's own pixels as squares; a smoothed Before beside them would read as a softer photo.
        imageRendering: viewport.zoom > 1 ? 'pixelated' : undefined, ...glide('clip-path') }} />
    {open ? <div aria-hidden="true" data-result-split-compare-line="true" className="pointer-events-none absolute w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
      style={{ left: x - 1, top: span.top, height: span.height, ...glide('left') }} /> : null}
    {open ? <span aria-hidden="true" data-result-split-compare-label="before" className={labelClass}
      style={{ left: span.left + PILL_INSET_PX, top: span.top + 8,
        opacity: clamp01((x - (span.left + PILL_INSET_PX + PILL_WIDTH_PX.before)) / PILL_FADE_PX), ...glide('opacity') }}>{COPY.before}</span> : null}
    {open ? <span aria-hidden="true" data-result-split-compare-label="after" className={labelClass}
      style={{ right: area.width - (span.left + span.width) + PILL_INSET_PX, top: span.top + 8,
        opacity: clamp01((span.left + span.width - PILL_INSET_PX - PILL_WIDTH_PX.after - x) / PILL_FADE_PX), ...glide('opacity') }}>
      <span data-result-split-compare-pill-dot="true" className="mr-1.5 inline-block size-1.5 rounded-full align-middle" style={{ background: 'var(--ask)' }} />{COPY.after}
    </span> : null}
    {open ? null : <div aria-hidden="true" data-result-split-compare-stub="true"
      className="pointer-events-none absolute w-0.5 rounded-full bg-white/80 shadow-[0_0_0_1px_rgba(0,0,0,0.45)]"
      style={{ left: handleLeft + SPLIT_COMPARE_HANDLE.width / 2 - 1, top: handleTop - STUB_PX, height: SPLIT_COMPARE_HANDLE.height + STUB_PX * 2 }} />}
    <div role="slider" tabIndex={0} aria-label={COPY.handle} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
      aria-valuetext={percent <= 0 ? COPY.valueRest : percent >= 100 ? COPY.valueAll : COPY.value(percent)} title={COPY.handleTitle}
      data-result-split-compare-handle={dragging ? 'dragging' : 'idle'}
      className="focus-ring pointer-events-auto absolute flex cursor-ew-resize touch-none select-none items-center justify-center rounded-full text-primary [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:-inset-2.5 [@media(pointer:coarse)]:before:content-['']"
      style={{ left: handleLeft, top: handleTop,
        width: SPLIT_COMPARE_HANDLE.width, height: SPLIT_COMPARE_HANDLE.height, ...glide('left') }}
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerLost} onLostPointerCapture={pointerLost}
      onPointerEnter={() => setHovering(true)} onPointerLeave={() => setHovering(false)}
      onKeyDown={keyDown} onContextMenu={event => event.preventDefault()}>
      <span aria-hidden="true" data-result-split-compare-grip={dragging ? 'drag' : hovering ? 'hover' : 'idle'}
        className="pointer-events-none flex size-6 items-center justify-center rounded-full floating-material shadow-lg shadow-black/30"
        style={{ border: `${engaged ? '2px' : '1.5px'} solid ${engaged ? 'var(--ask)' : 'var(--border)'}`,
          color: engaged ? 'var(--ask)' : undefined,
          transform: still ? undefined : `scale(${String(GRIP_GROW[dragging ? 'drag' : hovering ? 'hover' : 'idle'])})`,
          transition: still ? undefined : `transform ${String(GROW_MS)}ms ${SETTLE_EASING}` }}>
        <GripGlyph />
      </span>
    </div>
  </section>, area.host);
}
