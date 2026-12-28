// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { derivePhotoColorSet } from '@/lib/design/designColorSets';
import { newDesignRoleLayerId } from '@/lib/design/designLayerRoles';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { newPhotoFrameShapeId } from '@/lib/layer/photoFrame';
import { calendarBackgroundShapeId } from '@/lib/shell/calendarState';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect, validateVectorContent } from '@/model/VectorContent';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createDesignDocument } from './createDesignDocument';
import { DesignPickerDialog, readOpenDesignPhotos } from './DesignPickerDialog';
import { readPhotoColorSet } from './designSamplePhotos';

let mockActions: CanvasActions | null = null;
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => mockActions,
}));

vi.mock('./createDesignDocument', () => ({
  createDesignDocument: vi.fn(),
}));

vi.mock('./DesignDrawing', () => ({
  DesignDrawing: () => null,
}));

vi.mock('./designSamplePhotos', () => ({
  designSamplePhotoUrl: (key: string) => `sample://${key}`,
  readPhotoColorSet: vi.fn(async () => derivePhotoColorSet([])),
}));

const createDesignDocumentMock = vi.mocked(createDesignDocument);
const readPhotoColorSetMock = vi.mocked(readPhotoColorSet);

function makePhotoDoc(name: string): Document {
  const layer = createRasterLayer({ name, width: 800, height: 600 });
  return createDocument({ name, width: 800, height: 600, layers: [layer], activeLayerId: layer.id });
}

function makeVectorDoc(name: string, shapeIds: readonly string[], layerIdPrefix?: string): Document {
  const layers = shapeIds.map((shapeId, idx) => ({
    ...createRasterLayer({ id: layerIdPrefix ? newDesignRoleLayerId('ground') : undefined, name: `L${idx}`, width: 800, height: 600 }),
    vector: validateVectorContent({
      shapes: [{
        id: shapeId,
        path: shapePathFromRect('rect', { x: idx * 410, y: 0, w: 390, h: 600 }),
        fill: createVectorFill({ color: '#ffffff', enabled: true }),
        stroke: createVectorStroke({ enabled: false }),
      }],
    })!,
  }));
  return createDocument({ name, width: 800, height: 600, layers, activeLayerId: layers[0]?.id ?? null });
}

function makeTab(id: string, document: Document | null, opts: Partial<DocumentTabSession> = {}): DocumentTabSession {
  return {
    id,
    title: document?.name ?? 'Empty',
    kind: document ? 'document' : 'empty',
    dirty: false,
    memoryBytes: 0,
    preview: document ? `data:image/png;base64,${id}` : undefined,
    origin: document ? { kind: 'opened-file', name: `${document.name}.jpg` } : undefined,
    session: document ? { document, history: { undoStack: [], redoStack: [] }, dirty: false } as unknown as DocumentTabSession['session'] : null,
    ...opts,
  };
}

function resetStores() {
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, arrivingTabId: null, askedTabId: null, busy: false, transitioning: false });
  useEditorStore.setState({ document: null });
}

afterEach(() => {
  cleanup();
  resetStores();
  vi.clearAllMocks();
});

