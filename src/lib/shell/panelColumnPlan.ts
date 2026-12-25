import type { PanelColumnId } from './panelDock';

/** A panel's header with its rule. */
export const PANEL_HEADER_PX = 33;
/** Panels stand this far apart (`.graphite-panel + .graphite-panel`). */
export const PANEL_GAP_PX = 4;
/** An open Layers panel never gets less: its header, its controls and a first row. */
export const LAYERS_LEAST_PX = 212;
/** Layers and an open History each keep this many whole rows. */
export const PANEL_LEAST_ROWS = 3;
/** Layers takes this many rows before Adjust gets its comfortable height, and in a tall column up to the second number. */
const LAYER_ROWS = 5;
const LAYER_ROWS_TALL = 8;
/** 1280 x 720 gives a column of about 580 px and 1440 x 900 one of about 760. */
const TALL_COLUMN_PX = 720;

const ADJUST_LEAST_PX = PANEL_HEADER_PX + 64;
const ADJUST_GOOD_PX = PANEL_HEADER_PX + 160;
/** The main tone controls through the Levels fields; one number for every adjustment keeps the divider still between them. */
const ADJUST_WORKING_PX = PANEL_HEADER_PX + 320;

/** The height at which each other panel shows its first block whole: one scope, the minimap, the composite and three channels, the first recipes or projects. */
const USABLE_PX = { automation: 144, scopes: 168, navigator: 160, channels: 168, project: 144 } as const;
/** What the panel just opened may be cut down to in a short column; its body scrolls. */
const FOCUS_LEAST_PX = PANEL_HEADER_PX + 112;

/** What the dock measured in the page. */
export interface PanelColumnMeasures {
  /** The column's own height, and its divider's. */
  readonly height: number;
  readonly divider: number;
  /** Everything in the Layers panel that is not a layer row, and one row; null without a photo. */
  readonly layers: { readonly chrome: number; readonly row: number } | null;
  readonly historyRow: number;
  readonly historyFooter: number;
  /** Heights of the bodies that have drawn something. A panel never asks for more. */
  readonly content: Partial<Record<PanelColumnId, number>>;
}

export interface PanelColumnInput extends PanelColumnMeasures {
  /** The open panels above and below the divider, top to bottom. */
  readonly upper: readonly PanelColumnId[];
  readonly lower: readonly PanelColumnId[];
  readonly layerCount: number;
  readonly adjustmentSelected: boolean;
  /** The upper group's share in percent, where the person put the divider. */
  readonly split: number | null;
  /** The panel just opened or gone to: it gets its height, and what no longer fits is folded for it. */
  readonly focus: PanelColumnId | null;
}

export interface PanelColumnPlan {
  readonly heights: Partial<Record<PanelColumnId, number>>;
  /** Open panels that make room for the focus, lowest first. */
  readonly fold: readonly PanelColumnId[];
  /** The upper group's height with its gaps, and that of both groups; null while one of them is empty. */
  readonly divided: { readonly upper: number; readonly both: number } | null;
  /** Whether everything fits; if not the column scrolls. */
  readonly fits: boolean;
}

/** Layers and Adjust are what the column is for: they give height, but only a hand folds them. */
const isAnchor = (id: PanelColumnId): boolean => id === 'layers' || id === 'properties';

/** The divider stands above whichever of Layers and Adjust comes second, so a panel dragged past it changes sides. */
export function panelColumnGroups(order: readonly PanelColumnId[]): { upper: readonly PanelColumnId[]; lower: readonly PanelColumnId[] } {
  const second = Math.max(order.indexOf('layers'), order.indexOf('properties'));
  return { upper: order.slice(0, second), lower: order.slice(second) };
}

/** Three rows, the list's 4 px padding, the 8 px gap, the counters line and 8 px below it: the view starts on a row's top edge. */
export function historyPanelHeight(row: number, footer: number): number {
  return PANEL_HEADER_PX + PANEL_LEAST_ROWS * Math.ceil(row) + 4 + 8 + Math.ceil(footer) + 8;
}

function colorPanelHeight(column: number): number {
  return Math.round(Math.min(296, Math.max(232, 232 + (column - 576) * 64 / 180)));
}

interface Room {
  /** Never less while it is open, never less while another panel is the focus, and what it is comfortable with. */
  readonly least: number;
  readonly kept: number;
  readonly good: number;
}

