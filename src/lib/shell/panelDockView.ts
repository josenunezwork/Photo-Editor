import { countNoun } from '@/lib/shell/copyFormat';
import type { ExperienceMode } from '@/lib/shell/experienceMode';
import {
  AUTOMATION_PANEL_COLLAPSED_KEY,
  AUTOMATION_PANEL_VISIBILITY_EVENT,
  type AutomationPanelVisibilityEventDetail,
  defaultProPanelDockStackHeight,
  desktopProPanelDockRows,
  INSPECTOR_DISCLOSURE_IDS,
  INSPECTOR_DISCLOSURE_KEY,
  type InspectorDisclosureId,
  type InspectorDisclosurePrefs,
  PANEL_DOCK_PANEL_IDS,
  type PanelDockBadgeInput,
  type PanelDockBadgeMeta,
  type PanelDockPanelId,
  PRO_PANEL_DOCK_ADJUSTMENT_INSPECTOR_PX,
  PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT,
  PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX,
  PRO_PANEL_DOCK_LAYER_ROWS,
  PRO_PANEL_DOCK_LAYERS_MIN_PX,
  PRO_PANEL_DOCK_LOWER_PANEL_IDS,
  PRO_PANEL_DOCK_MAX_SPLIT_PERCENT,
  PRO_PANEL_DOCK_PANEL_HEADER_PX,
  PRO_PANEL_DOCK_SPLIT_EVENT,
  PRO_PANEL_DOCK_SPLIT_KEY,
  PRO_PANEL_DOCK_STACK_MIN_ROWS,
  type ProPanelDockLowerPanelId,
  type ProPanelDockRoom,
  type ProPanelDockRoomInput,
  type ProPanelDockStackInput,
  readDockPref,
  writeDockPref,
} from '@/lib/shell/panelDock';

/**
 * Room for the panel just opened in the Pro dock's lower group. The opened panel gets its usable
 * height; the room comes from the Inspector (down to its floor) or the Layers stack, whichever
 * holds more, then by collapsing the lowest other open panel to its header. Other open panels are
 * never squeezed below their usable height. The opened panel and the Inspector are never
 * collapsed. History above gives rows only while the opened panel alone is taller than the group; a
 * panel still taller than that takes the group's height and scrolls inside it. Collapsed headers
 * below the last open panel may scroll out of view. Spare height goes to the Inspector, as before.
 * Returns null without a focus, so a dock where nothing was just opened keeps its current layout.
 */
export function proPanelDockRoom(input: ProPanelDockRoomInput): ProPanelDockRoom | null {
  const { focus } = input;
  const ownHeight = Math.max(0, Math.round(input.groupHeight));
  const stackSlack = Math.max(0, Math.round(input.stackSlack));
  if (!focus || !input.panels.some(panel => panel.id === focus && panel.open)) return null;
  const header = PRO_PANEL_DOCK_PANEL_HEADER_PX;
  const order = input.panels.map(panel => panel.id);
  const wants: Partial<Record<ProPanelDockLowerPanelId, number>> = {};
  const floors: Partial<Record<ProPanelDockLowerPanelId, number>> = {};
  for (const panel of input.panels) {
    if (!panel.open) continue;
    const natural = panel.natural !== undefined && Number.isFinite(panel.natural)
      ? Math.max(header, Math.round(panel.natural))
      : Number.POSITIVE_INFINITY;
    const want = Math.min(PRO_PANEL_DOCK_USABLE_PX[panel.id], natural);
    wants[panel.id] = want;
    // Only the Inspector gives height down to a floor; any other open panel keeps its usable
    // height or is collapsed to its header, never left squeezed below what it can show.
    floors[panel.id] = panel.id === 'properties' && panel.id !== focus ? Math.min(want, PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX) : want;
  }
  const historyGive = Math.min(Math.max(0, Math.round(input.historySlack ?? 0)), Math.max(0, wants[focus]! - ownHeight - stackSlack));
  const groupHeight = ownHeight + historyGive;
  const tallest = Math.max(groupHeight + stackSlack, header + 64);
  wants[focus] = Math.min(wants[focus]!, tallest);
  floors[focus] = Math.min(floors[focus]!, tallest);
  const open = new Set(input.panels.filter(panel => panel.open).map(panel => panel.id));
  const collapse: ProPanelDockLowerPanelId[] = [];
  // Squeeze the current open set; when even that leaves a deficit, collapse the lowest other
  // panel and start over, so a panel squeezed for a neighbour that then closed gets its room back.
  for (; ;) {
    const heights: Partial<Record<ProPanelDockLowerPanelId, number>> = {};
    for (const id of open) heights[id] = wants[id];
    let last = -1;
    order.forEach((id, index) => { if (open.has(id)) last = index });
    const used = order.slice(0, last + 1).reduce((sum, id) => sum + (open.has(id) ? heights[id] ?? 0 : header), 0);
    let stackGive = 0;
    let deficit = used - groupHeight;
    while (deficit > 0) {
      let best = null as ProPanelDockLowerPanelId | null;
      let bestSlack = 0;
      for (const id of order) {
        if (!open.has(id) || id === focus) continue;
        const slack = (heights[id] ?? 0) - (floors[id] ?? 0);
        if (slack > bestSlack) { best = id; bestSlack = slack }
      }
      const stackLeft = stackSlack - stackGive;
      if (stackLeft <= 0 && !best) break;
      const take = Math.min(deficit, Math.max(stackLeft, bestSlack));
      if (stackLeft > bestSlack) stackGive += take;
      else if (best) heights[best] = (heights[best] ?? 0) - take;
      deficit -= take;
    }
    if (deficit > 0) {
      const lowest = [...order].reverse().find(id => open.has(id) && id !== focus && id !== 'properties');
      if (lowest) {
        open.delete(lowest);
        collapse.push(lowest);
        continue;
      }
    }
    if (deficit < 0) {
      // Spare height: the Inspector fills it, else the opened panel does.
      const filler = open.has('properties') ? 'properties' : focus;
      heights[filler] = (heights[filler] ?? 0) - deficit;
    }
    return { heights, stackGive: stackGive + historyGive, historyGive, collapse, fits: deficit <= 0 };
  }
}

