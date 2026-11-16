import { openAgentWorkspace } from '@/lib/shell/agentWorkspaceLayout';
import type { ExperienceMode } from './experienceMode';

export function panelDockRestoreLabel(): string {
  return 'Show panels';
}

export const PANEL_DOCK_DEFAULT_WIDTH = 288;
export const PANEL_DOCK_MIN_WIDTH = 240;
export const PANEL_DOCK_MAX_WIDTH = 420;
export const PANEL_DOCK_KEYBOARD_STEP = 16;
export const PANEL_DOCK_KEYBOARD_LARGE_STEP = 48;
export const PANEL_DOCK_NARROW_MAX_WIDTH = 699;

// Whole-row rounding returns unused default stack space to the Inspector.
export const PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT = 45;
export const PRO_PANEL_DOCK_MIN_SPLIT_PERCENT = 28;
// 83, not 80: History and Color keep their headers in the stack group, so the share that shows
// three whole layer rows beside blend guidance in a 612 px dock (1280 × 720) is 81%, and six in a
// 792 px dock (1440 × 900) is 82%. The Inspector group still keeps its header and a control row.
export const PRO_PANEL_DOCK_MAX_SPLIT_PERCENT = 83;
// A Pro panel header is 37 px with its rule; 64 px below one is a usable control row.
export const PRO_PANEL_DOCK_PANEL_HEADER_PX = 37;
export const PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX = PRO_PANEL_DOCK_PANEL_HEADER_PX + 64;
export const PRO_PANEL_DOCK_INSPECTOR_HEADERS_PX = 6 * PRO_PANEL_DOCK_PANEL_HEADER_PX + 64;
// What the Inspector group is offered while an adjustment is selected: its header and the
// tallest primary control, the 486 px Curves graph with its point fields (Levels takes 320 px,
// Color Balance 266 px). One number for every adjustment keeps the divider still between them.
export const PRO_PANEL_DOCK_ADJUSTMENT_INSPECTOR_PX = PRO_PANEL_DOCK_PANEL_HEADER_PX + 486;
// From this dock height a selected adjustment leaves Layers three whole rows instead of two.
// 1280 × 720 gives a 612 px dock and 1440 × 900 a 792 px one.
export const PRO_PANEL_DOCK_TALL_HEIGHT_PX = 760;
export const PRO_PANEL_DOCK_KEYBOARD_STEP = 4;
export const PRO_PANEL_DOCK_KEYBOARD_LARGE_STEP = 12;

const PANEL_DOCK_WIDTH_KEY = 'gimpshop:panelDockWidth';
const PANEL_DOCK_LAYOUT_KEY = 'gimpshop:panelDockLayout';
const PRO_PANEL_DOCK_SPLIT_KEY = 'gimpshop:proPanelDockSplit';
const INSPECTOR_DISCLOSURE_KEY = 'gimpshop:inspectorDisclosure';
const AUTOMATION_PANEL_COLLAPSED_KEY = 'gimpshop:automationPanelCollapsed';

export const PANEL_DOCK_AUXILIARY_RESET_EVENT = 'gimpshop:panel-dock-auxiliary-reset';
export const AUTOMATION_PANEL_COMMAND_EVENT = 'gimpshop:automation-panel-command';
export const AUTOMATION_PANEL_VISIBILITY_EVENT = 'gimpshop:automation-panel-visibility';

export type AutomationPanelCommand = 'focus' | 'hide' | 'show' | 'toggle';

export interface AutomationPanelCommandEventDetail {
  command: AutomationPanelCommand;
}

export interface AutomationPanelVisibilityEventDetail {
  collapsed: boolean;
}

export const INSPECTOR_DISCLOSURE_IDS = [
  'looks',
  'source-provenance',
  'position',
  'text-styles',
  'text-handoff',
  'layer-handoff',
  'histogram',
  'layer-effects',
  'blend-if',
] as const;
export type InspectorDisclosureId = (typeof INSPECTOR_DISCLOSURE_IDS)[number];
export type InspectorDisclosurePrefs = Record<InspectorDisclosureId, boolean>;

