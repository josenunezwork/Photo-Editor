// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { REPEAT_LAST_FILTER_COPY, recordAppliedPhotoAction, repeatLastFilter } from '@/lib/shell/repeatLastFilter';
import { SHORTCUTS } from '@/lib/shell/shortcutLabels';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

interface Item { label: string; disabled?: boolean; disabledReason?: string; shortcut?: string; children?: Item[]; onSelect?: () => void }
const menus = new Map<string, Item[]>();
vi.mock('@/ui/canvas/overlay/ContextualActionBarMount', () => ({ ContextualActionBarMount: () => null }));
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

function find(items: readonly Item[] | undefined, path: readonly string[]): Item {
  const [head, ...rest] = path;
  const item = items?.find((entry) => entry.label.replace(/[.…]+$/, '') === head);
  if (!item) throw new Error('menu item missing: ' + head);
  return rest.length ? find(item.children, rest) : item;
}

const store = () => useEditorStore.getState();
const effects = () => store().document!.layers.find((layer) => layer.id === store().document!.activeLayerId)!.effects;

beforeEach(() => {
  store().newDocument(40, 30, 'white');
  store().clearHistory();
  useEditorStore.setState({ hubOpen: false, experienceMode: 'pro', selectedEffectId: null });
});
afterEach(() => { cleanup(); store().setDocument(null); menus.clear(); });

describe('Image > Tone and Color menu items reuse an untouched effect like their shortcuts', () => {
  it.each([['Tone', 'Levels', 'levels'], ['Tone', 'Curves', 'curves'], ['Color', 'Hue-Saturation', 'hue-saturation']] as const)(
    '%s > %s picked three times leaves one %s effect and one History step',
    (submenu, label, type) => {
      render(<MenuBar />);
      const pick = () => act(() => find(menus.get('Image'), [submenu, label]).onSelect!());

      pick();
      pick();
      pick();

      expect(effects().map((node) => node.type)).toEqual([type]);
      expect(store().history.undoStack).toHaveLength(1);
      expect(store().selectedEffectId).toBe(effects()[0]?.id);
    },
  );

  it('adds a second Levels once the first has been adjusted', () => {
    render(<MenuBar />);
    act(() => find(menus.get('Image'), ['Tone', 'Levels']).onSelect!());
    const first = effects()[0]!;
    act(() => store().setEffectParam(store().document!.activeLayerId!, first.id, 'space', 'linear'));

    act(() => find(menus.get('Image'), ['Tone', 'Levels']).onSelect!());

    expect(effects().map((node) => node.type)).toEqual(['levels', 'levels']);
    expect(store().selectedEffectId).toBe(effects()[1]?.id);
  });
});

describe('Layer > New Adjustment Layer reveals the new adjustment', () => {
  it('shows the Inspector on the new Curves adjustment even when panels are hidden', () => {
    useEditorStore.setState({ showPanels: false, zenMode: true, panelDockFocusRequest: null, collapsedPanels: { ...store().collapsedPanels, properties: true } });
    render(<MenuBar />);
    const item = find(menus.get('Layer'), ['New Adjustment Layer', 'Curves']) as Item & { managesFocusOnClose?: boolean };
    expect(item.managesFocusOnClose).toBe(true);

    act(() => item.onSelect!());

    const layer = store().document!.layers.find((entry) => entry.id === store().document!.activeLayerId)!;
    expect(layer.effects.map((node) => node.type)).toEqual(['curves']);
    expect(store().showPanels).toBe(true);
    expect(store().zenMode).toBe(false);
    expect(store().collapsedPanels.properties).toBe(false);
    expect(store().panelDockFocusRequest).toMatchObject({ panel: 'properties', target: { kind: 'effect', layerId: layer.id, nodeId: layer.effects[0]!.id } });
  });
});

describe('Filter > Repeat', () => {
  it('is disabled with a reason until a filter runs, then repeats it with its settings as one History step', () => {
    render(<MenuBar />);
    const top = () => menus.get('Filter')![0]!;
    expect(top()).toMatchObject({ label: 'Repeat Last Filter', disabled: true, disabledReason: REPEAT_LAST_FILTER_COPY.noFilter, shortcut: SHORTCUTS.repeatLastFilter });
    expect(menus.get('Filter')![1]!.label).toBe('-');

    act(() => store().addEffectToActiveLayer('gaussian-blur'));
    const layerId = store().document!.activeLayerId!;
    act(() => store().setEffectParam(layerId, effects()[0]!.id, 'stdDevX', 6));
    const steps = store().history.undoStack.length;
    expect(top()).toMatchObject({ label: 'Repeat Gaussian Blur', disabled: false });

    act(() => top().onSelect!());

    expect(effects().map((node) => [node.type, node.params.stdDevX])).toEqual([['gaussian-blur', 6], ['gaussian-blur', 6]]);
    expect(store().history.undoStack).toHaveLength(steps + 1);
    act(() => store().undo('press'));
    expect(effects()).toHaveLength(1);
  });
});

