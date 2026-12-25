import type { WorkspaceResetSummary } from '@/lib/shell/workspaceReset';

/** The Reset Workspace question, which also names the Automation panel when that is open. */
export function includeAutomationInWorkspaceReset(
  summary: WorkspaceResetSummary | null,
  automationPanelCollapsed: boolean,
): WorkspaceResetSummary | null {
  if (automationPanelCollapsed) {
    return summary;
  }

  if (summary) {
    return {
      ...summary,
      body: summary.body.replace(
        ' The current document, layers, and history stay unchanged.',
        ' This will also collapse the Automation panel. The current document, layers, and history stay unchanged.',
      ),
    };
  }

  return {
    body: 'Reset workspace layout? This will collapse the Automation panel. The current document, layers, and history stay unchanged.',
    collapsedPanelCount: 0,
    collapsedPanelLabels: [],
    confirmLabel: 'Reset Workspace',
    hiddenPanelLabels: [],
    restoresPanelOrder: false,
    expandedPanelCount: 0,
    expandedPanelLabels: [],
    restoresPanelDock: false,
    restoresPanelWidth: false,
    restoresPerfHud: false,
    restoresPixelGrid: false,
    restoresRulers: false,
    restoresGuides: false,
    restoresGuideSnapping: false,
    restoresEssentialPanel: false,
    restoresEffectComparison: false,
    restoresEffectComparisonSplit: false,
    title: 'Reset Workspace',
  };
}
