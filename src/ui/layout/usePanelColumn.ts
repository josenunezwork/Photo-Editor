import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';

import { type PanelColumnId } from '@/lib/shell/panelDock';
import { PANEL_GAP_PX, planPanelColumn, type PanelColumnInput, type PanelColumnMeasures, type PanelColumnPlan } from '@/lib/shell/panelColumnPlan';
import { layerFindHiddenHeight, layerToolsHeight } from '@/ui/panels/layerPanelHeights';

import { useAdjustRoom } from './useAdjustRoom';

type Heights = Partial<Record<PanelColumnId, number>>;

const DIVIDER_PX = 12;
/** A History row and its counters line before the first measure. */
const HISTORY_ROW_PX = 40;
const HISTORY_FOOTER_PX = 15;

/** Everything in the Layers panel that is not a layer row, and one row. */
function measureLayers(section: HTMLElement): PanelColumnMeasures['layers'] {
  const list = section.querySelector<HTMLElement>('[role="treegrid"][aria-label="Layers"]');
  const row = list?.querySelector<HTMLElement>('[data-layer-id]');
  const panel = list?.closest<HTMLElement>('[data-layer-search-query]');
  const footer = panel?.querySelector<HTMLElement>('.sticky.bottom-0');
  const viewport = list?.closest<HTMLElement>('[data-pro-dock-scroll]');
  if (!list || !row || !panel || !footer || !viewport) return null;
  const listBox = list.closest('[data-layer-list-scroll]')?.parentElement ?? list.parentElement!;
  const { rowGap: gap, paddingBottom } = getComputedStyle(panel);
  const rowGap = parseFloat(gap) || 0;
  const tools = layerToolsHeight(panel);
  const maskSlot = panel.querySelector<HTMLElement>('[data-layer-mask-slot]')?.getBoundingClientRect().height ?? 0;
  // The header and the controls above the list, the mask controls and Layer tools below it, footer, padding and rules.
  const chrome = listBox.getBoundingClientRect().top + 1 - section.getBoundingClientRect().top
    + viewport.scrollTop + panel.scrollTop + layerFindHiddenHeight(panel) + footer.getBoundingClientRect().height
    + rowGap + 1
    + (tools ? tools + 1 + 2 * rowGap : 0)
    + (maskSlot ? maskSlot + rowGap : 0)
    + (parseFloat(paddingBottom) || 0) + 1;
  return { chrome: Math.round(chrome * 2) / 2, row: row.getBoundingClientRect().height };
}

const bodyOf = (section: Element | null): HTMLElement | null => section?.querySelector<HTMLElement>(':scope > [data-pro-dock-scroll]') ?? null;

function measureColumn(column: HTMLElement, last: PanelColumnMeasures | null): PanelColumnMeasures {
  const section = (id: PanelColumnId) => column.querySelector<HTMLElement>(`:scope > [data-dock-panel="${id}"]`);
  const layers = section('layers');
  const history = bodyOf(section('history'));
  const row = history?.querySelector<HTMLElement>('[data-history-key]')?.getBoundingClientRect().height;
  // The counters line wraps in a narrow dock.
  const footer = history?.querySelector<HTMLElement>('[aria-label="History statistics"]')?.getBoundingClientRect().height;
  const content: Heights = {};
  for (const id of ['automation', 'scopes', 'navigator', 'channels', 'project'] as const) {
    const body = bodyOf(section(id));
    const drawn = body ? Array.from(body.children).reduce((sum, child) => sum + child.getBoundingClientRect().height, 0) : 0;
    // Only content that has drawn says how much the panel needs.
    if (drawn > 0) content[id] = Math.ceil(drawn);
  }
  return {
    height: column.clientHeight,
    divider: column.querySelector<HTMLElement>(':scope > [data-dock-item="divider"]')?.offsetHeight ?? last?.divider ?? DIVIDER_PX,
    layers: layers ? measureLayers(layers) : null,
    historyRow: row ? Math.ceil(row) : last?.historyRow ?? HISTORY_ROW_PX,
    historyFooter: footer ? Math.ceil(footer) : last?.historyFooter ?? HISTORY_FOOTER_PX,
    content,
  };
}

