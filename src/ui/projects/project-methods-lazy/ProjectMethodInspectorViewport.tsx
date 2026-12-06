import { useLayoutEffect, useRef, useState } from 'react';
import { RgbaView, type RgbaPixels } from './RgbaView';
import { clampInspectorPan, type InspectorPoint, type InspectorTransform } from './projectMethodInspectorPixels';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import { TOGGLE } from './projectMethodsStyles';

export type InspectorMode = 'actual' | 'fit';
export type InspectorSide = 'before' | 'after';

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
export function ProjectMethodInspectorViewport({ candidate, mode, side, onMode, onSide }: {
  readonly candidate: InspectorViewportCandidate;
  readonly mode: InspectorMode;
  readonly side: InspectorSide;
  readonly onMode: (mode: InspectorMode) => void;
  readonly onSide: (side: InspectorSide) => void;
}) {
  // The mode this photo's pan was last computed for. A new photo starts in the inspector's current mode.
  const [shownMode, setShownMode] = useState(mode);
  const [pan, setPan] = useState<InspectorPoint>({ x: 0, y: 0 });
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
  if (shownMode !== mode) {
    // The mode changed by button or by F: keep the point at the centre of the view where it is.
    setShownMode(mode);
    if (size.width && size.height) {
      const fit = Math.min(1, size.width / candidate.width, size.height / candidate.height);
      const from = shownMode === 'actual' ? 1 : fit, to = mode === 'actual' ? 1 : fit;
      const at = clampInspectorPan(pan, candidate, size, from);
      setPan({ x: size.width / 2 - (size.width / 2 - at.x) / from * to, y: size.height / 2 - (size.height / 2 - at.y) / from * to });
    }
  }
  const zoom = mode === 'actual' || !size.width || !size.height ? 1 : Math.min(1, size.width / candidate.width, size.height / candidate.height);
  const position = clampInspectorPan(pan, candidate, size, zoom);
  const transform = candidate.transform;
  return <>
    <div className="flex flex-wrap gap-2">
      <button aria-pressed={mode === 'fit'} className={TOGGLE} onClick={() => onMode('fit')} type="button">{COPY.fit}</button>
      <button aria-pressed={mode === 'actual'} className={TOGGLE} onClick={() => onMode('actual')} type="button">{COPY.actual}</button>
      <button aria-pressed={side === 'before'} className={TOGGLE} onClick={() => onSide('before')} type="button">{COPY.before}</button>
      <button aria-pressed={side === 'after'} className={TOGGLE} onClick={() => onSide('after')} type="button">{COPY.after}</button>
    </div>
    <div aria-label={COPY.viewport} className="focus-ring relative min-h-0 flex-1 touch-none overflow-hidden rounded border border-border bg-input" ref={viewport} role="region" tabIndex={0}
      onKeyDown={event => {
        const step = event.shiftKey ? Math.max(size.width, size.height) : 80;
        const delta = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
        if (!delta) return;
        event.preventDefault(); event.stopPropagation();
        setPan(clampInspectorPan({ x: position.x + delta[0]!, y: position.y + delta[1]! }, candidate, size, zoom));
      }}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, pan: position };
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (!start || start.pointer !== event.pointerId) return;
        setPan(clampInspectorPan({ x: start.pan.x + event.clientX - start.x, y: start.pan.y + event.clientY - start.y }, candidate, size, zoom));
      }}
      onLostPointerCapture={() => { drag.current = null; }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <div data-inspector-plane style={{ width: candidate.width, height: candidate.height, transformOrigin: '0 0',
        transform: `translate(${position.x}px, ${position.y}px) scale(${zoom})`, overflow: 'hidden' }}>
        <div style={{ transformOrigin: '0 0', transform: side === 'before' ? `matrix(${transform.scale}, 0, 0, ${transform.scale}, ${transform.translateX}, ${transform.translateY})` : undefined }}>
          <RgbaView actual className="block max-w-none" label={side === 'before' ? COPY.before : COPY.after}
            pixels={side === 'before' ? candidate.source : candidate.preview} />
        </div>
      </div>
    </div>
  </>;
}
