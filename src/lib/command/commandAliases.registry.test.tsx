// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { MenuBar } from '@/ui/layout/MenuBar';
import type { PaletteCommand } from './commandPaletteCore';
import { COMMAND_ALIASES, COMMAND_PHRASES } from './commandAliases';

const registered = vi.hoisted(() => new Set<string>());
vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(), getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: (commands: readonly PaletteCommand[]) => {
      for (const command of commands) registered.add(command.title.toLowerCase());
      return { release: vi.fn() };
    },
  }),
}));
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/ContextualActionBar', () => ({ CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions', ContextualActionBar: () => null }));

afterEach(() => cleanup());

it('resolves every alias and exact phrase key to a command registered by the live menus', () => {
  registered.clear();
  const original = useEditorStore.getState();
  const doc = createBlankDocument(20, 20);
  const { rerender } = render(<MenuBar />);
  for (const enabled of [false, true]) {
    act(() => useEditorStore.setState({
      document: { ...doc, layers: doc.layers.map(layer => ({ ...layer, visible: enabled, locked: enabled, maskEnabled: enabled,
        mask: { id: 'mask', enabled, inverted: false, data: new Float32Array(400), width: 20, height: 20 } })) },
      experienceMode: enabled ? 'pro' : 'essentials', hubOpen: false,
      showRulers: enabled, showPixelGrid: enabled, showPanels: enabled, showPerfHud: enabled,
      compareEffectsEnabled: enabled,
      collapsedPanels: Object.fromEntries(Object.keys(original.collapsedPanels).map(key => [key, !enabled])) as typeof original.collapsedPanels,
    }));
    rerender(<MenuBar />);
  }
  act(() => useEditorStore.setState(original));
  expect(Object.keys(COMMAND_ALIASES).filter(title => !registered.has(title))).toEqual([]);
  expect(Object.keys(COMMAND_PHRASES).filter(title => !registered.has(title))).toEqual([]);
});
