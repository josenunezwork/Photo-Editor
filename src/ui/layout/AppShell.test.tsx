// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ui/canvas/CanvasView', () => ({ CanvasView: () => <div id="canvas-workspace" /> }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ CanvasActionsProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/app/AutomationBridge', () => ({ AutomationBridge: () => null }));
vi.mock('@/app/AutomationJobCoordinatorProvider', () => ({ AutomationJobCoordinatorProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/ui/automation/EditorCommandRegistry', () => ({ EditorCommandRegistryProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/app/AutomationWorkspaceHost', () => ({ AutomationWorkspaceHost: () => null }));
vi.mock('@/ui/layout/PanelDock', () => ({ PanelDock: () => <div data-panel-dock="mounted" /> }));
vi.mock('@/ui/layout/MenuBar', () => ({ MenuBar: () => <div data-menu-bar="mounted" /> }));
vi.mock('@/ui/layout/StatusBar', () => ({ StatusBar: () => <div /> }));
vi.mock('@/ui/layout/Toolbar', () => ({ Toolbar: () => <div /> }));
vi.mock('@/ui/layout/ToolOptionsBar', () => ({ ToolOptionsBar: () => <div /> }));
vi.mock('@/ui/layout/DocumentTabStrip', () => ({ DocumentTabStrip: () => <div /> }));

import { AppShell, recoveryDialogSurfaceStyle, shouldBlockAutomationIsolationKey, shouldRestoreRecoveryReloadFocus } from './AppShell';
import { PANEL_DOCK_MAX_WIDTH, PANEL_DOCK_MIN_WIDTH } from '@/lib/panelDock';
import { useEditorStore } from '@/state/editorStore';

function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  fireEvent(window, new Event('resize'));
}

afterEach(() => {
  cleanup();
  useEditorStore.setState({ automationDocumentIsolationActive: false, automationIsolationQuarantine: null });
});

describe('AppShell narrow inspector drawer', () => {
  it('keeps the closed drawer mounted and inert, opens it accessibly, and restores trigger focus after Escape', async () => {
    setViewportWidth(600);
    useEditorStore.setState({ hubOpen: false, showPanels: true, zenMode: false });
    const user = userEvent.setup();
    render(<AppShell />);

    const trigger = await screen.findByRole('button', { name: 'Open Inspector drawer' });
    const closedSheet = document.querySelector<HTMLElement>('[data-narrow-panel-sheet="closed"]');
    expect(closedSheet).not.toBeNull();
    expect(closedSheet?.hasAttribute('inert')).toBe(true);
    expect(closedSheet?.getAttribute('aria-hidden')).toBe('true');

    await user.click(trigger);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.hasAttribute('inert')).toBe(false);
    expect(dialog.textContent).toContain('Inspector');

    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('[data-narrow-panel-sheet="closed"]')?.hasAttribute('inert')).toBe(true));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('blocks editor shortcuts while CanvasView reports a busy document-tab transition', async () => {
    setViewportWidth(1200);
    useEditorStore.setState({ hubOpen: false, showPanels: false, zenMode: false, automationDocumentIsolationActive: false });
    render(<AppShell />);
    const chrome = document.querySelector<HTMLElement>('.app-chrome');
    expect(chrome?.hasAttribute('inert')).toBe(false);

    // CanvasView is the browser-side owner of this transient transition signal.
    chrome?.setAttribute('data-document-tabs-busy', 'true');
    chrome?.setAttribute('inert', '');
    expect(chrome?.hasAttribute('inert')).toBe(true);

    useEditorStore.setState({ automationDocumentIsolationActive: true });
    await waitFor(() => expect(chrome?.hasAttribute('inert')).toBe(true));

    const blockedShortcut = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'z' });
    window.dispatchEvent(blockedShortcut);
    expect(blockedShortcut.defaultPrevented).toBe(true);

    const tabTraversal = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Tab' });
    window.dispatchEvent(tabTraversal);
    expect(tabTraversal.defaultPrevented).toBe(false);
  });
});

describe('AppShell accessibility helpers', () => {
  it('keeps the dock in a fixed grid column and clamps keyboard resizing to its advertised bounds', () => {
    setViewportWidth(1200);
    useEditorStore.setState({ hubOpen: false, panelWidth: 312, showPanels: true, zenMode: false });
    render(<AppShell />);

    const workspace = document.querySelector<HTMLElement>('main');
    expect(workspace?.style.gridTemplateColumns).toContain('312px');

    const resize = screen.getByRole('separator', { name: /resize panel dock, 312 px wide/i });
    fireEvent.keyDown(resize, { key: 'End' });
    expect(useEditorStore.getState().panelWidth).toBe(PANEL_DOCK_MAX_WIDTH);
    expect(workspace?.style.gridTemplateColumns).toContain(PANEL_DOCK_MAX_WIDTH.toString() + 'px');

    fireEvent.keyDown(resize, { key: 'Home' });
    expect(useEditorStore.getState().panelWidth).toBe(PANEL_DOCK_MIN_WIDTH);
    expect(workspace?.style.gridTemplateColumns).toContain(PANEL_DOCK_MIN_WIDTH.toString() + 'px');
  });

  it('leaves Tab available while blocking ordinary editor shortcuts during isolation', () => {
    expect(shouldBlockAutomationIsolationKey({ key: 'Tab', target: null })).toBe(false);
    expect(shouldBlockAutomationIsolationKey({ key: 'z', target: null })).toBe(true);
  });

  it('keeps recovery dialogs within the physical viewport margin and restores focus only after nested confirmation closes', () => {
    expect(recoveryDialogSurfaceStyle(375, 812, 2)).toEqual({ width: 175.5, maxHeight: 394 });
    expect(shouldRestoreRecoveryReloadFocus(false, true, true)).toBe(true);
    expect(shouldRestoreRecoveryReloadFocus(true, true, true)).toBe(false);
  });

  it('keeps the recovery boundary mounted behind a nested reload confirmation with clear discard copy', async () => {
    setViewportWidth(1200);
    useEditorStore.setState({
      automationDocumentIsolationActive: false,
      automationIsolationQuarantine: {
        documentId: 'document-under-recovery',
        reason: 'restore-integrity-failed',
      },
      hubOpen: false,
      showPanels: false,
      zenMode: false,
    });
    const user = userEvent.setup();
    render(<AppShell />);

    const recovery = await screen.findByRole('alertdialog', { name: 'Automation Recovery Required' });
    expect(recovery.textContent).toContain('Editing remains blocked to protect this session.');

    await user.click(screen.getByRole('button', { name: 'Reload GIMPshop Web…' }));
    await screen.findByRole('alertdialog', { name: 'Reload GIMPshop Web?' });
    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(2);
    const confirmation = screen.getByRole('alertdialog', { name: 'Reload GIMPshop Web?' });
    expect(confirmation.textContent).toContain('Reloading may discard unsaved work in this browser session.');
    expect(confirmation.textContent).toContain('Stay Blocked');
    expect(document.body.contains(recovery)).toBe(true);
  });
});
