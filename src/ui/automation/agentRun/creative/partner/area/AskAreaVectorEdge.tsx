import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { REDUCED_MOTION_QUERY, usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { holdLoopWhileHidden } from '@/ui/primitives/askLoopPause';
import {
  askAreaContourRings,
  askAreaRingPathData,
  cachedAskAreaContourRings,
  type AskAreaContourRing,
} from './askAreaContourPath';
import type { AskAreaWashMask } from './askAreaState';

/** Motion tokens this file uses; a later lane swaps this for the shared motion module. */
const MO = { arrive: 320, handOff: 560, tempo: 2400 } as const;
/** The quick pick's dashes march one dash and gap (5 + 4 px) per quarter tempo. */
const DASH = '5 4';
const DASH_PERIOD_PX = 9;
const MARCH_MS = MO.tempo / 4;
const TRACE_EASE = 'cubic-bezier(0.2, 0, 0, 1)';
/** The light pass is this share of the outline long. */
const LIGHT_SHARE = 0.08;
const HALO_STROKE = 'rgb(18 18 24 / 0.85)';
/** A quiet edge: the brushed stroke inside the object outline it resolved to. */
const QUIET_OPACITY = 0.4;

/**
 * A raster edge canvas while the vector edge draws its line: clipped to nothing rather than faded, so the canvas's
 * own opacity still says which edge is in use (its transitions and tests read it) and a labelled canvas stays in the
 * accessibility tree.
 */
export const RASTER_EDGE_CLIPPED: CSSProperties = Object.freeze({ clipPath: 'inset(50%)' });

export type AskAreaVectorEdgeVariant = 'solid' | 'dashed' | 'quiet';

export interface AskAreaVectorEdgeProps {
  readonly mask: AskAreaWashMask;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly variant: AskAreaVectorEdgeVariant;
  /** Where a fresh Point mark was clicked (document units): the outline draws itself on from there. */
  readonly traceFrom: { readonly x: number; readonly y: number } | null;
  /** `performance.now()` when that mark landed; a trace already partly played (as raster) continues, not restarts. */
  readonly traceSince?: number;
  readonly className?: string;
  readonly style?: CSSProperties;
}

function maskIsValid(mask: AskAreaWashMask | null): mask is AskAreaWashMask {
  return mask !== null && mask.width > 0 && mask.height > 0 && mask.data.length === mask.width * mask.height;
}

function scheduleIdle(run: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(run, { timeout: 120 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, 0);
  return () => clearTimeout(id);
}

/**
 * The traced rings of `mask`, or null until they are ready: tracing runs after the frame that put the raster edge on
 * screen, so a mark never waits for its vector outline. Cached per mask, so a second caller reads them at once.
 */
export function useAskAreaContourRings(mask: AskAreaWashMask | null, docWidth: number, docHeight: number): readonly AskAreaContourRing[] | null {
  const valid = maskIsValid(mask) ? mask : null;
  const cached = valid ? cachedAskAreaContourRings(valid.data, valid.width, valid.height, undefined, docWidth, docHeight) : null;
  const [, setTraced] = useState(0);
  const data = valid?.data ?? null;
  const width = valid?.width ?? 0;
  const height = valid?.height ?? 0;
  const ready = cached !== null;
  useEffect(() => {
    if (!data || ready) return undefined;
    let live = true;
    const cancel = scheduleIdle(() => {
      askAreaContourRings(data, width, height, undefined, docWidth, docHeight);
      if (live) setTraced((n) => n + 1);
    });
    return () => { live = false; cancel(); };
  }, [data, docHeight, docWidth, height, ready, width]);
  return cached;
}

function reducedMotionNow(): boolean {
  return typeof matchMedia === 'function' && matchMedia(REDUCED_MOTION_QUERY).matches;
}

function canAnimate(element: Element | null): element is SVGPathElement {
  return element !== null && typeof (element as Partial<Element>).animate === 'function';
}

/**
 * A mark's outline as a two-tone hairline at every zoom: per ring a dark halo and a white core, stroked with
 * `vector-effect="non-scaling-stroke"` over a viewBox in document units, so its width is screen pixels however far
 * the photo is zoomed. A fresh Point mark draws itself on along the contour from the click, then one band of light
 * runs round it; the quick pick's dashes march while the object finder works. Under reduced motion the outline is
 * simply there (and the dashes are still). Memoised with a shallow `style` compare: the overlay re-renders on every
 * pointer move and pan frame, and an outline's path data can be hundreds of kB.
 */
export const AskAreaVectorEdge = memo(AskAreaVectorEdgeOutline, sameVectorEdgeProps);

/** Props equal by identity, except `style`, which callers write inline and is equal by its entries. */
export function sameVectorEdgeProps(a: AskAreaVectorEdgeProps, b: AskAreaVectorEdgeProps): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof AskAreaVectorEdgeProps)[]);
  for (const key of keys) {
    if (key === 'style') continue;
    if (!Object.is(a[key], b[key])) return false;
  }
  if (a.style === b.style) return true;
  if (!a.style || !b.style) return false;
  const styleKeys = new Set([...Object.keys(a.style), ...Object.keys(b.style)] as (keyof CSSProperties)[]);
  for (const key of styleKeys) if (!Object.is(a.style[key], b.style[key])) return false;
  return true;
}

