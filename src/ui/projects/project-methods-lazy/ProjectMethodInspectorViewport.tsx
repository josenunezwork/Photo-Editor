import { useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { RgbaView, type RgbaPixels } from './RgbaView';
import { clampInspectorPan, initialInspectorPan, type InspectorPoint, type InspectorTransform } from './projectMethodInspectorPixels';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import { ToggleGroup } from '@/ui/primitives';
import { BeforePill } from '@/ui/primitives/beforeCompare';
import { CompareGripGlyph } from '@/ui/primitives/compareSplit';
import { ProjectMethodGuideLines, type ProjectMethodGuides } from './projectMethodGuides';

export type InspectorMode = 'actual' | 'fit';
/**
 * `split` shows Before left of a line the person can drag and After right of it, on the same aligned plane. `reference`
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
export function ProjectMethodInspectorViewport({ candidate, mode, side: chosenSide, centerOnProduct = false, guides = null, splitShare, onSplitShare }: {
  readonly candidate: InspectorViewportCandidate;
  readonly mode: InspectorMode;
  readonly side: InspectorSide;
  readonly centerOnProduct?: boolean;
  /** Drawn on the output plane, so they line up with the result at every zoom and on Before too. */
  readonly guides?: ProjectMethodGuides | null;
  /** Where the Split divider stands, as a share of the view's width. The inspector owns it so it outlives one photo. */
  readonly splitShare?: number;
  readonly onSplitShare?: (share: number) => void;
}) {
  const [ownShare, setOwnShare] = useState(0.5);
  const share = splitShare ?? ownShare;
  const setShare = onSplitShare ?? setOwnShare;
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
  // The divider in plane pixels; Before covers everything left of it.
  const splitAt = Math.min(candidate.width, Math.max(0, zoom ? (size.width * share - position.x) / zoom : candidate.width * share));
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
          <div style={{ clipPath: `inset(0 0 0 ${candidate.width - splitRight}px)` }}>
            <RgbaView actual className="block max-w-none checkerboard" label={COPY.after} pixels={candidate.preview} smooth={zoom !== 1} />
          </div>
          {/* Before is clipped to the left of the divider, and After to the right, so the line stays put while the photo
              pans and neither shows through the other where a photo is transparent or narrower. */}
          <div data-inspector-split style={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${splitRight}px 0 0)` }}>
            <div style={{ transformOrigin: '0 0', transform: beforeTransform }}>
              <RgbaView actual className="block max-w-none checkerboard" label={COPY.before} pixels={candidate.source} smooth={zoom * transform.scale !== 1} />
            </div>
          </div>
        </> : <div style={{ transformOrigin: '0 0', transform: side === 'before' ? beforeTransform : undefined }}>
          <RgbaView actual className="block max-w-none checkerboard" smooth={(side === 'before' ? zoom * transform.scale : zoom) !== 1} label={side === 'before' ? COPY.before : COPY.after}
            pixels={side === 'before' ? candidate.source : candidate.preview} />
        </div>}
        {guides ? <ProjectMethodGuideLines guides={guides} /> : null}
      </div>
      {side === 'after' ? null : <BeforePill className="left-2 top-2" />}
      {side === 'split' ? <BeforePill className="right-2 top-2" side="after" /> : null}
      {side === 'split' ? <SplitDivider onShare={setShare} share={share} viewport={viewport} /> : null}
  </div>;
}

const DIVIDER_STEP = 0.02;
const DIVIDER_EDGE = 0.02;
const clampDivider = (share: number) => Math.min(1 - DIVIDER_EDGE, Math.max(DIVIDER_EDGE, share));

/** The line between Before and After: drag it, or focus it and use the arrow keys. Everywhere else a drag still pans. */
function SplitDivider({ share, onShare, viewport }: {
  readonly share: number;
  readonly onShare: (share: number) => void;
  readonly viewport: RefObject<HTMLDivElement>;
}) {
  // How far the press landed from the line, so taking hold of the edge of the grip does not move it.
  const grab = useRef<{ readonly pointer: number; readonly offset: number } | null>(null);
  const release = () => { grab.current = null; };
  const percent = Math.round(share * 100);
  return <div aria-label={COPY.splitDivider} aria-orientation="horizontal" aria-valuemax={100} aria-valuemin={0} aria-valuenow={percent}
    className="group absolute inset-y-0 z-10 flex w-7 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center outline-none"
    data-inspector-split-divider role="slider" style={{ left: `${share * 100}%` }} tabIndex={0}
    onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const step = event.shiftKey ? DIVIDER_STEP * 5 : DIVIDER_STEP;
      const next = event.key === 'ArrowLeft' ? share - step : event.key === 'ArrowRight' ? share + step : null;
      if (next === null) return;
      event.preventDefault(); event.stopPropagation();
      onShare(clampDivider(next));
    }}
    onPointerDown={event => {
      event.stopPropagation();
      const view = viewport.current?.getBoundingClientRect();
      if (event.button !== 0 || !view) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      grab.current = { pointer: event.pointerId, offset: event.clientX - view.left - view.width * share };
    }}
    onPointerMove={event => {
      const view = viewport.current?.getBoundingClientRect();
      if (!grab.current || grab.current.pointer !== event.pointerId || !view?.width) return;
      onShare(clampDivider((event.clientX - grab.current.offset - view.left) / view.width));
    }}
    onDoubleClick={() => onShare(0.5)} onLostPointerCapture={release} onPointerCancel={release} onPointerUp={release}>
    <span aria-hidden="true" className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]" />
    <span aria-hidden="true" className="relative flex size-7 items-center justify-center rounded-full bg-panel-raised text-secondary shadow-raised transition-colors duration-150 ease-pro group-hover:text-primary group-focus-visible:ring-2 group-focus-visible:ring-accent-hover">
      <CompareGripGlyph hook="data-inspector-split-grip" />
    </span>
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
        <RgbaView actual className="block max-w-none checkerboard" label={label} pixels={candidate.preview} smooth={zoom !== 1} />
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
        ...(allowSplit ? [{ value: 'split', label: COPY.split, tooltip: 'Before left of the line, After right of it; drag the line (S)' }] : []),
        ...(reference ? [{ value: 'reference', label: COPY.reference, tooltip: COPY.referenceTip,
          ...(reference.disabledReason ? { disabled: true, disabledReason: reference.disabledReason } : {}) }] : []),
      ]} />
  </div>;
}
