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
// The stack can use 83% for whole layer rows while the Inspector retains its header and a control row.
export const PRO_PANEL_DOCK_MAX_SPLIT_PERCENT = 83;
// A Pro panel header is 33 px with its rule; 64 px below one is a usable control row.
export const PRO_PANEL_DOCK_PANEL_HEADER_PX = 33;
// An open Layers panel never gets less: its header, its controls and a first row. `Panel` holds the same number as a class.
export const PRO_PANEL_DOCK_LAYERS_MIN_PX = 212;
export const PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX = PRO_PANEL_DOCK_PANEL_HEADER_PX + 64;
export const PRO_PANEL_DOCK_INSPECTOR_HEADERS_PX = 6 * PRO_PANEL_DOCK_PANEL_HEADER_PX + 64;
// The default adjustment offer covers the Inspector header and the primary tone controls
// through the Levels output fields. Curves keeps its graph visible in the same space.
// One number for every adjustment keeps the divider still between them.
export const PRO_PANEL_DOCK_ADJUSTMENT_INSPECTOR_PX = PRO_PANEL_DOCK_PANEL_HEADER_PX + 320;
// Below this dock height Layers takes its everyday rows and Adjust the rest, so the divider stays put from layer to layer;
// from it, Layers may grow to eight rows. 1280 × 720 gives a 612 px dock and 1440 × 900 a 792 px one.
export const PRO_PANEL_DOCK_TALL_HEIGHT_PX = 760;
// Layers shows this many whole rows on a desktop dock, with or without an adjustment selected.
export const PRO_PANEL_DOCK_LAYER_ROWS = 5;
// An open History and the Layers list beside it each keep this many whole rows on a default desktop split.
export const PRO_PANEL_DOCK_STACK_MIN_ROWS = 3;

const PANEL_DOCK_WIDTH_KEY = 'gimpshop:panelDockWidth';
const PANEL_DOCK_LAYOUT_KEY = 'gimpshop:panelDockLayout';
export const PRO_PANEL_DOCK_SPLIT_KEY = 'gimpshop:proPanelDockSplit';
export const INSPECTOR_DISCLOSURE_KEY = 'gimpshop:inspectorDisclosure';
export const AUTOMATION_PANEL_COLLAPSED_KEY = 'gimpshop:automationPanelCollapsed';

