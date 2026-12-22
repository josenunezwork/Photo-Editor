import { useLayoutEffect, useRef, useState } from 'react';
import { RgbaView, type RgbaPixels } from './RgbaView';
import { clampInspectorPan, initialInspectorPan, type InspectorPoint, type InspectorTransform } from './projectMethodInspectorPixels';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import { ToggleGroup } from '@/ui/primitives';
import { BeforePill } from '@/ui/primitives/beforeCompare';
import { ProjectMethodGuideLines, type ProjectMethodGuides } from './projectMethodGuides';

export type InspectorMode = 'actual' | 'fit';
/**
 * `split` shows Before left of the view's centre line and After right of it, on the same aligned plane. `reference`
 * shows a pinned result beside this one (`ProjectMethodInspectorReferencePair`); a single viewport shows it as After.
 */
export type InspectorSide = 'before' | 'after' | 'split' | 'reference';

/** The pixels a full-frame view needs: the original, the result on the output grid and the layout between them. */
export interface InspectorViewportCandidate {
  readonly width: number;
  readonly height: number;
  readonly source: RgbaPixels;
  readonly preview: RgbaPixels;
  readonly transform: InspectorTransform;
}

/**
 * Presentation only: Fit/100%, pan and the aligned Before/After plane for pixels a wrapper already holds.
 * It never loads, copies or resamples the buffers; 100% shows one result pixel per CSS pixel.
 */
