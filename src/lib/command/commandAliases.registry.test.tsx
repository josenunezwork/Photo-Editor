// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import type { ReactNode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { REVERT_COPY } from '@/ui/canvas/hooks/savedRevertSource';
import { MenuBar } from '@/ui/layout/MenuBar';
import type { PaletteCommand } from './commandPaletteCore';
import { COMMAND_ALIASES, COMMAND_PHRASES } from './commandAliases';

const registered = vi.hoisted(() => new Set<string>());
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
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/ContextualActionBar', () => ({ CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions', ContextualActionBar: () => null }));

afterEach(() => cleanup());

/** Rows MenuBar pushes straight to the palette or keeps for the person alone, so the registry never sees them. */
const PALETTE_ONLY = [
  { title: 'Browse Effect Presets', source: "title: 'Browse Effect Presets'" },
  { title: REVERT_COPY.menu, source: "label: REVERT_COPY.menu, commandId: 'editor.file.revert-to-saved', humanOnly: true" },
];

it('resolves every alias and exact phrase key to a command registered by the live menus', () => {
  registered.clear();
  const original = useEditorStore.getState();
  const doc = createBlankDocument(20, 20);
  const { rerender } = render(<MenuBar />);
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
  act(() => useEditorStore.setState(original));
  const menuBarSource = readFileSync('src/ui/layout/MenuBar.tsx', 'utf8');
  for (const { title, source } of PALETTE_ONLY) {
    expect(menuBarSource).toContain(source);
    registered.add(title.toLowerCase());
  }
  expect(Object.keys(COMMAND_ALIASES).filter(title => !registered.has(title))).toEqual([]);
  expect(Object.keys(COMMAND_PHRASES).filter(title => !registered.has(title))).toEqual([]);
});