export function isProPanelDockLowerPanelId(value: unknown): value is ProPanelDockLowerPanelId {
  return typeof value === 'string' && (PRO_PANEL_DOCK_LOWER_PANEL_IDS as readonly string[]).includes(value);
}

/**
 * The height, header included, at which each lower panel shows its first content block: the
 * Inspector's first section, one scope, the minimap, the composite and three channel rows, the
 * first recipes or projects. A panel just opened is never given less.
 */
export const PRO_PANEL_DOCK_USABLE_PX: Record<ProPanelDockLowerPanelId, number> = {
  properties: PRO_PANEL_DOCK_PANEL_HEADER_PX + 160,
  automation: PRO_PANEL_DOCK_PANEL_HEADER_PX + 144,
  scopes: PRO_PANEL_DOCK_PANEL_HEADER_PX + 168,
  navigator: PRO_PANEL_DOCK_PANEL_HEADER_PX + 160,
  channels: PRO_PANEL_DOCK_PANEL_HEADER_PX + 168,
  project: PRO_PANEL_DOCK_PANEL_HEADER_PX + 144,
};

/**
 * Whether a badge's visible label carries information: a count above zero or a
 * kind, so a tab never repeats a fact that says nothing. The Essentials dock
 * tabs and the Pro panel headers (`Panel`) both read it. Every badge that has
 * nothing to say -- no document, no active layer, a "0/0" history or colour
 * count -- is the `muted` tone, so the tone is the rule. A hidden label leaves
 * the accessible name and tooltip whole.
 */
export function panelDockBadgeShowsLabel(badge: { tone?: PanelDockBadgeMeta['tone'] }): boolean {
  return badge.tone !== 'muted';
}

