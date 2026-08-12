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
} from '@/lib/panelDock';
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
  });
});
