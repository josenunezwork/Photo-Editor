import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

import { crispPan, photoPixelsMeetWithinScreenPixels } from '@/engine/crispPan';
import { AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE } from '@/lib/shell/shortcutBoundaries';
import { useEditorStore } from '@/state/editorStore';
import { CompareGripGlyph } from '@/ui/primitives/compareSplit';
import { MOTION_MS } from '@/ui/primitives/motion';

import { drawEvenPixels, wholeScreenPixelBox } from './evenPhotoPixels';
import { RULER_LEFT_WIDTH, RULER_TOP_HEIGHT } from './overlayPainters';
import {
  SPLIT_COMPARE_DRAG_SLOP_PX,
  SPLIT_COMPARE_HANDLE,
  splitCompareBeforeClip,
  splitCompareFractionAt,
  splitCompareHandleLeft,
  splitCompareKeyFraction,
  splitComparePhotoRect,
  splitCompareRelease,
  splitCompareToggle,
  splitCompareVisibleSpan,
  splitCompareX,
} from './resultSplitGeometry';

export type SplitComparePhotoRect = ReturnType<typeof splitComparePhotoRect>;

const CANVAS_AREA_ID = 'canvas-workspace';
const SETTLE_MS = MOTION_MS.swap;
const GROW_MS = MOTION_MS.swap;
const SETTLE_EASING = 'var(--ease-out)';
const PEEK_OPEN = 0.4;
const PEEK_DELAY_MS = 300;
const PEEK_GLIDE_MS = 300;
const PEEK_HOLD_MS = 0;
const PILL_INSET_PX = 8;
const GRIP_GROW = { idle: 1, hover: 1.2, drag: 1.3 } as const;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

function reducedMotion(): boolean {
  try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; }
}

function useCanvasArea(): Readonly<{ host: HTMLElement | null; width: number; height: number }> {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => { setHost(globalThis.document.getElementById(CANVAS_AREA_ID)); }, []);
  useLayoutEffect(() => {
    if (!host) return undefined;
    const measure = () => setSize((previous) => (
      previous.width === host.clientWidth && previous.height === host.clientHeight
        ? previous
        : { width: host.clientWidth, height: host.clientHeight }
    ));
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [host]);
  return { host, ...size };
}

export interface CanvasSplitCompareSurfaceProps {
  /** Left-side bitmap shown on the "before" side of the divider. Null hides the divider while still allowing `children`. */
  readonly beforeImage: ImageBitmap | null;
  readonly beforeWidth: number;
  readonly beforeHeight: number;
  readonly showCompare?: boolean;
  readonly initialFraction?: number;
  readonly beforeLabel: string;
  readonly afterLabel: string;
  readonly regionLabel: string;
  readonly handleLabel: string;
  readonly handleTitle: string;
  readonly valueText?: (percent: number) => string;
  /** CSS custom property or color for the after-pill dot and engaged grip (e.g. `var(--ask)` or `var(--door)`). */
  readonly accentColor: string;
  /** `'ask'` matches Ask's tinted grip (`var(--ask-muted)`); `'solid'` uses the accent color fill with white glyph. */
  readonly gripVariant: 'ask' | 'solid';
  /** Show the Before/After pills only when `fraction > 0`. */
  readonly labelsWhenOpen?: boolean;
  /** Hide the vertical line and show a stub at the left edge when `fraction === 0`. */
  readonly restAtLeftEdge?: boolean;
  /** One-time 40% peek sweep (used by Ask's before/after compare). */
  readonly peek?: boolean;
  readonly onPeek?: () => void;
  /** Called if `beforeImage` fails to draw (e.g. closed bitmap). */
  readonly onDrawError?: () => void;
  /** Optional extra overlay content rendered inside `#canvas-workspace` at `z-[8]` (e.g. shared-area crop veil). */
  readonly renderOverlay?: (photo: SplitComparePhotoRect) => ReactNode;
  /**
   * Read pointer hover/drag off `.photo-sheet-backdrop` when hosted underneath a photo-sheet dialog
   * (same mechanism as `CanvasEdgesOnPhoto` and `LightCanvasOverlay`), keeping the overlay strictly
   * below `z-dialog` while keeping the sliding compare line directly draggable on the photo.
   */
  readonly captureBackdrop?: boolean;
  /** Attribute mode so ResultSplitCompare keeps its existing data-* hooks. */
  readonly mode: 'result' | 'line-up';
}

