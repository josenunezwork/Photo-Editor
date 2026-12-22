// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
// jsdom has no PointerEvent; without it a pointerdown carries no button or position.
vi.stubGlobal('PointerEvent', MouseEvent);

const actions = vi.hoisted(() => ({
  editActiveTextOnCanvas: vi.fn(() => true),
  hasInlineTextDraft: vi.fn(() => false),
  showToast: vi.fn(),
}));
vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>(),
  useCanvasActions: () => actions,
}));

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { hiddenTextLayerEditRefusalMessage, lockedTextLayerEditRefusalMessage, textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

const THUMBNAIL = 'data:image/png;base64,AAAA';
const alphaToSelection = vi.fn(async () => 'applied' as const);

function openStack(patch: Partial<Layer> = {}, group?: Layer) {
  const base = createRasterLayer({ height: 64, id: 'base', name: 'Base', width: 64 });
  const caption: Layer = {
    ...createRasterLayer({ height: 64, id: 'caption', name: 'Caption', width: 64 }), text: createTextContent(64, 64), ...patch,
  };
  const layers = group ? [base, caption, group] : [base, caption];
  useEditorStore.setState({
    activeEditTarget: { kind: 'layer', layerId: 'base' },
    activeLayerId: 'base',
    activeTool: 'brush',
    alphaToSelection,
    document: { ...createDocument({ height: 64, name: 'Stack', width: 64 }), activeLayerId: 'base', layers },
    hubOpen: false,
    layerThumbnails: { base: { layer: THUMBNAIL }, caption: { layer: THUMBNAIL } } as never,
    selectedLayerIds: ['base'],
  });
  render(<TooltipProvider><LayersPanel /></TooltipProvider>);
}

const thumbnail = (name: string) => within(screen.getByRole('row', { name })).getByRole('button', { name: /pixels/ });

function press(target: Element, detail: number) {
  const at = { button: 0, clientX: 40, clientY: 120, detail };
  fireEvent.pointerDown(target, at);
  fireEvent.mouseDown(target, at);
  fireEvent.mouseUp(target, at);
  fireEvent.click(target, at);
}

const originalAlphaToSelection = useEditorStore.getState().alphaToSelection;

beforeEach(() => {
  vi.clearAllMocks();
  actions.editActiveTextOnCanvas.mockReturnValue(true);
  actions.hasInlineTextDraft.mockReturnValue(false);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ alphaToSelection: originalAlphaToSelection, document: null, activeLayerId: null, selectedLayerIds: [], layerThumbnails: {} });
});

it('shows a T for live text and the pixels again once it is rasterized', () => {
  openStack();
  expect(thumbnail('Caption').querySelector('svg.lucide-type')).not.toBeNull();
  expect(thumbnail('Caption').querySelector('img')).toBeNull();
  expect(thumbnail('Base').querySelector('img')).not.toBeNull();
  cleanup();

  openStack({ text: undefined });
  expect(thumbnail('Caption').querySelector('img')).not.toBeNull();
});

it('double-clicking the T selects the layer and opens its text once, even when the row moves under the pointer', () => {
  openStack();
  const documentId = useEditorStore.getState().document!.id;

  press(thumbnail('Caption'), 1);
  const underSecondPress = screen.getByRole('button', { name: /^Delete layer/ });
  press(underSecondPress, 2);
  fireEvent.doubleClick(underSecondPress, { button: 0, clientX: 40, clientY: 120, detail: 2 });

  expect(useEditorStore.getState().activeLayerId).toBe('caption');
  expect(actions.editActiveTextOnCanvas).toHaveBeenCalledTimes(1);
  expect(actions.editActiveTextOnCanvas).toHaveBeenCalledWith(documentId, 'caption');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('textbox', { name: /^Rename/ })).toBeNull();
  expect(actions.showToast).not.toHaveBeenCalled();
});

it.each([
  ['the layer is locked', { locked: true }, undefined, lockedTextLayerEditRefusalMessage('Caption')],
  ['its group is locked', { parentId: 'lockup' }, { locked: true }, lockedTextLayerEditRefusalMessage('Caption', true)],
  ['the layer is hidden', { visible: false }, undefined, hiddenTextLayerEditRefusalMessage('Caption')],
])('says why nothing opens when %s', (_case, patch, groupPatch, message) => {
  openStack(patch, groupPatch && { ...createGroupLayer({ id: 'lockup', name: 'Lockup', width: 64, height: 64 }), ...groupPatch });

  fireEvent.doubleClick(thumbnail('Caption'));

  expect(actions.editActiveTextOnCanvas).not.toHaveBeenCalled();
  expect(actions.showToast).toHaveBeenCalledExactlyOnceWith(message, 'info');
});

it('keeps another open text draft instead of replacing it', () => {
  openStack();
  actions.hasInlineTextDraft.mockReturnValue(true);

  fireEvent.doubleClick(thumbnail('Caption'));

  expect(actions.editActiveTextOnCanvas).not.toHaveBeenCalled();
  expect(actions.showToast.mock.calls[0]?.[0]).toBe(textPlacementCopy.finishCanvasDraft);
});

it('Cmd/Ctrl+click still loads the text as a selection, and pixel thumbnails have no double-click', () => {
  openStack();
  for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
    fireEvent.pointerDown(thumbnail('Caption'), { button: 0, ...modifier });
    fireEvent.click(thumbnail('Caption'), modifier);
    fireEvent.doubleClick(thumbnail('Caption'), modifier);
  }
  fireEvent.doubleClick(thumbnail('Base'));

  expect(alphaToSelection).toHaveBeenCalledTimes(2);
  expect(alphaToSelection).toHaveBeenCalledWith('caption', 'replace');
  expect(actions.editActiveTextOnCanvas).not.toHaveBeenCalled();
});
