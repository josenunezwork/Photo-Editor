/**
 * The draft bar's exit, and the small motions on its status line. Presentation only: Keep and Discard have already
 * run when any of this plays. The bar unmounts at once; what leaves is an inert copy with no `data-*` hooks, so the
 * `:has([data-ask-draft-bar])` rules, the canvas fit and every query for the bar stop seeing it in the same frame.
 */
import { MOTION_EASE, MOTION_EXIT_DROP_PX, MOTION_MS, motionStill, playMotion } from '@/ui/primitives/motion';
import { ASK_DRAFT_BAR_PATHS } from './AskDraftBarGlyphs';

/** Kept: the tick is drawn (220 ms) and held, then the copy lifts away; the whole exit stays inside 400 ms. */
export const ASK_DRAFT_BAR_KEPT_EXIT_MS = 400;
export const ASK_DRAFT_BAR_KEPT_HOLD_MS = ASK_DRAFT_BAR_KEPT_EXIT_MS - MOTION_MS.exit;
/** The copy is gone by then whatever happens to its animation (a hidden tab, a cancelled timeline). */
const GHOST_LIMIT_MS = 1000;
const SVG_NS = 'http://www.w3.org/2000/svg';

export type AskDraftBarExit = 'kept' | 'discarded';

const discardedBars = new WeakSet<HTMLElement>();

/** Marks the bar as leaving because of Discard (the button or Escape), so its exit plays the discarded drop. */
export function markAskDraftBarDiscarded(section: HTMLElement | null): void {
  if (section) discardedBars.add(section);
}

/** Whether Discard was chosen on this bar. Any other unmount (a new request, Ask closing) plays no exit. */
export function askDraftBarDiscarded(section: HTMLElement): boolean {
  return discardedBars.has(section);
}

/**
 * Whether the bar, if it left now, left because of a Keep. A Keep sets `pending`; the bar may still render once after
 * the Keep settles, so the answer stays true until the Keep fails or Keep is offered again.
 */
export function askDraftBarKept(previous: boolean, keep: Readonly<{ pending: boolean; failure: unknown; canKeep: boolean }>): boolean {
  if (keep.pending) return true;
  if (keep.failure || keep.canKeep) return false;
  return previous;
}

/** The family tick, built as DOM nodes for a copy that React does not own. */
function tickNode(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [name, value] of [['width', '14'], ['height', '14'], ['viewBox', '0 0 16 16'], ['fill', 'none'], ['aria-hidden', 'true'], ['focusable', 'false']]) svg.setAttribute(name, value);
  const path = document.createElementNS(SVG_NS, 'path');
  for (const [name, value] of [['d', ASK_DRAFT_BAR_PATHS.tick], ['pathLength', '1'], ['stroke', 'currentColor'], ['stroke-width', '1.5'],
    ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['vector-effect', 'non-scaling-stroke'], ['class', 'mo-tick']]) path.setAttribute(name, value);
  svg.append(path);
  return svg;
}

/**
 * Leaves an inert copy of the bar where it stood and plays its exit: `kept` ticks in Keep's place and lifts 4 px
 * away; `discarded` drops 4 px (`dismiss`). Call it while the bar is still in the document (a layout-effect cleanup);
 * the copy goes in only once the real bar has left, so a cleanup that does not remove the bar (StrictMode's rehearsal)
 * leaves nothing. Nothing under reduced motion or without Web Animations.
 */
