import { useEffect, type RefObject } from 'react';

/**
 * Holds loops while the tab is hidden, for the two kinds the `[data-mo-loop]` CSS rule cannot reach: Web Animations
 * and SVG (SMIL) timelines. One `visibilitychange` listener serves every holder and is removed with the last one. A
 * held loop picks up where it left off. Reduced motion is the caller's: a loop that never starts needs no hold.
 */
const animations = new Set<Animation>();
const svgs = new Map<SVGSVGElement, number>();

function hidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function sync(): void {
  const hide = hidden();
  for (const animation of animations) {
    if (hide) animation.pause?.();
    else if (animation.playState === 'paused') animation.play?.();
  }
  for (const svg of svgs.keys()) {
    if (hide) svg.pauseAnimations?.();
    else svg.unpauseAnimations?.();
  }
}

function listen(): void {
  if (typeof document !== 'undefined' && animations.size + svgs.size === 1) document.addEventListener('visibilitychange', sync);
}

function unlisten(): void {
  if (typeof document !== 'undefined' && animations.size + svgs.size === 0) document.removeEventListener('visibilitychange', sync);
}

/** Holds a looping Web Animation while the tab is hidden. Call the release when the loop is cancelled. */
export function holdLoopWhileHidden(animation: Animation): () => void {
  if (animations.has(animation)) return () => undefined;
  animations.add(animation);
  listen();
  if (hidden()) animation.pause?.();
  return () => {
    if (!animations.delete(animation)) return;
    unlisten();
  };
}

/** Holds an SVG's own animation timeline while the tab is hidden. Counted per SVG, so two holders of one SVG are safe. */
export function holdSvgLoopsWhileHidden(svg: SVGSVGElement): () => void {
  svgs.set(svg, (svgs.get(svg) ?? 0) + 1);
  listen();
  if (hidden()) svg.pauseAnimations?.();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const count = (svgs.get(svg) ?? 1) - 1;
    if (count > 0) { svgs.set(svg, count); return; }
    svgs.delete(svg);
    // Left running for whoever animates it next: a timeline paused by a holder that is gone would never resume.
    svg.unpauseAnimations?.();
    unlisten();
  };
}

/** The SVG behind `ref` is held while the tab is hidden for as long as `running` (a loop is mounted in it). */
export function useSvgLoopsHeldWhileHidden(ref: RefObject<SVGSVGElement | null>, running: boolean): void {
  useEffect(() => {
    const svg = ref.current;
    if (!running || !svg) return undefined;
    return holdSvgLoopsWhileHidden(svg);
  }, [ref, running]);
}
