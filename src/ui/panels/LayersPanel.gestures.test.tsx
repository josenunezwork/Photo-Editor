// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

const ROW = 40;
const raster = (name: string, extra: Partial<Parameters<typeof createRasterLayer>[0]> = {}) => (
  createRasterLayer({ height: 32, id: name, name, width: 32, ...extra })
);

/** `layers` bottom first, as the document stores them. */
function openStack(layers: Layer[], activeLayerId: string) {
  useEditorStore.setState({
    activeEditTarget: { kind: 'layer', layerId: activeLayerId },
    activeLayerId,
    document: { ...createDocument({ height: 32, name: 'Stack', width: 32 }), activeLayerId, layers },
    hubOpen: false,
    layerThumbnails: {},
    selectedLayerIds: [activeLayerId],
  });
  render(<CanvasActionsProvider><TooltipProvider><LayersPanel /></TooltipProvider></CanvasActionsProvider>);
}

const row = (name: string) => screen.getByRole('row', { name });
const names = () => useEditorStore.getState().document!.layers.map((layer) => layer.name);
const hidden = () => useEditorStore.getState().document!.layers.filter((layer) => !layer.visible).map((layer) => layer.name);
const layer = (name: string) => useEditorStore.getState().document!.layers.find((entry) => entry.name === name)!;
const undoLabels = () => useEditorStore.getState().history.undoStack.map((command) => command.label);
const eye = (name: string) => row(name).querySelector<HTMLElement>('[data-layer-cell="visibility"]')!;

function transfer(): DataTransfer {
  const data = new Map<string, string>();
  return {
    dropEffect: 'none', effectAllowed: 'all', files: [], items: [],
    get types() { return [...data.keys()]; },
    getData: (type: string) => data.get(type) ?? '',
    setData: (type: string, value: string) => { data.set(type, value); },
    setDragImage: () => undefined,
  } as unknown as DataTransfer;
}

/** jsdom has no PointerEvent, so the coordinates travel on a mouse event of the same name. */
function pointer(type: 'pointerdown' | 'pointermove' | 'pointerup', target: Window | HTMLElement, clientY: number) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, cancelable: true, clientY });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  fireEvent(target, event);
}

function drag(type: 'dragOver' | 'drop', target: HTMLElement, dataTransfer: DataTransfer, clientY = 0, altKey = false) {
  const event = createEvent[type](target, { dataTransfer });
  Object.defineProperty(event, 'clientY', { value: clientY });
  Object.defineProperty(event, 'altKey', { value: altKey });
  fireEvent(target, event);
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  // Rows stack from y = 0, 40px each.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: HTMLElement) {
    const rows = [...document.querySelectorAll('[data-layer-id]')];
    const index = rows.indexOf(this);
    const top = index < 0 ? 0 : index * ROW;
    const height = index < 0 ? (this.getAttribute('role') === 'treegrid' ? rows.length * ROW : 0) : ROW;
    return { bottom: top + height, height, left: 0, right: 200, top, width: 200, x: 0, y: top, toJSON: () => ({}) };
  });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

it('hides every row an eye press is dragged across, in one History step', () => {
  openStack([raster('A'), raster('B'), raster('C')], 'A');
  pointer('pointerdown', eye('C'), 10);
  pointer('pointermove', window, ROW + 20);
  expect(eye('B').querySelector('.lucide-eye-off')).not.toBeNull();
  expect(hidden()).toEqual([]);

  // A native row drag would take the pointer away from the swipe.
  const start = createEvent.dragStart(row('C'), { dataTransfer: transfer() });
  fireEvent(row('C'), start);
  expect(start.defaultPrevented).toBe(true);

  pointer('pointerup', window, ROW + 20);
  expect(hidden()).toEqual(['B', 'C']);
  expect(undoLabels()).toEqual(['Hide layer']);
  act(() => useEditorStore.getState().undo());
  expect(hidden()).toEqual([]);
});

it('leaves a press that never leaves its eye to the click, and drops a swipe on Escape', () => {
  openStack([raster('A'), raster('B')], 'A');
  pointer('pointerdown', eye('B'), 10);
  pointer('pointerup', window, 10);
  expect(hidden()).toEqual([]);
  fireEvent.click(eye('B'));
  expect(hidden()).toEqual(['B']);

  pointer('pointerdown', eye('B'), 10);
  pointer('pointermove', window, ROW + 20);
  fireEvent.keyDown(window, { key: 'Escape' });
  pointer('pointerup', window, ROW + 20);
  expect(hidden()).toEqual(['B']);
});

