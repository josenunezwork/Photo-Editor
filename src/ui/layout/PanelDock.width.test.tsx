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

// Radix's `type="auto"` scrollbar measures overflow with a ResizeObserver on
// mount (the default `hover` type deferred that until a pointer entered, which
// never happens here). jsdom ships no ResizeObserver.
class ResizeObserverMock {
  disconnect() {}

  observe() {}

  unobserve() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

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
  // was taken in a real browser against the shipped dock's exact nesting
  // (grid → flex group → Radix scroll viewport → Panel → LayersPanel flex
  // column). The Layers list is never *compressed* — it renders all seven rows —
  // it is *clipped* by the stack group's scroll viewport, which the 46/54 split
  // sizes at 291px on a 1280x720 window. With the floor the same group measures
  // 398px; at a 780px-tall dock it measures the full 542px and six rows clear
  // the viewport. Below a ~440px dock the clamp collapses the floor entirely and
  // the split behaves exactly as it did before.
  const stackTrack = () => {
    const dock = document.querySelector('[data-pro-panel-dock="split"]');
    return dock?.getAttribute('style') ?? '';
  };

  it('floors the stack group at six layer rows, clamped so the Inspector keeps a usable height', () => {
    useEditorStore.setState({
      experienceMode: 'pro',
      collapsedPanels: { ...useEditorStore.getState().collapsedPanels, layers: false },
    });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    const track = stackTrack();
    // 254px of chrome sits above the list before a row is drawn; 6 x 48px rows
    // is the floor the accordion may not compress past.
    expect(track).toContain('minmax(max(0px, min(542px, 100% - 240px))');
    // The floor only raises the minimum — the fr split, and therefore the
    // separator's drag/keyboard range, is untouched.
    expect(track).toMatch(/fr\) 5px minmax\(0, \d+fr\)/);
    cleanup();
  });

  it('claims no floor for a Layers section the person collapsed', () => {
    useEditorStore.setState({
      experienceMode: 'pro',
      collapsedPanels: { ...useEditorStore.getState().collapsedPanels, layers: true },
    });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    expect(stackTrack()).toContain('minmax(0px,');
    expect(stackTrack()).not.toContain('542px');
    cleanup();
  });
});

describe('Pro dock group headers', () => {
  it('carries each group blurb in full rather than truncating it in the header row', () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    const header = document.querySelector('[data-pro-dock-group-header="inspector"]');
    expect(header).not.toBeNull();
    // The whole sentence is present for assistive tech and for the tooltip; no
    // element in the header row clips it.
    expect(header?.textContent).toContain('Selected-layer controls first; specialist panels stay nearby');
    expect(header?.querySelector('.truncate')?.textContent).toBe('Inspector & precision');
    expect(header?.innerHTML).not.toMatch(/truncate[^"]*">Selected-layer/);
    cleanup();
  });
});