export const DEFAULT_INSPECTOR_DISCLOSURE_PREFS: InspectorDisclosurePrefs = {
  looks: false,
  'source-provenance': false,
  position: false,
  'text-styles': false,
  'text-handoff': false,
  'layer-handoff': false,
  histogram: false,
  'layer-effects': false,
  'blend-if': false,
};

export type PanelDockPanelId = 'layers' | 'properties' | 'history' | 'color' | 'scopes' | 'navigator' | 'project' | 'channels';

export const ESSENTIAL_PANEL_DOCK_PANEL_IDS = [
  'layers',
  'properties',
  'history',
  'color',
] as const satisfies readonly PanelDockPanelId[];
export type EssentialPanelDockPanelId = (typeof ESSENTIAL_PANEL_DOCK_PANEL_IDS)[number];
// Channels is a Pro surface: Photoshop treats it as advanced, and the Essentials focus dock is a
// deliberate four-tab set that a fifth entry would crowd.
export const PRO_ONLY_PANEL_DOCK_PANEL_IDS: readonly PanelDockPanelId[] = ['scopes', 'navigator', 'channels', 'project'];
export const PANEL_DOCK_PANEL_IDS: readonly PanelDockPanelId[] = [
  ...ESSENTIAL_PANEL_DOCK_PANEL_IDS,
  ...PRO_ONLY_PANEL_DOCK_PANEL_IDS,
];

export function visiblePanelDockPanelIds(mode: ExperienceMode): readonly PanelDockPanelId[] {
  return mode === 'essentials' ? ESSENTIAL_PANEL_DOCK_PANEL_IDS : PANEL_DOCK_PANEL_IDS;
}

export const DEFAULT_ACTIVE_ESSENTIAL_PANEL: EssentialPanelDockPanelId = 'layers';

// The label an operator reads for each dock panel, in dock order. Shared by
// workspaceReset.ts and workspaceSummary.ts, which both derive their panel order
// from Object.keys of this map — so key insertion order is load-bearing.
export const PANEL_DOCK_PANEL_LABELS: Record<PanelDockPanelId, string> = {
  layers: 'Layers',
  properties: 'Inspector',
  history: 'History',
  color: 'Color',
  scopes: 'Scopes',
  navigator: 'Navigator',
  channels: 'Channels',
  project: 'Project',
};

const ESSENTIAL_PANEL_DOCK_PANEL_LABELS: Record<EssentialPanelDockPanelId, string> = {
  color: 'Color',
  history: 'History',
  layers: 'Layers',
  properties: 'Inspector',
};

export function essentialPanelDockPanelLabel(panel: EssentialPanelDockPanelId): string {
  return ESSENTIAL_PANEL_DOCK_PANEL_LABELS[panel];
}

export function isEssentialPanelDockPanelId(value: unknown): value is EssentialPanelDockPanelId {
  return typeof value === 'string'
    && (ESSENTIAL_PANEL_DOCK_PANEL_IDS as readonly string[]).includes(value);
}

export interface PanelDockLayoutPrefs {
  activeEssentialPanel: EssentialPanelDockPanelId;
  collapsedPanels: Record<PanelDockPanelId, boolean>;
  showPanels: boolean;
}

export const DEFAULT_PANEL_DOCK_LAYOUT: PanelDockLayoutPrefs = {
  activeEssentialPanel: DEFAULT_ACTIVE_ESSENTIAL_PANEL,
  collapsedPanels: {
    layers: false,
    properties: false,
    // The first Pro view reserves the two scroll groups for the work that is
    // continuously in use. History and Color stay as adjacent headers, so the
    // user can reach either without making the Layers list compete for rows.
    history: true,
    color: true,
    scopes: true,
    navigator: true,
    channels: true,
    project: true,
  },
  showPanels: true,
};

export function loadAutomationPanelCollapsed(): boolean {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(AUTOMATION_PANEL_COLLAPSED_KEY) : null;
    return raw === null ? true : raw !== 'false';
  } catch {
    return true;
  }
}

export function persistAutomationPanelCollapsed(collapsed: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUTOMATION_PANEL_COLLAPSED_KEY, collapsed.toString());
    }
  } catch {
    // ignore storage quota / availability errors
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<AutomationPanelVisibilityEventDetail>(
      AUTOMATION_PANEL_VISIBILITY_EVENT,
      { detail: { collapsed } },
    ));
  }
}

