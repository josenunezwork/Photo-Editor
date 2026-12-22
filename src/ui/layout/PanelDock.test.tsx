// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dockFixture = vi.hoisted(() => ({ control: false, effect: false, secondary: false }));
vi.mock('@/ui/panels/ColorPanel', () => ({
  ColorPanel: () => <div>Color content</div>,
}));
vi.mock('@/ui/panels/HistoryPanel', () => ({
  HistoryPanel: () => <div aria-label="History timeline">History content</div>,
}));
vi.mock('@/ui/panels/LayersPanel', () => ({
  LayersPanel: () => <div>Layers content</div>,
}));
vi.mock('@/ui/panels/NavigatorPanel', () => ({
  NavigatorPanel: () => <div>Navigator content</div>,
}));
vi.mock('@/ui/panels/PropertiesPanel', () => ({
  PropertiesPanel: () => <div data-inspector-primary={dockFixture.secondary ? 'effects-secondary' : 'effects'}><div data-effect-editor={dockFixture.effect ? 'effect' : undefined}>Inspector content{dockFixture.control ? <span role="slider" aria-label="First setting" aria-valuenow={0} tabIndex={0} /> : null}</div></div>,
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
import * as dockReveal from './proPanelDockReveal';
import { AUTOMATION_PANEL_COMMAND_EVENT } from '@/lib/shell/panelDock';
import { persistAutomationPanelCollapsed, proPanelDockHistoryHeight } from '@/lib/shell/panelDockView';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { TooltipProvider } from '@/ui/primitives';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';

beforeEach(() => {
  useEditorStore.setState({
    panelDockFocusGeneration: 0,
    panelDockFocusRequest: null,
  });
});

afterEach(() => {
  dockFixture.control = false;
  dockFixture.effect = false;
  dockFixture.secondary = false;
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Pro dock content reveal', () => {
  it('keeps primary text controls ahead of secondary effects', () => {
    const reveal = vi.spyOn(dockReveal, 'revealProPanelDockTarget');
    dockFixture.effect = true;
    dockFixture.secondary = true;
    localStorage.removeItem('gimpshop:proPanelDockSplit');
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: {
      layers: false, properties: false, history: true, color: true,
      scopes: true, navigator: true, channels: true, project: true,
    } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    expect(reveal).not.toHaveBeenCalled();
    cleanup();
    dockFixture.secondary = false;
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it('gives the default adjustment inspector the remaining group while preserving saved splits', () => {
    localStorage.removeItem('gimpshop:proPanelDockSplit');
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    useEditorStore.getState().addAdjustmentLayer('levels');
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: {
      layers: false, properties: false, history: true, color: true,
      scopes: true, navigator: true, channels: true, project: true,
    } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    const dock = document.querySelector<HTMLElement>('[data-pro-panel-dock]')!;
    // `proPanelDockStackHeight` owns the height once the layer list is measured. Until then an
    // adjustment takes the same unmeasured default as any layer, never a fixed compact stack.
    expect(dock.style.gridTemplateRows).toBe('minmax(298px, 45fr) var(--pro-dock-split-handle-size) minmax(0, 55fr)');
    expect(screen.getByRole('group', { name: 'Adjust and tools' }).dataset.adjustmentPriority).toBe('true');
    cleanup();
    localStorage.setItem('gimpshop:proPanelDockSplit', '63');
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    expect(screen.getByRole('group', { name: 'Adjust and tools' }).dataset.adjustmentPriority).toBeUndefined();
    cleanup();
    useEditorStore.getState().setDocument(null);
    localStorage.removeItem('gimpshop:proPanelDockSplit');
  });

  it('keeps every collapsed Pro panel at its header height, the wrapped Navigator included', () => {
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: {
      layers: false, properties: false, history: true, color: true,
      scopes: true, navigator: true, channels: true, project: true,
    } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    for (const title of ['History', 'Color', 'Scopes', 'Navigator', 'Channels', 'Project']) {
      const header = screen.getByRole('button', { name: new RegExp('^Expand ' + title + ' panel') });
      // Without `shrink-0` a flex group crushes a collapsed section to nothing and the next header covers it.
      expect(header.closest('section')?.className, title).toContain('shrink-0');
    }
  });

  it('opens History in its own scroll area while retaining Layers', () => {
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: {
      layers: false, properties: false, history: true, color: true,
      scopes: true, navigator: true, channels: true, project: true,
    } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    const layers = screen.getByRole('region', { name: 'Layers' });
    layers.scrollTop = 100;
    fireEvent.click(screen.getByRole('button', { name: /^Expand History panel/ }));
    const history = screen.getByRole('region', { name: 'History' });
    expect(history).not.toBe(layers);
    expect(history.className).toContain('overflow-y-auto');
    expect(layers.scrollTop).toBe(100);
    expect(layers.parentElement?.className).toContain('min-h-[216px]');
  });

  it('keeps three History rows and its counters line below Layers at the default split and at both divider extremes', () => {
    localStorage.removeItem('gimpshop:proPanelDockSplit');
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: {
      layers: false, properties: false, history: false, color: true,
      scopes: true, navigator: true, channels: true, project: true,
    } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    const reserve = proPanelDockHistoryHeight(40, 15);
    const history = () => screen.getByRole('region', { name: 'History' }).closest('section')!;
    expect(history().style.height).toBe(reserve + 'px');
    expect(history().className).toContain('shrink-0');
    const separator = screen.getByRole('separator', { name: /^Resize panel groups/ });
    for (const key of ['Home', 'End']) {
      fireEvent.keyDown(separator, { key });
      // A placed divider moves Layers' rows, never History's: no 2:1 flex share of the stack.
      expect(history().style.height, key).toBe(reserve + 'px');
      expect(history().className, key).toContain('shrink-0');
      const grid = history().closest<HTMLElement>('[data-pro-dock-group="stack"]')!.parentElement!;
      expect(grid.style.gridTemplateRows, key).toMatch(new RegExp('^minmax\\(' + (216 + reserve + 37 + 8) + 'px, '));
    }
    localStorage.removeItem('gimpshop:proPanelDockSplit');
  });

  it('never leaves the Inspector scrolled sideways', () => {
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: {
      layers: false, properties: false, history: true, color: true,
      scopes: true, navigator: true, channels: true, project: true,
    } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    const viewport = screen.getByRole('region', { name: 'Adjust' });
    const group = viewport.closest<HTMLElement>('[data-pro-dock-group="inspector"]')!;
    expect(group.className).toContain('overflow-x-hidden');
    for (const scroller of [viewport, group]) {
      scroller.scrollLeft = 40;
      fireEvent.scroll(scroller);
      expect(scroller.scrollLeft).toBe(0);
    }
    const layers = screen.getByRole('region', { name: 'Layers' });
    layers.scrollLeft = 40;
    fireEvent.scroll(layers);
    expect(layers.scrollLeft).toBe(40);
  });

  it('temporarily folds History for Color and lets its header reclaim the space', () => {
    localStorage.removeItem('gimpshop:proPanelDockSplit');
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: {
      layers: false, properties: false, history: false, color: false,
      scopes: true, navigator: true, channels: true, project: true,
    } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    expect(screen.queryByRole('region', { name: 'History' })).toBeNull();
    expect(useEditorStore.getState().collapsedPanels.history).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /^Expand History panel/ }));
    expect(screen.getByRole('region', { name: 'History' }).hidden).toBe(false);
    expect(useEditorStore.getState().collapsedPanels.color).toBe(true);
    expect(useEditorStore.getState().collapsedPanels.history).toBe(false);
  });

  it('starts Inspector at its first section when the selected layer changes', () => {
    dockFixture.secondary = true;
    localStorage.removeItem('gimpshop:proPanelDockSplit');
    useEditorStore.setState({ experienceMode: 'pro', activeLayerId: 'first' });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    const viewport = document.querySelector<HTMLElement>('[data-pro-dock-scroll="inspector"]')!;
    viewport.scrollTop = 300;
    act(() => useEditorStore.setState({ activeLayerId: 'second' }));
    expect(viewport.scrollTop).toBe(0);
  });

  it('lands on the first control of an adjustment that was just added, not on its region', async () => {
    const seeded = createBlankDocument(40, 30);
    dockFixture.effect = true;
    dockFixture.control = true;
    useEditorStore.setState({
      experienceMode: 'pro', document: seeded, activeLayerId: seeded.layers[0]!.id, selectedEffectId: 'effect',
      collapsedPanels: { ...useEditorStore.getState().collapsedPanels, properties: false },
    });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    act(() => useEditorStore.getState().requestPanelDockFocus('properties', {
      kind: 'effect', documentId: seeded.id, layerId: seeded.layers[0]!.id, nodeId: 'effect', firstControl: true,
    }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('slider', { name: 'First setting' })));
    expect(useEditorStore.getState().panelDockFocusRequest).toBeNull();
    act(() => useEditorStore.getState().setDocument(null));
  });

  it('returns the inspector to its top when Undo takes the last adjustment away', () => {
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    act(() => useEditorStore.getState().addEffectToActiveLayer('vibrance'));
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: { ...useEditorStore.getState().collapsedPanels, properties: false } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    const viewport = document.querySelector<HTMLElement>('[data-pro-dock-scroll="inspector"]')!;
    viewport.scrollTop = 300;
    act(() => useEditorStore.getState().undo());
    expect(viewport.scrollTop).toBe(0);
    act(() => useEditorStore.getState().setDocument(null));
  });

  it('reveals a panel opened from an entirely collapsed group', () => {
    const reveal = vi.spyOn(dockReveal, 'revealProPanelDockTarget');
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: {
      layers: true, properties: false, history: true, color: true,
      scopes: true, navigator: true, channels: true, project: true,
    } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    expect(reveal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Expand Color panel/ }));
    expect(reveal).not.toHaveBeenCalled();
    expect(screen.getByRole('region', { name: 'Color' })).toBeTruthy();
  });

  function stubDockGeometry(groupHeight = 400) {
    // jsdom has no layout: put the scrolling group at 0-400 px and every panel section below it.
    const rect = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 288, width: 288, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-pro-dock-group')) return rect(0, groupHeight);
      if (this.tagName === 'SECTION') return rect(620, 240);
      return rect(0, 0);
    });
    // The dock fills the window below the menu bar; the lower group is 400 px at 1440 x 900, 300 at 1280 x 720.
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('data-pro-dock-group') === 'inspector') return groupHeight;
      if (this.hasAttribute('data-pro-panel-dock')) return groupHeight === 400 ? 820 : 640;
      return 0;
    });
  }

  const LOWER_TOOLS_COLLAPSED = {
    layers: false, properties: false, history: true, color: true,
    scopes: true, navigator: true, channels: true, project: true,
  };

  it('scrolls a panel opened from the Window menu into view', () => {
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: { ...LOWER_TOOLS_COLLAPSED } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    stubDockGeometry();
    const reveal = vi.spyOn(dockReveal, 'revealProPanelDockTarget');
    // Window ▸ Panels ▸ Channels on a collapsed panel calls the store's toggle (MenuBar openProPanel).
    act(() => useEditorStore.getState().togglePanel('channels'));
    const header = screen.getByRole('button', { name: /^Collapse Channels panel/ });
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(reveal.mock.calls[0][1]).toBe(header.closest('section'));
    expect((reveal.mock.calls[0][0] as HTMLElement).getAttribute('data-pro-dock-group')).toBe('inspector');
  });

  it('gives Go to Panel room and a full reveal when the panel was already open', async () => {
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: { ...LOWER_TOOLS_COLLAPSED, navigator: false } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    stubDockGeometry();
    const reveal = vi.spyOn(dockReveal, 'revealProPanelDockTarget');
    act(() => useEditorStore.getState().requestPanelDockFocus('navigator'));
    const header = screen.getByRole('button', { name: /^Collapse Navigator panel/ });
    await waitFor(() => expect(document.activeElement).toBe(header));
    const section = header.closest('section')!;
    expect(section.style.height).toMatch(/^\d+px$/);
    expect(reveal.mock.calls.some(([, target]) => target === section)).toBe(true);
  });

  it('keeps the second panel opened from Window > Panels open, at 1440 x 900 and 1280 x 720', () => {
    for (const groupHeight of [400, 300]) {
      useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: { ...LOWER_TOOLS_COLLAPSED } });
      render(<TooltipProvider><PanelDock /></TooltipProvider>);
      stubDockGeometry(groupHeight);
      act(() => useEditorStore.getState().togglePanel('channels'));
      expect(screen.getByRole('button', { name: /^Collapse Channels panel/ })).toBeTruthy();
      act(() => useEditorStore.getState().togglePanel('scopes'));
      // Scopes stays open at its usable height; Channels, below it, gave up its room.
      const scopes = screen.getByRole('button', { name: /^Collapse Scopes panel/ }).closest('section')!;
      expect(scopes.style.height).toBe('205px');
      expect(screen.getByRole('button', { name: /^Expand Channels panel/ })).toBeTruthy();
      expect(useEditorStore.getState().collapsedPanels).toEqual(expect.objectContaining({ scopes: false, channels: true }));
      // Every open lower panel has a working height, so none falls back to its own size below the fold.
      const group = document.querySelector('[data-pro-dock-group="inspector"]')!;
      const open = Array.from(group.querySelectorAll<HTMLElement>(':scope > section'))
        .filter(section => section.querySelector('button[aria-label^="Collapse"]'));
      expect(open.length).toBe(2);
      for (const section of open) expect(section.style.height).toMatch(/^\d+px$/);
      cleanup();
    }
  });

  it('does not scroll for a panel opened from its own dock header, or several at once', () => {
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: { ...LOWER_TOOLS_COLLAPSED } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    stubDockGeometry();
    const reveal = vi.spyOn(dockReveal, 'revealProPanelDockTarget');
    fireEvent.click(screen.getByRole('button', { name: /^Expand Navigator panel/ }));
    expect(screen.getByRole('button', { name: /^Collapse Navigator panel/ })).toBeTruthy();
    act(() => useEditorStore.getState().setAllPanelsCollapsed(false));
    expect(reveal).not.toHaveBeenCalled();
  });

  it('reveals the default effect editor but respects an explicitly saved split', () => {
    const reveal = vi.spyOn(dockReveal, 'revealProPanelDockTarget');
    dockFixture.effect = true;
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: {
      layers: false, properties: false, history: true, color: true,
      scopes: true, navigator: true, channels: true, project: true,
    } });
    localStorage.setItem('gimpshop:proPanelDockSplit', '63');
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    expect(screen.getByRole('separator', { name: /Resize panel groups/ }).getAttribute('aria-valuenow')).toBe('63');
    expect(reveal).not.toHaveBeenCalled();
    cleanup();
    localStorage.removeItem('gimpshop:proPanelDockSplit');
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(reveal.mock.calls[0][1].dataset.effectEditor).toBe('effect');
  });

  it('resets a saved divider to the automatic layout on double-click', () => {
    localStorage.setItem('gimpshop:proPanelDockSplit', '30');
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: { ...LOWER_TOOLS_COLLAPSED } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    const dock = document.querySelector<HTMLElement>('[data-pro-panel-dock]')!;
    expect(dock.dataset.proDockCustomSplit).toBe('true');
    fireEvent.doubleClick(screen.getByRole('separator', { name: /Resize panel groups/ }));
    expect(dock.dataset.proDockCustomSplit).toBe('false');
    expect(localStorage.getItem('gimpshop:proPanelDockSplit')).toBeNull();
  });

  it('keeps every upper header and the Layers footer above a saved divider', () => {
    // 28% of the 588 px a 1280 x 720 dock shares is 165 px: less than Layers' 216 px floor plus two headers.
    localStorage.setItem('gimpshop:proPanelDockSplit', '28');
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: { ...LOWER_TOOLS_COLLAPSED } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    const dock = document.querySelector<HTMLElement>('[data-pro-panel-dock]')!;
    expect(dock.style.gridTemplateRows).toBe('minmax(298px, 28fr) var(--pro-dock-split-handle-size) minmax(0, 72fr)');
    act(() => useEditorStore.setState({ collapsedPanels: { ...LOWER_TOOLS_COLLAPSED, history: false, color: false } }));
    // An open History beside Layers keeps its three rows and counters line: 216 + 192 + 84.
    expect(dock.style.gridTemplateRows).toBe(`minmax(${216 + proPanelDockHistoryHeight(40, 15) + 84 + 8}px, 28fr) var(--pro-dock-split-handle-size) minmax(0, 72fr)`);
    localStorage.removeItem('gimpshop:proPanelDockSplit');
  });

  it('keeps Automation open when it is opened beside an open Scopes panel', () => {
    persistAutomationPanelCollapsed(true);
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: { ...LOWER_TOOLS_COLLAPSED } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    stubDockGeometry(300);
    fireEvent.click(screen.getByRole('button', { name: /^Expand Scopes panel/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Expand Automation panel/ }));
    // Automation gets the room; Scopes, below it, gives way, as for any other lower panel.
    expect(screen.getByRole('button', { name: /^Collapse Automation panel/ }).getAttribute('aria-expanded')).toBe('true');
    expect(useEditorStore.getState().collapsedPanels.scopes).toBe(true);
    persistAutomationPanelCollapsed(true);
  });

  it('opens History from Window > Panels and Go to Panel while Color is open', () => {
    localStorage.removeItem('gimpshop:proPanelDockSplit');
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: { ...LOWER_TOOLS_COLLAPSED, color: false } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    // Window ▸ Panels ▸ History calls the store's toggle; History wins and Color closes.
    act(() => useEditorStore.getState().togglePanel('history'));
    expect(screen.getByRole('region', { name: 'History' }).hidden).toBe(false);
    expect(useEditorStore.getState().collapsedPanels).toEqual(expect.objectContaining({ history: false, color: true }));
    cleanup();
    // Go to Panel on a History already open but folded under Color asks for focus on it.
    useEditorStore.setState({ collapsedPanels: { ...LOWER_TOOLS_COLLAPSED, history: false, color: false } });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    expect(screen.queryByRole('region', { name: 'History' })).toBeNull();
    act(() => useEditorStore.getState().requestPanelDockFocus('history'));
    expect(screen.getByRole('region', { name: 'History' }).hidden).toBe(false);
    expect(useEditorStore.getState().collapsedPanels.color).toBe(true);
  });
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