function roomOf(id: PanelColumnId, input: PanelColumnInput): Room {
  if (id === 'layers') {
    const least = layersHeight(input, PANEL_LEAST_ROWS);
    return { least, kept: least, good: layersHeight(input, LAYER_ROWS) };
  }
  if (id === 'properties') return { least: ADJUST_LEAST_PX, kept: ADJUST_LEAST_PX, good: input.adjustmentSelected ? ADJUST_WORKING_PX : ADJUST_GOOD_PX };
  if (id === 'history') {
    const good = historyPanelHeight(input.historyRow, input.historyFooter);
    return { least: good - (PANEL_LEAST_ROWS - 1) * Math.ceil(input.historyRow), kept: good, good };
  }
  if (id === 'color') return { least: FOCUS_LEAST_PX, kept: 193, good: colorPanelHeight(input.height) };
  const content = input.content[id];
  const good = PANEL_HEADER_PX + Math.min(USABLE_PX[id], content ? Math.ceil(content) : Infinity);
  return { least: Math.min(FOCUS_LEAST_PX, good), kept: good, good };
}

function layersHeight({ layers, layerCount }: PanelColumnInput, rows: number): number {
  return layers ? Math.max(LAYERS_LEAST_PX, Math.ceil(layers.chrome + Math.min(rows, layerCount) * layers.row)) : LAYERS_LEAST_PX;
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);
const gapsIn = (ids: readonly PanelColumnId[]): number => Math.max(0, ids.length - 1) * PANEL_GAP_PX;

/** Shares `room` among `ids`: each its floor, then in turn what it is comfortable with, and the rest to Adjust, else Layers. */
function share(ids: readonly PanelColumnId[], room: number, floors: Partial<Record<PanelColumnId, number>>, input: PanelColumnInput): Partial<Record<PanelColumnId, number>> {
  const heights: Partial<Record<PanelColumnId, number>> = {};
  for (const id of ids) heights[id] = floors[id];
  let left = room - sum(ids.map((id) => floors[id]!));
  const raise = (id: PanelColumnId, to: number) => {
    const { layers } = input;
    let next = Math.min(to, heights[id]! + Math.max(0, left));
    // Whole layer rows: a part of one is worth more to Adjust.
    if (id === 'layers' && next < to && layers) next = Math.ceil(layers.chrome + Math.floor((next - layers.chrome + 0.01) / layers.row) * layers.row);
    if (next <= heights[id]!) return;
    left -= next - heights[id]!;
    heights[id] = next;
  };
  const has = (id: PanelColumnId) => ids.includes(id);
  const others = ids.filter((id) => !isAnchor(id));
  if (input.focus && has(input.focus)) raise(input.focus, roomOf(input.focus, input).good);
  for (const id of others) raise(id, roomOf(id, input).good);
  if (has('layers')) raise('layers', roomOf('layers', input).good);
  if (has('properties')) raise('properties', roomOf('properties', input).good);
  if (has('layers')) raise('layers', layersHeight(input, has('properties') && input.height < TALL_COLUMN_PX ? LAYER_ROWS : has('properties') ? LAYER_ROWS_TALL : Infinity));
  const filler = has('properties') ? 'properties' : input.focus && others.includes(input.focus) ? input.focus : others.at(-1) ?? ids[0];
  if (filler && left > 0) heights[filler] = heights[filler]! + left;
  return heights;
}

/**
 * Every open panel's height, so that together they fill the column. Where a panel stands never changes its height, except
 * that a divider the person placed holds each group to its side.
 */
export function planPanelColumn(input: PanelColumnInput): PanelColumnPlan {
  const { focus } = input;
  const fold: PanelColumnId[] = [];
  const floorsOf = (ids: readonly PanelColumnId[]) => Object.fromEntries(ids.map((id) => {
    const room = roomOf(id, input);
    return [id, id === focus ? room.least : room.kept];
  })) as Partial<Record<PanelColumnId, number>>;
  for (;;) {
    const upper = input.upper.filter((id) => !fold.includes(id));
    const lower = input.lower.filter((id) => !fold.includes(id));
    const ids = [...upper, ...lower];
    const isDivided = upper.length > 0 && lower.length > 0;
    const gaps = isDivided ? gapsIn(upper) + gapsIn(lower) : gapsIn(ids);
    const both = input.height - (isDivided ? input.divider : 0);
    const floors = floorsOf(ids);
    const spare = both - gaps - sum(ids.map((id) => floors[id]!));
    if (spare < 0 && focus && ids.includes(focus)) {
      const lowest = [...ids].reverse().find((id) => id !== focus && !isAnchor(id));
      if (lowest) { fold.push(lowest); continue; }
    }
    if (!isDivided || input.split === null || spare < 0) {
      const heights = share(ids, both - gaps, floors, input);
      return { heights, fold, fits: spare >= 0, divided: isDivided ? { upper: sum(upper.map((id) => heights[id]!)) + gapsIn(upper), both } : null };
    }
    const floorOf = (group: readonly PanelColumnId[]) => sum(group.map((id) => floors[id]!)) + gapsIn(group);
    const above = Math.max(floorOf(upper), Math.min(Math.round(both * input.split / 100), both - floorOf(lower)));
    return {
      heights: { ...share(upper, above - gapsIn(upper), floors, input), ...share(lower, both - above - gapsIn(lower), floors, input) },
      fold, fits: true, divided: { upper: above, both },
    };
  }
}