export function dispatchAutomationPanelCommand(command: AutomationPanelCommand): void {
  // Since IMP30 the Agent Run goal mounts only inside the dedicated Agent
  // workspace (`AgentWorkspaceShell`), not the dock's Automation panel, so
  // "focus" — the command that promises the goal field — opens the workspace.
  // `openWorkspace` bumps the layout store's `focusRequest`, and the shell's
  // own opening-focus handoff claims the goal (or the mid-run primary
  // action); the dock listeners no longer hunt a field they do not host.
  // This also gives the Jobs recovery handoff (`openInteractiveAgentRunRecovery`)
  // a mounted Agent Run host to drain its queued locator into.
  if (command === 'focus' && __AGENT_RUNS__) {
    openAgentWorkspace();
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<AutomationPanelCommandEventDetail>(
      AUTOMATION_PANEL_COMMAND_EVENT,
      { detail: { command } },
    ));
  }
}

export function isAutomationPanelCommandEventDetail(value: unknown): value is AutomationPanelCommandEventDetail {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const command = (value as { command?: unknown }).command;
  return command === 'focus' || command === 'hide' || command === 'show' || command === 'toggle';
}

export function isAutomationPanelVisibilityEventDetail(value: unknown): value is AutomationPanelVisibilityEventDetail {
  return Boolean(value)
    && typeof value === 'object'
    && typeof (value as { collapsed?: unknown }).collapsed === 'boolean';
}

export function clampPanelDockWidth(width: number): number {
  if (!Number.isFinite(width)) {
    return PANEL_DOCK_DEFAULT_WIDTH;
  }

  return Math.min(PANEL_DOCK_MAX_WIDTH, Math.max(PANEL_DOCK_MIN_WIDTH, Math.round(width)));
}

export function isNarrowPanelDockWorkspace(width: number): boolean {
  return Number.isFinite(width) && width <= PANEL_DOCK_NARROW_MAX_WIDTH;
}

export function clampProPanelDockSplitPercent(percent: number): number {
  if (!Number.isFinite(percent)) {
    return PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT;
  }

  return Math.min(
    PRO_PANEL_DOCK_MAX_SPLIT_PERCENT,
    Math.max(PRO_PANEL_DOCK_MIN_SPLIT_PERCENT, Math.round(percent)),
  );
}

export function wholeLayerListHeight(available: number, rowHeight: number): number {
  if (!Number.isFinite(available) || !Number.isFinite(rowHeight) || rowHeight <= 0) return 0;
  return Math.max(0, Math.floor((available + 0.01) / rowHeight)) * rowHeight;
}

function desktopProPanelDockRows(available: number, chrome: number, row: number, layerCount: number): { ceiling: number; rows: number; rowsWithin: (limit: number) => number } {
  // Layer rows come first on a desktop-height dock, to six. `chrome` is everything in the stack
  // group that is not a layer row, including the History and Color panels that keep their own
  // headers in view. The Inspector group keeps all six of its headers and a control row when the
  // rows leave that much; otherwise it keeps its own header and control row and scrolls to the
  // rest. The divider never reports more than its stated maximum.
  const ceiling = Math.max(0, Math.min(
    available - PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX,
    available * (PRO_PANEL_DOCK_MAX_SPLIT_PERCENT + 0.49) / 100,
  ));
  const wanted = Math.min(6, layerCount);
  const rowsWithin = (limit: number) => Math.min(wanted, row > 0 ? wholeLayerListHeight(limit - chrome, row) / row : 0);
  const rows = rowsWithin(available - PRO_PANEL_DOCK_INSPECTOR_HEADERS_PX) >= wanted ? wanted : rowsWithin(ceiling);
  return { ceiling, rows, rowsWithin };
}

export function defaultProPanelDockStackHeight(height: number, handle: number, chrome: number, row: number, layerCount = 7): number {
  const available = Math.max(0, height - handle);
  // Short windows retain the Inspector-first split; four rows need a desktop-height dock.
  if (height < 600) {
    const floor = Math.max(0, Math.min(chrome + row, height * 0.45 - handle));
    const target = Math.max(floor, Math.min(
      available * PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT / 100,
      chrome + Math.min(3, layerCount) * row,
    ));
    return Math.max(floor, Math.min(target, chrome + wholeLayerListHeight(target - chrome, row)));
  }
  const { ceiling, rows } = desktopProPanelDockRows(available, chrome, row, layerCount);
  return Math.min(ceiling, chrome + rows * row);
}