describe('Essentials dock beside Ask', () => {
  afterEach(() => { useAgentWorkspaceStore.setState({ sharedRowAvailable: false, askDockExpanded: false }); });

  it('folds back to the rail from its own tab row and hands focus to the rail seat for the open panel', async () => {
    useEditorStore.setState({ experienceMode: 'essentials' });
    useAgentWorkspaceStore.setState({ sharedRowAvailable: true, askDockExpanded: true });
    act(() => { useEditorStore.getState().focusPanel('history'); });
    render(<TooltipProvider><button type="button" data-ask-panel-rail-button="history">rail history</button><PanelDock /></TooltipProvider>);
    const fold = screen.getByRole('button', { name: 'Hide Panels' });
    // Beside the tablist, never inside it, and the four tabs keep their order.
    expect(fold.closest('[role="tablist"]')).toBeNull();
    expect(screen.getAllByRole('tab').map(tab => tab.getAttribute('data-essential-panel-tab'))).toEqual(['layers', 'properties', 'history', 'color']);
    fireEvent.click(fold);
    expect(useAgentWorkspaceStore.getState().askDockExpanded).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'rail history' })));
  });

  it('has no fold button when the dock is not an unfolded rail', () => {
    useEditorStore.setState({ experienceMode: 'essentials' });
    for (const state of [{ sharedRowAvailable: false, askDockExpanded: true }, { sharedRowAvailable: true, askDockExpanded: false }]) {
      useAgentWorkspaceStore.setState(state);
      render(<TooltipProvider><PanelDock /></TooltipProvider>);
      expect(screen.queryByRole('button', { name: 'Hide Panels' })).toBeNull();
      cleanup();
    }
  });
});

