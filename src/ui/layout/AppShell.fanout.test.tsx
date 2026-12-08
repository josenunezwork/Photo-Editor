// @vitest-environment jsdom
//
// What re-renders the whole editor. AppShell renders every chrome row, so any
// subscription in AppShell re-renders all of them; the stand-ins below count
// those passes. Panels are stand-ins too, so the dock's own memo is measured.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const renders = vi.hoisted(() => new Map<string, number>());
const count = vi.hoisted(() => (id: string) => { renders.set(id, (renders.get(id) ?? 0) + 1); });

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
vi.mock('@/ui/canvas/CanvasView', () => ({ CanvasView: () => <section id="canvas-workspace" tabIndex={-1} /> }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useOptionalCanvasActions: () => null,
  CanvasActionsProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/automationRuntime/AutomationBridge', () => ({ AutomationBridge: () => null }));
vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({
  AutomationJobCoordinatorProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  EditorCommandRegistryProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/automationRuntime/AutomationWorkspaceHost', () => ({ AutomationWorkspaceHost: () => <div data-testid="automation-host" /> }));
vi.mock('@/ui/layout/MenuBar', () => ({ MenuBar: () => { count('menu'); return <div />; } }));
vi.mock('@/ui/layout/StatusBar', () => ({ StatusBar: () => { count('status'); return <div />; } }));
vi.mock('@/ui/layout/ToolOptionsBar', () => ({ ToolOptionsBar: () => <div /> }));
vi.mock('@/ui/layout/DocumentTabStrip', () => ({ DocumentTabStrip: () => <div /> }));
vi.mock('@/ui/panels/ColorPanel', () => ({ ColorPanel: () => <div>Color content</div> }));
vi.mock('@/ui/panels/HistoryPanel', () => ({ HistoryPanel: () => <div>History content</div> }));
vi.mock('@/ui/panels/LayersPanel', () => ({ LayersPanel: () => { count('layers'); return <div>Layers content</div>; } }));
vi.mock('@/ui/panels/NavigatorPanel', () => ({ NavigatorPanel: () => <div>Navigator content</div> }));
vi.mock('@/ui/panels/PropertiesPanel', () => ({ PropertiesPanel: () => <div>Inspector content</div> }));
vi.mock('@/ui/panels/ScopesPanel', () => ({ ScopesPanel: () => <div>Scopes content</div> }));
vi.mock('@/ui/panels/AutomationPanel', () => ({ AutomationPanel: () => <div>Automation content</div> }));
vi.mock('@/ui/panels/ProjectPanel', () => ({ ProjectPanel: () => <div>Project content</div> }));

import { publishAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import type { AutomationJobCoordinatorContextValue } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { useEditorStore } from '@/state/editorStore';
import { AppShell } from './AppShell';

const coordinator = (runner: object) => ({ runner } as unknown as AutomationJobCoordinatorContextValue);

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  useEditorStore.getState().newDocument(1200, 900, 'white');
  useEditorStore.setState({ experienceMode: 'essentials', hubOpen: false, showPanels: true, zenMode: false, activeEssentialPanel: 'layers' });
});

afterEach(() => {
  cleanup();
  act(() => { publishAutomationJobCoordinator(null); });
  useEditorStore.setState({ document: null, hubOpen: false });
});

async function renderShell(): Promise<void> {
  render(<AppShell />);
  await screen.findByRole('complementary', { name: 'Editor tools' });
  renders.clear();
}

it('a job-runner republish of the coordinator mounts the automation host without re-rendering the editor', async () => {
  await renderShell();

  act(() => { publishAutomationJobCoordinator(coordinator({ capability: 'a' })); });
  expect(await screen.findByTestId('automation-host')).toBeTruthy();
  renders.clear();
  // The provider republishes a new value (null, then the new one) on every pump pass.
  act(() => {
    publishAutomationJobCoordinator(null);
    publishAutomationJobCoordinator(coordinator({ capability: 'b' }));
  });
  act(() => { publishAutomationJobCoordinator(coordinator({ capability: 'c' })); });

  expect(renders.get('menu') ?? 0).toBe(0);
  expect(renders.get('status') ?? 0).toBe(0);
  expect(renders.get('layers') ?? 0).toBe(0);
  expect(screen.getByTestId('automation-host')).toBeTruthy();
});

it('choosing a dock panel tab re-renders the dock, not the editor', async () => {
  await renderShell();

  act(() => { useEditorStore.getState().setActiveEssentialPanel('history'); });

  expect(renders.get('menu') ?? 0).toBe(0);
  expect(renders.get('status') ?? 0).toBe(0);
  expect(screen.getByText('History content')).toBeTruthy();
});

it('a colour pick updates the dock badge without re-rendering the layers panel', async () => {
  await renderShell();
  const layersTab = () => screen.getByRole('tab', { name: /^Color panel/ }).getAttribute('aria-label');
  const before = layersTab();

  act(() => { useEditorStore.getState().setForegroundColor('#ef4444'); });

  expect(layersTab()).not.toBe(before);
  expect(renders.get('layers') ?? 0).toBe(0);
  expect(renders.get('menu') ?? 0).toBe(0);
});