describe('Filter > Repeat after a filter dialog', () => {
  it('names the dialog, runs it again with its settings, and needs an unlocked photo layer', () => {
    render(<MenuBar />);
    act(() => recordAppliedPhotoAction('surfaceBlur', 'Surface Blur', { radius: 5, rangeSigma: 40 }));
    const top = () => menus.get('Filter')![0]!;
    expect(top()).toMatchObject({ label: 'Repeat Surface Blur', disabled: false });

    const surfaceBlur = vi.fn();
    const showToast = vi.fn();
    expect(repeatLastFilter({ showToast, surfaceBlur } as never)).toBe(true);
    expect(surfaceBlur).toHaveBeenCalledExactlyOnceWith(undefined, { radius: 5, rangeSigma: 40 }, 'selection');
    expect(effects()).toEqual([]);

    act(() => store().setLayerLocked(store().document!.activeLayerId!, true));
    expect(top()).toMatchObject({ disabled: true, disabledReason: REPEAT_LAST_FILTER_COPY.noPhotoLayer });
    expect(repeatLastFilter({ showToast, surfaceBlur } as never)).toBe(false);
    expect(surfaceBlur).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(REPEAT_LAST_FILTER_COPY.noPhotoLayer, 'info');

    // An effect filter applied afterwards takes the row back.
    act(() => store().setLayerLocked(store().document!.activeLayerId!, false));
    act(() => store().addEffectToActiveLayer('gaussian-blur'));
    expect(top()).toMatchObject({ label: 'Repeat Gaussian Blur', disabled: false });
  });
});

describe('Layer > Duplicate Layer and Layer via Copy', () => {
  const bridge = {
    createLayer: vi.fn(),
    duplicateLayer: vi.fn(),
    disposeLayer: vi.fn(),
    applySelectionCoverage: vi.fn(() => true),
    invalidateEffectCache: vi.fn(),
    invalidateEffectCaches: vi.fn(),
  } satisfies Partial<LayerResourceBridge>;

  beforeEach(() => {
    vi.clearAllMocks();
    store().setResourceBridge(bridge as unknown as LayerResourceBridge);
    const mask = new Float32Array(40 * 30);
    for (let y = 5; y < 15; y += 1) for (let x = 5; x < 15; x += 1) mask[y * 40 + x] = 1;
    const source = createRasterLayer({ id: 'src', name: 'Photo', width: 40, height: 30 });
    store().setDocument({ ...createDocument({ name: 'Copy', width: 40, height: 30, layers: [source], activeLayerId: source.id }), selection: createSelectionFromMask(40, 30, mask) });
    store().clearHistory();
  });
  afterEach(() => { store().setResourceBridge(null); });

  it('Duplicate Layer copies the whole layer even with a selection, and leaves Cmd+J to Layer via Copy', () => {
    render(<MenuBar />);
    const duplicate = find(menus.get('Layer'), ['Duplicate Layer']);
    expect(duplicate.shortcut).toBeUndefined();

    act(() => duplicate.onSelect!());

    expect(store().document!.layers).toHaveLength(2);
    expect(bridge.applySelectionCoverage).not.toHaveBeenCalled();
    expect(bridge.duplicateLayer).toHaveBeenCalledTimes(1);
    expect(store().history.undoStack.map((command) => command.label)).not.toContain('Layer via copy');
  });

  it('Layer via Copy owns Cmd+J and copies the selected pixels', () => {
    render(<MenuBar />);
    const viaCopy = find(menus.get('Layer'), ['Layer via Copy']);
    expect(viaCopy.shortcut).toBe(SHORTCUTS.duplicateLayer);

    act(() => viaCopy.onSelect!());

    expect(store().document!.layers).toHaveLength(2);
    expect(bridge.applySelectionCoverage).toHaveBeenCalledTimes(1);
    expect(store().history.undoStack.map((command) => command.label)).toEqual(['Layer via copy']);
  });
});
