// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Names the one surface that throws; every other surface renders its marker. */
const fault = vi.hoisted(() => ({ surface: null as string | null }));
const saveProject = vi.hoisted(() => vi.fn(async () => true));
const surface = vi.hoisted(() => (name: string) => function Surface() {
  if (fault.surface === name) throw new Error(name + ' render defect');
  return <div data-testid={name} />;
});

vi.mock('@/ui/hub/EditorStage', () => ({ EditorStage: surface('canvas') }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => ({}),
  useOptionalCanvasActions: () => ({ saveProject, showToast: vi.fn() }),
  CanvasActionsProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/automationRuntime/AutomationRoot', () => ({ loadAutomationRoot: async () => ({ default: surface('automation-root') }) }));
vi.mock('@/automationRuntime/AutomationWorkspaceHost', () => ({ AutomationWorkspaceHost: () => null }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  EditorCommandRegistryProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/layout/MenuBar', () => ({ MenuBar: surface('Menu Bar') }));
vi.mock('@/ui/layout/ToolOptionsBar', () => ({ ToolOptionsBar: surface('Tool Options') }));
vi.mock('@/ui/layout/Toolbar', () => ({ Toolbar: surface('Toolbar') }));
vi.mock('@/ui/layout/DocumentTabStrip', () => ({ DocumentTabStrip: surface('Document Tabs') }));
vi.mock('@/ui/layout/PanelDock', () => ({ PanelDock: surface('Panels') }));
vi.mock('@/ui/layout/StatusBar', () => ({ StatusBar: surface('Status Bar') }));

import { useEditorStore } from '@/state/editorStore';
import { publishCanvasPresence } from '@/ui/canvas/earlyCanvasActions';
import { AppErrorBoundary, APP_ERROR_BOUNDARY_COPY } from '@/ui/AppErrorBoundary';
import { TooltipProvider } from '@/ui/primitives';
import { AppShell } from './AppShell';
import { LAZY_SURFACE_COPY as COPY } from './lazySurfaceCopy';

const CHROME = ['Menu Bar', 'Tool Options', 'Toolbar', 'Document Tabs', 'Panels', 'Status Bar'];
const renderApp = () => render(<TooltipProvider><AppErrorBoundary><AppShell /></AppErrorBoundary></TooltipProvider>);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true });
  publishCanvasPresence({} as Parameters<typeof publishCanvasPresence>[0]);
});
afterEach(() => { cleanup(); publishCanvasPresence(null); fault.surface = null; vi.restoreAllMocks(); });

describe('a part of the editor that breaks', () => {
  it.each(CHROME)('%s fails in its own seat while the canvas and every other part stay up', async (name) => {
    fault.surface = name;
    renderApp();
    const notice = await screen.findByRole('region', { name });
    expect(within(notice).getByRole('alert').textContent).toBe(COPY.stopped(name));
    const canvas = screen.getByTestId('canvas');
    for (const other of CHROME.filter((entry) => entry !== name)) expect(await screen.findByTestId(other)).toBeTruthy();
    expect(screen.queryByText(APP_ERROR_BOUNDARY_COPY.heading)).toBeNull();

    fault.surface = null;
    fireEvent.click(within(notice).getByRole('button', { name: COPY.retry }));
    expect(await screen.findByTestId(name)).toBeTruthy();
    expect(screen.getByTestId('canvas')).toBe(canvas);
  });

  it('keeps Save on the keyboard while the Menu Bar, which owns the keymap, is broken, and hands it back after', async () => {
    saveProject.mockClear();
    fault.surface = 'Menu Bar';
    renderApp();
    const notice = await screen.findByRole('region', { name: 'Menu Bar' });
    fireEvent.keyDown(window, { key: 's', code: 'KeyS', metaKey: true });
    expect(saveProject).toHaveBeenCalledOnce();
    fireEvent.click(within(notice).getByRole('button', { name: COPY.retry }));
    await screen.findByText(COPY.stillBroken('Menu Bar'));
    fireEvent.keyDown(window, { key: 's', code: 'KeyS', metaKey: true });
    expect(saveProject).toHaveBeenCalledTimes(2);
    fault.surface = null;
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.retry }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    await screen.findByTestId('Menu Bar');
    // The real Menu Bar listens again from here; a stand-in left behind would save twice.
    fireEvent.keyDown(window, { key: 's', code: 'KeyS', metaKey: true });
    expect(saveProject).toHaveBeenCalledTimes(2);
  });

  it.each(['canvas', 'automation-root'])('still gives the whole-app screen when the %s breaks', async (name) => {
    fault.surface = name;
    renderApp();
    await waitFor(() => expect(screen.getByText(APP_ERROR_BOUNDARY_COPY.heading)).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });
});