/** What a panel's header and tab say about it. Project words its own badge where it is mounted. */
export function panelDockBadgeMeta(panel: Exclude<PanelDockPanelId, 'project'>, input: PanelDockBadgeInput): PanelDockBadgeMeta {
  if (panel === 'channels') {
    const label = input.channelSummaryLabel ?? 'RGB';
    const detail = input.channelDetailLabel ?? 'Showing every channel';

    return {
      ariaLabel: detail,
      label,
      tone: label === 'RGB' ? 'muted' : 'notice',
      tooltip: detail,
    };
  }

  if (panel === 'layers') {
    if (!input.hasDocument) {
      return {
        ariaLabel: 'No document open',
        label: '0',
        tone: 'muted',
        tooltip: 'No document open',
      };
    }

    const label = countNoun(input.layerCount, 'layer');
    const visibleLabel = countNoun(input.visibleLayerCount, 'visible layer');
    const hiddenLabel = countNoun(input.hiddenLayerCount, 'hidden layer');
    const detail = label + ' in the document; ' + visibleLabel + ', ' + hiddenLabel;

    return {
      ariaLabel: detail,
      label: input.layerCount.toString(),
      tone: input.layerCount > 0 ? 'active' : 'muted',
      tooltip: detail,
    };
  }

  if (panel === 'properties') {
    if (!input.activeLayerName || !input.activeLayerKind) {
      return {
        ariaLabel: 'No active layer',
        label: '—',
        tone: 'muted',
        tooltip: 'No active layer selected',
      };
    }

    const targetLabel = input.activeLayerKind === 'text'
      ? 'Text'
      : input.activeLayerKind === 'adjustment'
        ? 'Adjustment'
        : input.activeLayerKind === 'group'
          ? 'Group'
          : 'Raster';
    const targetDescription = targetLabel + ' layer ' + input.activeLayerName;
    const label = countNoun(input.effectCount, 'adjustment');
    const styleLabel = countNoun(input.styleCount, 'layer style');
    const detail = input.styleCount > 0 ? label + ' and ' + styleLabel : label;

    return {
      ariaLabel: targetDescription + ', ' + detail,
      // The count, not the layer kind: the panel body says "Adjustments", and a kind never changes as the person works.
      label: input.effectCount.toString(),
      tone: input.effectCount > 0 ? 'active' : 'muted',
      tooltip: input.activeLayerName + ' · ' + detail,
    };
  }

  if (panel === 'history') {
    const undoLabel = countNoun(input.historyUndoCount, 'undo step');
    const redoLabel = countNoun(input.historyRedoCount, 'redo step');
    const memoryPercentLabel = input.historyMemoryPercentLabel?.trim();

    return {
      ariaLabel: undoLabel + ' and ' + redoLabel + (memoryPercentLabel ? ', history memory ' + memoryPercentLabel : ''),
      // "12 steps", not "12/3": a slash reads as a fraction above a footer that says "12 undo · 3 redo".
      label: countNoun(input.historyUndoCount, 'step'),
      tone: input.historyUndoCount + input.historyRedoCount > 0 ? 'active' : 'muted',
      // The tab tooltip opens beside the dock tabs, so it stays one short line; the memory share is
      // in the History footer and the accessible name.
      tooltip: input.historyUndoCount.toString() + ' undo · ' + input.historyRedoCount.toString() + ' redo',
    };
  }

  if (panel === 'scopes') {
    if (!input.hasDocument) {
      return {
        ariaLabel: 'No document open',
        label: '—',
        tone: 'muted',
        tooltip: 'Open or create a document to read waveform, RGB parade, and vectorscope',
      };
    }

    return {
      // Always the same three, so there is nothing to print in the header.
      ariaLabel: 'Waveform, parade and vectorscope',
      label: '—',
      tone: 'muted',
      tooltip: 'Waveform, parade and vectorscope',
    };
  }

  if (panel === 'navigator') {
    if (!input.hasDocument) {
      return {
        ariaLabel: 'No document open',
        label: '—',
        tone: 'muted',
        tooltip: 'Minimap of the composite; click or drag to recenter the view',
      };
    }

    const coverageLabel = input.navigatorCoverageLabel?.trim();
    const hasCoverage = Boolean(coverageLabel && coverageLabel !== 'No coverage');

    return {
      ariaLabel: hasCoverage
        ? 'Navigate the document from a minimap, visible coverage ' + coverageLabel
        : 'Navigate the document from a minimap',
      label: hasCoverage ? coverageLabel as string : '—',
      tone: hasCoverage ? 'neutral' : 'muted',
      tooltip: hasCoverage
        ? 'Minimap of the composite; visible coverage ' + coverageLabel + '; click or drag to recenter the view'
        : 'Minimap of the composite; click or drag to recenter the view',
    };
  }

  // A new panel stops the type check here until it has a badge of its own above.
  panel satisfies 'color';
  const savedLabel = countNoun(input.savedColorCount, 'palette color');
  const recentLabel = countNoun(input.recentColorCount, 'recent color');

  return {
    ariaLabel: savedLabel + ' and ' + recentLabel,
    // The header badge counts saved colors only; recent colors stay in the tooltip and aria label.
    // A bare "8/0" read as a fraction. An empty palette says nothing, whatever was picked lately.
    label: input.savedColorCount.toString() + ' in palette',
    tone: input.savedColorCount > 0 ? 'active' : 'muted',
    tooltip: savedLabel + ' and ' + recentLabel,
  };
}

export function loadProPanelDockSplitPercent(): number {
  const raw = readDockPref(PRO_PANEL_DOCK_SPLIT_KEY);
  return raw ? clampProPanelDockSplitPercent(Number(raw)) : PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT;
}

export function persistProPanelDockSplitPercent(percent: number): void {
  writeDockPref(PRO_PANEL_DOCK_SPLIT_KEY, clampProPanelDockSplitPercent(percent).toString());
  announceProPanelDockSplit();
}