describe('DesignPickerDialog open-photo loading', () => {
  it('orders the front tab first, uses editorStore for it, caps at widest design, and filters non-photo tabs', () => {
    const first = makePhotoDoc('First');
    const second = makePhotoDoc('Second');
    const third = makePhotoDoc('Third');
    const blank = makePhotoDoc('Blank');
    const calendarDoc = makeVectorDoc('Calendar', [calendarBackgroundShapeId('cal1', 1)]);
    const collageDoc = makeVectorDoc('Collage', [newPhotoFrameShapeId(), newPhotoFrameShapeId()]);
    const savedDesignDoc = makeVectorDoc('Saved Design', ['shape-1'], 'design');

    useDocumentTabsStore.setState({
      activeTabId: 'tab-2',
      tabs: [
        makeTab('tab-empty', null),
        makeTab('tab-blank', blank, { origin: undefined }),
        makeTab('tab-cal', calendarDoc),
        makeTab('tab-collage', collageDoc),
        makeTab('tab-design', savedDesignDoc),
        makeTab('tab-1', first, { displayTitle: 'First Photo' }),
        makeTab('tab-2', makePhotoDoc('Stale'), { displayTitle: 'Second Photo' }),
        makeTab('tab-3', third, { displayTitle: 'Third Photo' }),
      ],
    });
    useEditorStore.setState({ document: second });

    const picked = readOpenDesignPhotos();
    expect(Object.keys(picked)).toEqual(['0', '1']);
    expect(picked[0]).toEqual({ name: 'Second Photo', tabId: 'tab-2', url: 'data:image/png;base64,tab-2' });
    expect(picked[1]).toEqual({ name: 'First Photo', tabId: 'tab-1', url: 'data:image/png;base64,tab-1' });

    // When the front tab's live editorStore document is a calendar page, it is excluded even if session was stale.
    useEditorStore.setState({ document: calendarDoc });
    const afterFrontExcluded = readOpenDesignPhotos();
    expect(afterFrontExcluded[0]).toEqual({ name: 'First Photo', tabId: 'tab-1', url: 'data:image/png;base64,tab-1' });
    expect(afterFrontExcluded[1]).toEqual({ name: 'Third Photo', tabId: 'tab-3', url: 'data:image/png;base64,tab-3' });
  });

  it('reads only frames used by the chosen design, never revokes tab previews, and stops with a toast if reading misses', async () => {
    const docA = makePhotoDoc('Portrait');
    const docB = makePhotoDoc('Lake');
    useDocumentTabsStore.setState({
      activeTabId: 'tab-b',
      tabs: [
        makeTab('tab-a', docA, { displayTitle: 'Portrait', preview: 'blob:tab-preview-a' }),
        makeTab('tab-b', docB, { displayTitle: 'Lake', preview: 'blob:tab-preview-b' }),
      ],
    });
    useEditorStore.setState({ document: docB });

    const prevRevoke = URL.revokeObjectURL;
    const revokeSpy = vi.fn();
    URL.revokeObjectURL = revokeSpy;
    const readPhotos = vi.fn();
    const showToast = vi.fn();
    const onOpenChange = vi.fn();
    mockActions = { photoLayouts: { readPhotos }, showToast } as unknown as CanvasActions;

    try {
      // Case 1: 1-frame default design reads only the front tab (slot 0), passing an AbortSignal.
      const bakedFile = new File([new Uint8Array([1, 2, 3])], 'Lake.png', { type: 'image/png' });
      readPhotos.mockResolvedValueOnce({ files: [bakedFile], missed: [] });
      createDesignDocumentMock.mockResolvedValueOnce(true);

      const { unmount } = render(<DesignPickerDialog onOpenChange={onOpenChange} open />);

      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      await waitFor(() => expect(createDesignDocumentMock).toHaveBeenCalledTimes(1));
      expect(readPhotos).toHaveBeenCalledTimes(1);
      expect(readPhotos).toHaveBeenCalledWith(['tab-b'], expect.any(AbortSignal));
      expect(createDesignDocumentMock.mock.calls[0]![0].photos).toEqual({
        0: { file: bakedFile, name: 'Lake' },
      });
      expect(onOpenChange).toHaveBeenCalledWith(false);

      unmount();
      expect(revokeSpy).not.toHaveBeenCalled();

      // Case 2: 2-frame design reads both tabs sequentially, front tab first.
      vi.clearAllMocks();
      const callOrder: string[] = [];
      const bakedB = new File([new Uint8Array([1])], 'Lake.png', { type: 'image/png' });
      const bakedA = new File([new Uint8Array([2])], 'Portrait.png', { type: 'image/png' });
      readPhotos.mockImplementation(async (ids: readonly string[]) => {
        callOrder.push(ids[0]!);
        return { files: [ids[0] === 'tab-b' ? bakedB : bakedA], missed: [] };
      });
      createDesignDocumentMock.mockResolvedValueOnce(true);

      const secondRender = render(<DesignPickerDialog onOpenChange={onOpenChange} open />);
      fireEvent.click(screen.getByRole('button', { name: 'Photo Thank You' }));
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      await waitFor(() => expect(createDesignDocumentMock).toHaveBeenCalledTimes(1));
      expect(callOrder).toEqual(['tab-b', 'tab-a']);
      expect(createDesignDocumentMock.mock.calls[0]![0].photos).toEqual({
        0: { file: bakedB, name: 'Lake' },
        1: { file: bakedA, name: 'Portrait' },
      });
      secondRender.unmount();

      // Case 3: missed open photo shows toast, never calls createDesignDocument, and keeps dialog open.
      vi.clearAllMocks();
      readPhotos.mockResolvedValueOnce({ files: [], missed: [{ name: 'Lake.png', reason: 'stalled' }] });

      render(<DesignPickerDialog onOpenChange={onOpenChange} open />);

      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      await waitFor(() => expect(showToast).toHaveBeenCalledWith('Could not read the open photo. Choose it as a file.', 'error'));
      expect(createDesignDocumentMock).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
    } finally {
      URL.revokeObjectURL = prevRevoke;
    }
  });

  it('stays completely idle when closed even as tab previews refresh', async () => {
    const doc = makePhotoDoc('Portrait');
    useDocumentTabsStore.setState({
      activeTabId: 'tab-1',
      tabs: [makeTab('tab-1', doc, { displayTitle: 'Portrait', preview: 'data:image/png;base64,v1' })],
    });
    useEditorStore.setState({ document: doc });

    const { rerender } = render(<DesignPickerDialog onOpenChange={vi.fn()} open />);
    await waitFor(() => expect(readPhotoColorSetMock).toHaveBeenCalledWith('data:image/png;base64,v1'));

    rerender(<DesignPickerDialog onOpenChange={vi.fn()} open={false} />);
    readPhotoColorSetMock.mockClear();

    act(() => {
      useDocumentTabsStore.setState((state) => ({
        ...state,
        tabs: state.tabs.map((t) => (t.id === 'tab-1' ? { ...t, preview: 'data:image/png;base64,v2' } : t)),
      }));
    });

    await Promise.resolve();
    expect(readPhotoColorSetMock).not.toHaveBeenCalled();
  });

  it('aborts mid-readPhotos on Cancel without reading later frames, showing a toast, or closing before readback settles', async () => {
    const docA = makePhotoDoc('Portrait');
    const docB = makePhotoDoc('Lake');
    useDocumentTabsStore.setState({
      activeTabId: 'tab-b',
      tabs: [
        makeTab('tab-a', docA, { displayTitle: 'Portrait' }),
        makeTab('tab-b', docB, { displayTitle: 'Lake' }),
      ],
    });
    useEditorStore.setState({ document: docB });

    let capturedSignal: AbortSignal | undefined;
    let resolveFirstRead!: (v: { files: File[]; missed: [] }) => void;
    const readPhotos = vi.fn((_ids: readonly string[], signal?: AbortSignal) => {
      capturedSignal = signal;
      return new Promise<{ files: File[]; missed: [] }>((resolve) => { resolveFirstRead = resolve; });
    });
    const showToast = vi.fn();
    const onOpenChange = vi.fn();
    mockActions = { photoLayouts: { readPhotos }, showToast } as unknown as CanvasActions;

    render(<DesignPickerDialog onOpenChange={onOpenChange} open />);
    fireEvent.click(screen.getByRole('button', { name: 'Photo Thank You' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(readPhotos).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(capturedSignal?.aborted).toBe(true);
    expect(onOpenChange).not.toHaveBeenCalled();

    await act(async () => {
      resolveFirstRead({ files: [], missed: [] });
      await Promise.resolve();
    });

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(readPhotos).toHaveBeenCalledTimes(1);
    expect(createDesignDocumentMock).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('clears open photos back to samples on Reset and falls through to slot 1 color set when slot 0 has no preview yet', async () => {
    const docA = makePhotoDoc('Portrait');
    const docB = makePhotoDoc('Lake');
    useDocumentTabsStore.setState({
      activeTabId: 'tab-b',
      tabs: [
        makeTab('tab-a', docA, { displayTitle: 'Portrait', preview: 'data:image/png;base64,slot1' }),
        makeTab('tab-b', docB, { displayTitle: 'Lake', preview: undefined }),
      ],
    });
    useEditorStore.setState({ document: docB });

    const readPhotos = vi.fn();
    const onOpenChange = vi.fn();
    mockActions = { photoLayouts: { readPhotos }, showToast: vi.fn() } as unknown as CanvasActions;
    createDesignDocumentMock.mockResolvedValueOnce(true);

    render(<DesignPickerDialog onOpenChange={onOpenChange} open />);
    fireEvent.click(screen.getByRole('button', { name: 'Photo Thank You' }));
    await waitFor(() => expect(readPhotoColorSetMock).toHaveBeenCalledWith('data:image/png;base64,slot1'));

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(createDesignDocumentMock).toHaveBeenCalledTimes(1));
    expect(readPhotos).not.toHaveBeenCalled();
    expect(createDesignDocumentMock.mock.calls[0]![0].photos).toEqual({});
  });

  it('keeps the design gallery as one Tab stop and moves selection with arrow keys', () => {
    render(<DesignPickerDialog onOpenChange={vi.fn()} open />);
    const gallery = document.querySelector<HTMLElement>('[data-design-gallery]')!;
    const tiles = [...gallery.querySelectorAll<HTMLButtonElement>('[data-design-tile]')];
    expect(tiles.length).toBeGreaterThan(3);
    expect(tiles.filter((tile) => tile.tabIndex === 0)).toHaveLength(1);
    expect(tiles[0]!.tabIndex).toBe(0);

    tiles[0]!.focus();
    const edgeUp = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true });
    tiles[0]!.dispatchEvent(edgeUp);
    expect(edgeUp.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(tiles[0]);

    fireEvent.keyDown(tiles[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tiles[1]);
    expect(tiles[1]!.tabIndex).toBe(0);
    expect(tiles[0]!.tabIndex).toBe(-1);

    fireEvent.keyDown(tiles[1]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(tiles[4]);
    expect(tiles[4]!.tabIndex).toBe(0);

    fireEvent.keyDown(tiles[4]!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(tiles[1]);
    expect(tiles[1]!.tabIndex).toBe(0);

    fireEvent.keyDown(tiles[1]!, { key: 'End' });
    expect(document.activeElement).toBe(tiles.at(-1));
    expect(tiles.at(-1)!.tabIndex).toBe(0);

    fireEvent.keyDown(tiles.at(-1)!, { key: 'Home' });
    expect(document.activeElement).toBe(tiles[0]);
    expect(tiles[0]!.tabIndex).toBe(0);
  });
});
