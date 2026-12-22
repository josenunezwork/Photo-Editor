// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/ui/panels/ColorPanel', () => ({ ColorPanel: () => <div /> }));
vi.mock('@/ui/panels/HistoryPanel', () => ({ HistoryPanel: () => <div /> }));
vi.mock('@/ui/panels/LayersPanel', () => ({ LayersPanel: () => <div /> }));
vi.mock('@/ui/panels/NavigatorPanel', () => ({ NavigatorPanel: () => <div /> }));
vi.mock('@/ui/panels/PropertiesPanel', () => ({ PropertiesPanel: () => <div /> }));
vi.mock('@/ui/panels/ScopesPanel', () => ({ ScopesPanel: () => <div /> }));
vi.mock('@/ui/panels/AutomationPanel', () => ({ AutomationPanel: () => <div /> }));
vi.mock('@/ui/panels/ProjectPanel', () => ({ ProjectPanel: () => <div /> }));

import { PanelDock } from './PanelDock';
import {
  clampPanelDockWidth,
  isNarrowPanelDockWorkspace,
  panelDockRestoreLabel,
  PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT,
  PRO_PANEL_DOCK_MAX_SPLIT_PERCENT,
} from '@/lib/shell/panelDock';
import { PRO_PANEL_DOCK_MIN_SPLIT_PERCENT } from '@/lib/shell/panelDockView';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

describe('Pro panel dock responsive controls', () => {
  it('clamps dock width and identifies the sheet breakpoint through public layout helpers', () => {
    expect(clampPanelDockWidth(-1)).toBeGreaterThan(0);
    expect(clampPanelDockWidth(Number.MAX_SAFE_INTEGER)).toBeLessThan(Number.MAX_SAFE_INTEGER);
    expect(isNarrowPanelDockWorkspace(699)).toBe(true);
    expect(isNarrowPanelDockWorkspace(700)).toBe(false);
    expect(panelDockRestoreLabel()).toMatch(/panel/i);
  });

  it('keeps the split separator inside the automation keymap boundary so its unhandled arrows cannot nudge a layer', () => {
    // This separator owns ArrowUp/ArrowDown/Home/End. Its *horizontal* arrows
    // are unhandled, so before this attribute they fell through to the canvas's
    // window-level Move-tool nudge (useCanvasInteraction.ts) — focusing it and
    // pressing ArrowLeft moved the active layer by a pixel while correctly
    // leaving the split alone. Reproduced in a real browser at IMP30 lane A;
    // jsdom cannot see the collision, so the boundary is asserted directly.
    useEditorStore.setState({ experienceMode: 'pro' });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    const separator = screen.getByRole('separator', { name: /resize panel groups/i });
    expect(separator.closest('[data-automation-workspace-host]')).not.toBeNull();
    // This file has no global afterEach(cleanup); leaving the dock mounted
    // would give the next test two matching separators.
    cleanup();
  });

  it('exposes a keyboard-operable split separator with bounded accessible values', () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    const separator = screen.getByRole('separator', { name: /resize panel groups/i });
    expect(separator.getAttribute('aria-valuemin')).toBe(PRO_PANEL_DOCK_MIN_SPLIT_PERCENT.toString());
    expect(separator.getAttribute('aria-valuemax')).toBe(PRO_PANEL_DOCK_MAX_SPLIT_PERCENT.toString());
    const before = Number(separator.getAttribute('aria-valuenow'));
    fireEvent.keyDown(separator, { key: 'ArrowDown' });
    expect(Number(separator.getAttribute('aria-valuenow'))).toBeGreaterThan(before);
    fireEvent.keyDown(separator, { key: 'Home' });
    expect(separator.getAttribute('aria-valuenow')).toBe(PRO_PANEL_DOCK_MIN_SPLIT_PERCENT.toString());
    fireEvent.doubleClick(separator);
    expect(separator.getAttribute('aria-valuenow')).toBe(PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT.toString());
    cleanup();
  });
});

