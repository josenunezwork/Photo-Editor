// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { MenuBar } from '@/ui/layout/MenuBar';
import type { PaletteCommand } from './commandPaletteCore';
import { COMMAND_ALIASES, COMMAND_PHRASES } from './commandAliases';

const registered = vi.hoisted(() => new Set<string>());
const paletteTitles = vi.hoisted(() => new Set<string>());
vi.mock('@/ui/primitives/Tooltip', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Tooltip')>()),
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
// The registry leaves out rows only a person may run (File > Revert to Saved, Browse Looks); Search Commands lists them.
vi.mock('@/ui/layout/CommandPalette', () => ({
  CommandPalette: ({ commands }: { commands: readonly PaletteCommand[] }) => {
    for (const command of commands) paletteTitles.add(command.title.toLowerCase());
    return null;
  },
}));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/ContextualActionBar', () => ({ CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions', ContextualActionBar: () => null }));

afterEach(() => cleanup());

it('resolves every alias and exact phrase key to a command registered by the live menus', async () => {
  registered.clear();
  paletteTitles.clear();
  const original = useEditorStore.getState();
  const doc = createBlankDocument(20, 20);
  const { rerender } = render(<MenuBar />);
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  await waitFor(() => expect(paletteTitles.size).toBeGreaterThan(0), { timeout: 10_000 });
  for (const enabled of [false, true]) {
    act(() => useEditorStore.setState({
      document: { ...doc, layers: doc.layers.map(layer => ({ ...layer, visible: enabled, locked: enabled, hasMask: true, maskEnabled: enabled })) },
      experienceMode: enabled ? 'pro' : 'essentials', hubOpen: false,
      showRulers: enabled, showPixelGrid: enabled, showPanels: enabled, showPerfHud: enabled,
      showGuides: enabled, snapToGuides: enabled,
      compareEffectsEnabled: enabled,
      collapsedPanels: Object.fromEntries(Object.keys(original.collapsedPanels).map(key => [key, !enabled])) as typeof original.collapsedPanels,
    }));
    rerender(<MenuBar />);
  }
  // Merge Layers is called Merge Group while one group is selected.
  const group = { ...doc.layers[0]!, id: 'group', type: 'group' as const };
  act(() => useEditorStore.setState({
    document: { ...doc, layers: [{ ...doc.layers[0]!, parentId: group.id }, group], activeLayerId: group.id }, selectedLayerIds: [group.id],
  }));
  rerender(<MenuBar />);
  act(() => useEditorStore.setState(original));
  for (const title of paletteTitles) registered.add(title);
  expect(Object.keys(COMMAND_ALIASES).filter(title => !registered.has(title))).toEqual([]);
  expect(Object.keys(COMMAND_PHRASES).filter(title => !registered.has(title))).toEqual([]);
});