// Dock preferences are conveniences: storage that is absent, blocked (the `localStorage` getter
// itself throws) or full reads as "nothing saved" and drops the write.
export function readDockPref(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function writeDockPref(key: string, value: string): void {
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

export type AutomationPanelCommand = 'focus' | 'hide' | 'show' | 'toggle';

export interface AutomationPanelCommandEventDetail {
  command: AutomationPanelCommand;
}

export interface AutomationPanelVisibilityEventDetail {
  collapsed: boolean;
}

export type InspectorDisclosureId = (typeof INSPECTOR_DISCLOSURE_IDS)[number];
export type InspectorDisclosurePrefs = Record<InspectorDisclosureId, boolean>;

interface DockPanelFacts {
  /** The name a person reads on its header, its tab and its menu rows. */
  readonly label: string;
  /** Only the Pro dock has it; the Essentials dock is a deliberate set of four tabs. */
  readonly proOnly: boolean;
  /** It is only a header until the person opens it, in a workspace nobody has arranged. */
  readonly startsCollapsed: boolean;
  /** Its half of the Pro dock: with the Layers stack above the divider, or with Adjust below it. */
  readonly proGroup: 'stack' | 'lower';
}

/**
 * Every dock panel but Automation, which keeps its own collapse state. One row per panel, in the order the dock, the
 * menus and the saved layout list them, Essentials panels first; the ids, lists and labels below are read from it.
 * A new row then stops the type check at its usable height, its badge and, for Essentials, its tab icon.
 * The type check cannot see the panel's mount in `PanelDock.tsx`.
 */
export const DOCK_PANELS = {
  layers: { label: 'Layers', proOnly: false, startsCollapsed: false, proGroup: 'stack' },
  properties: { label: 'Adjust', proOnly: false, startsCollapsed: false, proGroup: 'lower' },
  // History and Color start as headers beside Layers, so its list does not compete with them for rows.
  history: { label: 'History', proOnly: false, startsCollapsed: true, proGroup: 'stack' },
  color: { label: 'Color', proOnly: false, startsCollapsed: true, proGroup: 'stack' },
  scopes: { label: 'Scopes', proOnly: true, startsCollapsed: true, proGroup: 'lower' },
  navigator: { label: 'Navigator', proOnly: true, startsCollapsed: true, proGroup: 'lower' },
  channels: { label: 'Channels', proOnly: true, startsCollapsed: true, proGroup: 'lower' },
  project: { label: 'Project', proOnly: true, startsCollapsed: true, proGroup: 'lower' },
} as const satisfies Record<string, DockPanelFacts>;

export type PanelDockPanelId = keyof typeof DOCK_PANELS;
/** The panels whose row says `Facts`. */
type PanelIdWhere<Facts extends Partial<DockPanelFacts>> = {
  [Id in PanelDockPanelId]: (typeof DOCK_PANELS)[Id] extends Facts ? Id : never;
}[PanelDockPanelId];
export type EssentialPanelDockPanelId = PanelIdWhere<{ proOnly: false }>;

export const PANEL_DOCK_PANEL_IDS = Object.keys(DOCK_PANELS) as readonly PanelDockPanelId[];
export const ESSENTIAL_PANEL_DOCK_PANEL_IDS = PANEL_DOCK_PANEL_IDS.filter(
  (panel): panel is EssentialPanelDockPanelId => !DOCK_PANELS[panel].proOnly,
) as readonly EssentialPanelDockPanelId[];
export const PRO_ONLY_PANEL_DOCK_PANEL_IDS: readonly PanelDockPanelId[] = PANEL_DOCK_PANEL_IDS.filter((panel) => DOCK_PANELS[panel].proOnly);

function dockPanelRecord<Value>(read: (panel: PanelDockPanelId) => Value): Record<PanelDockPanelId, Value> {
  return Object.fromEntries(PANEL_DOCK_PANEL_IDS.map((panel) => [panel, read(panel)])) as Record<PanelDockPanelId, Value>;
}

export function visiblePanelDockPanelIds(mode: ExperienceMode): readonly PanelDockPanelId[] {
  return mode === 'essentials' ? ESSENTIAL_PANEL_DOCK_PANEL_IDS : PANEL_DOCK_PANEL_IDS;
}

export const DEFAULT_ACTIVE_ESSENTIAL_PANEL: EssentialPanelDockPanelId = 'layers';

export const PANEL_DOCK_PANEL_LABELS = dockPanelRecord<string>((panel) => DOCK_PANELS[panel].label);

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
  collapsedPanels: dockPanelRecord<boolean>((panel) => DOCK_PANELS[panel].startsCollapsed),
  showPanels: true,
};

export function loadAutomationPanelCollapsed(): boolean {
  return readDockPref(AUTOMATION_PANEL_COLLAPSED_KEY) !== 'false';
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

export function hasSavedProPanelDockSplit(): boolean {
  const raw = readDockPref(PRO_PANEL_DOCK_SPLIT_KEY);
  return raw !== null && raw !== '' && Number.isFinite(Number(raw));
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

export type ProPanelDockLowerPanelId = 'automation' | PanelIdWhere<{ proGroup: 'lower' }>;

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
export function wholeLayerListHeight(available: number, rowHeight: number): number {
  if (!Number.isFinite(available) || !Number.isFinite(rowHeight) || rowHeight <= 0) return 0;
  return Math.max(0, Math.floor((available + 0.01) / rowHeight)) * rowHeight;
}

export function desktopProPanelDockRows(available: number, chrome: number, row: number, layerCount: number): { ceiling: number; rows: number; rowsWithin: (limit: number) => number; } {
  // Layer rows come first on a desktop-height dock: to eight in a tall one, to the everyday five in a short one. `chrome` is everything in the stack
  // group that is not a layer row, including the History and Color panels that keep their own
  // headers in view. The Inspector group keeps all six of its headers and a control row when the
  // rows leave that much; otherwise it keeps its own header and control row and scrolls to the
  // rest. The divider never reports more than its stated maximum.
  const ceiling = Math.max(0, Math.min(
    available - PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX,
    available * (PRO_PANEL_DOCK_MAX_SPLIT_PERCENT + 0.49) / 100
  ));
  const wanted = Math.min(available + 24 < PRO_PANEL_DOCK_TALL_HEIGHT_PX ? PRO_PANEL_DOCK_LAYER_ROWS : 8, layerCount);
  const rowsWithin = (limit: number) => Math.min(wanted, row > 0 ? wholeLayerListHeight(limit - chrome, row) / row : 0);
  const rows = rowsWithin(available - PRO_PANEL_DOCK_INSPECTOR_HEADERS_PX) >= wanted ? wanted : rowsWithin(ceiling);
  return { ceiling, rows, rowsWithin };
}
const lowerPanelIds = PANEL_DOCK_PANEL_IDS.filter((panel): panel is PanelIdWhere<{ proGroup: 'lower' }> => DOCK_PANELS[panel].proGroup === 'lower');
/** The Pro dock's lower group, top to bottom: Automation stands between the Essentials panels and the Pro ones. */
export const PRO_PANEL_DOCK_LOWER_PANEL_IDS: readonly ProPanelDockLowerPanelId[] = [
  ...lowerPanelIds.filter((panel) => !DOCK_PANELS[panel].proOnly), 'automation', ...lowerPanelIds.filter((panel) => DOCK_PANELS[panel].proOnly),
];