it('drops below the last row at the bottom of the stack', () => {
  openStack([raster('A'), raster('B'), raster('C')], 'C');
  const data = transfer();
  fireEvent.dragStart(row('C'), { dataTransfer: data });
  const panel = screen.getByTestId('drive-layers-panel');
  drag('dragOver', panel, data, 3 * ROW + 12);
  expect(row('A').querySelector('[data-layer-drop-indicator="below"]')).not.toBeNull();
  drag('drop', panel, data, 3 * ROW + 12);
  expect(names()).toEqual(['C', 'A', 'B']);
});

it('Alt puts a copy where the row is dropped, in one History step, and marks the line with a plus', () => {
  openStack([raster('A'), raster('B'), raster('C')], 'C');
  const data = transfer();
  fireEvent.dragStart(row('C'), { dataTransfer: data });
  expect(data.effectAllowed).toBe('copyMove');
  const plus = () => document.querySelector('[data-layer-drop-copy]');
  drag('dragOver', row('A'), data, 3 * ROW - 2);
  expect(plus()).toBeNull();
  drag('dragOver', row('A'), data, 3 * ROW - 2, true);
  expect(row('A').contains(plus())).toBe(true);
  expect(data.dropEffect).toBe('copy');
  drag('drop', row('A'), data, 3 * ROW - 2, true);
  expect(names()).toEqual(['C copy', 'A', 'B', 'C']);
  expect(undoLabels()).toHaveLength(1);
  expect(layer('C copy').id).toBe(useEditorStore.getState().activeLayerId);
  act(() => useEditorStore.getState().undo());
  expect(names()).toEqual(['A', 'B', 'C']);
});

it('Alt copies a group with its layers beside its own row, and into another group', () => {
  const groups = ['G1', 'G2'].map((name) => createGroupLayer({ height: 32, id: name, name, width: 32 }));
  openStack([raster('A', { parentId: 'G1' }), groups[0]!, groups[1]!], 'G1');
  const altDrop = (target: string, clientY: number) => {
    const data = transfer();
    fireEvent.dragStart(row('G1'), { dataTransfer: data });
    drag('dragOver', row(target), data, clientY, true);
    drag('drop', row(target), data, clientY, true);
  };
  // Rows: G2, G1, A. The middle of a group's own row is above or below it, never inside it.
  altDrop('G1', ROW + 18);
  const copy = layer('G1 copy');
  expect(copy.parentId).toBeNull();
  expect(names().filter((name) => name === 'A')).toHaveLength(2);
  expect(useEditorStore.getState().document!.layers.some((entry) => entry.name === 'A' && entry.parentId === copy.id)).toBe(true);
  act(() => useEditorStore.getState().undo());
  altDrop('G2', 20);
  expect(layer('G1 copy').parentId).toBe('G2');
});

it('a closed group opens under a resting drag without touching the document, and closes again unless dropped into', () => {
  vi.useFakeTimers();
  try {
    const group = createGroupLayer({ collapsed: true, height: 32, id: 'G', name: 'G', width: 32 });
    openStack([raster('A', { parentId: 'G' }), group, raster('B')], 'B');
    const before = useEditorStore.getState().document;
    // Rows: B, G.
    const hold = (data: DataTransfer, ms: number) => {
      fireEvent.dragStart(row('B'), { dataTransfer: data });
      drag('dragOver', row('G'), data, ROW + 20);
      act(() => { vi.advanceTimersByTime(ms); });
    };
    let data = transfer();
    hold(data, 400);
    // Passing over its edge starts the wait again.
    drag('dragOver', row('G'), data, ROW + 2);
    act(() => { vi.advanceTimersByTime(400); });
    expect(screen.queryByRole('row', { name: 'A' })).toBeNull();
    drag('dragOver', row('G'), data, ROW + 20);
    act(() => { vi.advanceTimersByTime(600); });
    expect(row('G').getAttribute('aria-expanded')).toBe('true');
    expect(row('A')).toBeTruthy();
    expect(useEditorStore.getState().document).toBe(before);
    fireEvent.dragEnd(row('B'), { dataTransfer: data });
    expect(screen.queryByRole('row', { name: 'A' })).toBeNull();

    data = transfer();
    hold(data, 600);
    // Rows: B, G, A.
    drag('dragOver', row('A'), data, 3 * ROW - 2);
    drag('drop', row('A'), data, 3 * ROW - 2);
    expect(layer('B').parentId).toBe('G');
    expect(layer('G').collapsed).toBe(false);
    expect(undoLabels()).toEqual(['Reorder layer']);
  } finally { vi.useRealTimers(); }
});

it('says once that layers show through a mask, over the panel, then keeps the words on an info mark', () => {
  vi.useFakeTimers();
  try {
    openStack([raster('A'), raster('B', { hasMask: true })], 'B');
    const words = /^Layers below show through the mask/;
    const status = () => screen.getByTestId('drive-layers-panel').querySelector('p[role="status"]')!;
    expect(status().textContent).toBe('');
    act(() => useEditorStore.setState({ activeEditTarget: { kind: 'mask', layerId: 'B' } }));
    expect(status().textContent).toMatch(words);
    expect(status().className).toContain('absolute');
    act(() => { vi.advanceTimersByTime(5000); });
    expect(status().className).toContain('opacity-0');
    expect(screen.getByRole('button', { name: words })).toBeTruthy();
  } finally { vi.useRealTimers(); }
});

