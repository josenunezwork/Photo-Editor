import type { ExperienceMode } from '../shell/experienceMode';
import { normalizeEffectComparisonSplit } from '../effect/effectComparison';
import {
  DEFAULT_ACTIVE_ESSENTIAL_PANEL,
  DEFAULT_PANEL_DOCK_LAYOUT,
  PANEL_DOCK_DEFAULT_WIDTH,
  type EssentialPanelDockPanelId,
  visiblePanelDockPanelIds,
  type PanelDockPanelId,
} from '../shell/panelDock';

export type WorkspacePanelId = PanelDockPanelId;

export interface WorkspaceResetState {
  activeEssentialPanel?: EssentialPanelDockPanelId;
  collapsedPanels: Record<WorkspacePanelId, boolean>;
  experienceMode?: ExperienceMode;
  panelWidth: number;
  showPanels: boolean;
  showPerfHud: boolean;
  showPixelGrid: boolean;
  showRulers: boolean;
  showGuides?: boolean;
  snapToGuides?: boolean;
  compareEffectsEnabled?: boolean;
  compareEffectsSplit?: number;
  compareEffectsPeek?: boolean;
}

export interface WorkspaceResetSummary {
  body: string;
  collapsedPanelCount: number;
  collapsedPanelLabels: string[];
  confirmLabel: string;
  expandedPanelCount: number;
  expandedPanelLabels: string[];
  restoresPanelDock: boolean;
  restoresPanelWidth: boolean;
  restoresPerfHud: boolean;
  restoresPixelGrid: boolean;
  restoresRulers: boolean;
  restoresGuides: boolean;
  restoresGuideSnapping: boolean;
  restoresEssentialPanel: boolean;
  restoresEffectComparison: boolean;
  restoresEffectComparisonSplit: boolean;
  title: string;
}

const PANEL_LABELS: Record<WorkspacePanelId, string> = {
  layers: 'Layers',
  properties: 'Inspector',
  history: 'History',
  color: 'Color',
  scopes: 'Scopes',
  navigator: 'Navigator',
  channels: 'Channels',
  project: 'Project',
};

const PANEL_ORDER = Object.keys(PANEL_LABELS) as WorkspacePanelId[];

function formatList(items: string[]): string {
  if (items.length === 0) {
    return '';
  }

  if (items.length === 1) {
    return items[0];
  }

  if (items.length === 2) {
    return items[0] + ' and ' + items[1];
  }

  return items.slice(0, -1).join(', ') + ', and ' + items[items.length - 1];
}

function panelCountLabel(count: number): string {
  return count.toString() + ' ' + (count === 1 ? 'panel' : 'panels');
}

export function workspaceResetSummary(state: WorkspaceResetState): WorkspaceResetSummary | null {
  const isEssentials = state.experienceMode === 'essentials';
  const visiblePanels = new Set(
    state.experienceMode ? visiblePanelDockPanelIds(state.experienceMode) : PANEL_ORDER,
  );
  const collapsedPanelLabels = isEssentials
    ? []
    : PANEL_ORDER
      .filter((panel) => visiblePanels.has(panel))
      .filter((panel) => state.collapsedPanels[panel] && !DEFAULT_PANEL_DOCK_LAYOUT.collapsedPanels[panel])
      .map((panel) => PANEL_LABELS[panel]);
  const expandedPanelLabels = isEssentials
    ? []
    : PANEL_ORDER
      .filter((panel) => visiblePanels.has(panel))
      .filter((panel) => !state.collapsedPanels[panel] && DEFAULT_PANEL_DOCK_LAYOUT.collapsedPanels[panel])
      .map((panel) => PANEL_LABELS[panel]);
  const restoresPanelDock = !state.showPanels;
  const restoresPanelWidth = state.panelWidth !== PANEL_DOCK_DEFAULT_WIDTH;
  const restoresRulers = !state.showRulers;
  const restoresGuides = state.showGuides === false;
  const restoresGuideSnapping = state.snapToGuides === false;
  const restoresPixelGrid = state.showPixelGrid;
  const restoresPerfHud = state.showPerfHud;
  const restoresEffectComparison = state.compareEffectsEnabled === true || state.compareEffectsPeek === true;
  const restoresEffectComparisonSplit = normalizeEffectComparisonSplit(state.compareEffectsSplit ?? 0.5) !== 0.5;
  const restoresEssentialPanel = isEssentials &&
    (state.activeEssentialPanel ?? DEFAULT_ACTIVE_ESSENTIAL_PANEL) !== DEFAULT_ACTIVE_ESSENTIAL_PANEL;

  if (
    collapsedPanelLabels.length === 0 &&
    expandedPanelLabels.length === 0 &&
    !restoresPanelDock &&
    !restoresPanelWidth &&
    !restoresRulers &&
    !restoresGuides &&
    !restoresGuideSnapping &&
    !restoresPixelGrid &&
    !restoresPerfHud &&
    !restoresEffectComparison &&
    !restoresEffectComparisonSplit &&
    !restoresEssentialPanel
  ) {
    return null;
  }

  const resetActions = [
    restoresPanelDock ? 'show the panel dock' : null,
    restoresPanelWidth ? 'restore panel width to ' + PANEL_DOCK_DEFAULT_WIDTH.toString() + ' px' : null,
    collapsedPanelLabels.length > 0 ? 'expand ' + panelCountLabel(collapsedPanelLabels.length) + ' (' + formatList(collapsedPanelLabels) + ')' : null,
    expandedPanelLabels.length > 0 ? 'collapse ' + panelCountLabel(expandedPanelLabels.length) + ' (' + formatList(expandedPanelLabels) + ')' : null,
    restoresEssentialPanel ? 'open Layers in the Essentials dock' : null,
    restoresRulers ? 'show rulers' : null,
    restoresGuides ? 'show guides' : null,
    restoresGuideSnapping ? 'enable guide snapping' : null,
    restoresPixelGrid ? 'hide the pixel grid' : null,
    restoresPerfHud ? 'hide the performance HUD' : null,
    restoresEffectComparison ? 'turn off the Before/After effects comparison' : null,
    restoresEffectComparisonSplit ? 'center the effects comparison split' : null,
  ].filter((action): action is string => action !== null);

  return {
    body:
      'Reset workspace layout? This will ' +
      formatList(resetActions) +
      '. The current document, layers, and history stay unchanged.',
    collapsedPanelCount: collapsedPanelLabels.length,
    collapsedPanelLabels,
    confirmLabel: 'Reset Workspace',
    expandedPanelCount: expandedPanelLabels.length,
    expandedPanelLabels,
    restoresPanelDock,
    restoresPanelWidth,
    restoresPerfHud,
    restoresPixelGrid,
    restoresRulers,
    restoresGuides,
    restoresGuideSnapping,
    restoresEssentialPanel,
    restoresEffectComparison,
    restoresEffectComparisonSplit,
    title: 'Reset Workspace',
  };
}
