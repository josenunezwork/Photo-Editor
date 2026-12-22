import { countNoun } from './copyFormat';
import type { ExperienceMode } from './experienceMode';
import { normalizeEffectComparisonSplit } from '@/lib/effect/effectComparison';
import {
  DEFAULT_ACTIVE_ESSENTIAL_PANEL,
  DEFAULT_PANEL_DOCK_LAYOUT,
  PANEL_DOCK_DEFAULT_WIDTH,
  PANEL_DOCK_PANEL_IDS,
  PANEL_DOCK_PANEL_LABELS,
  type EssentialPanelDockPanelId,
  visiblePanelDockPanelIds,
  type PanelDockPanelId,
} from './panelDock';

/** Rulers start hidden with no stored canvas-view preference, and Reset Workspace hides them;
 * a stored choice is still read as-is (rulers compete with the photo for a person using Ask). */
export const DEFAULT_SHOW_RULERS = false;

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
  showAnnotations?: boolean;
  /** A saved Pro dock divider; Essentials does not show it. */
  hasCustomProSplit?: boolean;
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

export function workspaceResetSummary(state: WorkspaceResetState): WorkspaceResetSummary | null {
  const isEssentials = state.experienceMode === 'essentials';
  const visiblePanels = state.experienceMode ? visiblePanelDockPanelIds(state.experienceMode) : PANEL_DOCK_PANEL_IDS;
  const collapsedPanelLabels = isEssentials
    ? []
    : visiblePanels
      .filter((panel) => state.collapsedPanels[panel] && !DEFAULT_PANEL_DOCK_LAYOUT.collapsedPanels[panel])
      .map((panel) => PANEL_DOCK_PANEL_LABELS[panel]);
  const expandedPanelLabels = isEssentials
    ? []
    : visiblePanels
      .filter((panel) => !state.collapsedPanels[panel] && DEFAULT_PANEL_DOCK_LAYOUT.collapsedPanels[panel])
      .map((panel) => PANEL_DOCK_PANEL_LABELS[panel]);
  const restoresPanelDock = !state.showPanels;
  const restoresPanelWidth = state.panelWidth !== PANEL_DOCK_DEFAULT_WIDTH;
  const restoresRulers = state.showRulers !== DEFAULT_SHOW_RULERS;
  const restoresGuides = state.showGuides === false;
  const restoresGuideSnapping = state.snapToGuides === false;
  const restoresPixelGrid = state.showPixelGrid;
  const restoresPerfHud = state.showPerfHud;
  const restoresEffectComparison = state.compareEffectsEnabled === true || state.compareEffectsPeek === true;
  const restoresEffectComparisonSplit = normalizeEffectComparisonSplit(state.compareEffectsSplit ?? 0.5) !== 0.5;
  const restoresAnnotations = state.showAnnotations === false;
  const restoresProSplit = !isEssentials && state.hasCustomProSplit === true;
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
    !restoresEssentialPanel &&
    !restoresAnnotations &&
    !restoresProSplit
  ) {
    return null;
  }

  const resetActions = [
    restoresPanelDock ? 'show the panel dock' : null,
    restoresPanelWidth ? 'restore panel width to ' + PANEL_DOCK_DEFAULT_WIDTH.toString() + ' px' : null,
    restoresProSplit ? 'restore the automatic panel split' : null,
    collapsedPanelLabels.length > 0 ? 'expand ' + countNoun(collapsedPanelLabels.length, 'panel') + ' (' + formatList(collapsedPanelLabels) + ')' : null,
    expandedPanelLabels.length > 0 ? 'collapse ' + countNoun(expandedPanelLabels.length, 'panel') + ' (' + formatList(expandedPanelLabels) + ')' : null,
    restoresEssentialPanel ? 'open Layers in the Essentials dock' : null,
    restoresRulers ? 'hide rulers' : null,
    restoresGuides ? 'show guides' : null,
    restoresAnnotations ? 'show annotations' : null,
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
