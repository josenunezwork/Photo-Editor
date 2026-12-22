// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { currentAppliedEffect, stepAppliedEffect } from '@/lib/shell/lastAppliedEffect';
import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import type { LayerResourceBridge } from '@/state/editorStore';
import { useEditorStore } from '@/state/editorStore';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createDocument } from '@/model/Document';

interface Item { label: string; disabled?: boolean; children?: Item[] }
const menus = new Map<string, Item[]>();
let nextIds: string[] = [];
vi.mock('@/ui/canvas/overlay/ContextualActionBarMount', () => ({
  ContextualActionBarMount: ({ suggestions }: { suggestions: readonly ContextualCommandSuggestion[] }) => {
    nextIds = suggestions.map((suggestion) => suggestion.command.id);
    return null;
  },
}));
vi.mock('@/ui/primitives/Dropdown', async (original) => ({
  ...(await original<typeof import('@/ui/primitives/Dropdown')>()),
  Dropdown: ({ items, trigger }: { items: Item[]; trigger: { props: { children: string } } }) => {
    menus.set(trigger.props.children, items);
    return null;
  },
}));
vi.mock('@/ui/primitives/Tooltip', async (original) => ({
  ...(await original<typeof import('@/ui/primitives/Tooltip')>()),
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({ clearCommands: vi.fn(), registerCommands: vi.fn(() => ({ release: vi.fn() })) }),
}));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
import { MenuBar } from './MenuBar';

afterEach(() => { cleanup(); useEditorStore.getState().setDocument(null); useEditorStore.setState({ resourceBridge: null }); menus.clear(); });

it('enables all four Auto commands on raster layers and disables them on non-raster layers', () => {
  const raster = createRasterLayer({ name: 'Pixels', width: 16, height: 16 });
  const group = createGroupLayer({ name: 'Group', width: 16, height: 16 });
  const adjustment = createAdjustmentLayer({ name: 'Adjustment', width: 16, height: 16, effects: [] });
  const show = (layer: typeof raster) => useEditorStore.setState({
    document: createDocument({ name: 'Auto availability', width: 16, height: 16, layers: [layer], activeLayerId: layer.id }),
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

it('keeps Next on follow-ups through strength steps and resets after an unrelated edit', async () => {
  const store = () => useEditorStore.getState();
  store().newDocument(40, 30, 'white');
  store().clearHistory();
  const bins = new Uint32Array(256);
  bins[40] = 50;
  bins[200] = 50;
  useEditorStore.setState({
    experienceMode: 'essentials', hubOpen: false, documentStartContext: null,
    resourceBridge: { captureHistogram: () => ({ bins: 256, red: bins, green: bins, blue: bins, luminance: bins, max: 50, sampleCount: 100 }) } as unknown as LayerResourceBridge,
  });
  render(<MenuBar />);
  expect(nextIds).toContain('editor.image.auto-contrast');
  expect(currentAppliedEffect(store())).toBeNull();
  await act(async () => { store().applyAutoContrast(); await Promise.resolve(); });
  const following = [...nextIds];
  expect(following).not.toContain('editor.image.auto-contrast');
  for (const direction of ['less', 'more'] as const) {
    act(() => { expect(stepAppliedEffect(currentAppliedEffect(store())!, direction)).not.toBeNull(); });
    expect(nextIds).toEqual(following);
  }
  act(() => store().setLayerName(store().activeLayerId!, 'Renamed'));
  expect(nextIds).toContain('editor.image.auto-contrast');
});
