/**
 * Stack motion for editor and hub notices. A leaving card fades out toward the edge it arrived from
 * (upward in the editor, downward in the hub) while remaining cards and the overflow line close the gap
 * softly with `--mo-move`. Under reduced motion nothing animates and cards simply go.
 */
import { Component, type RefObject } from 'react';

import { MOTION_EASE, MOTION_MS, MOTION_RISE_PX, motionStill } from '@/ui/primitives/motion';

const GHOST_LIMIT_MS = 1000;
const running = new WeakMap<Element, Animation>();

interface Place {
  readonly left: number;
  readonly top: number;
}

type Places = ReadonlyMap<Element, Place>;

interface NoticeStackMotionProps {
  readonly of: RefObject<HTMLElement | null>;
  readonly order: readonly string[];
  /** `'down'` when notices enter from the top edge (editor); `'up'` when they enter from the bottom edge (hub). */
  readonly arrives: 'down' | 'up';
}

const sameOrder = (a: readonly string[], b: readonly string[]): boolean =>
  a === b || (a.length === b.length && a.every((key, index) => key === b[index]));

const canPlay = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLElement && typeof el.animate === 'function' && !motionStill();

const childrenOf = (stack: HTMLElement): Element[] =>
  Array.from(stack.children).filter((child) => !child.classList.contains('mo-ghost'));

function readPlaces(stack: HTMLElement): Places {
  return new Map(childrenOf(stack).map((child) => {
    const box = child.getBoundingClientRect();
    return [child, { left: box.left, top: box.top }];
  }));
}

function stripHooks(root: Element): void {
  for (const node of [root, ...root.querySelectorAll('*')]) {
    for (const name of node.getAttributeNames()) {
      if (name === 'id' || name.startsWith('data-')) node.removeAttribute(name);
    }
  }
}

/** Leaves an inert copy in the notice seat and moves it toward the edge the card came from. */
function leaveTowardEdge(row: HTMLElement, arrives: 'down' | 'up'): void {
  const box = row.offsetParent;
  if (!(box instanceof HTMLElement) || motionStill() || typeof row.animate !== 'function') return;
  const computed = window.getComputedStyle(row);
  const transform = computed.transform && computed.transform !== 'none' ? computed.transform : 'none';
  const liveSurface = row.matches('.editor-notice') ? row : row.querySelector<HTMLElement>('.editor-notice');
  const surfaceStyle = liveSurface ? window.getComputedStyle(liveSurface) : null;
  const ghost = row.cloneNode(true) as HTMLElement;
  stripHooks(ghost);
  // Outside `[data-canvas-toast-stack]`, the floating material rule no longer matches, so copy the card's computed surface.
  const ghostSurface = ghost.matches('.editor-notice') ? ghost : ghost.querySelector<HTMLElement>('.editor-notice');
  if (ghostSurface && surfaceStyle) {
    ghostSurface.style.backgroundColor = surfaceStyle.backgroundColor;
    ghostSurface.style.borderRadius = surfaceStyle.borderRadius;
    ghostSurface.style.backdropFilter = surfaceStyle.backdropFilter;
  }
  Object.assign(ghost.style, {
    position: 'absolute',
    left: `${row.offsetLeft}px`,
    top: `${row.offsetTop}px`,
    width: `${Math.max(row.offsetWidth, Math.ceil(Number.parseFloat(computed.width) || 0))}px`,
    height: `${row.offsetHeight}px`,
    margin: '0',
    pointerEvents: 'none',
    transform,
  });
  ghost.setAttribute('inert', '');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.classList.add('mo-ghost');
  box.appendChild(ghost);
  let timer = 0;
  const remove = () => {
    window.clearTimeout(timer);
    ghost.remove();
  };
  timer = window.setTimeout(remove, GHOST_LIMIT_MS);
  const exitY = arrives === 'down' ? -MOTION_RISE_PX : MOTION_RISE_PX;
  const from = transform === 'none' ? '' : ` ${transform}`;
  const animation = ghost.animate(
    [{ opacity: 1, transform }, { opacity: 0, transform: `translateY(${String(exitY)}px)${from}` }],
    { duration: MOTION_MS.exit, easing: MOTION_EASE.in, fill: 'forwards' },
  );
  animation.addEventListener('finish', remove);
  animation.addEventListener('cancel', remove);
}

export class NoticeStackMotion extends Component<NoticeStackMotionProps> {
  override getSnapshotBeforeUpdate(previous: NoticeStackMotionProps): Places | null {
    const stack = this.props.of.current;
    if (sameOrder(previous.order, this.props.order) || !canPlay(stack)) return null;
    const staying = new Set(this.props.order);
    const leaving = childrenOf(stack).filter((row, index): row is HTMLElement => {
      const key = previous.order[index];
      return key !== undefined && !staying.has(key) && row instanceof HTMLElement;
    });
    const before = readPlaces(stack);
    for (const row of leaving) leaveTowardEdge(row, previous.arrives);
    return before;
  }

  override componentDidUpdate(_props: NoticeStackMotionProps, _state: unknown, before: Places | null): void {
    const stack = this.props.of.current;
    if (!before || !canPlay(stack)) return;
    const rows = childrenOf(stack);
    for (const row of rows) running.get(row)?.cancel();
    for (const [row, now] of readPlaces(stack)) {
      const was = before.get(row);
      if (!was) continue;
      const dx = was.left - now.left;
      const dy = was.top - now.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      const animation = row.animate(
        [{ transform: `translate(${String(dx)}px, ${String(dy)}px)` }, { transform: 'none' }],
        { duration: MOTION_MS.move, easing: MOTION_EASE.out },
      );
      running.set(row, animation);
    }
  }

  override render(): null {
    return null;
  }
}
