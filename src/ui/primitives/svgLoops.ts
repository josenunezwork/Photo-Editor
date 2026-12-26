/**
 * Loops inside an SVG (`repeatCount="indefinite"`), held still while the tab is hidden: an SVG's own timeline ignores the
 * CSS play state that `watchMotionVisibility` sets. Only Ask's and the image engine's drawings have such loops, and they
 * load on demand, so this is not in `motion.ts`, which every install stores.
 */
import { useEffect, useRef, type RefObject } from 'react';

import { MOTION_MS } from './motion';

/** SMIL `dur` values for a loop: one beat of the loop tempo, or half a beat for a comet, sheen or arc crossing. */
export const MOTION_LOOP_DUR = Object.freeze({ tempo: `${String(MOTION_MS.tempo)}ms`, half: `${String(MOTION_MS.tempo / 2)}ms` });

/** Each SVG held, with how many callers hold it. */
const held = new Map<SVGSVGElement, number>();

function hold(svg: SVGSVGElement): void {
  if (document.visibilityState === 'hidden') svg.pauseAnimations();
  else svg.unpauseAnimations();
}

const holdAll = (): void => { for (const svg of held.keys()) hold(svg); };

/**
 * Pauses the loops in `svg` while the tab is hidden. Returns the release, which unpauses the SVG once its last holder
 * lets go and is safe to call twice. A no-op where SVG timelines are missing.
 */
function pauseWhenHidden(svg: SVGSVGElement): () => void {
  if (typeof svg.pauseAnimations !== 'function') return () => undefined;
  if (held.size === 0) document.addEventListener('visibilitychange', holdAll);
  held.set(svg, (held.get(svg) ?? 0) + 1);
  hold(svg);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const holders = (held.get(svg) ?? 1) - 1;
    if (holders > 0) { held.set(svg, holders); return; }
    held.delete(svg);
    svg.unpauseAnimations();
    if (held.size === 0) document.removeEventListener('visibilitychange', holdAll);
  };
}

/**
 * Holds the SMIL loops in the SVG at or around `ref` paused while the tab is hidden, for as long as `running` is
 * true. Use it on every SVG that carries a `repeatCount="indefinite"` animation. The SVG is looked up again after
 * every render, so one that replaces it while `running` stays true is held in its place.
 */
export function useSvgLoopsPauseWhenHidden(ref: RefObject<Element | null>, running: boolean): void {
  const mine = useRef<{ svg: SVGSVGElement; release: () => void } | null>(null);
  useEffect(() => {
    const node = running ? ref.current : null;
    const svg = (node instanceof SVGSVGElement ? node : node instanceof SVGElement ? node.ownerSVGElement : node?.querySelector('svg')) ?? null;
    if (mine.current?.svg === svg) return;
    mine.current?.release();
    mine.current = svg ? { svg, release: pauseWhenHidden(svg) } : null;
  });
  useEffect(() => () => { mine.current?.release(); mine.current = null; }, []);
}
