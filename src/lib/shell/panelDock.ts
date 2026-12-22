import { openAgentWorkspace } from '@/lib/shell/agentWorkspaceLayout';
import { countNoun } from './copyFormat';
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
// The stack can use 83% for whole layer rows while the Inspector retains its header and a control row.
export const PRO_PANEL_DOCK_MAX_SPLIT_PERCENT = 83;
// A Pro panel header is 37 px with its rule; 64 px below one is a usable control row.
export const PRO_PANEL_DOCK_PANEL_HEADER_PX = 37;
// Layers, History and Color stand 4 px apart (`.graphite-panel + .graphite-panel`): two gaps in the stack.
export const PRO_PANEL_DOCK_STACK_GAPS_PX = 8;
export const PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX = PRO_PANEL_DOCK_PANEL_HEADER_PX + 64;
export const PRO_PANEL_DOCK_INSPECTOR_HEADERS_PX = 6 * PRO_PANEL_DOCK_PANEL_HEADER_PX + 64;
// The default adjustment offer covers the Inspector header and the primary tone controls
// through the Levels output fields. Curves keeps its graph visible in the same space.
// One number for every adjustment keeps the divider still between them.
export const PRO_PANEL_DOCK_ADJUSTMENT_INSPECTOR_PX = PRO_PANEL_DOCK_PANEL_HEADER_PX + 320;
// From this dock height a selected adjustment leaves Layers four whole rows instead of two.
// 1280 × 720 gives a 612 px dock and 1440 × 900 a 792 px one.
export const PRO_PANEL_DOCK_TALL_HEIGHT_PX = 760;
// An open History and the Layers list each keep this many whole rows on a default desktop split.
export const PRO_PANEL_DOCK_STACK_MIN_ROWS = 3;
export const PRO_PANEL_DOCK_KEYBOARD_STEP = 4;
export const PRO_PANEL_DOCK_KEYBOARD_LARGE_STEP = 12;

const PANEL_DOCK_WIDTH_KEY = 'gimpshop:panelDockWidth';
const PANEL_DOCK_LAYOUT_KEY = 'gimpshop:panelDockLayout';
const PRO_PANEL_DOCK_SPLIT_KEY = 'gimpshop:proPanelDockSplit';
const INSPECTOR_DISCLOSURE_KEY = 'gimpshop:inspectorDisclosure';
const AUTOMATION_PANEL_COLLAPSED_KEY = 'gimpshop:automationPanelCollapsed';

// Dock preferences are conveniences: storage that is absent, blocked (the `localStorage` getter
// itself throws) or full reads as "nothing saved" and drops the write.
function readDockPref(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeDockPref(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // ignore storage quota / availability errors
  }
}

export const PANEL_DOCK_AUXILIARY_RESET_EVENT = 'gimpshop:panel-dock-auxiliary-reset';
export const AUTOMATION_PANEL_COMMAND_EVENT = 'gimpshop:automation-panel-command';
export const AUTOMATION_PANEL_VISIBILITY_EVENT = 'gimpshop:automation-panel-visibility';
/** Fired when the saved Pro dock divider is written or forgotten, so Reset Workspace can follow it. */
export const PRO_PANEL_DOCK_SPLIT_EVENT = 'gimpshop:pro-panel-dock-split';

function announceProPanelDockSplit(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(PRO_PANEL_DOCK_SPLIT_EVENT));
}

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

/**
 * The one Pro panel that just went from collapsed to open, so the dock can scroll it into view
 * (Window ▸ Panels can open a panel below the visible bottom of the dock). Null when nothing or
 * several panels opened at once (Show all panels, a reset), and always in Essentials.
 */
