// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
// jsdom has no PointerEvent; without it a pointerdown carries no button or position.
vi.stubGlobal('PointerEvent', MouseEvent);

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useGlobalKeymap } from '@/lib/shell/keymap';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

const dialogs = {
  toggleCommandPalette: vi.fn(), toggleShortcuts: vi.fn(), openNewDocument: vi.fn(), openNewLayer: vi.fn(),
  openExport: vi.fn(), quickExport: vi.fn(), openMergeDown: vi.fn(), openUngroupLayer: vi.fn(),
  openImageSize: vi.fn(), openCanvasSize: vi.fn(), copyEditorHandoffPack: vi.fn(),
};

// The real window keymap, so a key that escapes the rename field reaches the
// same tool and selection shortcuts it reaches in the app.
function Editor() {
  useGlobalKeymap(null, dialogs);
  return <CanvasActionsProvider><TooltipProvider><LayersPanel /></TooltipProvider></CanvasActionsProvider>;
}

function openStack() {
  const layers = ['Base', 'Hero', 'Glow'].map((name, index) => createRasterLayer({
    height: 64, id: 'layer-' + index.toString(), name, width: 64,
  }));
  const document = { ...createDocument({ height: 64, name: 'Stack', width: 64 }), activeLayerId: 'layer-0', layers };
  useEditorStore.setState({
    activeEditTarget: { kind: 'layer', layerId: 'layer-0' },
    activeLayerId: 'layer-0',
    activeTool: 'move',
    document,
    hubOpen: false,
    layerThumbnails: {},
    selectedLayerIds: ['layer-0'],
  });
  render(<Editor />);
}

const row = (name: string) => screen.getByRole('row', { name });
const nameButton = (name: string) => within(row(name)).getByRole('button', { name });
const renameField = (name: string) => within(row(name)).getByRole('textbox', { name: 'Rename ' + name });
const undoDepth = () => useEditorStore.getState().history.undoStack.length;

// A real double-click: two presses at one spot, each press a pointerdown,
// mousedown, mouseup and click, then a dblclick on whatever is under the
// second press.
function press(target: Element, detail: number) {
  const at = { button: 0, clientX: 40, clientY: 120, detail };
  fireEvent.pointerDown(target, at);
  fireEvent.mouseDown(target, at);
  fireEvent.mouseUp(target, at);
  fireEvent.click(target, at);
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, activeLayerId: null, selectedLayerIds: [], layerThumbnails: {} });
  vi.restoreAllMocks();
});

it('double-clicking a layer name opens the same rename field as the pencil', () => {
  openStack();

  fireEvent.doubleClick(nameButton('Hero'));

  expect(document.activeElement).toBe(renameField('Hero'));
});

it('a double-click opens rename on the name it started on, even when selecting that layer moves the list under the pointer', () => {
  openStack();

  // Selecting a layer can reflow the dock (a mask hint, a taller Inspector,
  // scrolling the active row into view), so the second press of the same
  // double-click lands on another control: a row, or the panel's Delete button.
  press(nameButton('Hero'), 1);
  const underSecondPress = screen.getByRole('button', { name: /^Delete layer/ });
  press(underSecondPress, 2);
  fireEvent.doubleClick(underSecondPress, { button: 0, clientX: 40, clientY: 120, detail: 2 });

  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(renameField('Hero'));
  expect(useEditorStore.getState().document?.layers.map((layer) => layer.name)).toEqual(['Base', 'Hero', 'Glow']);
});

it('the row focus the first press schedules does not take focus back from the rename field', async () => {
  openStack();

  // Same spot, no reflow: the second press lands on the name again, before
  // the frame in which the first press moves focus to the row.
  press(nameButton('Hero'), 1);
  press(nameButton('Hero'), 2);
  const field = renameField('Hero');
  fireEvent.doubleClick(field, { button: 0, clientX: 40, clientY: 120, detail: 2 });
  expect(document.activeElement).toBe(field);

  await act(async () => { await new Promise((resolve) => { requestAnimationFrame(() => resolve(null)); }); });

  expect(document.activeElement).toBe(field);
  fireEvent.keyDown(field, { key: 'e', code: 'KeyE' });
  expect(useEditorStore.getState().activeTool).toBe('move');
});

it('two slow clicks are two clicks, not a rename', () => {
  openStack();
  const now = vi.spyOn(performance, 'now');

  now.mockReturnValue(1_000);
  press(nameButton('Hero'), 1);
  now.mockReturnValue(2_000);
  press(nameButton('Glow'), 1);

  expect(screen.queryByRole('textbox')).toBeNull();
  expect(useEditorStore.getState().activeLayerId).toBe('layer-2');
});

it('keys typed while renaming stay in the field: "e" types, Cmd+A selects the text, Enter is one History step', () => {
  openStack();

  // Control: from a focused row the window keymap is live, so these same keys
  // would switch tools and select all pixels.
  act(() => { row('Hero').focus(); });
  fireEvent.keyDown(row('Hero'), { key: 'e', code: 'KeyE' });
  expect(useEditorStore.getState().activeTool).toBe('eraser');
  act(() => { useEditorStore.setState({ activeTool: 'move' }); });

  fireEvent.doubleClick(nameButton('Hero'));
  const field = renameField('Hero') as HTMLInputElement;
  const selectionBefore = useEditorStore.getState().document?.selection ?? null;
  const depthBefore = undoDepth();

  fireEvent.keyDown(field, { key: 'e', code: 'KeyE' });
  fireEvent.change(field, { target: { value: 'Heroe' } });
  fireEvent.keyDown(field, { key: 'a', code: 'KeyA', metaKey: true });
  fireEvent.keyDown(field, { key: 'a', code: 'KeyA', ctrlKey: true });

  expect(useEditorStore.getState().activeTool).toBe('move');
  expect(useEditorStore.getState().document?.selection ?? null).toBe(selectionBefore);
  expect(undoDepth()).toBe(depthBefore);
  expect(document.activeElement).toBe(field);

  fireEvent.keyDown(field, { key: 'Enter', code: 'Enter' });

  expect(useEditorStore.getState().document?.layers[1]?.name).toBe('Heroe');
  expect(undoDepth()).toBe(depthBefore + 1);
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('Escape cancels a double-click rename without a History step', () => {
  openStack();
  const depthBefore = undoDepth();

  fireEvent.doubleClick(nameButton('Hero'));
  const field = renameField('Hero');
  fireEvent.change(field, { target: { value: 'Discarded' } });
  fireEvent.keyDown(field, { key: 'Escape', code: 'Escape' });
  fireEvent.blur(field);

  expect(useEditorStore.getState().document?.layers[1]?.name).toBe('Hero');
  expect(undoDepth()).toBe(depthBefore);
  expect(screen.queryByRole('textbox')).toBeNull();
});
