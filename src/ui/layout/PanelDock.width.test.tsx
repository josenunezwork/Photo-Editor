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
  PRO_PANEL_DOCK_MAX_SPLIT_PERCENT,
  PRO_PANEL_DOCK_MIN_SPLIT_PERCENT,
  clampPanelDockWidth,
  isNarrowPanelDockWorkspace,
  panelDockRestoreLabel,
} from '@/lib/shell/panelDock';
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
    const separator = screen.getByRole('separator', { name: /resize pro dock groups/i });
    expect(separator.closest('[data-automation-workspace-host]')).not.toBeNull();
    // This file has no global afterEach(cleanup); leaving the dock mounted
    // would give the next test two matching separators.
    cleanup();
  });

  it('exposes a keyboard-operable split separator with bounded accessible values', () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    const separator = screen.getByRole('separator', { name: /resize pro dock groups/i });
    expect(separator.getAttribute('aria-valuemin')).toBe(PRO_PANEL_DOCK_MIN_SPLIT_PERCENT.toString());
    expect(separator.getAttribute('aria-valuemax')).toBe(PRO_PANEL_DOCK_MAX_SPLIT_PERCENT.toString());
    const before = Number(separator.getAttribute('aria-valuenow'));
    fireEvent.keyDown(separator, { key: 'ArrowDown' });
    expect(Number(separator.getAttribute('aria-valuenow'))).toBeGreaterThan(before);
    fireEvent.keyDown(separator, { key: 'Home' });
    expect(separator.getAttribute('aria-valuenow')).toBe(PRO_PANEL_DOCK_MIN_SPLIT_PERCENT.toString());
    cleanup();
  });
});

describe('Pro panel dock stack floor', () => {
  // jsdom has no layout, so the measured behaviour these assertions stand in for
  // was taken in Chromium against the shipped dock (layered seven-layer sample,
  // 2026-11-13, UX13 lane A). The old six-row floor (542px, held against a fixed
  // 240px Inspector reserve) outweighed the split at every percentage below
  // ~70% on a 792px dock, so dragging the divider did nothing and the Inspector
  // group stayed 240px at 1440x900 and 1280x720. The floor is now two layer rows
  // (205px of chrome since UX14, 270px before + 2 x 53px), and it never takes the Inspector group below
  // 40% of the dock: measured 445/323px at 1440x900 and 343/245px at 1280x720 at
  // the then-default 58/42 split (the default is now 63/37; see panelDock.ts).
  const stackTrack = () => {
    const dock = document.querySelector('[data-pro-panel-dock="split"]');
    return dock?.getAttribute('style') ?? '';
  };

  it('floors the stack group at two layer rows, clamped so the Inspector keeps 40% of the dock', () => {
    useEditorStore.setState({
      experienceMode: 'pro',
      collapsedPanels: { ...useEditorStore.getState().collapsedPanels, layers: false },
    });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    const track = stackTrack();
    expect(track).toContain('minmax(max(0px, min(311px, 60% - var(--pro-dock-split-handle-size)))');
    expect(track).not.toContain('542px');
    // The floor only raises the minimum — the fr split, and therefore the
    // separator's drag/keyboard range, is untouched.
    expect(track).toMatch(/fr\) var\(--pro-dock-split-handle-size\) minmax\(0, \d+fr\)/);
    cleanup();
  });

  it('claims no floor for a Layers section the person collapsed', () => {
    useEditorStore.setState({
      experienceMode: 'pro',
      collapsedPanels: { ...useEditorStore.getState().collapsedPanels, history: false, layers: true },
    });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    expect(stackTrack()).toContain('minmax(0px,');
    expect(stackTrack()).not.toContain('311px');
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
  it('names each group and carries its blurb in full without spending a visible row on either', () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    expect(document.querySelector('[data-pro-dock-group-header]')).toBeNull();
    const inspector = screen.getByRole('group', { name: 'Inspector & precision' });
    expect(inspector.getAttribute('data-pro-dock-group')).toBe('inspector');
    const description = document.getElementById(inspector.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toBe('Selected-layer controls first; specialist panels stay nearby');
    expect(description?.className).toContain('sr-only');
    cleanup();
  });
});
