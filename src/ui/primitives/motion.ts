/**
 * The motion grammar for script: the same numbers as `src/theme/motion.css`, for the Web Animations API, which
 * cannot read CSS variables. Every number here equals its CSS token, so retime a
 * motion in both places.
 *
 * In CSS, `.mo-press` is written `:root .mo-press` on purpose: the base layer gives `[role='button']` and
 * `[role='menuitem']` a 150 ms transition at the same specificity as a single class, and it is emitted after this
 * file, so a bare `.mo-press` would lose its timing on those rows.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';

export { usePrefersReducedMotion as useMotionStill } from '@/ui/hooks/usePrefersReducedMotion';

export const MOTION_MS = Object.freeze({
  press: 90,
  swap: 160,
  move: 180,
  enter: 240,
  arrive: 320,
  reveal: 520,
  handoff: 560,
  exit: 120,
  /** A light fading where something landed (`.mo-glow`, `overlayPulse`): it may never move or block anything. */
  glow: 360,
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

/** Spelled out, not imported from the hook: that import makes this chunk and editor-core load each other. */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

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
  // An exit holds its end (the node is on its way out); anything else fills only its delay, so the finished motion
  // leaves no inline transform behind to block `.mo-press` or a class's own transform.
  const fill: FillMode = motion === 'dismiss' || motion === 'launch' ? 'forwards' : 'backwards';
  return el.animate(frames, { duration: ms, easing, delay: (options.delay ?? 0) + steps * MOTION_MS.stagger, fill });
}

const GHOST_LIMIT_MS = 1000;

/** Drops every `id` and `data-*` attribute in `root`'s copy, so no query or `:has()` rule finds the copy as the real node. */
function stripHooks(root: Element): void {
  for (const node of [root, ...root.querySelectorAll('*')]) {
    for (const name of node.getAttributeNames()) if (name === 'id' || name.startsWith('data-')) node.removeAttribute(name);
  }
}

/**
 * Leaves an inert copy of `el` where it stands and plays `dismiss` on the copy, so the caller can remove the real
 * node (and commit whatever it stood for) at once. The copy sits in `el`'s parent on `el`'s layout box (before any
 * transform), absolutely placed against `el`'s containing block, and starts from `el`'s computed transform, so a
 * node moved by a translate class is not shifted twice. It carries no `id` or `data-*` hook, is `inert` and
 * `aria-hidden`, and is removed on finish, cancel or after one second. Returns the copy, or null when there is
 * nothing to play (reduced motion, no Web Animations, no parent, or `el` is not laid out). `inBox` puts the copy in
 * that containing block instead, for a parent that is itself being removed.
 */