export function ProjectMethodInspectorViewport({ candidate, mode, side: chosenSide, centerOnProduct = false, guides = null }: {
  readonly candidate: InspectorViewportCandidate;
  readonly mode: InspectorMode;
  readonly side: InspectorSide;
  readonly centerOnProduct?: boolean;
  /** Drawn on the output plane, so they line up with the result at every zoom and on Before too. */
  readonly guides?: ProjectMethodGuides | null;
}) {
  const side = chosenSide === 'reference' ? 'after' : chosenSide;
  // The mode this photo's pan was last computed for. A new photo starts in the inspector's current mode.
  const [shownMode, setShownMode] = useState(mode);
  const [panState, setPanState] = useState<{ readonly candidate: InspectorViewportCandidate; readonly pan: InspectorPoint | null }>(
    () => ({ candidate, pan: centerOnProduct ? null : { x: 0, y: 0 } }),
  );
  const [size, setSize] = useState({ width: 0, height: 0 });
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; x: number; y: number; pan: InspectorPoint } | null>(null);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [candidate]);
  let pan = panState.candidate === candidate ? panState.pan : centerOnProduct ? null : { x: 0, y: 0 };
  if (panState.candidate !== candidate) {
    setPanState({ candidate, pan });
  }
  if (shownMode !== mode) {
    setShownMode(mode);
    if (centerOnProduct && mode === 'actual') {
      // Leaving Fit recentres on the product so 100% lands on the subject rather than margin.
      pan = null;
      setPanState({ candidate, pan: null });
    } else if (size.width && size.height) {
      // The mode changed by button or by F: keep the point at the centre of the view where it is.
      const fit = Math.min(1, size.width / candidate.width, size.height / candidate.height);
      const from = shownMode === 'actual' ? 1 : fit, to = mode === 'actual' ? 1 : fit;
      const at = pan === null ? initialInspectorPan(candidate, size, from) : clampInspectorPan(pan, candidate, size, from);
      const nextPan = { x: size.width / 2 - (size.width / 2 - at.x) / from * to, y: size.height / 2 - (size.height / 2 - at.y) / from * to };
      pan = nextPan;
      setPanState({ candidate, pan: nextPan });
    }
  }
  const zoom = mode === 'actual' || !size.width || !size.height ? 1 : Math.min(1, size.width / candidate.width, size.height / candidate.height);
  const position = pan === null ? initialInspectorPan(candidate, size, zoom) : clampInspectorPan(pan, candidate, size, zoom);
  const transform = candidate.transform;
  const beforeTransform = `matrix(${transform.scale}, 0, 0, ${transform.scale}, ${transform.translateX}, ${transform.translateY})`;
  // The view's centre in plane pixels; Before covers everything left of it.
  const splitAt = Math.min(candidate.width, Math.max(0, zoom ? (size.width / 2 - position.x) / zoom : candidate.width / 2));
  const splitRight = Math.round(candidate.width - splitAt);
  return <div aria-label={COPY.viewport} className="focus-ring relative min-h-0 flex-1 touch-none overflow-hidden bg-canvas" ref={viewport} role="region" tabIndex={0}
      onKeyDown={event => {
        const step = event.shiftKey ? Math.max(size.width, size.height) : 80;
        const delta = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
        if (!delta) return;
        event.preventDefault(); event.stopPropagation();
        setPanState({ candidate, pan: clampInspectorPan({ x: position.x + delta[0]!, y: position.y + delta[1]! }, candidate, size, zoom) });
      }}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, pan: position };
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (!start || start.pointer !== event.pointerId) return;
        setPanState({ candidate, pan: clampInspectorPan({ x: start.pan.x + event.clientX - start.x, y: start.pan.y + event.clientY - start.y }, candidate, size, zoom) });
      }}
      onLostPointerCapture={() => { drag.current = null; }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <div data-inspector-plane style={{ position: 'relative', width: candidate.width, height: candidate.height, transformOrigin: '0 0',
        transform: `translate(${position.x}px, ${position.y}px) scale(${zoom})`, overflow: 'hidden' }}>
        {side === 'split' ? <>
          <RgbaView actual className="block max-w-none" label={COPY.after} pixels={candidate.preview} />
          {/* Before is clipped to the left of the view's centre, so the line stays put while the photo pans. */}
          <div data-inspector-split style={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${splitRight}px 0 0)` }}>
            <div style={{ transformOrigin: '0 0', transform: beforeTransform }}>
              <RgbaView actual className="block max-w-none" label={COPY.before} pixels={candidate.source} />
            </div>
          </div>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 border-l border-white/80" style={{ left: candidate.width - splitRight }} />
        </> : <div style={{ transformOrigin: '0 0', transform: side === 'before' ? beforeTransform : undefined }}>
          <RgbaView actual className="block max-w-none" label={side === 'before' ? COPY.before : COPY.after}
            pixels={side === 'before' ? candidate.source : candidate.preview} />
        </div>}
        {guides ? <ProjectMethodGuideLines guides={guides} /> : null}
      </div>
      {side === 'after' ? null : <BeforePill className="left-2 top-2" />}
      {side === 'split' ? <BeforePill className="right-2 top-2" side="after" /> : null}
  </div>;
}

/** A point on a result as a share of its width and height, so results of different sizes pan together. */
export interface InspectorShare { readonly x: number; readonly y: number }
const clampShare = (value: number) => Math.min(1, Math.max(0, value));

/** Where pane `size` puts a result's plane so `centre` sits in the middle, clamped (and letterboxed) like the main view. */
export function referencePanePan(candidate: { readonly width: number; readonly height: number }, size: { readonly width: number; readonly height: number }, zoom: number, centre: InspectorShare): InspectorPoint {
  return clampInspectorPan({ x: size.width / 2 - centre.x * candidate.width * zoom, y: size.height / 2 - centre.y * candidate.height * zoom }, candidate, size, zoom);
}

/** The shared centre after moving one pane's plane by `delta` screen pixels; the other pane follows in result shares. */
export function moveReferenceCentre(centre: InspectorShare, delta: InspectorPoint, candidate: { readonly width: number; readonly height: number }, zoom: number): InspectorShare {
  return { x: clampShare(centre.x - delta.x / (candidate.width * zoom)), y: clampShare(centre.y - delta.y / (candidate.height * zoom)) };
}

/**
 * The pinned Reference beside the open result, each in its own half at the same zoom mode. One drag or arrow key moves
 * both: the centre is shared as a share of each result, so equal sizes move by the same result pixels and a smaller
 * result is letterboxed in its half. Presentation only, like the viewport. `guides` are drawn on each half's own plane in
 * shares of that result, so a pinned result of another size gets the Look's margins at its own size.
 */
export function ProjectMethodInspectorReferencePair({ left, right, leftLabel, rightLabel, mode, guides = null }: {
  readonly left: InspectorViewportCandidate;
  readonly right: InspectorViewportCandidate;
  readonly leftLabel: string;
  readonly rightLabel: string;
  readonly mode: InspectorMode;
  /** The Look's framing while Guides are on; null leaves the pair's markup as it is without them. */
  readonly guides?: ProjectMethodGuides | null;
}) {
  const [centre, setCentre] = useState<InspectorShare>({ x: 0.5, y: 0.5 });
  const [size, setSize] = useState({ width: 0, height: 0 });
  const container = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; x: number; y: number; centre: InspectorShare; candidate: InspectorViewportCandidate } | null>(null);
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Two halves with a 2 px seam between them.
  const pane = { width: Math.max(0, Math.floor((size.width - 2) / 2)), height: size.height };
  const zoomOf = (candidate: InspectorViewportCandidate) => mode === 'actual' || !pane.width || !pane.height ? 1
    : Math.min(1, pane.width / candidate.width, pane.height / candidate.height);
  const move = (from: InspectorShare, delta: InspectorPoint, candidate: InspectorViewportCandidate) => setCentre(moveReferenceCentre(from, delta, candidate, zoomOf(candidate)));
  const half = (candidate: InspectorViewportCandidate, label: string, which: 'left' | 'right') => {
    const zoom = zoomOf(candidate);
    const position = referencePanePan(candidate, pane, zoom, centre);
    return <div className="relative min-w-0 flex-1 overflow-hidden" data-inspector-reference-pane={which}
      onPointerDown={event => {
        if (event.button !== 0) return;
        container.current?.focus(); event.currentTarget.setPointerCapture?.(event.pointerId);
        drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, centre, candidate };
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (!start || start.pointer !== event.pointerId) return;
        move(start.centre, { x: event.clientX - start.x, y: event.clientY - start.y }, start.candidate);
      }}
      onLostPointerCapture={() => { drag.current = null; }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <div data-inspector-plane style={{ position: 'relative', width: candidate.width, height: candidate.height, transformOrigin: '0 0',
        transform: `translate(${position.x}px, ${position.y}px) scale(${zoom})`, overflow: 'hidden' }}>
        <RgbaView actual className="block max-w-none" label={label} pixels={candidate.preview} />
        {guides ? <ProjectMethodGuideLines guides={guides} /> : null}
      </div>
      <span aria-hidden className="pointer-events-none absolute left-2 top-2 rounded-full bg-[var(--bg-floating)] px-2 py-0.5 text-[11px] leading-4 text-secondary backdrop-blur-sm">{label}</span>
    </div>;
  };
  return <div aria-label={COPY.viewport} className="focus-ring relative flex min-h-0 flex-1 touch-none gap-0.5 overflow-hidden bg-canvas" ref={container} role="region" tabIndex={0}
    data-inspector-reference-pair
    onKeyDown={event => {
      const step = event.shiftKey ? Math.max(pane.width, pane.height) : 80;
      const delta = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
      if (!delta) return;
      event.preventDefault(); event.stopPropagation();
      move(centre, { x: delta[0]!, y: delta[1]! }, right);
    }}>
    {half(left, leftLabel, 'left')}
    {half(right, rightLabel, 'right')}
  </div>;
}

/**
 * The two either/or choices of an inspector's top bar: Fit | 100% and Before | After (| Split when the caller has an
 * S shortcut, | Reference when a result is pinned). The shortcut letters live in the tooltips, not in a line of text
 * above the photo.
 */
export function ProjectMethodInspectorViewControls({ mode, side, onMode, onSide, allowSplit = false, actualDisabledReason, reference = null }: {
  readonly mode: InspectorMode;
  readonly side: InspectorSide;
  readonly onMode: (mode: InspectorMode) => void;
  readonly onSide: (side: InspectorSide) => void;
  /** Offers the Split item; only callers with an S shortcut pass it. */
  readonly allowSplit?: boolean;
  /** When set, 100% is disabled and this sentence is its reason (only a draft is on screen). */
  readonly actualDisabledReason?: string;
  /** Offers the Reference item while a result is pinned and another photo is open; a reason disables it. */
  readonly reference?: { readonly disabledReason?: string } | null;
}) {
  return <div className="flex items-center gap-2">
      <ToggleGroup label={COPY.zoomGroup} value={mode} onValueChange={value => onMode(value as InspectorMode)} items={[
        { value: 'fit', label: COPY.fit, tooltip: 'Fit the photo in the window (F)' },
        { value: 'actual', label: COPY.actual, tooltip: 'One result pixel per screen pixel (F)',
          ...(actualDisabledReason ? { disabled: true, disabledReason: actualDisabledReason } : {}) },
      ]} />
      <ToggleGroup label={COPY.sideGroup} value={side} onValueChange={value => onSide(value as InspectorSide)} items={[
        { value: 'before', label: COPY.before, tooltip: 'Show Before (B); hold to peek' },
        { value: 'after', label: COPY.after, tooltip: 'Show After (B)' },
        ...(allowSplit ? [{ value: 'split', label: COPY.split, tooltip: 'Before left of centre, After right of it (S)' }] : []),
        ...(reference ? [{ value: 'reference', label: COPY.reference, tooltip: COPY.referenceTip,
          ...(reference.disabledReason ? { disabled: true, disabledReason: reference.disabledReason } : {}) }] : []),
      ]} />
  </div>;
}