export interface ProPanelDockStackInput {
  /** The dock's own height and its divider's. */
  height: number;
  handle: number;
  /** Everything in the stack group that is not a layer row, and one row's height. */
  chrome: number;
  row: number;
  layerCount: number;
  /** The stack group's CSS minimum for its open panels. */
  floor: number;
  /** A layer with an adjustment or effect is selected and the Inspector is open. */
  adjustmentSelected: boolean;
  /** The person has placed the divider. */
  userSplit: boolean;
}

/**
 * The one owner of the Pro dock's default stack height. `null` means the person's divider
 * decides and nothing here may move it.
 *
 * Without an adjustment the layer rows come first (`defaultProPanelDockStackHeight`). With one,
 * the Inspector group is offered `PRO_PANEL_DOCK_ADJUSTMENT_INSPECTOR_PX` and Layers gives up
 * rows for it, down to two whole rows, or three in a dock of `PRO_PANEL_DOCK_TALL_HEIGHT_PX`
 * or more: two of three in a 612 px dock, three of six in a 792 px one. It never gains a row
 * over rows-first, so chrome that leaves rows-first one row leaves one here too. When both
 * cannot fit, those rows hold, the primary control takes what is left and the rest of the
 * Inspector scrolls. The offer is a constant, not the selected adjustment's own height, so
 * moving between two adjustment layers leaves the divider where it is.
 */
export function proPanelDockStackHeight(input: ProPanelDockStackInput): number | null {
  if (input.userSplit) return null;
  const { height, handle, chrome, row, layerCount, floor } = input;
  // Whole pixels, rounded up: the Layers viewport reports an integer height, so a fractional
  // stack under fractional chrome would come up a hair short of its last row.
  const rowsFirst = Math.ceil(defaultProPanelDockStackHeight(height, handle, chrome, row, layerCount));
  if (!input.adjustmentSelected || height < 600) return Math.max(floor, rowsFirst);
  const available = Math.max(0, height - handle);
  const { ceiling, rows, rowsWithin } = desktopProPanelDockRows(available, chrome, row, layerCount);
  const kept = Math.max(
    height >= PRO_PANEL_DOCK_TALL_HEIGHT_PX ? 3 : 2,
    rowsWithin(available - PRO_PANEL_DOCK_ADJUSTMENT_INSPECTOR_PX),
  );
  return Math.max(floor, Math.ceil(Math.min(ceiling, chrome + Math.min(rows, kept) * row)));
}

export function hasSavedProPanelDockSplit(): boolean {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(PRO_PANEL_DOCK_SPLIT_KEY) : null;
    return raw !== null && raw !== '' && Number.isFinite(Number(raw));
  } catch {
    return false;
  }
}

export function loadProPanelDockSplitPercent(): number {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(PRO_PANEL_DOCK_SPLIT_KEY) : null;
    return raw ? clampProPanelDockSplitPercent(Number(raw)) : PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT;
  } catch {
    return PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT;
  }
}

export function persistProPanelDockSplitPercent(percent: number): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PRO_PANEL_DOCK_SPLIT_KEY, clampProPanelDockSplitPercent(percent).toString());
    }
  } catch {
    // ignore storage quota / availability errors
  }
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
    { ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS },
  );
}

export function loadInspectorDisclosurePrefs(): InspectorDisclosurePrefs {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(INSPECTOR_DISCLOSURE_KEY) : null;
    return raw ? parseInspectorDisclosurePrefs(JSON.parse(raw)) : { ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS };
  } catch {
    return { ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS };
  }
}

export function persistInspectorDisclosurePrefs(prefs: InspectorDisclosurePrefs): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(INSPECTOR_DISCLOSURE_KEY, JSON.stringify(parseInspectorDisclosurePrefs(prefs)));
    }
  } catch {
    // ignore storage quota / availability errors
  }
}

export function inspectorDisclosurePrefsWith(
  prefs: InspectorDisclosurePrefs,
  section: InspectorDisclosureId,
  open: boolean,
): InspectorDisclosurePrefs {
  return prefs[section] === open ? prefs : { ...prefs, [section]: open };
}

