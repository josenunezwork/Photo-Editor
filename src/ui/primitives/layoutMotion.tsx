/**
 * Motion for layout that has already changed. Both parts render nothing: they read the old boxes just before React
 * writes the DOM (`getSnapshotBeforeUpdate`, which only a class has) and play from there to the new ones, so the
 * markup, focus and pointer targets are final from the first frame. Without Web Animations, or under reduced
 * motion, the change is simply made.
 */
import { Component, type RefObject } from 'react';

import { leaveGhost, MOTION_EASE, MOTION_MS, motionStill } from './motion';

/** Longer lists settle at once: past this the rows that move are mostly off screen, and measuring them is not free. */
const LIST_MOTION_LIMIT = 80;

const running = new WeakMap<Element, Animation>();

function play(el: Element, frames: Keyframe[], duration: number, easing: string): void {
  running.get(el)?.cancel();
  running.set(el, el.animate(frames, { duration, easing }));
}

const fadeIn = (row: Element): void => { play(row, [{ opacity: 0 }, { opacity: 1 }], MOTION_MS.swap, MOTION_EASE.out); };

const canPlay = (el: Element | null): el is HTMLElement => el instanceof HTMLElement && typeof el.animate === 'function' && !motionStill();

interface FoldMotionProps {
  /** The element whose height changes: the fold's own wrapper, header included. */
  readonly of: RefObject<HTMLElement | null>;
  readonly open: boolean;
}

/** Runs `of` between its closed and open height when `open` changes, and fades the content in. Never on mount. */
export class FoldMotion extends Component<FoldMotionProps> {
  override getSnapshotBeforeUpdate(previous: FoldMotionProps): number | null {
    const el = this.props.of.current;
    return previous.open !== this.props.open && canPlay(el) ? el.offsetHeight : null;
  }

  override componentDidUpdate(_props: FoldMotionProps, _state: unknown, from: number | null): void {
    const el = this.props.of.current;
    if (from === null || !canPlay(el)) return;
    running.get(el)?.cancel();
    const to = el.offsetHeight;
    if (from === to) return;
    const { open } = this.props;
    const duration = open ? MOTION_MS.move : MOTION_MS.exit;
    play(el, [{ height: `${String(from)}px`, overflow: 'clip' }, { height: `${String(to)}px`, overflow: 'clip' }], duration, MOTION_EASE.out);
    const content = el.lastElementChild;
    if (open && content) play(content, [{ opacity: 0 }, { opacity: 1 }], duration, MOTION_EASE.out);
  }

  override render(): null { return null; }
}

interface ListMotionProps {
  /** The element whose children are the rows. React must key them, so a row keeps its node. */
  readonly of: RefObject<HTMLElement | null>;
  /** The rows' keys, in order, one per child of `of`. Nothing is measured until they change. */
  readonly order: readonly string[];
  /** For a notice stack, whose cards bring their own entrance: no fade in here, and a removed row leaves a fading copy. */
  readonly notices?: boolean;
}

const sameOrder = (a: readonly string[], b: readonly string[]): boolean => a === b || (a.length === b.length && a.every((key, index) => key === b[index]));

type Places = ReadonlyMap<Element, DOMRect>;

const places = (list: HTMLElement): Places => new Map(Array.from(list.children, row => [row, row.getBoundingClientRect()]));

/** Slides rows to their new places and fades a new one in when `order` changes. */
export class ListMotion extends Component<ListMotionProps> {
  override getSnapshotBeforeUpdate(previous: ListMotionProps): Places | null {
    const list = this.props.of.current;
    if (sameOrder(previous.order, this.props.order) || !canPlay(list) || list.children.length > LIST_MOTION_LIMIT) return null;
    if (this.props.notices) {
      const staying = new Set(this.props.order);
      Array.from(list.children).forEach((row, index) => {
        const key = previous.order[index];
        // The stack goes with its last card, so the copy lives in the seat around it.
        if (key !== undefined && !staying.has(key) && row instanceof HTMLElement) leaveGhost(row, { motion: 'dismiss', inBox: true });
      });
    }
    return places(list);
  }

  override componentDidUpdate(_props: ListMotionProps, _state: unknown, before: Places | null): void {
    const list = this.props.of.current;
    if (!before || !canPlay(list) || list.children.length > LIST_MOTION_LIMIT) return;
    const rows = Array.from(list.children);
    // No row survived: another document or project, not a change to this list.
    const stayed = rows.filter(row => before.has(row));
    if (stayed.length === 0) return;
    // A row carried past more than one other would cross them with its text over theirs, so it fades in where it lands.
    const rank = new Map([...before.keys()].filter(row => row.isConnected).map((row, index) => [row, index]));
    const carried = new Set(stayed.filter((row, index) => Math.abs(index - (rank.get(row) ?? index)) > 1));
    for (const row of rows) running.get(row)?.cancel();
    for (const [row, now] of places(list)) {
      const was = before.get(row);
      if (!was) {
        if (!this.props.notices) fadeIn(row);
        continue;
      }
      const x = was.left - now.left;
      const y = was.top - now.top;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
      if (carried.has(row)) { fadeIn(row); continue; }
      play(row, [{ transform: `translate(${String(x)}px, ${String(y)}px)` }, { transform: 'none' }], MOTION_MS.move, MOTION_EASE.out);
    }
  }

  override render(): null { return null; }
}

interface ExitMotionProps {
  readonly of: RefObject<HTMLElement | null>;
  /** False in the same render that removes the element. */
  readonly shown: boolean;
}

/** Leaves a fading copy (`leaveGhost`) where `of` stood, as it is removed. */
export class ExitMotion extends Component<ExitMotionProps> {
  override getSnapshotBeforeUpdate(previous: ExitMotionProps): null {
    if (previous.shown && !this.props.shown && this.props.of.current) leaveGhost(this.props.of.current);
    return null;
  }

  override componentDidUpdate(): void { /* React warns about a snapshot with no reader. */ }

  override render(): null { return null; }
}