export function leaveAskDraftBar(section: HTMLElement, exit: AskDraftBarExit): void {
  const parent = section.parentElement;
  if (!parent || motionStill() || typeof section.animate !== 'function') return;
  const box = section.offsetParent instanceof HTMLElement ? section.offsetParent : parent;
  const at = section.getBoundingClientRect();
  if (at.width <= 0 || at.height <= 0) return;
  const frame = box.getBoundingClientRect();
  const keepWidth = section.querySelector<HTMLElement>('[data-ask-keep="bar"]')?.getBoundingClientRect().width ?? 0;
  const ghost = section.cloneNode(true) as HTMLElement;
  const ghostKeep = ghost.querySelector<HTMLElement>('[data-ask-keep="bar"]');
  for (const node of [ghost, ...ghost.querySelectorAll('*')]) {
    for (const name of node.getAttributeNames()) if (name === 'id' || name.startsWith('data-')) node.removeAttribute(name);
  }
  ghost.setAttribute('data-ask-draft-bar-ghost', exit);
  ghost.setAttribute('inert', '');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.removeAttribute('tabindex');
  ghost.removeAttribute('aria-label');
  Object.assign(ghost.style, {
    position: 'absolute',
    left: `${at.left - frame.left - box.clientLeft + box.scrollLeft}px`,
    top: `${at.top - frame.top - box.clientTop + box.scrollTop}px`,
    bottom: 'auto',
    width: `${at.width}px`,
    height: `${at.height}px`,
    maxWidth: 'none',
    margin: '0',
    // The bar centres itself with a translate; the copy is placed by its measured box instead.
    transform: 'none',
    translate: 'none',
    pointerEvents: 'none',
  });
  if (exit === 'kept' && ghostKeep) {
    if (keepWidth > 0) ghostKeep.style.width = `${keepWidth}px`;
    ghostKeep.replaceChildren(tickNode());
  }
  queueMicrotask(() => {
    if (section.isConnected || !parent.isConnected) return;
    parent.appendChild(ghost);
    let timer = 0;
    const remove = () => { window.clearTimeout(timer); ghost.remove(); };
    timer = window.setTimeout(remove, GHOST_LIMIT_MS);
    const animation = exit === 'kept'
      ? ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(-${MOTION_EXIT_DROP_PX}px)` }],
        { duration: MOTION_MS.exit, delay: ASK_DRAFT_BAR_KEPT_HOLD_MS, easing: MOTION_EASE.in, fill: 'forwards' })
      : playMotion(ghost, 'dismiss');
    if (!animation) { remove(); return; }
    animation.addEventListener('finish', remove);
    animation.addEventListener('cancel', remove);
  });
}

/** The status line fades in over `swap` when the bar's state changes, instead of blinking from one word to the next. */
export function playAskDraftStatusSwap(el: HTMLElement | null): Animation | null {
  if (!el || motionStill() || typeof el.animate !== 'function') return null;
  return el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.swap, easing: MOTION_EASE.out });
}

/** The bar's size as it was judged, and the pill's own size at rest. */
export type AskDraftBarSettleBox = Readonly<{ width: number; height: number }>;
export type AskDraftBarSettle = Readonly<{ frames: Keyframe[]; duration: number; easing: string }>;

/**
 * The settle from bar to pill: one shell that shrinks from the bar's box to the pill's. The pill is anchored to the
 * start of the seat, opposite Keep on the right, so Undo clears the pointer that just pressed Keep. Under reduced
 * motion (`still`) the answer is the final state alone, with no time to play.
 */
export function askDraftBarSettle(from: AskDraftBarSettleBox, to: AskDraftBarSettleBox, still: boolean): AskDraftBarSettle {
  const rest: Keyframe = { width: `${to.width}px`, height: `${to.height}px` };
  if (still || from.width <= to.width || to.width <= 0) return { frames: [rest], duration: 0, easing: MOTION_EASE.settle };
  return {
    frames: [{ width: `${from.width}px`, height: `${Math.max(from.height, to.height)}px` }, rest],
    duration: MOTION_MS.arrive,
    easing: MOTION_EASE.settle,
  };
}

/**
 * Plays the settle on the pill, with its words arriving as the shell closes on them. Nothing is left on the pill
 * afterwards: its resting size is its own. Null (and the pill simply at rest) under reduced motion, without Web
 * Animations, or when the bar was no wider than the pill.
 */
export function playAskDraftBarSettle(pill: HTMLElement | null, from: AskDraftBarSettleBox): Animation | null {
  if (!pill || typeof pill.animate !== 'function') return null;
  const at = pill.getBoundingClientRect();
  const settle = askDraftBarSettle(from, { width: at.width, height: at.height }, motionStill());
  if (settle.duration <= 0) return null;
  const overflow = pill.style.overflow;
  pill.style.overflow = 'hidden';
  const restore = () => { pill.style.overflow = overflow; };
  const animation = pill.animate(settle.frames, { duration: settle.duration, easing: settle.easing });
  animation.addEventListener('finish', restore);
  animation.addEventListener('cancel', restore);
  for (const child of pill.children) {
    if (child instanceof HTMLElement) child.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.swap, delay: MOTION_MS.exit, easing: MOTION_EASE.out, fill: 'backwards' });
  }
  return animation;
}