/**
 * Reset the adaptive Inspector and Pro split preferences alongside Reset Workspace.
 * The editor-store reset path should call this helper after resetting the primary
 * panel width/layout preferences so mounted dock surfaces update immediately.
 */
export function resetPanelDockAuxiliaryPrefs(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(PRO_PANEL_DOCK_SPLIT_KEY);
      localStorage.removeItem(INSPECTOR_DISCLOSURE_KEY);
      localStorage.removeItem(AUTOMATION_PANEL_COLLAPSED_KEY);
    }
  } catch {
    // ignore storage quota / availability errors
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(PANEL_DOCK_AUXILIARY_RESET_EVENT));
  }
}

export function loadPanelDockWidth(): number {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(PANEL_DOCK_WIDTH_KEY) : null;

    if (!raw) {
      return PANEL_DOCK_DEFAULT_WIDTH;
    }

    return clampPanelDockWidth(Number(raw));
  } catch {
    return PANEL_DOCK_DEFAULT_WIDTH;
  }
}

export function persistPanelDockWidth(width: number): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PANEL_DOCK_WIDTH_KEY, clampPanelDockWidth(width).toString());
    }
  } catch {
    // ignore storage quota / availability errors
  }
}

function parsePanelDockLayoutPrefs(value: unknown): PanelDockLayoutPrefs {
  if (!value || typeof value !== 'object') {
    return DEFAULT_PANEL_DOCK_LAYOUT;
  }

  const candidate = value as {
    activeEssentialPanel?: unknown;
    collapsedPanels?: Partial<Record<PanelDockPanelId, unknown>>;
    showPanels?: unknown;
  };
  const collapsedPanels = PANEL_DOCK_PANEL_IDS.reduce<Record<PanelDockPanelId, boolean>>(
    (panels, panel) => ({
      ...panels,
      [panel]: typeof candidate.collapsedPanels?.[panel] === 'boolean'
        ? candidate.collapsedPanels[panel]
        : DEFAULT_PANEL_DOCK_LAYOUT.collapsedPanels[panel],
    }),
    { ...DEFAULT_PANEL_DOCK_LAYOUT.collapsedPanels },
  );
  const legacyExpandedEssentialPanels = ESSENTIAL_PANEL_DOCK_PANEL_IDS.filter(
    (panel) => candidate.collapsedPanels?.[panel] === false,
  );
  const migratedActiveEssentialPanel = legacyExpandedEssentialPanels.length === 1
    ? legacyExpandedEssentialPanels[0]
    : DEFAULT_ACTIVE_ESSENTIAL_PANEL;

  return {
    activeEssentialPanel: isEssentialPanelDockPanelId(candidate.activeEssentialPanel)
      ? candidate.activeEssentialPanel
      : candidate.activeEssentialPanel === undefined
        ? migratedActiveEssentialPanel
        : DEFAULT_ACTIVE_ESSENTIAL_PANEL,
    collapsedPanels,
    showPanels: typeof candidate.showPanels === 'boolean'
      ? candidate.showPanels
      : DEFAULT_PANEL_DOCK_LAYOUT.showPanels,
  };
}

export function loadPanelDockLayoutPrefs(): PanelDockLayoutPrefs {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(PANEL_DOCK_LAYOUT_KEY) : null;

    if (!raw) {
      return DEFAULT_PANEL_DOCK_LAYOUT;
    }

    return parsePanelDockLayoutPrefs(JSON.parse(raw));
  } catch {
    return DEFAULT_PANEL_DOCK_LAYOUT;
  }
}

export function persistPanelDockLayoutPrefs(prefs: PanelDockLayoutPrefs): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PANEL_DOCK_LAYOUT_KEY, JSON.stringify(parsePanelDockLayoutPrefs(prefs)));
    }
  } catch {
    // ignore storage quota / availability errors
  }
}

export function panelDockRestoreTooltip(mode: ExperienceMode = 'pro'): string {
  return mode === 'essentials'
    ? 'Show the Essentials Focus Dock: Layers, Inspector, History, and Color'
    : 'Show Layers, Inspector, History, Color, Automation, Scopes, and Navigator panels';
}

