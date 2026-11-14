// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { useEditorStore } from '@/state/editorStore';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createDocument } from '@/model/Document';

interface Item { label: string; disabled?: boolean; children?: Item[] }
const menus = new Map<string, Item[]>();
vi.mock('@/ui/primitives', async (original) => ({
  ...(await original<typeof import('@/ui/primitives')>()),
  Dropdown: ({ items, trigger }: { items: Item[]; trigger: { props: { children: string } } }) => {
    menus.set(trigger.props.children, items);
    return null;
  },
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({ clearCommands: vi.fn(), registerCommands: vi.fn(() => ({ release: vi.fn() })) }),
}));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
import { MenuBar } from './MenuBar';

afterEach(() => { cleanup(); useEditorStore.getState().setDocument(null); menus.clear(); });

it('enables all four Auto commands on raster layers and disables them on non-raster layers', () => {
  const raster = createRasterLayer({ name: 'Pixels', width: 16, height: 16 });
  const group = createGroupLayer({ name: 'Group' });
  const adjustment = createAdjustmentLayer({ name: 'Adjustment', width: 16, height: 16, effects: [] });
  const show = (layer: typeof raster) => useEditorStore.setState({
    document: createDocument({ width: 16, height: 16, layers: [layer], activeLayerId: layer.id }),
    activeLayerId: layer.id, hubOpen: false, experienceMode: 'pro',
  });
  show(raster);
  render(<MenuBar />);
  const disabled = () => menus.get('Image')!.filter((item) => item.label.startsWith('Auto ')).map((item) => item.disabled);
  expect(disabled()).toEqual([false, false, false, false]);
  for (const layer of [group, adjustment]) {
    act(() => show(layer));
    expect(disabled()).toEqual([true, true, true, true]);
  }
  act(() => show(raster));
  expect(disabled()).toEqual([false, false, false, false]);
});
