/**
 * The motion grammar for script: the same numbers as `src/theme/motion.css`, for the Web Animations API, which
 * cannot read CSS variables. `motionGrammar.test.ts` holds every number here equal to its CSS token, so retime a
 * motion in both places or the test fails.
 *
 * In CSS, `.mo-press` is written `:root .mo-press` on purpose: the base layer gives `[role='button']` and
 * `[role='menuitem']` a 150 ms transition at the same specificity as a single class, and it is emitted after this
 * file, so a bare `.mo-press` would lose its timing on those rows.
 */
import { useEffect, useState } from 'react';

import { REDUCED_MOTION_QUERY } from '@/ui/hooks/usePrefersReducedMotion';

export { usePrefersReducedMotion as useMotionStill } from '@/ui/hooks/usePrefersReducedMotion';

export const MOTION_MS = Object.freeze({
  press: 90,
  swap: 160,
  enter: 240,
  arrive: 320,
  reveal: 520,
  handoff: 560,
  exit: 120,
  tempo: 2400,
  stagger: 40,
  /** A tick or arc drawing itself: the one duration outside the token set. */
  tick: 220,
});

/** Lists stagger by at most this many steps; the sixth item onward arrives with the fifth. */
export const MOTION_STAGGER_STEPS = 5;
export const MOTION_RISE_PX = 6;
export const MOTION_EXIT_DROP_PX = 4;
export const MOTION_LAUNCH_PX = 8;
export const MOTION_SCALE = Object.freeze({ press: 0.97, confirm: 1.06 });

export const MOTION_EASE = Object.freeze({
  out: 'cubic-bezier(0.2, 0, 0, 1)',
  in: 'cubic-bezier(0.4, 0, 1, 1)',
  ai: 'cubic-bezier(0.32, 0.72, 0, 1)',
  settle: 'cubic-bezier(0.16, 1, 0.3, 1)',
});

export type MotionName = 'reveal' | 'dismiss' | 'confirm' | 'launch' | 'nudge';

/** True while the person asks for reduced motion; false where `matchMedia` is missing. */
export function motionStill(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

const MOTIONS: Readonly<Record<MotionName, { frames: Keyframe[]; ms: number; easing: string }>> = {
  reveal: { frames: [{ opacity: 0, transform: `translateY(${MOTION_RISE_PX}px)` }, { opacity: 1, transform: 'none' }], ms: MOTION_MS.arrive, easing: MOTION_EASE.ai },
  dismiss: { frames: [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${MOTION_EXIT_DROP_PX}px)` }], ms: MOTION_MS.exit, easing: MOTION_EASE.in },
  confirm: { frames: [{ transform: 'scale(1)' }, { transform: `scale(${MOTION_SCALE.confirm})`, offset: 0.35 }, { transform: 'scale(1)' }], ms: MOTION_MS.arrive, easing: MOTION_EASE.settle },
  // Upward: Ask's answers land above the composer the words leave from.
  launch: { frames: [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(-${MOTION_LAUNCH_PX}px)` }], ms: MOTION_MS.enter, easing: MOTION_EASE.out },
  nudge: { frames: [{ transform: 'none' }, { transform: 'translateX(-3px)', offset: 0.33 }, { transform: 'translateX(2px)', offset: 0.66 }, { transform: 'none' }], ms: MOTION_MS.enter, easing: MOTION_EASE.out },
};

/**
 * Plays one named motion on `el`. Null under reduced motion or without Web Animations: the caller's end state is
 * already the still form, so nothing waits on the result. `index` staggers a list (capped at five steps).
 */
export function playMotion(el: Element, motion: MotionName, options: { delay?: number; index?: number } = {}): Animation | null {
  if (motionStill() || typeof el.animate !== 'function') return null;
  const { frames, ms, easing } = MOTIONS[motion];
  const steps = Math.min(Math.max(options.index ?? 0, 0), MOTION_STAGGER_STEPS);
  const fill: FillMode = motion === 'dismiss' || motion === 'launch' ? 'forwards' : 'both';
  return el.animate(frames, { duration: ms, easing, delay: (options.delay ?? 0) + steps * MOTION_MS.stagger, fill });
}