export interface PanelDockBadgeInput {
  activeLayerKind: 'adjustment' | 'group' | 'raster' | 'text' | null;
  /** How the Channels panel summarizes itself: 'RGB' when nothing is restricted, else the target. */
  channelSummaryLabel?: string | null;
  activeLayerName: string | null;
  effectCount: number;
  hasDocument: boolean;
  historyMemoryPercentLabel?: string | null;
  historyRedoCount: number;
  historyUndoCount: number;
  hiddenLayerCount: number;
  layerCount: number;
  navigatorCoverageLabel?: string | null;
  recentColorCount: number;
  savedColorCount: number;
  styleCount: number;
  visibleLayerCount: number;
}

export interface PanelDockBadgeMeta {
  ariaLabel: string;
  label: string;
  tone: 'active' | 'muted' | 'neutral';
  tooltip: string;
}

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

function countLabel(count: number, singular: string, plural = singular + 's'): string {
  return count.toString() + ' ' + (count === 1 ? singular : plural);
}

export function panelDockBadgeMeta(panel: PanelDockPanelId, input: PanelDockBadgeInput): PanelDockBadgeMeta {
  // This function is an if-chain whose fall-through returns the COLOUR badge, so a panel with no
  // branch silently shows saved/recent colour counts in its header. Every id needs a case.
  if (panel === 'channels') {
    const label = input.channelSummaryLabel ?? 'RGB';
    const detail = label === 'RGB'
      ? 'Showing every channel'
      : 'Channel view: ' + label;

    return {
      ariaLabel: detail,
      label,
      tone: label === 'RGB' ? 'muted' : 'active',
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

    const label = countLabel(input.layerCount, 'layer');
    const visibleLabel = countLabel(input.visibleLayerCount, 'visible layer');
    const hiddenLabel = countLabel(input.hiddenLayerCount, 'hidden layer');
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
    const label = countLabel(input.effectCount, 'live effect');
    const styleLabel = countLabel(input.styleCount, 'layer style');
    const detail = input.styleCount > 0 ? label + ' and ' + styleLabel : label;

    return {
      ariaLabel: targetDescription + ', ' + detail,
      label: targetLabel,
      tone: 'active',
      tooltip: targetDescription + '; ' + detail,
    };
  }

  if (panel === 'history') {
    const undoLabel = countLabel(input.historyUndoCount, 'undo state');
    const redoLabel = countLabel(input.historyRedoCount, 'redo state');
    const memoryPercentLabel = input.historyMemoryPercentLabel?.trim();
    const memoryText = memoryPercentLabel ? '; history memory ' + memoryPercentLabel : '';

    return {
      ariaLabel: undoLabel + ' and ' + redoLabel + (memoryPercentLabel ? ', history memory ' + memoryPercentLabel : ''),
      label: input.historyUndoCount.toString() + '/' + input.historyRedoCount.toString(),
      tone: input.historyUndoCount + input.historyRedoCount > 0 ? 'active' : 'muted',
      tooltip: undoLabel + ' and ' + redoLabel + memoryText,
    };
  }

  if (panel === 'scopes') {
    if (!input.hasDocument) {
      return {
        ariaLabel: 'No document open',
        label: '—',
        tone: 'muted',
        tooltip: 'Open a document to read waveform, RGB parade, and vectorscope',
      };
    }

    return {
      ariaLabel: '3 live scopes for the composite',
      label: '3',
      tone: 'neutral',
      tooltip: '3 live scopes: waveform, RGB parade, and vectorscope',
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
      label: hasCoverage ? coverageLabel as string : 'Map',
      tone: 'neutral',
      tooltip: hasCoverage
        ? 'Minimap of the composite; visible coverage ' + coverageLabel + '; click or drag to recenter the view'
        : 'Minimap of the composite; click or drag to recenter the view',
    };
  }

  const savedLabel = countLabel(input.savedColorCount, 'saved color');
  const recentLabel = countLabel(input.recentColorCount, 'recent color');

  return {
    ariaLabel: savedLabel + ' and ' + recentLabel,
    label: input.savedColorCount.toString() + '/' + input.recentColorCount.toString(),
    tone: input.savedColorCount + input.recentColorCount > 0 ? 'active' : 'muted',
    tooltip: savedLabel + ' and ' + recentLabel,
  };
}
