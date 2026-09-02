import {
  DEFAULT_ACTIVE_ESSENTIAL_PANEL,
  PANEL_DOCK_DEFAULT_WIDTH,
  essentialPanelDockPanelLabel,
  visiblePanelDockPanelIds,
  type EssentialPanelDockPanelId,
  type PanelDockPanelId,
} from '../shell/panelDock';
import { experienceModeOption, type ExperienceMode } from '../shell/experienceMode';
import { normalizeEffectComparisonSplit } from '../effect/effectComparison';
import { workspaceResetSummary } from './workspaceReset';

export interface WorkspaceSummaryInput {
  activeEssentialPanel?: EssentialPanelDockPanelId;
  collapsedPanels: Record<PanelDockPanelId, boolean>;
  experienceMode: ExperienceMode;
  panelWidth: number;
  showPanels: boolean;
  showPixelGrid: boolean;
  showRulers: boolean;
  showPerfHud: boolean;
  showGuides?: boolean;
  snapToGuides?: boolean;
  compareEffectsEnabled?: boolean;
  compareEffectsSplit?: number;
  compareEffectsPeek?: boolean;
}

export interface WorkspaceSummaryPayload {
  successMessage: string;
  text: string;
}

const PANEL_LABELS: Record<PanelDockPanelId, string> = {
  layers: 'Layers',
  properties: 'Inspector',
  history: 'History',
  color: 'Color',
  scopes: 'Scopes',
  navigator: 'Navigator',
  channels: 'Channels',
  project: 'Project',
};

const PANEL_ORDER = Object.keys(PANEL_LABELS) as PanelDockPanelId[];

function visibilityLabel(visible: boolean): string {
  return visible ? 'Shown' : 'Hidden';
}

function toggleLabel(enabled: boolean): string {
  return enabled ? 'On' : 'Off';
}

function formatPanelList(labels: string[]): string {
  return labels.length > 0 ? labels.join(', ') : 'None';
}

function formatPanelWidth(width: number): string {
  const clampedWidth = Number.isFinite(width) ? Math.round(width) : PANEL_DOCK_DEFAULT_WIDTH;

  if (clampedWidth === PANEL_DOCK_DEFAULT_WIDTH) {
    return clampedWidth.toString() + ' px';
  }

  return clampedWidth.toString() + ' px (default ' + PANEL_DOCK_DEFAULT_WIDTH.toString() + ' px)';
}

function effectComparisonLabel(input: WorkspaceSummaryInput): string {
  const split = normalizeEffectComparisonSplit(input.compareEffectsSplit ?? 0.5);
  const splitPercent = Math.round(split * 100).toString() + '%';

  if (input.compareEffectsPeek) {
    return 'Before effects peek · split ' + splitPercent + ' retained';
  }

  if (input.compareEffectsEnabled) {
    return 'Split · Before ' + splitPercent + ' / After';
  }

  return split === 0.5 ? 'Off' : 'Off · split ' + splitPercent + ' retained';
}

function resetDriftLabel(input: WorkspaceSummaryInput): string {
  const resetSummary = workspaceResetSummary(input);

  if (!resetSummary) {
    return 'None';
  }

  return [
    resetSummary.restoresPanelDock ? 'show dock' : null,
    resetSummary.restoresPanelWidth ? 'restore width' : null,
    resetSummary.collapsedPanelLabels.length > 0 ? 'expand ' + formatPanelList(resetSummary.collapsedPanelLabels) : null,
    resetSummary.expandedPanelLabels.length > 0 ? 'collapse ' + formatPanelList(resetSummary.expandedPanelLabels) : null,
    resetSummary.restoresEssentialPanel ? 'open Layers in Focus Dock' : null,
    resetSummary.restoresRulers ? 'show rulers' : null,
    resetSummary.restoresGuides ? 'show guides' : null,
    resetSummary.restoresGuideSnapping ? 'enable guide snapping' : null,
    resetSummary.restoresPixelGrid ? 'hide pixel grid' : null,
    resetSummary.restoresPerfHud ? 'hide performance HUD' : null,
    resetSummary.restoresEffectComparison ? 'turn off effects comparison' : null,
    resetSummary.restoresEffectComparisonSplit ? 'center effects comparison split' : null,
  ].filter((item): item is string => item !== null).join('; ');
}

export function workspaceSummaryPayload(input: WorkspaceSummaryInput): WorkspaceSummaryPayload {
  const visiblePanels = new Set(visiblePanelDockPanelIds(input.experienceMode));
  const expandedPanels = PANEL_ORDER
    .filter((panel) => visiblePanels.has(panel))
    .filter((panel) => !input.collapsedPanels[panel])
    .map((panel) => PANEL_LABELS[panel]);
  const collapsedPanels = PANEL_ORDER
    .filter((panel) => visiblePanels.has(panel))
    .filter((panel) => input.collapsedPanels[panel])
    .map((panel) => PANEL_LABELS[panel]);
  const focusedPanel = input.showPanels && expandedPanels.length === 1 ? expandedPanels[0] : null;

  const panelStateLines = input.experienceMode === 'essentials'
    ? [
      'Focus Dock panel: ' + essentialPanelDockPanelLabel(
        input.activeEssentialPanel ?? DEFAULT_ACTIVE_ESSENTIAL_PANEL,
      ),
    ]
    : [
      'Expanded panels: ' + formatPanelList(expandedPanels),
      'Collapsed panels: ' + formatPanelList(collapsedPanels),
      'Focused panel: ' + (focusedPanel ?? 'None'),
    ];

  return {
    successMessage: 'Copied workspace summary.',
    text: [
      'Workspace summary',
      'Experience: ' + experienceModeOption(input.experienceMode).label,
      'Panel dock: ' + visibilityLabel(input.showPanels),
      'Panel width: ' + formatPanelWidth(input.panelWidth),
      ...panelStateLines,
      'Reset drift: ' + resetDriftLabel(input),
      'Rulers: ' + toggleLabel(input.showRulers),
      'Guides: ' + toggleLabel(input.showGuides ?? true),
      'Guide snapping: ' + toggleLabel(input.snapToGuides ?? true),
      'Effects comparison: ' + effectComparisonLabel(input),
      'Pixel grid: ' + toggleLabel(input.showPixelGrid),
      'Performance HUD: ' + visibilityLabel(input.showPerfHud),
    ].join('\n'),
  };
}
