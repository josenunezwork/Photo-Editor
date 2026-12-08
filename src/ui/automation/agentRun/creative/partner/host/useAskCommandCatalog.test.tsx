// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { EditorCommandRegistryProvider, useEditorCommandRegistry, type EditorCommandRegistryValue } from '@/ui/automation/shared/EditorCommandRegistry';
import { useAskCommandCatalog } from './useAskCommandCatalog';

afterEach(cleanup);

const menuList = (run: () => unknown, overrides: Partial<PaletteCommand> = {}): PaletteCommand[] => [
  { enabled: true, group: 'Image', id: 'editor.image.flip', keywords: 'mirror', run, title: 'Flip Horizontal',
    automation: { id: 'editor.image.flip', sideEffect: 'reversible-edit' } as unknown as PaletteCommand['automation'] },
  { enabled: false, disabledReason: 'Select a layer first.', group: 'Layer', id: 'editor.layer.delete', run, title: 'Delete Layer', ...overrides },
];

function mount() {
  const seen: (readonly PaletteCommand[])[] = [];
  let registry: EditorCommandRegistryValue | null = null;
  let getCommands: (() => readonly PaletteCommand[]) | null = null;
  function Probe() {
    registry = useEditorCommandRegistry();
    const catalog = useAskCommandCatalog();
    getCommands = catalog.getCommands;
    seen.push(catalog.commands);
    return null;
  }
  render(<EditorCommandRegistryProvider><Probe /></EditorCommandRegistryProvider>);
  return { getCommands: () => getCommands!(), registry: () => registry!, seen };
}

it('a menu rebuild with the same commands in new objects does not re-render Ask; running reads the new closures', () => {
  const probe = mount();
  act(() => { probe.registry().registerCommands(menuList(vi.fn())); });
  const renders = probe.seen.length;
  const kept = probe.seen[probe.seen.length - 1];

  const latestRun = vi.fn();
  act(() => { probe.registry().registerCommands(menuList(latestRun)); });

  expect(probe.seen.length).toBe(renders);
  expect(kept.map((command) => command.title)).toEqual(['Flip Horizontal', 'Delete Layer']);
  void probe.getCommands().find((command) => command.id === 'editor.image.flip')?.run();
  expect(latestRun).toHaveBeenCalledTimes(1);
});

it('a change Ask can see (availability, a title, a reason) re-renders it with the new list', () => {
  const probe = mount();
  act(() => { probe.registry().registerCommands(menuList(vi.fn())); });

  for (const change of [{ enabled: true, disabledReason: undefined }, { title: 'Delete Layers' }, { disabledReason: 'Unlock the layer first.' }]) {
    const renders = probe.seen.length;
    const next = menuList(vi.fn(), change);
    act(() => { probe.registry().registerCommands(next); });
    expect(probe.seen.length).toBe(renders + 1);
    expect(probe.seen[probe.seen.length - 1]).toBe(next);
  }
});