function AskAreaVectorEdgeOutline({ mask, docWidth, docHeight, variant, traceFrom, traceSince, className, style }: AskAreaVectorEdgeProps) {
  const reducedPreference = usePrefersReducedMotion();
  const rings = useMemo(
    () => (maskIsValid(mask) ? askAreaContourRings(mask.data, mask.width, mask.height, undefined, docWidth, docHeight) : []),
    [docHeight, docWidth, mask],
  );
  const tracing = traceFrom !== null && variant !== 'dashed';
  const paths = useMemo(() => rings.map((ring) => askAreaRingPathData(ring, tracing ? traceFrom : null)), [rings, traceFrom, tracing]);
  const pathKey = useMemo(() => paths.join('|'), [paths]);
  const groupRef = useRef<SVGGElement | null>(null);
  const lightRef = useRef<SVGGElement | null>(null);
  /** The trace whose light pass is on screen; null once it has run. */
  const [lightFor, setLightFor] = useState<object | null>(null);

  // Trace-on: every halo and core path draws from its start (the vertex nearest the click) to the whole ring.
  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!tracing || !traceFrom || !group || reducedPreference || reducedMotionNow()) return undefined;
    const elapsed = traceSince === undefined ? 0 : Math.max(0, performance.now() - traceSince);
    if (elapsed >= MO.arrive + MO.handOff) return undefined;
    const animations: Animation[] = [];
    if (elapsed < MO.arrive) {
      for (const path of group.querySelectorAll('path')) {
        if (!canAnimate(path)) continue;
        const animation = path.animate([{ strokeDasharray: '0 1' }, { strokeDasharray: '1 0' }],
          { duration: MO.arrive, easing: TRACE_EASE, fill: 'backwards' });
        animation.currentTime = elapsed;
        animations.push(animation);
      }
    }
    if (animations.length > 0 || canAnimate(group.querySelector('path'))) setLightFor(traceFrom);
    return () => { for (const animation of animations) animation.cancel(); };
  }, [pathKey, reducedPreference, traceFrom, traceSince, tracing]);

  // One band of light runs round the outline once the trace is whole, then the light path is removed.
  useLayoutEffect(() => {
    const light = lightRef.current;
    if (!lightFor || !light) return undefined;
    const elapsed = traceSince === undefined ? 0 : Math.max(0, performance.now() - traceSince);
    const animations: Animation[] = [];
    for (const path of light.querySelectorAll('path')) {
      if (!canAnimate(path)) continue;
      // Opacity follows a sine over the pass: in, full at half way, out.
      const animation = path.animate([
        { strokeDashoffset: 0, opacity: 0 },
        { strokeDashoffset: -0.25, opacity: Math.SQRT1_2 },
        { strokeDashoffset: -0.5, opacity: 1 },
        { strokeDashoffset: -0.75, opacity: Math.SQRT1_2 },
        { strokeDashoffset: -1, opacity: 0 },
      ], { duration: MO.handOff, delay: MO.arrive, easing: 'linear', fill: 'both' });
      animation.currentTime = elapsed;
      animations.push(animation);
    }
    const first = animations[0];
    if (!first) { setLightFor(null); return undefined; }
    let live = true;
    first.onfinish = () => { if (live) setLightFor(null); };
    return () => { live = false; for (const animation of animations) animation.cancel(); };
  }, [lightFor, pathKey, traceSince]);

  // The quick pick's marching dashes: a loop only while that dashed answer is on the photo.
  useLayoutEffect(() => {
    const group = groupRef.current;
    if (variant !== 'dashed' || !group || reducedPreference || reducedMotionNow()) return undefined;
    const animations: Animation[] = [];
    const releases: (() => void)[] = [];
    for (const path of group.querySelectorAll('path[data-ask-area-vector-core]')) {
      if (!canAnimate(path)) continue;
      const march = path.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: -DASH_PERIOD_PX }],
        { duration: MARCH_MS, easing: 'linear', iterations: Infinity });
      animations.push(march);
      releases.push(holdLoopWhileHidden(march));
    }
    return () => { for (const release of releases) release(); for (const animation of animations) animation.cancel(); };
  }, [pathKey, reducedPreference, variant]);

  if (paths.length === 0) return null;
  const lit = lightFor !== null && lightFor === traceFrom && !reducedPreference;
  return (
    <svg
      aria-hidden="true"
      data-ask-area-vector-edge={variant}
      className={`pointer-events-none absolute inset-0 h-full w-full overflow-visible ${className ?? ''}`}
      style={variant === 'quiet' ? { opacity: QUIET_OPACITY, ...style } : style}
      viewBox={`0 0 ${String(docWidth)} ${String(docHeight)}`}
      preserveAspectRatio="none"
    >
      <g ref={groupRef} fill="none" strokeLinejoin="round">
        {paths.map((d, i) => (
          <path key={`h${String(i)}`} d={d} stroke={HALO_STROKE} strokeWidth={3.5} vectorEffect="non-scaling-stroke"
            {...(tracing ? { pathLength: 1 } : {})} />
        ))}
        {paths.map((d, i) => (
          <path key={`c${String(i)}`} d={d} stroke="#fff" strokeWidth={1.5} vectorEffect="non-scaling-stroke"
            data-ask-area-vector-core="true"
            {...(tracing ? { pathLength: 1 } : {})}
            {...(variant === 'dashed' ? { strokeDasharray: DASH } : {})} />
        ))}
      </g>
      {lit ? (
        <g ref={lightRef} fill="none" data-ask-area-vector-light="true"
          style={{ filter: 'drop-shadow(0 0 3px rgb(255 255 255 / 0.85))' }}>
          {paths.map((d, i) => (
            <path key={`l${String(i)}`} d={d} stroke="#fff" strokeWidth={1.5} strokeLinecap="round" vectorEffect="non-scaling-stroke"
              pathLength={1} strokeDasharray={`${String(LIGHT_SHARE)} ${String(1 - LIGHT_SHARE)}`} opacity={0} />
          ))}
        </g>
      ) : null}
    </svg>
  );
}