/**
 * Shared canvas-hosted sliding split-compare surface used by both Ask (`ResultSplitCompare`) and
 * `Layer ▸ Line Up Photos` (`LineUpCanvasOverlay`).
 *
 * Always portals into `#canvas-workspace` at `z-[8]` (strictly below `z-dialog` so floating sheets
 * never sit underneath it), supports crisp `drawEvenPixels` at >= 100% zoom, pointer drag,
 * keyboard slider + `Escape`, and reduced motion.
 */
export function CanvasSplitCompareSurface({
  beforeImage,
  beforeWidth,
  beforeHeight,
  showCompare = true,
  initialFraction = 0,
  beforeLabel,
  afterLabel,
  regionLabel,
  handleLabel,
  handleTitle,
  valueText,
  accentColor,
  gripVariant,
  labelsWhenOpen = false,
  restAtLeftEdge = false,
  peek = false,
  onPeek,
  onDrawError,
  renderOverlay,
  captureBackdrop = false,
  mode,
}: CanvasSplitCompareSurfaceProps) {
  const area = useCanvasArea();
  const document = useEditorStore((state) => state.document);
  const viewport = useEditorStore((state) => state.viewport);
  const showRulers = useEditorStore((state) => state.showRulers);
  const dpr = useEditorStore((state) => state.canvasSize.dpr);

  const [fraction, setFraction] = useState(initialFraction);
  const [dragging, setDragging] = useState(false);
  const [settling, setSettling] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [glideMs, setGlideMs] = useState<number>(SETTLE_MS);

  const peekState = useRef<'idle' | 'running' | 'done'>('idle');
  const stopPeek = useRef<(() => void) | null>(null);
  const onPeekRef = useRef(onPeek);
  onPeekRef.current = onPeek;
  const onDrawErrorRef = useRef(onDrawError);
  onDrawErrorRef.current = onDrawError;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const evenRef = useRef<HTMLCanvasElement | null>(null);
  const drag = useRef<{ pointerId: number; startX: number; moved: boolean } | null>(null);
  const backdropCursorRef = useRef<HTMLElement | null>(null);
  const liveBackdropRef = useRef<{
    host: HTMLElement | null;
    span: ReturnType<typeof splitCompareVisibleSpan> | null;
    fraction: number;
    x: number;
    still: boolean;
  }>({ host: null, span: null, fraction: initialFraction, x: 0, still: false });

  const photo = useMemo(() => {
    const [panX, panY] = crispPan(viewport, dpr);
    return document ? splitComparePhotoRect({ zoom: viewport.zoom, panX, panY }, document) : null;
  }, [document, dpr, viewport]);

  const span = useMemo(() => (photo && area.host
    ? splitCompareVisibleSpan(
      photo,
      { width: area.width, height: area.height },
      showRulers ? { left: RULER_LEFT_WIDTH, top: RULER_TOP_HEIGHT } : undefined,
    )
    : null), [area.height, area.host, area.width, photo, showRulers]);

  const compareShowing = showCompare && beforeImage !== null && span !== null && photo !== null;
  const open = fraction > 0;
  // From 100% on the canvas shows the photo's own pixels as squares; a smoothed Before beside them would read as softer.
  const squares = viewport.zoom >= 1 && beforeImage !== null && beforeWidth === document?.width;
  const even = squares && photoPixelsMeetWithinScreenPixels(viewport.zoom, dpr);
  const evenBox = useMemo(() => (even && span ? wholeScreenPixelBox(span, dpr) : null), [dpr, even, span]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!compareShowing || !canvas || !beforeImage) return;
    try {
      canvas.width = beforeWidth;
      canvas.height = beforeHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2D context');
      context.clearRect(0, 0, beforeWidth, beforeHeight);
      context.drawImage(beforeImage, 0, 0, beforeWidth, beforeHeight);
    } catch {
      onDrawErrorRef.current?.();
    }
  }, [beforeHeight, beforeImage, beforeWidth, compareShowing]);

  useLayoutEffect(() => {
    if (open && compareShowing && photo && evenBox && canvasRef.current && evenRef.current) {
      drawEvenPixels(evenRef.current, canvasRef.current, photo, evenBox, dpr);
    }
  }, [compareShowing, dpr, evenBox, open, photo, beforeImage]);

  useEffect(() => {
    if (!settling) return undefined;
    const timer = window.setTimeout(() => { setSettling(false); setGlideMs(SETTLE_MS); }, glideMs);
    return () => window.clearTimeout(timer);
  }, [settling, fraction, glideMs]);

  useEffect(() => {
    if (!peek || !compareShowing || peekState.current !== 'idle' || reducedMotion()) return undefined;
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
  }, [peek, compareShowing]);

  useEffect(() => {
    if (!compareShowing) {
      drag.current = null;
      setDragging(false);
      setHovering(false);
      if (backdropCursorRef.current) {
        backdropCursorRef.current.style.cursor = '';
        backdropCursorRef.current = null;
      }
    }
  }, [compareShowing]);

  liveBackdropRef.current = {
    host: area.host,
    span,
    fraction,
    x: span ? splitCompareX(span, fraction) : 0,
    still: reducedMotion(),
  };

  useEffect(() => {
    if (!captureBackdrop || !compareShowing) return undefined;

    const isBackdrop = (target: EventTarget | null): target is HTMLElement =>
      target instanceof HTMLElement && target.classList.contains('photo-sheet-backdrop');

    const clearCursor = () => {
      if (backdropCursorRef.current) {
        backdropCursorRef.current.style.cursor = '';
        backdropCursorRef.current = null;
      }
    };

    const setCursor = (el: HTMLElement, cursor: string) => {
      if (backdropCursorRef.current && backdropCursorRef.current !== el) {
        backdropCursorRef.current.style.cursor = '';
      }
      el.style.cursor = cursor;
      backdropCursorRef.current = el;
    };

    const localInSpan = (clientX: number, clientY: number) => {
      const { host, span: curSpan } = liveBackdropRef.current;
      if (!host || !curSpan) return null;
      const rect = host.getBoundingClientRect();
      if (clientX < rect.left || clientX >= rect.right || clientY < rect.top || clientY >= rect.bottom) return null;
      const lx = clientX - rect.left;
      const ly = clientY - rect.top;
      if (lx < curSpan.left - 22 || lx > curSpan.left + curSpan.width + 22 || ly < curSpan.top || ly > curSpan.top + curSpan.height) {
        return null;
      }
      return { lx, ly, span: curSpan };
    };

    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary || drag.current) return;
      if (!isBackdrop(event.target)) return;
      const hit = localInSpan(event.clientX, event.clientY);
      if (!hit) return;
      stopPeek.current?.();
      event.preventDefault();
      event.stopPropagation();
      const nearLine = Math.abs(hit.lx - liveBackdropRef.current.x) <= 24;
      drag.current = { pointerId: event.pointerId, startX: event.clientX, moved: !nearLine };
      setSettling(false);
      setDragging(true);
      setCursor(event.target, 'ew-resize');
      if (!nearLine) {
        setFraction(splitCompareFractionAt(hit.span, hit.lx));
      }
    };

    const onPointerMove = (event: globalThis.PointerEvent) => {
      const current = drag.current;
      const { host, span: curSpan, x: curX } = liveBackdropRef.current;
      if (current) {
        if (current.pointerId !== event.pointerId || !host || !curSpan) return;
        if (!current.moved && Math.abs(event.clientX - current.startX) < SPLIT_COMPARE_DRAG_SLOP_PX) return;
        current.moved = true;
        setFraction(splitCompareFractionAt(curSpan, event.clientX - host.getBoundingClientRect().left));
        return;
      }
      if (!isBackdrop(event.target)) {
        setHovering(false);
        clearCursor();
        return;
      }
      const hit = localInSpan(event.clientX, event.clientY);
      const nearLine = hit !== null && Math.abs(hit.lx - curX) <= 24;
      setHovering(nearLine);
      if (nearLine) setCursor(event.target, 'ew-resize');
      else clearCursor();
    };

    const finishDrag = (event: globalThis.PointerEvent, commit: boolean) => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId) return;
      drag.current = null;
      setDragging(false);
      const { host, span: curSpan, fraction: curFrac, still } = liveBackdropRef.current;
      if (commit && host && curSpan) {
        if (current.moved) {
          setFraction(splitCompareRelease(curSpan, splitCompareFractionAt(curSpan, event.clientX - host.getBoundingClientRect().left)));
        } else {
          setGlideMs(SETTLE_MS);
          setSettling(!still);
          setFraction(splitCompareToggle(curFrac));
        }
      }
      if (!isBackdrop(event.target)) clearCursor();
    };

    const onPointerUp = (event: globalThis.PointerEvent) => finishDrag(event, true);
    const onPointerCancel = (event: globalThis.PointerEvent) => finishDrag(event, false);

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      clearCursor();
    };
  }, [captureBackdrop, compareShowing]);

  if (!area.host || !photo || !span || !document) return null;
  if (!compareShowing && !renderOverlay) return null;

  const x = splitCompareX(span, fraction);
  const still = reducedMotion();
  const glide = (properties: string): CSSProperties => (settling && !dragging && !still
    ? { transition: properties.split(' ').map((property) => `${property} ${String(glideMs)}ms ${SETTLE_EASING}`).join(', ') }
    : {});
  const settleTo = (next: number) => { setGlideMs(SETTLE_MS); setSettling(!still); setFraction(next); };
  const pointerFraction = (clientX: number) => splitCompareFractionAt(
    span,
    clientX - area.host!.getBoundingClientRect().left,
  );

  const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button > 0) return;
    stopPeek.current?.();
    event.preventDefault();
    event.stopPropagation();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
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
    else if (event.key === 'Escape') next = restAtLeftEdge ? (open ? 0 : null) : (fraction !== initialFraction ? initialFraction : null);
    else next = splitCompareKeyFraction(fraction, event.key, event.shiftKey);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Escape') settleTo(next);
    else { setSettling(false); setFraction(next); }
  };

  const percent = Math.round(fraction * 100);
  const engaged = dragging || hovering;
  const handleLeft = splitCompareHandleLeft(span, x);
  const handleTop = span.top + (span.height - SPLIT_COMPARE_HANDLE.height) / 2;
  const beforeFadeWidth = mode === 'result' ? 56 : 72;
  const afterFadeWidth = mode === 'result' ? 48 : 72;
  const fadePx = mode === 'result' ? 28 : 36;
  const labelClass = mode === 'result'
    ? 'pointer-events-none absolute select-none whitespace-nowrap rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-medium leading-4 text-white'
    : 'pointer-events-none absolute max-w-[160px] select-none truncate rounded-full bg-black/75 px-2.5 py-0.5 text-[11px] font-medium leading-4 text-white';
  const sectionAttrs = mode === 'result'
    ? { 'data-result-split-compare': open ? 'open' : 'rest' }
    : { 'data-line-up-canvas-overlay': 'true' };
  const boundary = { [AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE]: 'true' };

  return createPortal(
    <section
      aria-label={regionLabel}
      className="pointer-events-none absolute inset-0 z-[8] overflow-hidden"
      {...sectionAttrs}
      {...boundary}
    >
      {compareShowing ? (
        <>
          <canvas
            aria-hidden="true"
            className="pointer-events-none absolute select-none"
            data-line-up-compare-base={mode === 'line-up' ? 'true' : undefined}
            data-result-split-compare-before={mode === 'result' ? 'true' : undefined}
            ref={canvasRef}
            style={{
              left: photo.left,
              top: photo.top,
              width: photo.width,
              height: photo.height,
              clipPath: splitCompareBeforeClip(photo, x),
              imageRendering: squares ? 'pixelated' : undefined,
              visibility: evenBox ? 'hidden' : undefined,
              ...glide('clip-path'),
            }}
          />
          {evenBox ? (
            <canvas
              aria-hidden="true"
              className="pointer-events-none absolute select-none"
              data-result-split-compare-even={mode === 'result' ? 'true' : undefined}
              ref={evenRef}
              style={{
                ...evenBox,
                clipPath: splitCompareBeforeClip(evenBox, open ? x : 0),
                ...glide('clip-path'),
              }}
            />
          ) : null}
        </>
      ) : null}

      {renderOverlay ? renderOverlay(photo) : null}

      {compareShowing ? (
        <>
          {!restAtLeftEdge || open ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.65)]"
              data-line-up-compare-line={mode === 'line-up' ? 'true' : undefined}
              data-result-split-compare-line={mode === 'result' ? 'true' : undefined}
              style={{ left: x - 1, top: span.top, height: span.height, ...glide('left') }}
            />
          ) : null}

          {labelsWhenOpen && !open ? null : (
            <>
              <span
                aria-hidden="true"
                className={labelClass}
                data-line-up-compare-label={mode === 'line-up' ? 'base' : undefined}
                data-result-split-compare-label={mode === 'result' ? 'before' : undefined}
                style={{
                  left: span.left + PILL_INSET_PX,
                  top: span.top + 8,
                  opacity: clamp01((x - (span.left + PILL_INSET_PX + beforeFadeWidth)) / fadePx),
                  ...glide('opacity'),
                }}
              >
                {beforeLabel}
              </span>
              <span
                aria-hidden="true"
                className={labelClass}
                data-line-up-compare-label={mode === 'line-up' ? 'aligned' : undefined}
                data-result-split-compare-label={mode === 'result' ? 'after' : undefined}
                style={{
                  right: area.width - (span.left + span.width) + PILL_INSET_PX,
                  top: span.top + 8,
                  opacity: clamp01((span.left + span.width - PILL_INSET_PX - afterFadeWidth - x) / fadePx),
                  ...glide('opacity'),
                }}
              >
                <span
                  className="mr-1.5 inline-block size-1.5 rounded-full align-middle"
                  data-result-split-compare-pill-dot={mode === 'result' ? 'true' : undefined}
                  style={{ background: accentColor }}
                />
                {afterLabel}
              </span>
            </>
          )}

          {restAtLeftEdge && !open ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
              data-result-split-compare-stub={mode === 'result' ? 'true' : undefined}
              style={{ left: handleLeft + SPLIT_COMPARE_HANDLE.width / 2 - 1, top: span.top, height: span.height }}
            />
          ) : null}

          <div
            aria-label={handleLabel}
            aria-orientation="horizontal"
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={percent}
            aria-valuetext={valueText?.(percent)}
            className="group pointer-events-auto absolute flex cursor-ew-resize touch-none select-none items-center justify-center rounded-full text-primary outline-none [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:-inset-2.5 [@media(pointer:coarse)]:before:content-['']"
            data-line-up-compare-handle={mode === 'line-up' ? (dragging ? 'dragging' : 'idle') : undefined}
            data-result-split-compare-handle={mode === 'result' ? (dragging ? 'dragging' : 'idle') : undefined}
            onContextMenu={(event) => event.preventDefault()}
            onKeyDown={keyDown}
            onLostPointerCapture={pointerLost}
            onPointerCancel={pointerLost}
            onPointerDown={pointerDown}
            onPointerEnter={() => setHovering(true)}
            onPointerLeave={() => setHovering(false)}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            role="slider"
            style={{
              left: handleLeft,
              top: handleTop,
              width: SPLIT_COMPARE_HANDLE.width,
              height: SPLIT_COMPARE_HANDLE.height,
              ...glide('left'),
            }}
            tabIndex={0}
            title={handleTitle}
          >
            <span
              aria-hidden="true"
              className={
                gripVariant === 'ask'
                  ? 'pointer-events-none flex size-7 items-center justify-center rounded-full text-[var(--ask)] shadow-raised group-focus-visible:ring-2 group-focus-visible:ring-[var(--ask-hover)] group-focus-visible:ring-offset-1 group-focus-visible:ring-offset-app'
                  : 'pointer-events-none flex size-7 items-center justify-center rounded-full shadow-raised group-focus-visible:ring-2 group-focus-visible:ring-accent-hover group-focus-visible:ring-offset-1 group-focus-visible:ring-offset-app'
              }
              data-result-split-compare-grip={mode === 'result' ? (dragging ? 'drag' : hovering ? 'hover' : 'idle') : undefined}
              style={{
                background: engaged
                  ? (gripVariant === 'ask' ? 'var(--ask-muted)' : accentColor)
                  : 'var(--bg-panel-raised)',
                color: gripVariant === 'solid'
                  ? (engaged ? '#ffffff' : 'var(--text-primary)')
                  : undefined,
                transform: still ? undefined : `scale(${String(GRIP_GROW[dragging ? 'drag' : hovering ? 'hover' : 'idle'])})`,
                transition: still ? undefined : `transform ${String(GROW_MS)}ms ${SETTLE_EASING}, background-color ${String(GROW_MS)}ms ${SETTLE_EASING}`,
              }}
            >
              <CompareGripGlyph hook={mode === 'result' ? 'data-result-split-compare-glyph' : undefined} />
            </span>
          </div>
        </>
      ) : null}
    </section>,
    area.host,
  );
}