it('says over the panel why a typed opacity became another number', () => {
  openStack([raster('A')], 'A');
  fireEvent.click(document.querySelector('[data-scrub-readout]')!);
  const field = screen.getByRole('spinbutton', { name: /opacity/i });
  fireEvent.change(field, { target: { value: '-20' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(layer('A').opacity).toBe(0);
  const status = screen.getByTestId('drive-layers-panel').querySelector('p[role="status"]')!;
  expect(status.textContent).toBe('Opacity set to the 0 % minimum.');
  expect(status.className).toContain('absolute');
});

it('duplicates or groups layers dropped on those footer buttons, and asks before deleting', async () => {
  openStack([raster('A'), raster('B')], 'A');
  const action = (name: string) => document.querySelector<HTMLElement>(`[data-layer-drop-action="${name}"]`)!;
  const dropOn = (name: string) => {
    const data = transfer();
    fireEvent.dragStart(row('B'), { dataTransfer: data });
    drag('dragOver', action(name), data);
    const words = screen.getByTestId('drive-layers-panel').querySelector('p[role="status"]')!.textContent!.replace('\u200B', '');
    drag('drop', action(name), data);
    return words;
  };

  expect(dropOn('delete')).toBe('Delete “B”…');
  expect(names()).toEqual(['A', 'B']);
  const dialog = await screen.findByRole('alertdialog', { name: 'Delete Layer' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(names()).toEqual(['A', 'B']);

  expect(dropOn('group')).toBe('Group “B”');
  expect(layer('B').parentId).toBe(useEditorStore.getState().document!.layers.find((entry) => entry.type === 'group')!.id);
});

it('clips and releases with Alt on the line between two rows, and only there', () => {
  openStack([raster('A'), raster('B')], 'A');
  fireEvent.click(row('B'), { altKey: true, clientY: ROW / 2 });
  expect(layer('B').clipToBelow).toBe(false);
  fireEvent.click(row('B'), { altKey: true, clientY: ROW - 1 });
  expect(layer('B').clipToBelow).toBe(true);
  // The line is the same from the row below it.
  fireEvent.click(row('A'), { altKey: true, clientY: ROW + 1 });
  expect(layer('B').clipToBelow).toBe(false);
  // Without Alt the edge selects, as ever.
  fireEvent.click(row('B'), { clientY: ROW - 1 });
  expect(layer('B').clipToBelow).toBe(false);
  expect(useEditorStore.getState().activeLayerId).toBe('B');
});

it('Tab in the name field renames the next layer down, Shift+Tab the one above', () => {
  openStack([raster('A'), raster('B')], 'B');
  fireEvent.keyDown(row('B'), { key: 'F2' });
  fireEvent.change(screen.getByRole('textbox', { name: 'Rename B' }), { target: { value: 'Top' } });
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Rename B' }), { key: 'Tab' });
  expect(names()).toEqual(['A', 'Top']);
  const next = screen.getByRole('textbox', { name: 'Rename A' });
  expect(document.activeElement).toBe(next);
  fireEvent.keyDown(next, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Rename Top' }));
});

it('Alt on a group chevron folds every group', () => {
  const groups = ['G1', 'G2'].map((name) => createGroupLayer({ height: 32, id: name, name, width: 32 }));
  openStack([raster('A', { parentId: 'G1' }), groups[0]!, raster('B', { parentId: 'G2' }), groups[1]!], 'G1');
  fireEvent.click(within(row('G2')).getByRole('button', { name: 'Collapse group' }), { altKey: true });
  expect([layer('G1').collapsed, layer('G2').collapsed]).toEqual([true, true]);
});

it('a right-click on the mask thumbnail lists the mask commands; elsewhere on the row, the layer’s', async () => {
  openStack([raster('A'), raster('B', { hasMask: true, maskLinked: false })], 'B');
  const mask = row('B').querySelector<HTMLElement>('[data-layer-cell="mask"]')!;
  expect(mask.querySelector('[data-mask-unlinked]')).not.toBeNull();
  fireEvent.contextMenu(mask);
  const menu = await screen.findByRole('menu');
  expect(within(menu).getByRole('menuitem', { name: /Invert Mask/ })).toBeTruthy();
  expect(within(menu).queryByRole('menuitem', { name: /^Rename/ })).toBeNull();
  fireEvent.keyDown(menu, { key: 'Escape' });
  fireEvent.contextMenu(row('B'));
  expect(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /^Rename/ })).toBeTruthy();
});