/** Forget the person's divider so the dock goes back to sizing its groups by need. */
export function clearProPanelDockSplitPercent(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(PRO_PANEL_DOCK_SPLIT_KEY);
  } catch {
    // ignore storage availability errors
  }
  announceProPanelDockSplit();
}

function parseInspectorDisclosurePrefs(value: unknown): InspectorDisclosurePrefs {
  if (!value || typeof value !== 'object') {
    return { ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS };
  }

  const candidate = value as Partial<Record<InspectorDisclosureId, unknown>>;

  return INSPECTOR_DISCLOSURE_IDS.reduce<InspectorDisclosurePrefs>(
    (prefs, section) => ({
      ...prefs,
      [section]: typeof candidate[section] === 'boolean'
        ? candidate[section]
        : DEFAULT_INSPECTOR_DISCLOSURE_PREFS[section],
    }),
    { ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS }
  );
}

export function loadInspectorDisclosurePrefs(): InspectorDisclosurePrefs {
  try {
    const raw = readDockPref(INSPECTOR_DISCLOSURE_KEY);
    return raw ? parseInspectorDisclosurePrefs(JSON.parse(raw)) : { ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS };
  } catch {
    return { ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS };
  }
}

export function persistInspectorDisclosurePrefs(prefs: InspectorDisclosurePrefs): void {
  writeDockPref(INSPECTOR_DISCLOSURE_KEY, JSON.stringify(parseInspectorDisclosurePrefs(prefs)));
}

export function inspectorDisclosurePrefsWith(
  prefs: InspectorDisclosurePrefs,
  section: InspectorDisclosureId,
  open: boolean
): InspectorDisclosurePrefs {
  return prefs[section] === open ? prefs : { ...prefs, [section]: open };
}

/**
 * Default rows share the dock with the primary adjustment editor. The same offer for every
 * adjustment keeps its divider steady; a saved divider always takes precedence.
 */
export function proPanelDockStackHeight(input: ProPanelDockStackInput): number | null {
  if (input.userSplit) return null;
  const { height, handle, row, layerCount, floor } = input;
  const chrome = input.chrome + proPanelDockBelowHeight(input) - PRO_PANEL_DOCK_PANEL_HEADER_PX;
  // Whole pixels, rounded up: the Layers viewport reports an integer height, so a fractional
  // stack under fractional chrome would come up a hair short of its last row.
  const rowsFirst = Math.ceil(defaultProPanelDockStackHeight(height, handle, chrome, row, layerCount));
  // On a desktop dock Layers keeps its minimum rows whatever else is open, even where that leaves the
  // Inspector only its header: the Inspector scrolls, and the divider gives it more.
  const minimum = height < 600 ? 0 : Math.min(
    Math.max(0, height - handle - PRO_PANEL_DOCK_PANEL_HEADER_PX),
    Math.ceil(chrome + Math.min(PRO_PANEL_DOCK_STACK_MIN_ROWS, layerCount) * row)
  );
  if (!input.adjustmentSelected || height < 600) {
    return Math.max(floor, rowsFirst, minimum);
  }
  const available = Math.max(0, height - handle);
  const { ceiling, rows, rowsWithin } = desktopProPanelDockRows(available, chrome, row, layerCount);
  const kept = Math.max(
    PRO_PANEL_DOCK_LAYER_ROWS,
    rowsWithin(available - PRO_PANEL_DOCK_ADJUSTMENT_INSPECTOR_PX)
  );
  return Math.max(floor, minimum, Math.ceil(Math.min(ceiling, chrome + Math.min(rows, kept) * row)));
}

// The spectrum gains 56 px across desktop heights while HEX and RGB keep their working space.

/**
 * The height, header included, of the one panel that can be open below Layers: Color or History. Layers' minimum rows
 * come first. In a dock too short for everything Color scrolls down to a working height while the Inspector keeps its
 * first controls; then the Inspector is left its header; then this panel goes on down. History's rows are its working height.
 */
export function proPanelDockBelowHeight(input: ProPanelDockStackInput): number {
  const header = PRO_PANEL_DOCK_PANEL_HEADER_PX;
  const { height, handle, historyRow } = input;
  if (!input.colorOpen && !historyRow) return header;
  const full = historyRow ? proPanelDockHistoryHeight(historyRow, input.historyFooter) : proPanelDockColorHeight(height);
  if (height < 600) return full;
  const least = historyRow ? full - proPanelDockHistorySlack(historyRow) : COLOR_LEAST_PX;
  const working = historyRow ? full : COLOR_WORKING_PX;
  const others = input.chrome - header + Math.min(PRO_PANEL_DOCK_STACK_MIN_ROWS, input.layerCount) * input.row;
  const left = height - handle - Math.ceil(others);
  return Math.max(least, Math.min(full, left - header, Math.max(working, left - PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX)));
}
/** Color's field and the two colors in use; below that, the field alone. */
const COLOR_WORKING_PX = 160;
const COLOR_LEAST_PX = 84;