describe('PanelDock explicit focus requests', () => {
  it('focuses the requested expanded Pro header after the panel state is rendered', async () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    act(() => {
      const state = useEditorStore.getState();
      state.focusPanel('navigator');
      state.requestPanelDockFocus('navigator');
    });

    const header = screen.getByRole('button', { name: /^Collapse Navigator panel\./ });
    await waitFor(() => expect(document.activeElement).toBe(header));
    expect(useEditorStore.getState().panelDockFocusRequest).toBeNull();
  });

  it('focuses the selected Essentials tab without mutating the stored Pro accordion', async () => {
    useEditorStore.setState({ experienceMode: 'essentials' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    act(() => {
      const state = useEditorStore.getState();
      state.focusPanel('history');
      state.requestPanelDockFocus('history');
    });

    const tab = screen.getByRole('tab', { name: /^History panel\./ });
    await waitFor(() => expect(document.activeElement).toBe(tab));
    expect(useEditorStore.getState().panelDockFocusRequest).toBeNull();
  });

  it('waits for a formerly inert dock before focusing and acknowledging its request', async () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    const { rerender } = render(
      <div aria-hidden="true">
        <TooltipProvider>
          <PanelDock />
        </TooltipProvider>
      </div>,
    );

    act(() => {
      const state = useEditorStore.getState();
      state.focusPanel('navigator');
      state.requestPanelDockFocus('navigator');
    });

    const header = screen.getByRole('button', { name: /^Collapse Navigator panel\./, hidden: true });
    await waitFor(() => expect(useEditorStore.getState().panelDockFocusRequest).not.toBeNull());
    expect(document.activeElement).not.toBe(header);

    rerender(
      <div>
        <TooltipProvider>
          <PanelDock />
        </TooltipProvider>
      </div>,
    );

    await waitFor(() => expect(document.activeElement).toBe(header));
    expect(useEditorStore.getState().panelDockFocusRequest).toBeNull();
  });

  it('cancels a focus request that becomes unavailable after a mode switch', async () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    act(() => {
      useEditorStore.getState().focusPanel('navigator');
      useEditorStore.getState().requestPanelDockFocus('navigator');
      useEditorStore.getState().setExperienceMode('essentials');
    });

    await waitFor(() => expect(useEditorStore.getState().panelDockFocusRequest).toBeNull());
  });

  it('cancels a focus request that a later accordion change supersedes', async () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    act(() => {
      useEditorStore.getState().focusPanel('history');
      useEditorStore.getState().requestPanelDockFocus('history');
      useEditorStore.getState().togglePanel('history');
    });

    await waitFor(() => expect(useEditorStore.getState().panelDockFocusRequest).toBeNull());
  });

  it('does not let an older acknowledgement consume a replacement request', async () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    act(() => {
      useEditorStore.getState().focusPanel('layers');
      useEditorStore.getState().requestPanelDockFocus('layers');
      const first = useEditorStore.getState().panelDockFocusRequest;
      useEditorStore.getState().focusPanel('history');
      useEditorStore.getState().requestPanelDockFocus('history');
      useEditorStore.getState().acknowledgePanelDockFocus(first!.generation);
    });

    const header = screen.getByRole('button', { name: /^Collapse History panel\./ });
    await waitFor(() => expect(document.activeElement).toBe(header));
    expect(useEditorStore.getState().panelDockFocusRequest).toBeNull();
  });
});

