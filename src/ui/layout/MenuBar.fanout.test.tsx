// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const menuRootRenders = vi.hoisted(() => ({ count: 0 }));

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
// Counts renders of every menu's closed Radix tree.
vi.mock('@radix-ui/react-dropdown-menu', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@radix-ui/react-dropdown-menu')>();
  return {
    ...actual,
    Root: (props: ComponentProps<typeof actual.Root>) => { menuRootRenders.count += 1; return <actual.Root {...props} />; },
  };
});
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(),
    getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn(() => ({ release: vi.fn() })),
  }),
}));

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { MenuBar } from './MenuBar';

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const layers = [
    createRasterLayer({ height: 64, id: 'base', name: 'Base', width: 64 }),
    createRasterLayer({ height: 64, id: 'top', name: 'Top', width: 64 }),
  ];
  useEditorStore.setState({
    activeEditTarget: { kind: 'layer', layerId: 'top' },
    activeLayerId: 'top',
    activeTool: 'brush',
    document: { ...createDocument({ height: 64, name: 'Two layers', width: 64 }), activeLayerId: 'top', layers },
    experienceMode: 'pro',
    hubOpen: false,
    selectedLayerIds: ['top'],
  });
  render(<CanvasActionsProvider><TooltipProvider><MenuBar /></TooltipProvider></CanvasActionsProvider>);
  menuRootRenders.count = 0;
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, activeLayerId: null, selectedLayerIds: [], activeTool: 'move' });
  vi.restoreAllMocks();
});

it('a colour change or a layer click re-renders no closed menu', () => {
  act(() => { useEditorStore.getState().setForegroundColor('#ef4444'); });
  act(() => { useEditorStore.getState().setActiveLayer('base'); });
  act(() => { useEditorStore.getState().setActiveLayer('top'); });

  expect(menuRootRenders.count).toBe(0);
});

it('a menu opened after a layer click offers what the newly selected layer allows', async () => {
  const user = userEvent.setup();
  const mergeDown = () => screen.getByRole('menuitem', { name: /^Merge Down/ });

  await user.click(screen.getByRole('menuitem', { name: 'Layer' }));
  expect(mergeDown().getAttribute('aria-disabled')).toBeNull();
  await user.keyboard('{Escape}');

  act(() => { useEditorStore.getState().setActiveLayer('base'); });
  await user.click(screen.getByRole('menuitem', { name: 'Layer' }));
  expect(mergeDown().getAttribute('aria-disabled')).toBe('true');

  // While it stays open, the menu follows a change made elsewhere.
  act(() => { useEditorStore.getState().setActiveLayer('top'); });
  expect(mergeDown().getAttribute('aria-disabled')).toBeNull();
});
