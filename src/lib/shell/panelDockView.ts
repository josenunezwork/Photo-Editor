import { countNoun } from '@/lib/shell/copyFormat';
import {
  AUTOMATION_PANEL_COLLAPSED_KEY,
  AUTOMATION_PANEL_VISIBILITY_EVENT,
  type AutomationPanelVisibilityEventDetail,
  INSPECTOR_DISCLOSURE_IDS,
  INSPECTOR_DISCLOSURE_KEY,
  type InspectorDisclosureId,
  type InspectorDisclosurePrefs,
  type PanelDockBadgeInput,
  type PanelDockBadgeMeta,
  type PanelDockPanelId,
  PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT,
  PRO_PANEL_DOCK_MAX_SPLIT_PERCENT,
  PRO_PANEL_DOCK_SPLIT_EVENT,
  PRO_PANEL_DOCK_SPLIT_KEY,
  readDockPref,
  writeDockPref,
} from '@/lib/shell/panelDock';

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