describe('PanelDock panel header show-only gesture', () => {
  function renderProDockWithEveryPanelOpen(): void {
    useEditorStore.setState({ experienceMode: 'pro' });
    act(() => {
      useEditorStore.getState().setAllPanelsCollapsed(false);
    });
    persistAutomationPanelCollapsed(true);
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );
  }

  const EVERY_PANEL_OPEN = {
    layers: false,
    properties: false,
    history: false,
    color: false,
    scopes: false,
    navigator: false,
    channels: false,
    project: false,
  };

  it('shows only the Automation panel when its header is Option-clicked', async () => {
    renderProDockWithEveryPanelOpen();

    fireEvent.click(screen.getByRole('button', { name: /^Expand Automation panel\./ }), { altKey: true });

    // The shared header tooltip promises this on all eight headers; Automation
    // is the one that used to ignore it.
    expect(await screen.findByText('Automation content')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /^Collapse Automation panel\./ }).getAttribute('aria-expanded'),
    ).toBe('true');
    expect(useEditorStore.getState().collapsedPanels).toEqual({
      layers: true,
      properties: true,
      history: true,
      color: true,
      scopes: true,
      navigator: true,
      channels: true,
      project: true,
    });
  });

  it('leaves every other panel alone on a plain Automation header click', async () => {
    renderProDockWithEveryPanelOpen();
    // A lower group tall enough for every panel: Automation needs no room from its neighbours.
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('data-pro-dock-group') === 'inspector' ? 5000 : 0;
    });

    fireEvent.click(screen.getByRole('button', { name: /^Expand Automation panel\./ }));

    expect(await screen.findByText('Automation content')).toBeTruthy();
    expect(useEditorStore.getState().collapsedPanels).toEqual(EVERY_PANEL_OPEN);
  });
});

