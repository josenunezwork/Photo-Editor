import { describe, expect, it } from 'vitest';

import { DEFAULT_PANEL_DOCK_LAYOUT, PANEL_DOCK_DEFAULT_WIDTH } from '@/lib/shell/panelDock';
import { workspaceResetSummary, type WorkspaceResetState } from './workspaceReset';

const defaultWorkspace: WorkspaceResetState = {
  collapsedPanels: { ...DEFAULT_PANEL_DOCK_LAYOUT.collapsedPanels },
  panelWidth: PANEL_DOCK_DEFAULT_WIDTH,
  showPanels: true,
  showPerfHud: false,
  showPixelGrid: false,
  showRulers: true,
  showGuides: true,
  snapToGuides: true,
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
        scopes: false,
        navigator: false,
        channels: false,
        project: true,
      },
      panelWidth: 360,
      showPanels: false,
      showPerfHud: true,
      showPixelGrid: true,
      showRulers: false,
    })).toEqual({
      body: 'Reset workspace layout? This will show the panel dock, restore panel width to 288 px, expand 1 panel (Layers), collapse 4 panels (Color, Scopes, Navigator, and Channels), show rulers, hide the pixel grid, and hide the performance HUD. The current document, layers, and history stay unchanged.',
      collapsedPanelCount: 1,
      collapsedPanelLabels: ['Layers'],
      confirmLabel: 'Reset Workspace',
      expandedPanelCount: 4,
      expandedPanelLabels: ['Color', 'Scopes', 'Navigator', 'Channels'],
      restoresPanelDock: true,
      restoresPanelWidth: true,
      restoresPerfHud: true,
      restoresPixelGrid: true,
      restoresRulers: true,
      restoresGuides: false,
      restoresGuideSnapping: false,
      restoresEssentialPanel: false,
      restoresEffectComparison: false,
      restoresEffectComparisonSplit: false,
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
    expect(workspaceResetSummary({
      ...defaultWorkspace,
      showPerfHud: true,
    })?.body).toBe(
      'Reset workspace layout? This will hide the performance HUD. The current document, layers, and history stay unchanged.',
    );
  });

  it('summarizes default-collapsed panels that reset will close', () => {
    expect(workspaceResetSummary({
      ...defaultWorkspace,
      collapsedPanels: {
        ...defaultWorkspace.collapsedPanels,
        scopes: false,
      },
    })).toEqual({
      body: 'Reset workspace layout? This will collapse 1 panel (Scopes). The current document, layers, and history stay unchanged.',
      collapsedPanelCount: 0,
      collapsedPanelLabels: [],
      confirmLabel: 'Reset Workspace',
      expandedPanelCount: 1,
      expandedPanelLabels: ['Scopes'],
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
    });
  });

  it('ignores the preserved Pro accordion state in Essentials', () => {
    expect(workspaceResetSummary({
      ...defaultWorkspace,
      experienceMode: 'essentials',
      collapsedPanels: {
        ...defaultWorkspace.collapsedPanels,
        layers: true,
        properties: true,
        history: true,
        color: true,
        navigator: false,
        scopes: false,
      },
    })).toBeNull();
  });

  it('resets a non-default Essentials Focus Dock tab to Layers', () => {
    expect(workspaceResetSummary({
      ...defaultWorkspace,
      experienceMode: 'essentials',
      activeEssentialPanel: 'history',
    })).toEqual({
      body: 'Reset workspace layout? This will open Layers in the Essentials dock. The current document, layers, and history stay unchanged.',
      collapsedPanelCount: 0,
      collapsedPanelLabels: [],
      confirmLabel: 'Reset Workspace',
      expandedPanelCount: 0,
      expandedPanelLabels: [],
      restoresPanelDock: false,
      restoresPanelWidth: false,
      restoresPerfHud: false,
      restoresPixelGrid: false,
      restoresRulers: false,
      restoresGuides: false,
      restoresGuideSnapping: false,
      restoresEssentialPanel: true,
      restoresEffectComparison: false,
      restoresEffectComparisonSplit: false,
      title: 'Reset Workspace',
    });
  });

  it('does not treat the remembered Essentials tab as Pro workspace drift', () => {
    expect(workspaceResetSummary({
      ...defaultWorkspace,
      activeEssentialPanel: 'color',
      experienceMode: 'pro',
    })).toBeNull();
  });

  it('enables reset when only the panel dock width changed', () => {
    expect(workspaceResetSummary({
      ...defaultWorkspace,
      panelWidth: 360,
    })).toEqual({
      body: 'Reset workspace layout? This will restore panel width to 288 px. The current document, layers, and history stay unchanged.',
      collapsedPanelCount: 0,
      collapsedPanelLabels: [],
      confirmLabel: 'Reset Workspace',
      expandedPanelCount: 0,
      expandedPanelLabels: [],
      restoresPanelDock: false,
      restoresPanelWidth: true,
      restoresPerfHud: false,
      restoresPixelGrid: false,
      restoresRulers: false,
      restoresGuides: false,
      restoresGuideSnapping: false,
      restoresEssentialPanel: false,
      restoresEffectComparison: false,
      restoresEffectComparisonSplit: false,
      title: 'Reset Workspace',
    });
  });

  it('summarizes hidden guides and disabled guide snapping', () => {
    expect(workspaceResetSummary({
      ...defaultWorkspace,
      showGuides: false,
      snapToGuides: false,
    })).toMatchObject({
      body: 'Reset workspace layout? This will show guides and enable guide snapping. The current document, layers, and history stay unchanged.',
      restoresGuides: true,
      restoresGuideSnapping: true,
    });
  });

  it('summarizes active effects comparison view state and a moved split', () => {
    expect(workspaceResetSummary({
      ...defaultWorkspace,
      compareEffectsEnabled: true,
      compareEffectsPeek: true,
      compareEffectsSplit: 0.3,
    })).toMatchObject({
      body: 'Reset workspace layout? This will turn off the Before/After effects comparison and center the effects comparison split. The current document, layers, and history stay unchanged.',
      restoresEffectComparison: true,
      restoresEffectComparisonSplit: true,
    });
  });

  it('offers to show hidden annotations', () => {
    expect(workspaceResetSummary({ ...defaultWorkspace, showAnnotations: false })?.body).toBe(
      'Reset workspace layout? This will show annotations. The current document, layers, and history stay unchanged.',
    );
  });

  it('offers to restore a saved panel split in Pro, but not in Essentials where it is not shown', () => {
    expect(workspaceResetSummary({ ...defaultWorkspace, experienceMode: 'pro', hasCustomProSplit: true })?.body).toBe(
      'Reset workspace layout? This will restore the automatic panel split. The current document, layers, and history stay unchanged.',
    );
    expect(workspaceResetSummary({ ...defaultWorkspace, experienceMode: 'essentials', hasCustomProSplit: true })).toBeNull();
  });
});
