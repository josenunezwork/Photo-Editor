import { useEffect, useRef, useSyncExternalStore } from 'react';
import { askGlyphStrokeWidth } from '@/ui/primitives/askSpark';
import { MOTION_EASE, MOTION_LOOP_DUR, MOTION_MS, useSvgLoopsPauseWhenHidden } from '@/ui/primitives/motion';

/** The status dot's three looks: the engine is ready, it needs the person to act, or it is being checked. */
export type EngineConnectionTone = 'ready' | 'action' | 'checking';

const SIGNAL_EASE = `var(--ease-out, ${MOTION_EASE.out})`;
const SIGNAL_PING_MS = MOTION_MS.arrive;
// Three arcs over a source point on a 16-unit grid: radius 3, 6 and 9 about (8, 13), 50 degrees either side of up.
const SIGNAL_ARCS = [3, 6, 9].map(r => {
  const dx = Math.round(r * Math.sin(Math.PI * 50 / 180) * 100) / 100;
  const dy = Math.round(r * Math.cos(Math.PI * 50 / 180) * 100) / 100;
  return `M${8 - dx} ${13 - dy}A${r} ${r} 0 0 1 ${8 + dx} ${13 - dy}`;
});

/**
 * Needs action: the two outer arcs go faint and solid (a dash is a speck at 12 px) and the bang takes the inner arc's
 * place at full strength, as the `offline` state mark fades its arcs under a slash.
 */
const ACTION_ARC_OPACITY = 0.45;

function subscribeReducedMotion(notify: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const query = window.matchMedia('(prefers-reduced-motion: reduce)');
  query.addEventListener?.('change', notify);
  return () => query.removeEventListener?.('change', notify);
}
const reducedMotionNow = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function useStill(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, reducedMotionNow, () => false);
}

/**
 * The engine's status as a 12px signal glyph: ready = three solid arcs (one soft ping when it becomes ready), checking =
 * arcs lighting in turn, needs action = two faint warn arcs over a solid "!". Decorative: the sentence beside it carries the words.
 * Under reduced motion nothing moves; the state still reads by shape and colour. `still` draws the still form regardless,
 * for an engine nobody is checking yet (a muted, resting "checking").
 */
export function EngineSignal({ tone, live, still: forceStill = false }: Readonly<{ tone: EngineConnectionTone; live: boolean; still?: boolean }>) {
  const reduced = useStill();
  const still = forceStill || reduced;
  const ring = useRef<SVGCircleElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const looping = tone === 'checking' && !still;
  useSvgLoopsPauseWhenHidden(svg, looping);
  const previous = useRef(tone);
  useEffect(() => {
    const was = previous.current;
    previous.current = tone;
    const node = ring.current;
    if (tone !== 'ready' || was === 'ready' || still || !node || typeof node.animate !== 'function') return;
    node.animate([{ opacity: 0.55, transform: 'scale(0.4)' }, { opacity: 0, transform: 'scale(1)' }], { duration: SIGNAL_PING_MS, easing: MOTION_EASE.out });
  }, [tone, still]);
  const colour = tone === 'ready' ? 'text-success' : tone === 'action' ? 'text-warn' : 'text-muted';
  return <svg ref={svg} aria-hidden="true" focusable="false" viewBox="0 0 16 16" width="12" height="12" className={`shrink-0 ${colour}`}
    data-engine-connection-dot={live ? 'live' : 'idle'} data-engine-connection-tone={tone} data-engine-signal-motion={still ? 'still' : 'live'}
    fill="none" stroke="currentColor" strokeWidth={askGlyphStrokeWidth(12)} strokeLinecap="round" strokeLinejoin="round" style={{ transition: `color 200ms ${SIGNAL_EASE}` }}>
    {tone === 'ready' ? <circle ref={ring} data-engine-signal-ping="true" cx="8" cy="13" r="7" stroke="none" fill="currentColor"
      style={{ opacity: 0, transformBox: 'fill-box', transformOrigin: 'center' }} /> : null}
    {SIGNAL_ARCS.map((d, index) => (tone === 'action' && index === 0 ? null : <path key={d} d={d} data-engine-signal-arc={index}
      opacity={tone === 'checking' ? (still ? 0.5 : 0.25) : tone === 'action' ? ACTION_ARC_OPACITY : 1}>
      {looping ? <animate attributeName="opacity" values="0.25;1;1;0.25" keyTimes="0;0.25;0.6;1" calcMode="spline"
        keySplines="0.2 0 0 1;0 0 1 1;0.4 0 1 1" dur={MOTION_LOOP_DUR.half} begin={`${index * 0.2}s`} repeatCount="indefinite" /> : null}
    </path>))}
    {tone === 'action' ? <>
      <path d="M8 9.75V12" data-engine-signal-bang="true" />
      <circle cx="8" cy="14.5" r="0.4" fill="currentColor" stroke="currentColor" strokeWidth="1" />
    </> : <circle cx="8" cy="13.5" r="1.2" fill="currentColor" stroke="none" />}
  </svg>;
}