describe('Pro panel dock stack floor', () => {
  // Saved divider positions retain a two-row floor, capped to leave Inspector space.
  // Unsaved defaults use measured content and a smaller stack allocation instead.
  const stackTrack = () => {
    const dock = document.querySelector('[data-pro-panel-dock="split"]');
    return dock?.getAttribute('style') ?? '';
  };

  it('reserves a compact Layers area and both collapsed sibling headers', () => {
    useEditorStore.setState({
      experienceMode: 'pro',
      collapsedPanels: { ...useEditorStore.getState().collapsedPanels, layers: false },
    });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    const track = stackTrack();
    expect(track).toContain('minmax(298px,');
    expect(track).not.toContain('542px');
    // The floor only raises the minimum — the fr split, and therefore the
    // separator's drag/keyboard range, is untouched.
    expect(track).toMatch(/fr\) var\(--pro-dock-split-handle-size\) minmax\(0, \d+fr\)/);
    cleanup();
  });

  it('reserves the remaining open panel when Layers is collapsed', () => {
    useEditorStore.setState({
      experienceMode: 'pro',
      collapsedPanels: { ...useEditorStore.getState().collapsedPanels, history: false, layers: true },
    });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    expect(stackTrack()).toContain('minmax(166px,');
    expect(stackTrack()).not.toContain('314px');
    cleanup();
  });

  it('sizes a group whose panels are all collapsed to its header rows and gives the other group the rest', () => {
    useEditorStore.setState({
      experienceMode: 'pro',
      collapsedPanels: { ...useEditorStore.getState().collapsedPanels, color: true, history: true, layers: true },
    });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    expect(stackTrack()).toContain('grid-template-rows: auto var(--pro-dock-split-handle-size) minmax(0, 1fr)');
    cleanup();

    // Automation starts collapsed (no stored preference), so collapsing the
    // Inspector collapses the whole Inspector group.
    useEditorStore.setState({
      experienceMode: 'pro',
      collapsedPanels: { ...useEditorStore.getState().collapsedPanels, layers: false, properties: true },
    });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    expect(stackTrack()).toContain('grid-template-rows: minmax(0, 1fr) var(--pro-dock-split-handle-size) auto');
    cleanup();
  });
});

describe('Pro dock group labels', () => {
  it('names each group consistently across labels, split handle and plain-word descriptions', async () => {
    localStorage.removeItem('gimpshop:proPanelDockSplit');
    useEditorStore.setState({ experienceMode: 'pro' });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    expect(document.querySelector('[data-pro-dock-group-header]')).toBeNull();
    const stack = screen.getByRole('group', { name: 'Layers, History and Color' });
    expect(stack.getAttribute('data-pro-dock-group')).toBe('stack');
    const stackDescription = document.getElementById(stack.getAttribute('aria-describedby') ?? '');
    expect(stackDescription?.textContent).toBe('Layers, History and Color stay visible while you use the Adjust panel');
    expect(stackDescription?.className).toContain('sr-only');

    const inspector = screen.getByRole('group', { name: 'Adjust and tools' });
    expect(inspector.getAttribute('data-pro-dock-group')).toBe('inspector');
    const description = document.getElementById(inspector.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toBe('Settings for the selected layer, with other panels below');
    expect(description?.className).toContain('sr-only');

    const separator = screen.getByRole('separator', {
      name: 'Resize panel groups: 45% Layers, History and Color; 55% Adjust and tools',
    });
    expect(separator.getAttribute('aria-valuetext')).toBe(
      '45% Layers, History and Color; 55% Adjust and tools',
    );
    fireEvent.focus(separator);
    expect((await screen.findByRole('tooltip')).textContent).toBe(
      'Drag to resize. Double-click to reset. Arrow keys adjust.',
    );
    cleanup();
  });
});
