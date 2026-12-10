// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { isValidElement, Profiler, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const railTooltipLabels: string[] = [];

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
// Records which tool-rail buttons render: each sits in a Tooltip whose trigger carries its label.
vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  Tooltip: ({ children }: { children: ReactNode }) => {
    const label = isValidElement<{ label?: unknown }>(children) ? children.props.label : undefined;
    if (typeof label === 'string' && / tool, shortcut /.test(label)) railTooltipLabels.push(label);
    return <>{children}</>;
  },
}));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(),
    getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn(() => ({ release: vi.fn() })),
  }),
}));

import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { LayersPanel } from '@/ui/panels/LayersPanel';
import { TooltipProvider } from '@/ui/primitives';
import { MenuBar } from './MenuBar';
import { PanelDock } from './PanelDock';
import { StatusBar } from './StatusBar';
import { ToolOptionsBar } from './ToolOptionsBar';
import { Toolbar } from './Toolbar';

const renders = new Map<string, number>();
const count = (id: string) => { renders.set(id, (renders.get(id) ?? 0) + 1); };
const counted = (id: string) => renders.get(id) ?? 0;

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  useEditorStore.getState().newDocument(1200, 900, 'white');
  useEditorStore.setState({ experienceMode: 'essentials', activeTool: 'brush', hubOpen: false });
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, activeTool: 'move' });
  vi.restoreAllMocks();
});

function renderEditorChrome() {
  render(<CanvasActionsProvider><TooltipProvider>
    <Profiler id="menu" onRender={() => count('menu')}><MenuBar /></Profiler>
    <Profiler id="rail" onRender={() => count('rail')}><Toolbar /></Profiler>
    <Profiler id="options" onRender={() => count('options')}><ToolOptionsBar /></Profiler>
    <Profiler id="dock" onRender={() => count('dock')}><PanelDock /></Profiler>
    <Profiler id="layers" onRender={() => count('layers')}><LayersPanel /></Profiler>
    <Profiler id="status" onRender={() => count('status')}><StatusBar /></Profiler>
  </TooltipProvider></CanvasActionsProvider>);
}

it('a tool switch renders the rail\'s two buttons, the options bar and the status hint, and not the menu bar or panels', () => {
  renderEditorChrome();
  renders.clear();
  railTooltipLabels.length = 0;

  act(() => { useEditorStore.getState().setActiveTool('marquee'); });

  expect(counted('menu')).toBe(0);
  expect(counted('dock')).toBe(0);
  expect(counted('layers')).toBe(0);
  expect(counted('rail')).toBeGreaterThan(0);
  expect(counted('options')).toBeGreaterThan(0);
  expect(counted('status')).toBeGreaterThan(0);
  // Only the button that lost the mark and the one that gained it.
  expect(railTooltipLabels.map((label) => label.split(' tool,')[0]).sort()).toEqual(['Brush', 'Marquee']);
  // Nothing went stale: the rail, the options bar and the status hint all moved.
  expect(screen.getByRole('button', { name: /^Marquee tool, shortcut M/ }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: /^Brush tool, shortcut B/ }).getAttribute('aria-pressed')).toBe('false');
  expect(screen.getAllByRole('status').some((node) => /Marquee/.test(node.getAttribute('aria-label') ?? ''))).toBe(true);
});

it('crossing into a direct-manipulation tool still re-renders the menu bar, for the suggestion bar', () => {
  renderEditorChrome();
  renders.clear();
  act(() => { useEditorStore.getState().setActiveTool('move'); });
  expect(counted('menu')).toBe(0);
  act(() => { useEditorStore.getState().setActiveTool('crop'); });
  expect(counted('menu')).toBeGreaterThan(0);
});

it('a zoom step with a paint tool does not re-render the options bar; with the Zoom tool the bar does not duplicate the view bar zoom', () => {
  renderEditorChrome();
  renders.clear();
  const zoomTo = (zoom: number) => act(() => { useEditorStore.setState((state) => ({ viewport: { ...state.viewport, zoom } })); });

  zoomTo(2);
  expect(counted('options')).toBe(0);

  act(() => { useEditorStore.getState().setActiveTool('zoom'); });
  zoomTo(3);
  expect(screen.queryAllByDisplayValue('300')).toHaveLength(0);
});