export function proPanelDockColorHeight(height: number): number {
  return Math.round(Math.min(296, Math.max(232, 232 + (height - 612) * 64 / 180)));
}

// The History counters line ("2 undo · 1 redo", Memory) on one line at the dock's width.

export const PRO_PANEL_DOCK_HISTORY_FOOTER_PX = 15;
// History follows its newest step down to its counters line, so its body is the rows, the list's
// 4 px padding, the 8 px gap, the counters line and 8 px below it: the view starts on a row's top
// edge. Rows and the line round up to whole pixels so the top row is never a hair short.

export function proPanelDockHistoryHeight(row: number, footer = PRO_PANEL_DOCK_HISTORY_FOOTER_PX): number {
  return PRO_PANEL_DOCK_PANEL_HEADER_PX + PRO_PANEL_DOCK_STACK_MIN_ROWS * Math.ceil(row) + 4 + 8 + Math.ceil(footer) + 8;
}

/** What History can give a panel just opened below it: every row but the newest. */
export function proPanelDockHistorySlack(row: number): number {
  return (PRO_PANEL_DOCK_STACK_MIN_ROWS - 1) * Math.ceil(row);
}

/**
 * The stack's floor under a placed divider: Layers keeps its own minimum, an open Color 84 px, a closed panel
 * its header, and an open History its reserve beside an open Layers (`historyReserve`), else 84 px.
 */
export function proPanelDockUserStackMinimum(open: { layers: boolean; history: boolean; color: boolean; historyReserve: number | null }): number {
  const header = PRO_PANEL_DOCK_PANEL_HEADER_PX;
  return (open.layers ? PRO_PANEL_DOCK_LAYERS_MIN_PX : header)
    + (open.history ? open.historyReserve ?? 84 : header)
    + (open.color ? 84 : header)
    + PRO_PANEL_DOCK_STACK_GAPS_PX;
}

export function clampProPanelDockSplitPercent(percent: number): number {
  if (!Number.isFinite(percent)) {
    return PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT;
  }

  return Math.min(
    PRO_PANEL_DOCK_MAX_SPLIT_PERCENT,
    Math.max(PRO_PANEL_DOCK_MIN_SPLIT_PERCENT, Math.round(percent))
  );
}

export function persistAutomationPanelCollapsed(collapsed: boolean): void {
  writeDockPref(AUTOMATION_PANEL_COLLAPSED_KEY, collapsed.toString());

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<AutomationPanelVisibilityEventDetail>(
      AUTOMATION_PANEL_VISIBILITY_EVENT,
      { detail: { collapsed } }
    ));
  }
}

/**
 * The one Pro panel that just went from collapsed to open, so the dock can scroll it into view
 * (Window ▸ Panels can open a panel below the visible bottom of the dock). Null when nothing or
 * several panels opened at once (Show all panels, a reset), and always in Essentials.
 */
export function panelDockPanelToReveal(
  previous: Readonly<Record<PanelDockPanelId, boolean>>,
  next: Readonly<Record<PanelDockPanelId, boolean>>,
  mode: ExperienceMode
): PanelDockPanelId | null {
  if (mode === 'essentials') return null;
  let opened = null as PanelDockPanelId | null;
  for (const panel of PANEL_DOCK_PANEL_IDS) {
    if (!previous[panel] || next[panel]) continue;
    if (opened) return null;
    opened = panel;
  }
  return opened;
}

export const DEFAULT_INSPECTOR_DISCLOSURE_PREFS: InspectorDisclosurePrefs = {
  looks: true,
  'source-provenance': false,
  position: false,
  'text-styles': false,
  'text-handoff': false,
  'layer-handoff': false,
  histogram: false,
  'layer-effects': false,
  'blend-if': false,
};

export function announceProPanelDockSplit(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(PRO_PANEL_DOCK_SPLIT_EVENT));
}

export const PRO_PANEL_DOCK_KEYBOARD_STEP = 4;
export const PRO_PANEL_DOCK_KEYBOARD_LARGE_STEP = 12;
export const PRO_PANEL_DOCK_MIN_SPLIT_PERCENT = 28;
// Layers, History and Color stand 4 px apart (`.graphite-panel + .graphite-panel`): two gaps in the stack.
export const PRO_PANEL_DOCK_STACK_GAPS_PX = 8;