const GHOST_LIMIT_MS = 1000;

/**
 * Leaves an inert copy of `el` where it stands and plays `dismiss` on the copy, so the caller can remove the real
 * node (and commit whatever it stood for) at once. The copy sits in `el`'s parent at the same box, absolutely
 * placed against `el`'s containing block, and is removed on finish, cancel or after one second. Returns the copy,
 * or null when there is nothing to play (reduced motion, no Web Animations, no parent, or `el` is not laid out).
 */
export function leaveGhost(el: HTMLElement, options: { motion: 'dismiss' } = { motion: 'dismiss' }): HTMLElement | null {
  const parent = el.parentElement;
  const box = el.offsetParent;
  if (!parent || !(box instanceof HTMLElement) || motionStill() || typeof el.animate !== 'function') return null;
  const at = el.getBoundingClientRect();
  const frame = box.getBoundingClientRect();
  const ghost = el.cloneNode(true) as HTMLElement;
  for (const node of [ghost, ...ghost.querySelectorAll('[id]')]) node.removeAttribute('id');
  Object.assign(ghost.style, {
    position: 'absolute',
    left: `${at.left - frame.left - box.clientLeft + box.scrollLeft}px`,
    top: `${at.top - frame.top - box.clientTop + box.scrollTop}px`,
    width: `${at.width}px`,
    height: `${at.height}px`,
    margin: '0',
    pointerEvents: 'none',
  });
  ghost.setAttribute('inert', '');
  ghost.setAttribute('aria-hidden', 'true');
  parent.appendChild(ghost);
  let timer = 0;
  const remove = () => { window.clearTimeout(timer); ghost.remove(); };
  timer = window.setTimeout(remove, GHOST_LIMIT_MS);
  const animation = playMotion(ghost, options.motion);
  if (!animation) { remove(); return null; }
  animation.addEventListener('finish', remove);
  animation.addEventListener('cancel', remove);
  return ghost;
}

/**
 * Keeps something mounted for `ms` after `shown` turns false, with `leaving` true for that time, so its exit can
 * play. Under reduced motion it unmounts on the next effect.
 */
export function usePresence(shown: boolean, ms: number): { mounted: boolean; leaving: boolean } {
  const [held, setHeld] = useState(shown);
  if (shown && !held) setHeld(true);
  const leaving = !shown && held;
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = window.setTimeout(() => { setHeld(false); }, motionStill() ? 0 : ms);
    return () => { window.clearTimeout(timer); };
  }, [leaving, ms]);
  return { mounted: shown || held, leaving };
}

let visibilityWatchers = 0;
let stopVisibilityWatch: (() => void) | null = null;

/**
 * Pauses every `[data-mo-loop]` animation while the tab is hidden, by setting `data-mo-paused` on `<html>`.
 * Ref-counted: one listener however many callers; the last release removes it and the attribute. Returns the
 * release, which is safe to call twice.
 */
export function watchMotionVisibility(): () => void {
  if (typeof document === 'undefined') return () => undefined;
  visibilityWatchers += 1;
  if (visibilityWatchers === 1) {
    const root = document.documentElement;
    const sync = () => { root.toggleAttribute('data-mo-paused', document.visibilityState === 'hidden'); };
    sync();
    document.addEventListener('visibilitychange', sync);
    stopVisibilityWatch = () => { document.removeEventListener('visibilitychange', sync); root.removeAttribute('data-mo-paused'); };
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    visibilityWatchers -= 1;
    if (visibilityWatchers === 0) { stopVisibilityWatch?.(); stopVisibilityWatch = null; }
  };
}
