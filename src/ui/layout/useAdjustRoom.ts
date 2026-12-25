import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { PANEL_HEADER_PX, PANEL_LEAST_ROWS } from '@/lib/shell/panelColumnPlan';
import { useEditorStore } from '@/state/editorStore';
import { revealEffectEditor, revealProPanelDockTarget } from './proPanelDockReveal';

/** The Pro column as it stands, in pixels, with Layers and Adjust both open. */
export interface AdjustRoomInput {
  /** Every open panel together, the gaps between them included. */
  available: number;
  /** Layers with History and Color, and that height without its layer rows: as it stands, and with those two folded. */
  stack: number;
  open: number;
  folded: number;
  row: number;
  layerCount: number;
  /** What the other panels hold: a person who opened Scopes watches them while they adjust. */
  below: number;
  /** Whether Layers stands above Adjust, and how much of History and Color does. What is above Adjust moves it. */
  layersAbove: boolean;
  othersAbove: number;
}

export interface AdjustRoom {
  /** What Layers, History and Color share while a person works in Adjust. */
  stack: number;
  /** History and Color are folded until then. */
  fold: boolean;
}

/** Room for `need` pixels of settings: from the layer rows past the least, then from an open History or Color. */
function adjustRoom(need: number, { available, open, folded, row, layerCount, stack, below }: AdjustRoomInput): AdjustRoom | null {
  const wanted = available - PANEL_HEADER_PX - need - below;
  const least = Math.min(PANEL_LEAST_ROWS, layerCount);
  const withRows = (chrome: number) => Math.ceil(chrome + row * Math.min(layerCount, Math.max(least, Math.floor((wanted - chrome) / row))));
  const fold = folded < open && withRows(open) > wanted;
  const height = withRows(fold ? folded : open);
  return wanted < stack && height < stack ? { stack: height, fold } : null;
}

/** How far down the column Adjust starts, but for what no room it takes can change. */
function adjustTop(input: AdjustRoomInput, room: AdjustRoom | null): number {
  const { stack, fold } = room ?? { stack: input.stack, fold: false };
  const others = input.open - input.folded;
  return (input.layersAbove ? stack - (fold ? 0 : others) : 0) + (fold ? 0 : input.othersAbove);
}

const ADJUST_BODY = '[data-dock-panel="properties"] > [data-pro-dock-scroll]';

type Place = 'adjust' | 'layers' | 'dock' | null;

/**
 * Adjust takes the height its settings need while a person works in them, and gives it back once they have left for
 * other work. Both moves wait until no button is down and until they carry nothing away from under the pointer: it is
 * off the dock, or what it rests on stays where it is.
 * `input` is null where the heights are not the dock's to change: a placed divider, Layers or Adjust folded.
 */
