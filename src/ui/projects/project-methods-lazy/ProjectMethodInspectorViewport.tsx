import { useLayoutEffect, useRef, useState } from 'react';
import { RgbaView, type RgbaPixels } from './RgbaView';
import { clampInspectorPan, initialInspectorPan, type InspectorPoint, type InspectorTransform } from './projectMethodInspectorPixels';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import { ToggleGroup, TooltipProvider } from '@/ui/primitives';
import { ProjectMethodGuideLines, type ProjectMethodGuides } from './projectMethodGuides';

export type InspectorMode = 'actual' | 'fit';
/** `split` shows Before left of the view's centre line and After right of it, on the same aligned plane. */
export type InspectorSide = 'before' | 'after' | 'split';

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
export function ProjectMethodInspectorViewport({ candidate, mode, side, centerOnProduct = false, guides = null }: {
  readonly candidate: InspectorViewportCandidate;
  readonly mode: InspectorMode;
  readonly side: InspectorSide;
  readonly centerOnProduct?: boolean;
  /** Drawn on the output plane, so they line up with the result at every zoom and on Before too. */
  readonly guides?: ProjectMethodGuides | null;
}) {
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
  </div>;
}

/**
 * The two either/or choices of an inspector's top bar: Fit | 100% and Before | After (| Split when the caller has an
 * S shortcut). The shortcut letters live in the tooltips, not in a line of text above the photo.
 */
export function ProjectMethodInspectorViewControls({ mode, side, onMode, onSide, allowSplit = false, actualDisabledReason }: {
  readonly mode: InspectorMode;
  readonly side: InspectorSide;
  readonly onMode: (mode: InspectorMode) => void;
  readonly onSide: (side: InspectorSide) => void;
  /** Offers the Split item; only callers with an S shortcut pass it. */
  readonly allowSplit?: boolean;
  /** When set, 100% is disabled and this sentence is its reason (only a draft is on screen). */
  readonly actualDisabledReason?: string;
}) {
  return <TooltipProvider>
    <div className="flex items-center gap-2">
      <ToggleGroup label={COPY.zoomGroup} value={mode} onValueChange={value => onMode(value as InspectorMode)} items={[
        { value: 'fit', label: COPY.fit, tooltip: 'Fit the photo in the window (F)' },
        { value: 'actual', label: COPY.actual, tooltip: 'One result pixel per screen pixel (F)',
          ...(actualDisabledReason ? { disabled: true, disabledReason: actualDisabledReason } : {}) },
      ]} />
      <ToggleGroup label={COPY.sideGroup} value={side} onValueChange={value => onSide(value as InspectorSide)} items={[
        { value: 'before', label: COPY.before, tooltip: 'Show the original (B)' },
        { value: 'after', label: COPY.after, tooltip: 'Show the result (B)' },
        ...(allowSplit ? [{ value: 'split', label: COPY.split, tooltip: 'Original left of centre, result right of it (S)' }] : []),
      ]} />
    </div>
  </TooltipProvider>;
}
