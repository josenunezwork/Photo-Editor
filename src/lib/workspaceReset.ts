export type WorkspacePanelId = 'layers' | 'properties' | 'history' | 'color';

export interface WorkspaceResetState {
  collapsedPanels: Record<WorkspacePanelId, boolean>;
  showPanels: boolean;
  showPixelGrid: boolean;
  showRulers: boolean;
}

export interface WorkspaceResetSummary {
  body: string;
  collapsedPanelCount: number;
  collapsedPanelLabels: string[];
  confirmLabel: string;
  restoresPanelDock: boolean;
  restoresPixelGrid: boolean;
  restoresRulers: boolean;
  title: string;
}

const PANEL_LABELS: Record<WorkspacePanelId, string> = {
  layers: 'Layers',
  properties: 'Properties',
  history: 'History',
  color: 'Color',
};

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
  const collapsedPanelLabels = (Object.keys(PANEL_LABELS) as WorkspacePanelId[])
    .filter((panel) => state.collapsedPanels[panel])
    .map((panel) => PANEL_LABELS[panel]);
  const restoresPanelDock = !state.showPanels;
  const restoresRulers = !state.showRulers;
  const restoresPixelGrid = state.showPixelGrid;

  if (collapsedPanelLabels.length === 0 && !restoresPanelDock && !restoresRulers && !restoresPixelGrid) {
    return null;
  }

  const resetActions = [
    restoresPanelDock ? 'show the panel dock' : null,
    collapsedPanelLabels.length > 0 ? 'expand ' + panelCountLabel(collapsedPanelLabels.length) + ' (' + formatList(collapsedPanelLabels) + ')' : null,
    restoresRulers ? 'show rulers' : null,
    restoresPixelGrid ? 'hide the pixel grid' : null,
  ].filter((action): action is string => action !== null);

  return {
    body:
      'Reset workspace layout? This will ' +
      formatList(resetActions) +
      '. The current document, layers, and history stay unchanged.',
    collapsedPanelCount: collapsedPanelLabels.length,
    collapsedPanelLabels,
    confirmLabel: 'Reset Workspace',
    restoresPanelDock,
    restoresPixelGrid,
    restoresRulers,
    title: 'Reset Workspace',
  };
}
