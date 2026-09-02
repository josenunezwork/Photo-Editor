// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ui/panels/ColorPanel', () => ({
  ColorPanel: () => <div>Color content</div>,
}));
vi.mock('@/ui/panels/HistoryPanel', () => ({
  HistoryPanel: () => <div>History content</div>,
}));
vi.mock('@/ui/panels/LayersPanel', () => ({
  LayersPanel: () => <div>Layers content</div>,
}));
vi.mock('@/ui/panels/NavigatorPanel', () => ({
  NavigatorPanel: () => <div>Navigator content</div>,
}));
vi.mock('@/ui/panels/PropertiesPanel', () => ({
  PropertiesPanel: () => <div>Inspector content</div>,
}));
vi.mock('@/ui/panels/ScopesPanel', () => ({
  ScopesPanel: () => <div>Scopes content</div>,
}));
vi.mock('@/ui/panels/AutomationPanel', () => ({
  AutomationPanel: () => <div>Automation content</div>,
}));
vi.mock('@/ui/panels/ProjectPanel', () => ({
  ProjectPanel: () => <div>Project content</div>,
}));

import { PanelDock } from './PanelDock';
import { AUTOMATION_PANEL_COMMAND_EVENT } from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PanelDock automation focus routing', () => {
  it('leaves dock state and focus alone when the dedicated Agent workspace owns a focus command', async () => {
    useEditorStore.setState({
      experienceMode: 'pro',
      collapsedPanels: {
        ...useEditorStore.getState().collapsedPanels,
        layers: false,
      },
    });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );
    const launcher = document.createElement('button');
    launcher.textContent = 'Command launcher';
    document.body.append(launcher);
    launcher.focus();
    const splitBefore = document
      .querySelector('[data-pro-dock-split-handle="true"]')
      ?.getAttribute('aria-valuenow');

    window.dispatchEvent(
      new CustomEvent(AUTOMATION_PANEL_COMMAND_EVENT, {
        detail: { command: 'focus' },
      }),
    );

    await waitFor(() => expect(document.activeElement).toBe(launcher));
    expect(
      document
        .querySelector('[data-pro-dock-split-handle="true"]')
        ?.getAttribute('aria-valuenow'),
    ).toBe(splitBefore);
    expect(useEditorStore.getState().collapsedPanels).toEqual(
      expect.objectContaining({
        layers: false,
      }),
    );
    launcher.remove();
  });

  it('still reveals the Automation panel for the distinct show command', async () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    window.dispatchEvent(
      new CustomEvent(AUTOMATION_PANEL_COMMAND_EVENT, {
        detail: { command: 'show' },
      }),
    );
    expect(await screen.findByText('Automation content')).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: /^Collapse Automation panel\./ })
        .getAttribute('aria-expanded'),
    ).toBe('true');
  });
});