export function useAdjustRoom(dockRef: RefObject<HTMLElement | null>, input: AdjustRoomInput | null, panels: string): { room: AdjustRoom | null; leave: () => void } {
  const [need, setNeed] = useState<number | null>(null);
  const activeLayerId = useEditorStore(state => state.activeLayerId);
  const selectedEffectId = useEditorStore(state => state.selectedEffectId);
  const room = need !== null && input ? adjustRoom(need, input) : null;
  const height = room?.stack ?? input?.stack ?? 0;
  const top = input ? adjustTop(input, room) : 0;
  const now = useRef({ need, input, height, top });
  /** Where things were scrolled to before Adjust grew. */
  const before = useRef<{ body: number; list: { top: number; height: number } | null; layerId: string | null; effectId: string | null } | null>(null);
  /** What the person took up; `shown` brings the whole adjustment into view, where nothing is under the pointer or it was just opened. */
  const grownBy = useRef<{ target: Element; shown: boolean; scrolled: number } | null>(null);
  const chosen = useRef({ layerId: activeLayerId, effectId: selectedEffectId });
  const settle = useRef<(leaving?: boolean) => void>(() => undefined);

  useLayoutEffect(() => {
    const dock = dockRef.current;
    const body = dock?.querySelector<HTMLElement>(ADJUST_BODY);
    const list = dock?.querySelector<HTMLElement>('[data-layer-list-scroll]');
    const was = before.current;
    if (!body || !was) return;
    const editor = body.querySelector<HTMLElement>('[data-effect-editor]');
    const sameLayer = was.layerId === activeLayerId;
    const grown = grownBy.current;
    if (need === null) {
      before.current = null;
      // A placed divider leaves both lists where the hand has them.
      if (!input) return;
      if (sameLayer && was.effectId === selectedEffectId) body.scrollTop = was.body;
      else if (editor) revealEffectEditor(body, editor);
    } else if (grown) {
      grownBy.current = null;
      if (grown.shown && editor?.contains(grown.target)) {
        revealEffectEditor(body, editor);
        revealProPanelDockTarget(body, grown.target as HTMLElement, 0);
      } else {
        // Where Adjust grows upward its settings stay where they are on screen as far as there is something above to show.
        const group = body.closest<HTMLElement>('[data-dock-column]')!;
        const taken = now.current.top - top;
        const fromGroup = Math.min(taken, group.scrollTop);
        group.scrollTop -= fromGroup;
        body.scrollTop = grown.scrolled - (taken - fromGroup);
      }
    }
    if (!list) return;
    // The list takes its new height in steps as the dock moves: at each, the chosen layer keeps a neighbor on both sides.
    const from = Math.max(list.scrollTop, was.list?.top ?? 0);
    const keep = () => {
      if (need === null) {
        // Another layer was chosen: the list has moved to it.
        if (was.list && sameLayer) list.scrollTop = Math.min(from, was.list.top + Math.max(0, was.list.height - list.clientHeight));
        return;
      }
      const row = list.querySelector<HTMLElement>('[data-layer-id][aria-selected="true"]');
      if (!row) return;
      const box = row.getBoundingClientRect();
      const top = box.top - list.getBoundingClientRect().top + list.scrollTop;
      list.scrollTop = Math.min(top - box.height, Math.max(list.scrollTop, top + 2 * box.height - list.clientHeight));
    };
    const observer = new ResizeObserver(keep);
    observer.observe(list);
    const timer = need === null ? setTimeout(() => observer.disconnect(), 500) : undefined;
    return () => { observer.disconnect(); clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the room is taken or given back, not when the dock is measured again.
  }, [need]);
  useLayoutEffect(() => { now.current = { need, input, height, top }; });

  const active = input !== null;
  // A panel folded or opened by hand, or a divider placed, is a new layout: the room taken from the old one goes back.
  useLayoutEffect(() => { setNeed(null); }, [panels, active]);
  useLayoutEffect(() => {
    const left = chosen.current.layerId !== activeLayerId || selectedEffectId === null;
    chosen.current = { layerId: activeLayerId, effectId: selectedEffectId };
    if (left && !useEditorStore.getState().panelDockFocusRequest?.target) settle.current(true);
  }, [activeLayerId, selectedEffectId]);

  useEffect(() => {
    const dock = dockRef.current;
    if (!dock || !active) return;
    let down = false;
    let over: Place = null;
    let overList: HTMLElement | null = null;
    let pending: Element | 'leave' | null = null;
    const bodyOf = () => dock.querySelector<HTMLElement>(ADJUST_BODY);
    const placeOf = (target: EventTarget | null): Place => {
      if (!(target instanceof Element) || !dock.contains(target)) return null;
      const section = target.closest('[data-dock-panel]');
      return section?.contains(bodyOf()) ? 'adjust' : section?.querySelector('[data-layer-list-scroll]') ? 'layers' : 'dock';
    };
    /** Adding an adjustment and leaving one are not yet, or no longer, work in its settings. */
    const isSetting = (target: EventTarget | null): target is Element => target instanceof Element
      && bodyOf()?.contains(target) === true && !target.closest('[data-inspector-effects-header], [data-selected-effect-toolbar]');
    const grow = (target: Element, how: 'focus' | 'press' | 'wheel') => {
      const { need: had, input: size, height: shown, top: shownTop } = now.current;
      const body = bodyOf();
      if (!body || !size) return;
      const editor = body.querySelector('[data-effect-editor]');
      const name = body.querySelector('[data-selected-effect-toolbar]');
      const wanted = Math.ceil(editor && name && (editor.contains(target) || name.contains(target))
        ? editor.getBoundingClientRect().bottom - name.getBoundingClientRect().top
        : body.scrollHeight);
      const next = wanted > (had ?? 0) ? adjustRoom(wanted, size) : null;
      if (!next || next.stack >= shown) return;
      if (how === 'press' && over !== null
        && (over !== 'adjust' || body.scrollTop + body.closest('[data-dock-column]')!.scrollTop < shownTop - adjustTop(size, next))) {
        pending = target;
        return;
      }
      const layers = dock.querySelector('[data-layer-list-scroll]');
      before.current ??= { body: body.scrollTop, list: layers && { top: layers.scrollTop, height: layers.clientHeight }, ...chosen.current };
      grownBy.current = { target, shown: how === 'focus' || (how === 'press' && over === null), scrolled: body.scrollTop };
      setNeed(wanted);
    };
    const run = () => {
      if (down || !pending) return;
      if (pending !== 'leave') {
        const target = pending;
        pending = null;
        if (target.isConnected) grow(target, 'press');
        return;
      }
      const { need: had, input: size, height: shown } = now.current;
      if (had === null) { pending = null; return; }
      if (over !== null) {
        // Under Adjust the whole list would move. Over it the list grows at its foot, so its rows stay put unless it is scrolled near its end.
        if (!overList || !size?.layersAbove || (overList.scrollTop > 0 && overList.scrollTop + overList.clientHeight + size.stack - shown > overList.scrollHeight)) return;
        if (before.current) before.current.list = null;
      }
      pending = null;
      setNeed(null);
    };
    settle.current = (leaving) => {
      if (leaving) pending = now.current.need === null ? null : 'leave';
      // After the press's own click, so what it does lands first.
      setTimeout(run);
    };
    const own = new AbortController();
    const onWindow = { capture: true, passive: true, signal: own.signal };
    const work = (target: EventTarget | null, place: Place) => {
      if (isSetting(target)) pending = target;
      else if (place && place !== 'adjust') pending = now.current.need === null ? null : 'leave';
    };
    window.addEventListener('pointerdown', event => { down = true; work(event.target, placeOf(event.target)); }, onWindow);
    window.addEventListener('dragstart', () => { down = true; }, onWindow);
    for (const end of ['pointerup', 'pointercancel', 'dragend']) window.addEventListener(end, (event) => {
      // A native drag cancels its pointer and goes on.
      if (event.type !== 'pointercancel') down = false;
      settle.current();
    }, onWindow);
    window.addEventListener('pointerover', (event) => {
      if (event.buttons === 0) down = false;
      const place = placeOf(event.target);
      overList = place === 'layers' ? (event.target as Element).closest<HTMLElement>('[data-layer-list-scroll]') : null;
      if (place === over) return;
      over = place;
      settle.current();
    }, onWindow);
    document.documentElement.addEventListener('pointerleave', () => { over = null; settle.current(); }, { signal: own.signal });
    dock.addEventListener('focusin', (event) => {
      if (down) return;
      if (isSetting(event.target)) { pending = null; grow(event.target, 'focus'); } else { work(null, placeOf(event.target)); settle.current(); }
    }, { signal: own.signal });
    dock.addEventListener('wheel', (event) => {
      const body = bodyOf();
      if (down || event.ctrlKey || !body?.contains(event.target as Node) || (event.deltaY <= 0 && body.scrollTop === 0)
        || body.scrollHeight <= body.clientHeight) return;
      pending = null;
      grow(event.target as Element, 'wheel');
    }, { passive: true, signal: own.signal });
    const stop = useEditorStore.subscribe((state, previous) => {
      if (state.activeTool !== previous.activeTool && state.activeTool !== 'hand' && state.activeTool !== 'zoom') settle.current(true);
    });
    return () => { own.abort(); stop(); settle.current = () => undefined; };
  }, [dockRef, active]);

  return { room, leave: () => { setNeed(null); } };
}
