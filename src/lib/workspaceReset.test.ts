import { describe, expect, it } from 'vitest';

import { workspaceResetSummary, type WorkspaceResetState } from './workspaceReset';

const defaultWorkspace: WorkspaceResetState = {
  collapsedPanels: {
    layers: false,
    properties: false,
    history: false,
    color: false,
  },
  showPanels: true,
  showPixelGrid: false,
  showRulers: true,
};

describe('workspaceResetSummary', () => {
  it('returns null when the workspace is already at the default layout', () => {
    expect(workspaceResetSummary(defaultWorkspace)).toBeNull();
  });

  it('summarizes hidden panel dock, collapsed panels, hidden rulers, and visible pixel grid', () => {
    expect(workspaceResetSummary({
      collapsedPanels: {
        layers: true,
        properties: false,
        history: true,
        color: false,
      },
      showPanels: false,
      showPixelGrid: true,
      showRulers: false,
    })).toEqual({
      body: 'Reset workspace layout? This will show the panel dock, expand 2 panels (Layers and History), show rulers, and hide the pixel grid. The current document, layers, and history stay unchanged.',
      collapsedPanelCount: 2,
      collapsedPanelLabels: ['Layers', 'History'],
      confirmLabel: 'Reset Workspace',
      restoresPanelDock: true,
      restoresPixelGrid: true,
      restoresRulers: true,
      title: 'Reset Workspace',
    });
  });

  it('keeps the copy compact for a single setting change', () => {
    expect(workspaceResetSummary({
      ...defaultWorkspace,
      showPixelGrid: true,
    })?.body).toBe(
      'Reset workspace layout? This will hide the pixel grid. The current document, layers, and history stay unchanged.',
    );
  });
});