/** Measures the Pro column again whenever something in it that decides a height changes; `layout` names what is open. */
function usePanelMeasures(columnRef: RefObject<HTMLElement | null>, layout: string): PanelColumnMeasures | null {
  const [measures, setMeasures] = useState<PanelColumnMeasures | null>(null);
  useLayoutEffect(() => {
    const column = columnRef.current;
    if (!column) return;
    const measure = () => setMeasures((last) => {
      const next = measureColumn(column, last);
      return last && JSON.stringify(last) === JSON.stringify(next) ? last : next;
    });
    const resized = new ResizeObserver(measure);
    resized.observe(column);
    // A body scrolls and the Layers panel fills its own, so their sizes say nothing about what is in them: watch the
    // parts. Blend guidance, Find and the selection review come and go as children, and a late panel replaces its rows.
    const parents = Array.from(column.querySelectorAll<HTMLElement>(':scope > [data-dock-panel] > [data-pro-dock-scroll], [data-layer-search-query]'));
    const observeParts = () => {
      for (const parent of parents) for (const child of parent.children) resized.observe(child);
      const footer = column.querySelector('[data-dock-panel="history"] [aria-label="History statistics"]');
      if (footer) resized.observe(footer);
    };
    const changed = new MutationObserver(() => { observeParts(); measure(); });
    for (const parent of parents) changed.observe(parent, { childList: true });
    observeParts();
    measure();
    return () => { resized.disconnect(); changed.disconnect(); };
  }, [columnRef, layout]);
  return measures;
}

export interface PanelColumnState extends Pick<PanelColumnInput, 'upper' | 'lower' | 'layerCount' | 'adjustmentSelected' | 'split' | 'focus'> {
  /** Changes when a person folds, opens or moves a panel, or puts the divider back. */
  readonly arrangement: string;
  readonly hasDocument: boolean;
}

/** Heights for every open panel of the Pro column, with the room Adjust takes while a person works in it. */
export function usePanelColumn(columnRef: RefObject<HTMLElement | null>, state: PanelColumnState): {
  plan: PanelColumnPlan | null;
  heights: Heights;
  /** History and Color stand folded for a moment, while Adjust has their room. */
  setAside: boolean;
  bringBack: () => void;
  /** The upper group's share now, in percent. */
  percent: number | null;
  /** Changes with the room Adjust takes. */
  room: string;
} {
  const { upper, lower, layerCount, arrangement, hasDocument, split } = state;
  const [aside, setAside] = useState(false);
  const measures = usePanelMeasures(columnRef, `${arrangement}:${String(hasDocument)}:${String(layerCount > 0)}:${String(aside)}`);
  const plan = measures ? planPanelColumn({ ...state, ...measures }) : null;
  const planned: Heights = plan?.heights ?? {};
  const { layers, properties } = planned;
  const row = measures?.layers?.row;
  const lowerIndex = lower.indexOf('properties');
  const heightOf = (ids: readonly PanelColumnId[]) => ids.reduce((sum, id) => sum + (planned[id] === undefined ? 0 : planned[id] + PANEL_GAP_PX), 0);
  const others = heightOf(['history', 'color']);
  const aboveAdjust = lowerIndex === -1 ? upper.slice(0, upper.indexOf('properties')) : [...upper, ...lower.slice(0, lowerIndex)];
  const tools = heightOf(['automation', 'scopes', 'navigator', 'channels', 'project']);
  const { room, leave } = useAdjustRoom(columnRef, plan?.divided && plan.fits && split === null && layers !== undefined && properties !== undefined && measures?.layers && row ? {
    available: layers + properties + others + tools,
    stack: layers + others,
    open: Math.min(layers, measures.layers.chrome) + others,
    folded: Math.min(layers, measures.layers.chrome),
    row, layerCount, below: tools,
    layersAbove: aboveAdjust.includes('layers'),
    othersAbove: heightOf(aboveAdjust.filter((id) => id === 'history' || id === 'color')),
  } : null, arrangement);
  const isAside = room?.fold === true;
  useEffect(() => { setAside(isAside); }, [isAside]);

  let heights = planned;
  let percent = plan?.divided ? plan.divided.upper / plan.divided.both * 100 : null;
  if (room && layers !== undefined && properties !== undefined) {
    const kept = isAside ? 0 : others;
    heights = { ...planned, layers: room.stack - kept, properties: properties + layers + others - room.stack };
    if (isAside) { delete heights.history; delete heights.color; }
    const above = upper.filter((id) => heights[id] !== undefined);
    if (plan?.divided) percent = above.reduce((sum, id) => sum + heights[id]! + PANEL_GAP_PX, -PANEL_GAP_PX) / plan.divided.both * 100;
  }
  return { plan, heights, setAside: isAside, bringBack: leave, percent, room: room ? String(room.stack) : '' };
}
