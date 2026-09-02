import { describe, expect, it } from 'vitest';

import { PANEL_DOCK_DEFAULT_WIDTH, type PanelDockPanelId } from '@/lib/shell/panelDock';
import { workspaceSummaryPayload, type WorkspaceSummaryInput } from './workspaceSummary';

const defaultCollapsedPanels: Record<PanelDockPanelId, boolean> = {
  layers: false,
  properties: false,
  history: false,
  color: false,
  scopes: true,
  navigator: true,
  channels: true,
  project: true,
};

function makeInput(overrides: Partial<WorkspaceSummaryInput> = {}): WorkspaceSummaryInput {
  return {
    collapsedPanels: defaultCollapsedPanels,
    experienceMode: 'pro',
    panelWidth: PANEL_DOCK_DEFAULT_WIDTH,
    showPanels: true,
    showPixelGrid: false,
    showRulers: true,
    showPerfHud: false,
    showGuides: true,
    snapToGuides: true,
    ...overrides,
  };
}

describe('workspaceSummaryPayload', () => {
  it('formats the default workspace layout for handoff notes', () => {
    expect(workspaceSummaryPayload(makeInput())).toEqual({
      successMessage: 'Copied workspace summary.',
      text: [
        'Workspace summary',
        'Experience: Pro',
        'Panel dock: Shown',
        'Panel width: 288 px',
        'Expanded panels: Layers, Inspector, History, Color',
        'Collapsed panels: Scopes, Navigator, Channels, Project',
        'Focused panel: None',
        'Reset drift: None',
        'Rulers: On',
        'Guides: On',
        'Guide snapping: On',
        'Effects comparison: Off',
        'Pixel grid: Off',
        'Performance HUD: Hidden',
      ].join('\n'),
    });
  });

  it('keeps Pro panel reporting independent from the remembered Essentials tab', () => {
    const payload = workspaceSummaryPayload(makeInput({ activeEssentialPanel: 'color' }));

    expect(payload.text).toContain('Expanded panels: Layers, Inspector, History, Color');
    expect(payload.text).toContain('Collapsed panels: Scopes, Navigator, Channels, Project');
    expect(payload.text).toContain('Focused panel: None');
    expect(payload.text).not.toContain('Focus Dock panel:');
    expect(payload.text).toContain('Reset drift: None');
  });

  it('calls out customized workspace chrome and panel width', () => {
    const payload = workspaceSummaryPayload(makeInput({
      collapsedPanels: {
        layers: true,
        properties: true,
        history: true,
        color: true,
        scopes: false,
        navigator: false,
        channels: false,
        project: true,
      },
      panelWidth: 352,
      showPanels: false,
      showPixelGrid: true,
      showRulers: false,
      showPerfHud: true,
    }));

    expect(payload.text).toBe([
      'Workspace summary',
      'Experience: Pro',
      'Panel dock: Hidden',
      'Panel width: 352 px (default 288 px)',
      'Expanded panels: Scopes, Navigator, Channels',
      'Collapsed panels: Layers, Inspector, History, Color, Project',
      'Focused panel: None',
      'Reset drift: show dock; restore width; expand Layers, Inspector, History, Color; collapse Scopes, Navigator, Channels; show rulers; hide pixel grid; hide performance HUD',
      'Rulers: Off',
      'Guides: On',
      'Guide snapping: On',
      'Effects comparison: Off',
      'Pixel grid: On',
      'Performance HUD: Shown',
    ].join('\n'));
  });

  it('includes guide visibility and snapping in handoff copy and reset drift', () => {
    const payload = workspaceSummaryPayload(makeInput({ showGuides: false, snapToGuides: false }));

    expect(payload.text).toContain('Reset drift: show guides; enable guide snapping');
    expect(payload.text).toContain('Guides: Off');
    expect(payload.text).toContain('Guide snapping: Off');
  });

  it('reports active comparison view state and its reset drift', () => {
    const payload = workspaceSummaryPayload(makeInput({
      compareEffectsEnabled: true,
      compareEffectsSplit: 0.35,
    }));

    expect(payload.text).toContain('Effects comparison: Split · Before 35% / After');
    expect(payload.text).toContain('Reset drift: turn off effects comparison; center effects comparison split');

    expect(workspaceSummaryPayload(makeInput({
      compareEffectsEnabled: true,
      compareEffectsPeek: true,
      compareEffectsSplit: 0.35,
    })).text).toContain('Effects comparison: Before effects peek · split 35% retained');

    expect(workspaceSummaryPayload(makeInput({
      compareEffectsEnabled: false,
      compareEffectsPeek: true,
      compareEffectsSplit: 0.35,
    })).text).toContain('Effects comparison: Before effects peek · split 35% retained');
  });

  it('reports the selected Essentials Focus Dock panel without exposing preserved Pro accordion state', () => {
    const payload = workspaceSummaryPayload(makeInput({
      activeEssentialPanel: 'history',
      experienceMode: 'essentials',
      collapsedPanels: {
        layers: false,
        properties: true,
        history: false,
        color: false,
        scopes: false,
        navigator: false,
        channels: false,
        project: false,
      },
    }));

    expect(payload.text).toContain('Experience: Essentials');
    expect(payload.text).toContain('Focus Dock panel: History');
    expect(payload.text).toContain('Reset drift: open Layers in Focus Dock');
    expect(payload.text).not.toContain('Expanded panels:');
    expect(payload.text).not.toContain('Collapsed panels:');
    expect(payload.text).not.toContain('Focused panel:');
    expect(payload.text).not.toContain('Scopes');
    expect(payload.text).not.toContain('Navigator');
  });

  it('defaults legacy Essentials summaries to the Layers Focus Dock tab', () => {
    const payload = workspaceSummaryPayload(makeInput({ experienceMode: 'essentials' }));

    expect(payload.text).toContain('Focus Dock panel: Layers');
    expect(payload.text).toContain('Reset drift: None');
  });

  it('keeps all-expanded and all-collapsed panel lists explicit', () => {
    expect(workspaceSummaryPayload(makeInput({
      collapsedPanels: {
        layers: false,
        properties: false,
        history: false,
        color: false,
        scopes: false,
        navigator: false,
        channels: false,
        project: false,
      },
    })).text).toContain('Collapsed panels: None');

    expect(workspaceSummaryPayload(makeInput({
      collapsedPanels: {
        layers: true,
        properties: true,
        history: true,
        color: true,
        scopes: true,
        navigator: true,
        channels: true,
        project: true,
      },
    })).text).toContain('Expanded panels: None');
  });

  it('calls out the single focused dock panel when visible', () => {
    const payload = workspaceSummaryPayload(makeInput({
      collapsedPanels: {
        layers: true,
        properties: false,
        history: true,
        color: true,
        scopes: true,
        navigator: true,
        channels: true,
        project: true,
      },
    }));

    expect(payload.text).toContain('Expanded panels: Inspector');
    expect(payload.text).toContain('Focused panel: Inspector');
    expect(workspaceSummaryPayload(makeInput({ showPanels: false })).text).toContain('Focused panel: None');
  });
});
