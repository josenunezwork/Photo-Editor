/**
 * Convenience hook and durations for loops inside an SVG (`repeatCount="indefinite"`), delegating hidden-tab pausing
 * to `pauseSvgWhenHidden` in `motion.ts` so all loops share one `visibilitychange` listener.
 */
import { useEffect, useRef, type RefObject } from 'react';

import { MOTION_MS, pauseSvgWhenHidden } from './motion';

/** SMIL `dur` values for a loop: one beat of the loop tempo, or half a beat for a comet, sheen or arc crossing. */
export const MOTION_LOOP_DUR = Object.freeze({ tempo: `${String(MOTION_MS.tempo)}ms`, half: `${String(MOTION_MS.tempo / 2)}ms` });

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
    mine.current = svg ? { svg, release: pauseSvgWhenHidden(svg) } : null;
  });
  useEffect(() => () => { mine.current?.release(); mine.current = null; }, []);
}