export function panelDockPanelToReveal(
  previous: Readonly<Record<PanelDockPanelId, boolean>>,
  next: Readonly<Record<PanelDockPanelId, boolean>>,
  mode: ExperienceMode,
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

export const DEFAULT_ACTIVE_ESSENTIAL_PANEL: EssentialPanelDockPanelId = 'layers';

// The label an operator reads for each dock panel. Panel order comes from PANEL_DOCK_PANEL_IDS.
export const PANEL_DOCK_PANEL_LABELS: Record<PanelDockPanelId, string> = {
  layers: 'Layers',
  properties: 'Adjust',
  history: 'History',
  color: 'Color',
  scopes: 'Scopes',
  navigator: 'Navigator',
  channels: 'Channels',
  project: 'Project',
};

export function essentialPanelDockPanelLabel(panel: EssentialPanelDockPanelId): string {
  return PANEL_DOCK_PANEL_LABELS[panel];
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
  return readDockPref(AUTOMATION_PANEL_COLLAPSED_KEY) !== 'false';
}

export function persistAutomationPanelCollapsed(collapsed: boolean): void {
  writeDockPref(AUTOMATION_PANEL_COLLAPSED_KEY, collapsed.toString());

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
  // Layer rows come first on a desktop-height dock, to eight. `chrome` is everything in the stack
  // group that is not a layer row, including the History and Color panels that keep their own
  // headers in view. The Inspector group keeps all six of its headers and a control row when the
  // rows leave that much; otherwise it keeps its own header and control row and scrolls to the
  // rest. The divider never reports more than its stated maximum.
  const ceiling = Math.max(0, Math.min(
    available - PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX,
    available * (PRO_PANEL_DOCK_MAX_SPLIT_PERCENT + 0.49) / 100,
  ));
  const wanted = Math.min(8, layerCount);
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

// The spectrum gains 56 px across desktop heights while HEX and RGB keep their working space.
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
 * The stack's floor under a placed divider: Layers keeps 216 px, an open Color 84 px, a closed panel
 * its header, and an open History its reserve beside an open Layers (`historyReserve`), else 84 px.
 */
export function proPanelDockUserStackMinimum(open: { layers: boolean; history: boolean; color: boolean; historyReserve: number | null }): number {
  const header = PRO_PANEL_DOCK_PANEL_HEADER_PX;
  return (open.layers ? 216 : header)
    + (open.history ? open.historyReserve ?? 84 : header)
    + (open.color ? 84 : header)
    + PRO_PANEL_DOCK_STACK_GAPS_PX;
}

export interface ProPanelDockStackInput {
  /** The dock's own height and its divider's. */
  height: number;
  handle: number;
  /** Layers chrome and the History and Color headers, and one layer row's height. */
  chrome: number;
  row: number;
  layerCount: number;
  /** The stack group's CSS minimum for its open panels. */
  floor: number;
  /** A layer with an adjustment or effect is selected and the Inspector is open. */
  adjustmentSelected: boolean;
  /** Color reserves its entry controls before the remaining layer rows. */
  colorOpen?: boolean;
  /** The person has placed the divider. */
  userSplit: boolean;
  /** History is open below Layers, with rows this tall; `chrome` counted only its header. */
  historyRow?: number;
  /** History's counters line height; defaults to one line. */
  historyFooter?: number;
}

/**
 * Default rows share the dock with the primary adjustment editor. The same offer for every
 * adjustment keeps its divider steady; a saved divider always takes precedence.
 */
export function proPanelDockStackHeight(input: ProPanelDockStackInput): number | null {
  if (input.userSplit) return null;
  const { height, handle, row, layerCount, floor } = input;
  const chrome = input.chrome + (input.colorOpen ? proPanelDockColorHeight(height) - PRO_PANEL_DOCK_PANEL_HEADER_PX : 0)
    + (input.historyRow ? proPanelDockHistoryHeight(input.historyRow, input.historyFooter) - PRO_PANEL_DOCK_PANEL_HEADER_PX : 0);
  // Whole pixels, rounded up: the Layers viewport reports an integer height, so a fractional
  // stack under fractional chrome would come up a hair short of its last row.
  const rowsFirst = Math.ceil(defaultProPanelDockStackHeight(height, handle, chrome, row, layerCount));
  if (!input.adjustmentSelected || height < 600) {
    // On a desktop dock Layers keeps its minimum rows even where that leaves the Inspector only its
    // header: the Inspector scrolls, and the divider gives it more. An open Color keeps its own offer.
    const minimum = height < 600 || input.colorOpen ? 0 : Math.min(
      Math.max(0, height - handle - PRO_PANEL_DOCK_PANEL_HEADER_PX),
      Math.ceil(chrome + Math.min(PRO_PANEL_DOCK_STACK_MIN_ROWS, layerCount) * row),
    );
    return Math.max(floor, rowsFirst, minimum);
  }
  const available = Math.max(0, height - handle);
  const { ceiling, rows, rowsWithin } = desktopProPanelDockRows(available, chrome, row, layerCount);
  const kept = Math.max(
    height >= PRO_PANEL_DOCK_TALL_HEIGHT_PX ? 4 : 2,
    rowsWithin(available - PRO_PANEL_DOCK_ADJUSTMENT_INSPECTOR_PX),
  );
  return Math.max(floor, Math.ceil(Math.min(ceiling, chrome + Math.min(rows, kept) * row)));
}

export function hasSavedProPanelDockSplit(): boolean {
  const raw = readDockPref(PRO_PANEL_DOCK_SPLIT_KEY);
  return raw !== null && raw !== '' && Number.isFinite(Number(raw));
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
    { ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS },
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
  const raw = readDockPref(PANEL_DOCK_WIDTH_KEY);
  return raw ? clampPanelDockWidth(Number(raw)) : PANEL_DOCK_DEFAULT_WIDTH;
}

export function persistPanelDockWidth(width: number): void {
  writeDockPref(PANEL_DOCK_WIDTH_KEY, clampPanelDockWidth(width).toString());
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
  const raw = readDockPref(PANEL_DOCK_LAYOUT_KEY);
  if (!raw) return DEFAULT_PANEL_DOCK_LAYOUT;
  try {
    return parsePanelDockLayoutPrefs(JSON.parse(raw));
  } catch {
    return DEFAULT_PANEL_DOCK_LAYOUT;
  }
}

export function persistPanelDockLayoutPrefs(prefs: PanelDockLayoutPrefs): void {
  writeDockPref(PANEL_DOCK_LAYOUT_KEY, JSON.stringify(parsePanelDockLayoutPrefs(prefs)));
}

export function panelDockRestoreTooltip(mode: ExperienceMode = 'pro'): string {
  return mode === 'essentials'
    ? 'Show the Essentials panels: Layers, Adjust, History and Color'
    : 'Show Layers, Adjust, History, Color, Automation, Scopes, and Navigator panels';
}

export interface PanelDockBadgeInput {
  activeLayerKind: 'adjustment' | 'group' | 'raster' | 'text' | null;
  /** How the Channels panel summarizes itself: 'RGB' when nothing is restricted, else the target. */
  channelSummaryLabel?: string | null;
  /** The same state as a sentence; null when nothing is restricted or hidden. */
  channelDetailLabel?: string | null;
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
  tone: 'active' | 'muted' | 'neutral' | 'notice';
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

export function panelDockBadgeMeta(panel: PanelDockPanelId, input: PanelDockBadgeInput): PanelDockBadgeMeta {
  // This function is an if-chain whose fall-through returns the COLOUR badge, so a panel with no
  // branch silently shows saved/recent colour counts in its header. Every id needs a case.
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

/** The Pro dock's lower group, top to bottom. Automation keeps its own collapse state. */
export const PRO_PANEL_DOCK_LOWER_PANEL_IDS = ['properties', 'automation', 'scopes', 'navigator', 'channels', 'project'] as const;
export type ProPanelDockLowerPanelId = (typeof PRO_PANEL_DOCK_LOWER_PANEL_IDS)[number];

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

export interface ProPanelDockRoomPanel {
  id: ProPanelDockLowerPanelId;
  open: boolean;
  /** Header plus the measured height of its content, when known; a panel never asks for more. */
  natural?: number;
}

export interface ProPanelDockRoomInput {
  /** The lower group's height before anything is taken from the stack above it. */
  groupHeight: number;
  /** Pixels the Layers stack holds above its own minimum; 0 under a divider the person placed. */
  stackSlack: number;
  /** Pixels an open History above can give once the stack has none left (`proPanelDockHistorySlack`). */
  historySlack?: number;
  /** Every lower panel, in dock order. */
  panels: readonly ProPanelDockRoomPanel[];
  /** The panel just opened or revealed. */
  focus: ProPanelDockLowerPanelId | null;
}

export interface ProPanelDockRoom {
  /** Height, header included, for each panel left open. */
  heights: Partial<Record<ProPanelDockLowerPanelId, number>>;
  /** Pixels the stack gives up for the lower group. */
  stackGive: number;
  /** Of those, the pixels taken from History's rows. */
  historyGive: number;
  /** Open panels collapsed to their headers to make room, lowest first. */
  collapse: ProPanelDockLowerPanelId[];
  /** Whether every open panel fits without scrolling the group. */
  fits: boolean;
}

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
  for (;;) {
    const heights: Partial<Record<ProPanelDockLowerPanelId, number>> = {};
    for (const id of open) heights[id] = wants[id];
    let last = -1;
    order.forEach((id, index) => { if (open.has(id)) last = index; });
    const used = order.slice(0, last + 1).reduce((sum, id) => sum + (open.has(id) ? heights[id] ?? 0 : header), 0);
    let stackGive = 0;
    let deficit = used - groupHeight;
    while (deficit > 0) {
      let best = null as ProPanelDockLowerPanelId | null;
      let bestSlack = 0;
      for (const id of order) {
        if (!open.has(id) || id === focus) continue;
        const slack = (heights[id] ?? 0) - (floors[id] ?? 0);
        if (slack > bestSlack) { best = id; bestSlack = slack; }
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