export function leaveGhost(el: HTMLElement, options: { motion: 'dismiss'; inBox?: boolean; up?: boolean } = { motion: 'dismiss' }): HTMLElement | null {
  const parent = el.parentElement;
  const box = el.offsetParent;
  if (!parent || !(box instanceof HTMLElement) || motionStill() || typeof el.animate !== 'function') return null;
  const computed = window.getComputedStyle(el);
  const transform = computed.transform && computed.transform !== 'none' ? computed.transform : 'none';
  const ghost = el.cloneNode(true) as HTMLElement;
  stripHooks(ghost);
  Object.assign(ghost.style, {
    position: 'absolute',
    left: `${el.offsetLeft}px`,
    top: `${el.offsetTop}px`,
    // offsetWidth rounds, and a copy a fraction too narrow would wrap its last word.
    width: `${Math.max(el.offsetWidth, Math.ceil(Number.parseFloat(computed.width) || 0))}px`,
    height: `${el.offsetHeight}px`,
    margin: '0',
    pointerEvents: 'none',
    transform,
  });
  ghost.setAttribute('inert', '');
  ghost.setAttribute('aria-hidden', 'true');
  // A copied child would play its own entrance again (motion.css).
  ghost.classList.add('mo-ghost');
  (options.inBox ? box : parent).appendChild(ghost);
  let timer = 0;
  const remove = () => { window.clearTimeout(timer); ghost.remove(); };
  timer = window.setTimeout(remove, GHOST_LIMIT_MS);
  const { ms, easing } = MOTIONS[options.motion];
  const from = transform === 'none' ? '' : ` ${transform}`;
  const animation = ghost.animate(
    [{ opacity: 1, transform }, { opacity: 0, transform: `translateY(${options.up ? -MOTION_EXIT_DROP_PX : MOTION_EXIT_DROP_PX}px)${from}` }],
    { duration: ms, easing, fill: 'forwards' },
  );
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

/** SMIL `dur` values for a loop: one beat of the loop tempo, or half a beat for a comet, sheen or arc crossing. */
export const MOTION_LOOP_DUR = Object.freeze({ tempo: `${String(MOTION_MS.tempo)}ms`, half: `${String(MOTION_MS.tempo / 2)}ms` });

let visibilityWatchers = 0;
let stopVisibilityWatch: (() => void) | null = null;
const loopAnimations = new Set<Animation>();
/** Each SVG held, with how many callers hold it. */
const loopSvgs = new Map<SVGSVGElement, number>();

const tabHidden = (): boolean => document.visibilityState === 'hidden';

function holdLoop(animation: Animation, hidden: boolean): void {
  if (hidden) animation.pause?.();
  else if (animation.playState === 'paused') animation.play?.();
}

function holdSvg(svg: SVGSVGElement, hidden: boolean): void {
  if (hidden) svg.pauseAnimations();
  else svg.unpauseAnimations();
}

/**
 * Pauses every loop while the tab is hidden: CSS `[data-mo-loop]` animations (through `data-mo-paused` on `<html>`),
 * `playLoop` animations and SVGs given to `pauseSvgLoopsWhenHidden`. Ref-counted: one listener however many callers;
 * the last release removes it and the attribute. Returns the release, which is safe to call twice.
 */
export function watchMotionVisibility(): () => void {
  if (typeof document === 'undefined') return () => undefined;
  visibilityWatchers += 1;
  if (visibilityWatchers === 1) {
    const root = document.documentElement;
    const sync = () => {
      const hidden = tabHidden();
      root.toggleAttribute('data-mo-paused', hidden);
      for (const animation of loopAnimations) holdLoop(animation, hidden);
      for (const svg of loopSvgs.keys()) holdSvg(svg, hidden);
    };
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

/**
 * Plays an endless loop on `el`, one beat of the loop tempo unless `duration` says otherwise, paused while the tab
 * is hidden. Null under reduced motion or without Web Animations. The caller must `cancel()` it when the work it shows
 * ends or its element leaves: cancelling is the only release of the hidden-tab watch, and a dropped loop keeps it.
 */
export function playLoop(el: Element, frames: Keyframe[], options: { duration?: number; easing?: string; delay?: number } = {}): Animation | null {
  if (motionStill() || typeof el.animate !== 'function') return null;
  const animation = el.animate(frames, { duration: options.duration ?? MOTION_MS.tempo, easing: options.easing ?? 'linear', delay: options.delay ?? 0, iterations: Infinity });
  if (typeof document === 'undefined') return animation;
  loopAnimations.add(animation);
  const release = watchMotionVisibility();
  holdLoop(animation, tabHidden());
  animation.addEventListener?.('cancel', () => { loopAnimations.delete(animation); release(); });
  return animation;
}

/**
 * Pauses the SMIL loops in `svg` while the tab is hidden (SVG timelines ignore CSS play state). Returns the release,
 * which unpauses the SVG once its last holder lets go and is safe to call twice. A no-op where SVG timelines are missing.
 */
export function pauseSvgLoopsWhenHidden(svg: SVGSVGElement | null | undefined): () => void {
  if (!svg || typeof svg.pauseAnimations !== 'function' || typeof document === 'undefined') return () => undefined;
  loopSvgs.set(svg, (loopSvgs.get(svg) ?? 0) + 1);
  const release = watchMotionVisibility();
  holdSvg(svg, tabHidden());
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const holders = (loopSvgs.get(svg) ?? 1) - 1;
    if (holders > 0) loopSvgs.set(svg, holders);
    else { loopSvgs.delete(svg); svg.unpauseAnimations(); }
    release();
  };
}

/**
 * Holds the SMIL loops in the SVG at or around `ref` paused while the tab is hidden, for as long as `running` is
 * true. Use it on every SVG that carries a `repeatCount="indefinite"` animation. The SVG is looked up again after
 * every render, so one that replaces it while `running` stays true is held in its place.
 */
export function useSvgLoopsPauseWhenHidden(ref: RefObject<Element | null>, running: boolean): void {
  const held = useRef<{ svg: SVGSVGElement; release: () => void } | null>(null);
  useEffect(() => {
    const node = running ? ref.current : null;
    const svg = (node instanceof SVGSVGElement ? node : node instanceof SVGElement ? node.ownerSVGElement : node?.querySelector('svg')) ?? null;
    if (held.current?.svg === svg) return;
    held.current?.release();
    held.current = svg ? { svg, release: pauseSvgLoopsWhenHidden(svg) } : null;
  });
  useEffect(() => () => { held.current?.release(); held.current = null; }, []);
}
