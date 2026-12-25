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
/** Of the rows leaving at once, the first this many leave a fading copy: a screenful. */
const LEAVING_LIMIT = 20;

const running = new WeakMap<Element, Animation>();

function play(el: Element, frames: Keyframe[], duration: number, easing: string): void {
  running.get(el)?.cancel();
  running.set(el, el.animate(frames, { duration, easing }));
}

const fadeIn = (row: Element): void => { play(row, [{ opacity: 0 }, { opacity: 1 }], MOTION_MS.swap, MOTION_EASE.out); };

const TRANSPARENT = /^transparent$|[,/]\s*0(?:\.0+)?%?\)$/;
const SEE_THROUGH = /^transparent$|^rgba\(|\//;

/** What is painted behind `list`: the first solid background at or above it. */
function solidBehind(list: HTMLElement): string | null {
  for (let el: Element | null = list; el; el = el.parentElement) {
    const color = getComputedStyle(el).backgroundColor;
    if (color && !SEE_THROUGH.test(color)) return color;
  }
  return null;
}

/**
 * Held for a whole slide, so a row crossing others hides them instead of printing its text over theirs. The row keeps
 * its own see-through wash (hover, selection) on top of the backing.
 */
function coverFrame(row: Element, backing: string | null): Keyframe {
  const own = getComputedStyle(row).backgroundColor;
  if (!backing || !own || !SEE_THROUGH.test(own)) return { zIndex: 1 };
  return TRANSPARENT.test(own) ? { zIndex: 1, backgroundColor: backing }
    : { zIndex: 1, backgroundColor: backing, backgroundImage: `linear-gradient(${own}, ${own})` };
}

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

interface DockFoldMotionProps {
  /** The column whose children (`[data-dock-item]`) are the open panels and the divider between their two groups. */
  readonly of: RefObject<HTMLElement | null>;
  /** The open panels. One that goes leaves a fading copy. */
  readonly open: readonly string[];
  /** Changes when a panel folds, opens or moves, or the divider is put back. Any other new layout is simply made. */
  readonly change: string;
}

interface DockItem { readonly el: HTMLElement; readonly top: number; readonly height: number; readonly margin: number }
interface DockLayout { readonly items: ReadonlyMap<string, DockItem>; readonly scrolls: ReadonlyMap<HTMLElement, number> }

function dockLayout(column: HTMLElement): DockLayout {
  return {
    items: new Map(Array.from(column.querySelectorAll<HTMLElement>(':scope > [data-dock-item]')).map((el) => {
      const { top, height } = el.getBoundingClientRect();
      return [el.dataset.dockItem ?? '', { el, top, height, margin: parseFloat(getComputedStyle(el).marginTop) || 0 }];
    })),
    scrolls: new Map([column, ...column.querySelectorAll<HTMLElement>('[data-pro-dock-scroll]')].map(box => [box, box.scrollTop])),
  };
}

/** A copy starts at the top of every scroller, and can only be scrolled once it is in the document. */
function leaveScrolledGhost(el: HTMLElement): void {
  const scrolled = [el, ...el.querySelectorAll('*')].map(node => node.scrollTop);
  const ghost = leaveGhost(el);
  // Under the panels closing over it, or its words would be printed across theirs.
  if (ghost) ghost.style.zIndex = '-1';
  if (ghost) [ghost, ...ghost.querySelectorAll('*')].forEach((node, index) => { if (scrolled[index]) node.scrollTop = scrolled[index]; });
}

/**
 * Folds a whole dock on one clock. One panel opening resizes its neighbours, so every height runs together and the
 * column always adds up; a panel that has gone leaves its height to close above the next one. A panel dragged elsewhere
 * changes no height, so then the panels travel instead. The play waits for a microtask: the dock settles its layout
 * over several commits before it paints, and the fold runs from the first of them to the last.
 */
export class DockFoldMotion extends Component<DockFoldMotionProps> {
  private from: DockLayout | null = null;
  private frame = 0;

  override getSnapshotBeforeUpdate(previous: DockFoldMotionProps): null {
    const column = this.props.of.current;
    if (previous.change === this.props.change || !canPlay(column)) return null;
    const first = this.from === null;
    const from = this.from ?? dockLayout(column);
    for (const id of previous.open) {
      const item = this.props.open.includes(id) ? undefined : from.items.get(id);
      if (item?.el.isConnected) leaveScrolledGhost(item.el);
    }
    if (!first) return null;
    this.from = from;
    // The dock's own effects measure the layout next, and must read it at rest, not partway through the last fold.
    cancelAnimationFrame(this.frame);
    for (const { el } of from.items.values()) running.get(el)?.cancel();
    queueMicrotask(() => {
      this.from = null;
      if (column.isConnected) this.play(column, from);
    });
    return null;
  }

  override componentDidUpdate(): void { /* React warns about a snapshot with no reader. */ }

  override componentWillUnmount(): void { cancelAnimationFrame(this.frame); }

  private play(column: HTMLElement, from: DockLayout): void {
    const to = dockLayout(column);
    const stayed = (one: DockLayout, other: DockLayout) => [...one.items.keys()].filter(id => id !== 'divider' && other.items.has(id));
    if (!sameOrder(stayed(from, to), stayed(to, from))) {
      const travels = [...to.items].map(([id, { el, top }]) => ({ el, by: (from.items.get(id)?.top ?? top) - top }));
      const farthest = Math.max(...travels.map(({ by }) => Math.abs(by)));
      for (const { el, by } of travels) {
        if (Math.abs(by) < 1) continue;
        const over = { zIndex: Math.abs(by) === farthest ? 1 : 0 };
        play(el, [{ ...over, transform: `translateY(${String(by)}px)` }, { ...over, transform: 'none' }], MOTION_MS.move, MOTION_EASE.out);
      }
      return;
    }
    // What a panel that has gone took up, given to the next item still there as the room above it.
    const closing = new Map<string, number>();
    let gone = 0;
    for (const [id, { height, margin }] of from.items) {
      if (!to.items.has(id)) gone += height + margin;
      else if (gone) { closing.set(id, gone); gone = 0; }
    }
    for (const [id, { el, height, margin }] of to.items) {
      const was = from.items.get(id);
      // Held for every panel, resized or not: a flexible one would stretch into the room the others have not reached yet.
      const held = { minHeight: '0px', flexGrow: 0, flexShrink: 0, flexBasis: 'auto' };
      play(el, [
        { ...held, height: `${String(was?.height ?? 0)}px`, marginTop: `${String(was ? was.margin + (closing.get(id) ?? 0) : 0)}px` },
        { ...held, height: `${String(height)}px`, marginTop: `${String(margin)}px` },
      ], MOTION_MS.move, MOTION_EASE.out);
      const body = was ? null : el.querySelector('[data-pro-dock-scroll]');
      if (body) play(body, [{ opacity: 0 }, { opacity: 1 }], MOTION_MS.move, MOTION_EASE.out);
    }
    // A list that follows its newest row (History) would chase it through heights it only passes, so lists stand where
    // they will end; only Adjust and the column travel from the place they were scrolled to.
    const scrolls = [...to.scrolls];
    const drawn = new Map<HTMLElement, number>();
    const first = [...to.items.values()][0];
    const clock = first && running.get(first.el);
    if (!clock) return;
    const follow = () => {
      const progress = clock.playState === 'running' ? clock.effect?.getComputedTiming().progress ?? 1 : 1;
      for (const [box, end] of scrolls) {
        // A hand on the wheel has taken this one over.
        if (Math.abs((drawn.get(box) ?? box.scrollTop) - box.scrollTop) > 1) continue;
        const start = box === column || box.matches('[data-dock-panel="properties"] > *') ? from.scrolls.get(box) ?? end : end;
        box.scrollTop = start + (end - start) * progress;
        drawn.set(box, box.scrollTop);
      }
      if (progress < 1) this.frame = requestAnimationFrame(follow);
    };
    follow();
  }

  override render(): null { return null; }
}

interface ListMotionProps {
  /** The element whose children are the rows. React must key them, so a row keeps its node. */
  readonly of: RefObject<HTMLElement | null>;
  /** The rows' keys, in order, one per child of `of`. Nothing is measured until they change. */
  readonly order: readonly string[];
  /** For a notice stack, the edge it hangs from: cards leave toward it, bring their own entrance, and places are read on screen. */
  readonly notices?: 'top' | 'bottom';
}

const sameOrder = (a: readonly string[], b: readonly string[]): boolean => a === b || (a.length === b.length && a.every((key, index) => key === b[index]));

interface Place { readonly left: number; readonly top: number }
type Places = ReadonlyMap<Element, Place>;

/** The rows React drew; a row that left may still have its fading copy at the end. */
const rowsOf = (list: HTMLElement): Element[] => Array.from(list.children).filter(row => !row.classList.contains('mo-ghost'));

/** Inside the list, not on screen: a scroller that has not settled on the new length yet is not a row that moved. */
function places(list: HTMLElement, onScreen: boolean): Places {
  const origin = onScreen ? { left: 0, top: 0 } : list.getBoundingClientRect();
  return new Map(rowsOf(list).map((row) => {
    const box = row.getBoundingClientRect();
    return [row, { left: box.left - origin.left, top: box.top - origin.top }];
  }));
}

/** A copy is placed against the nearest positioned box, which may sit outside a scroller: put it back over its row. */
function leaveCopy(row: HTMLElement): void {
  const ghost = leaveGhost(row);
  if (!ghost) return;
  const from = row.getBoundingClientRect(), to = ghost.getBoundingClientRect();
  if (Math.abs(from.left - to.left) >= 1) ghost.style.left = `${String(ghost.offsetLeft + from.left - to.left)}px`;
  if (Math.abs(from.top - to.top) >= 1) ghost.style.top = `${String(ghost.offsetTop + from.top - to.top)}px`;
}

/** Slides rows to their new places, over the others on a solid backing; a new row fades in and a removed one fades out. */
export class ListMotion extends Component<ListMotionProps> {
  override getSnapshotBeforeUpdate(previous: ListMotionProps): Places | null {
    const list = this.props.of.current;
    if (sameOrder(previous.order, this.props.order) || !canPlay(list) || list.children.length > LIST_MOTION_LIMIT) return null;
    const staying = new Set(this.props.order);
    const { notices } = this.props;
    const leaving = rowsOf(list).filter((row, index): row is HTMLElement => {
      const key = previous.order[index];
      return key !== undefined && !staying.has(key) && row instanceof HTMLElement;
    });
    const before = places(list, notices !== undefined);
    // The stack goes with its last card, so its copies live in the seat around it.
    if (notices) for (const row of leaving) {
      // The hook the cards' own surface hangs on: without it a leaving card would turn solid and square.
      leaveGhost(row, { motion: 'dismiss', inBox: true, up: notices === 'top' })?.setAttribute('data-canvas-toast-stack', 'true');
    }
    // No key stayed: another document or project, not rows leaving this list.
    else if (previous.order.some(key => staying.has(key))) leaving.slice(0, LEAVING_LIMIT).forEach(leaveCopy);
    return before;
  }

  override componentDidUpdate(_props: ListMotionProps, _state: unknown, before: Places | null): void {
    const list = this.props.of.current;
    if (!before || !canPlay(list) || list.children.length > LIST_MOTION_LIMIT) return;
    const rows = rowsOf(list);
    // No row survived: another document or project, not a change to this list.
    const stayed = rows.filter(row => before.has(row));
    if (stayed.length === 0) return;
    // A row carried past more than one other was brought there by hand or by a key, so it fades in where it lands.
    const rank = new Map([...before.keys()].filter(row => row.isConnected).map((row, index) => [row, index]));
    const carried = new Set(stayed.filter((row, index) => Math.abs(index - (rank.get(row) ?? index)) > 1));
    for (const row of rows) running.get(row)?.cancel();
    const backing = solidBehind(list);
    for (const [row, now] of places(list, this.props.notices !== undefined)) {
      const was = before.get(row);
      if (!was) {
        if (!this.props.notices) fadeIn(row);
        continue;
      }
      const x = was.left - now.left;
      const y = was.top - now.top;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
      if (carried.has(row)) { fadeIn(row); continue; }
      // Cards never cross, and a backing would square off their round corners.
      const cover = this.props.notices ? {} : coverFrame(row, backing);
      play(row, [{ ...cover, transform: `translate(${String(x)}px, ${String(y)}px)` }, { ...cover, transform: 'none' }], MOTION_MS.move, MOTION_EASE.out);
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