describe('PanelDock group scrolling chrome', () => {
  it('keeps the first Pro layout focused on Layers and Inspector while History and Color remain direct headers', () => {
    useEditorStore.setState({
      collapsedPanels: {
        layers: false,
        properties: false,
        history: true,
        color: true,
        scopes: true,
        navigator: true,
        channels: true,
        project: true,
      },
      experienceMode: 'pro',
    });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    expect(screen.getByRole('button', { name: /^Collapse Layers panel\./ }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: /^Collapse Adjust panel\./ }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: /^Expand History panel\./ }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('button', { name: /^Expand Color panel\./ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('names all three panels the stack group actually contains', () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    const group = screen.getByRole('group', { name: 'Layers, History and Color' });
    // Layers, History and Color all live here; the latter two stay one header away.
    expect(group.getAttribute('data-pro-dock-group')).toBe('stack');
    expect(document.getElementById(group.getAttribute('aria-describedby') ?? '')?.textContent)
      .toBe('Layers, History and Color stay visible while you use the Adjust panel');
  });

  it('keeps every Pro panel header pinned to the top of its group viewport', () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    const headers = Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-expanded]'))
      .map((toggle) => toggle.closest('header'));
    // Eight dock panels plus Automation.
    expect(headers).toHaveLength(9);

    for (const header of headers) {
      if (!header) throw new Error('Expected every panel toggle to sit in a header');
      // A header that scrolls away with its own body hides the collapsed
      // panels stacked beneath it; the wash has to stay opaque under it.
      expect(header.className).toContain('sticky');
      expect(header.className).toContain('top-0');
      expect(header.className).toContain('z-10');
      expect(header.className).toContain('bg-panel-raised');
      expect(header.className).toContain('border-b');
    }
  });

  it('keeps the group viewport from parking a newly focused control under that header', () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    const viewports = Array.from(document.querySelectorAll('[data-pro-dock-scroll]'));
    expect(viewports.length).toBeGreaterThan(0);

    for (const viewport of viewports) {
      // The header is outside the body viewport, so focus cannot scroll under it.
      expect(viewport.className).toContain('overflow-y-auto');
      expect(viewport.parentElement?.querySelector('header')?.contains(viewport)).toBe(false);
    }
  });

  it('pins the Essentials viewport as the instance that needs no scroll padding', () => {
    useEditorStore.setState({ experienceMode: 'essentials', activeEssentialPanel: 'layers' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    // Checked in the same pass and deliberately left alone: Essentials renders
    // the panel bodies straight into the tab content with no `Panel` wrapper,
    // so `PanelHeader` — the only `sticky` element in the dock — never renders
    // here and there is nothing for a focused control to hide under. If a
    // sticky header ever arrives in this viewport, this assertion is the one
    // that has to change with it.
    const viewports = Array.from(document.querySelectorAll('[data-essential-panel-scroll]'));
    expect(viewports).toHaveLength(4);
    for (const viewport of viewports) {
      expect(viewport.querySelector('header.sticky')).toBeNull();
    }
  });
});

describe('Essentials focus dock chrome', () => {
  it('names the active panel once and keeps the keyboard hint announced', () => {
    useEditorStore.setState({ experienceMode: 'essentials', activeEssentialPanel: 'layers' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    const dock = document.querySelector('[data-essential-focus-dock="true"]');
    expect(dock).toBeTruthy();
    // The active tab already carries the label, the count badge, the tooltip
    // and the accessible name; a header 40px below repeated all of it in a
    // 288px column where layer names truncate at about ten characters.
    expect(screen.getAllByText('Layers')).toHaveLength(1);
    expect(dock?.querySelector('header')).toBeNull();
    expect(screen.queryByText('Focus dock')).toBeNull();

    const tabList = screen.getByRole('tablist', { name: 'Essentials panels' });
    const hintId = tabList.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(hintId)?.textContent).toBe('Arrow keys switch panels');
    expect(screen.getByText('Arrow keys switch panels').className).toContain('sr-only');
  });

  // E2-3: tabs are icon + label with an underline on the active one. Counts moved out of a badge into the
  // tooltip and the accessible name, so nothing on a tab is smaller than 11px.
  it('carries a tab count in its accessible name and never draws a badge', () => {
    useEditorStore.getState().setDocument(createBlankDocument(20, 10, 'Badges'));
    useEditorStore.setState({
      activeEssentialPanel: 'layers',
      experienceMode: 'essentials',
      history: createHistoryState(),
      recentColors: [],
      savedColors: [],
    });
    const view = render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    const tab = (panel: string) => document.querySelector('[data-essential-panel-tab="' + panel + '"]');
    const hasBadge = (panel: string) => tab(panel)?.querySelector('span[aria-hidden="true"].absolute:not(.bottom-0)') !== null;

    for (const panel of ['layers', 'properties', 'history', 'color']) {
      expect(hasBadge(panel), panel + ' draws no badge').toBe(false);
      expect(tab(panel)?.className, panel + ' type floor').not.toMatch(/text-\[(8|9|10)px\]/u);
    }
    expect(tab('layers')?.textContent).toBe('Layers');
    expect(tab('layers')?.getAttribute('aria-label')).toMatch(/^Layers panel\. .*1/u);
    expect(tab('properties')?.getAttribute('aria-label')).toContain('Raster');
    expect(document.body.textContent).not.toContain('0/0');
    expect(tab('history')?.getAttribute('aria-label')).toMatch(/^History panel\. 0 undo steps and 0 redo steps/u);
    expect(tab('color')?.getAttribute('aria-label')).toBe('Color panel. 0 palette colors and 0 recent colors');
    expect(tab('layers')?.querySelector('span.absolute.bottom-0')?.className).toContain('group-aria-selected:bg-accent');

    act(() => useEditorStore.setState({ recentColors: ['#112233'] }));
    expect(tab('color')?.getAttribute('aria-label')).toContain('1 recent color');
    view.unmount();

    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ recentColors: [] });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );
    expect(tab('layers')?.getAttribute('aria-label')).toBe('Layers panel. No document open');
  });

  it('keeps the data attributes the docs screenshots and e2e specs target', () => {
    useEditorStore.setState({ experienceMode: 'essentials', activeEssentialPanel: 'layers' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    const dock = document.querySelector('[data-essential-focus-dock="true"]');
    expect(dock?.getAttribute('data-essential-panel')).toBe('layers');
    expect(dock?.getAttribute('data-experience-mode')).toBe('essentials');
    expect(document.querySelectorAll('[data-essential-panel-tab]')).toHaveLength(4);
    expect(document.querySelectorAll('[data-essential-panel-content]')).toHaveLength(4);
    // The strip is one Tab stop and the next is inside the panel, not the panel's frame.
    for (const content of document.querySelectorAll('[data-essential-panel-content]')) expect(content.getAttribute('tabindex')).toBe('-1');
  });

  it('exposes both dock roots as the same skip target', () => {
    // "Skip to panels" is one anchor and the dock has two roots, one per
    // experience mode. Only one is ever mounted, so the id resolves in both and
    // is never duplicated; the tabindex is what lets the browser's own in-page
    // jump actually move focus there.
    useEditorStore.setState({ experienceMode: 'pro' });
    const pro = render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    expect(document.querySelectorAll('#editor-panel-dock')).toHaveLength(1);
    const proDock = document.querySelector('#editor-panel-dock');
    expect(proDock?.getAttribute('tabindex')).toBe('-1');
    expect(proDock?.getAttribute('data-pro-panel-dock')).toBe('split');
    pro.unmount();

    useEditorStore.setState({ experienceMode: 'essentials', activeEssentialPanel: 'layers' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    expect(document.querySelectorAll('#editor-panel-dock')).toHaveLength(1);
    const essentialsDock = document.querySelector('#editor-panel-dock');
    expect(essentialsDock?.getAttribute('tabindex')).toBe('-1');
    expect(essentialsDock?.getAttribute('data-essential-focus-dock')).toBe('true');
    // `<aside>` is the `complementary` landmark: an unnamed one is an anonymous
    // row in a screen reader's landmark list, so it carries the same kind of
    // name as the Pro dock it replaces.
    expect(screen.getByRole('complementary', { name: 'Essentials workspace panel dock' })).toBeTruthy();
  });

  it('keeps up, down, Delete and Backspace on a focused panel tab away from the canvas', async () => {
    useEditorStore.setState({ experienceMode: 'essentials', activeEssentialPanel: 'layers' });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );
    const layersTab = document.querySelector<HTMLElement>('[data-essential-panel-tab="layers"]')!;
    layersTab.focus();
    // The canvas nudge and Clear both bail on defaultPrevented.
    const reached: string[] = [];
    const canvas = (event: KeyboardEvent) => { if (!event.defaultPrevented) reached.push(event.key); };
    window.addEventListener('keydown', canvas);
    try {
      for (const key of ['ArrowUp', 'ArrowDown', 'Delete', 'Backspace']) {
        expect(fireEvent.keyDown(layersTab, { key }), key).toBe(false);
        expect(fireEvent.keyDown(layersTab, { key, shiftKey: true }), 'Shift+' + key).toBe(false);
      }
      // Space still hands off to canvas panning, and a chord stays with the app.
      expect(fireEvent.keyDown(layersTab, { key: ' ' })).toBe(true);
      expect(fireEvent.keyDown(layersTab, { key: 'Backspace', metaKey: true })).toBe(true);
    } finally {
      window.removeEventListener('keydown', canvas);
    }
    expect(reached).toEqual([' ', 'Backspace']);
    // Left and right still switch panels.
    fireEvent.keyDown(layersTab, { key: 'ArrowRight' });
    await waitFor(() => expect(document.activeElement?.getAttribute('data-essential-panel-tab')).toBe('properties'));
  });
});
