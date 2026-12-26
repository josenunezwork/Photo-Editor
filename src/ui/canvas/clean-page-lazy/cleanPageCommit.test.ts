import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { buildCleanedPagesPdf, commitCleanedPageAsLayer, fitCleanedLayerOnCanvas } from './cleanPageCommit';

function makeBridge() {
  const installed = new Map<string, { width: number; height: number; bytes: number }>();
  const disposed: string[] = [];
  const bridge = {
    installLayerPixelsChecked: vi.fn((layer, width: number, height: number, pixels: Uint8Array) => {
      installed.set(layer.id, { width, height, bytes: pixels.byteLength });
      return true;
    }),
    installLayerPixelsCheckedAsync: vi.fn(async (layer, width: number, height: number, pixels: Uint8Array, opts?: { signal?: AbortSignal }) => {
      if (opts?.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      installed.set(layer.id, { width, height, bytes: pixels.byteLength });
      return true;
    }),
    disposeLayer: vi.fn((layerId: string) => {
      installed.delete(layerId);
      disposed.push(layerId);
    }),
  } as unknown as LayerResourceBridge;
  return { bridge, installed, disposed };
}

function makeSolidPage(width: number, height: number, shade: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = shade;
    data[i * 4 + 1] = shade;
    data[i * 4 + 2] = shade;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

afterEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.setState({
    automationDocumentIsolationActive: false,
    automationIsolationQuarantine: null,
  });
});

describe('cleanPageCommit', () => {
  it('adds the cleaned page as one layer in one History step and removes it cleanly on Undo', async () => {
    const base = createRasterLayer({ id: 'base', name: 'Desk Photo', width: 400, height: 300 });
    const doc = createDocument({ id: 'doc-1', name: 'Receipt', width: 400, height: 300, layers: [base], activeLayerId: base.id });
    const { bridge, installed, disposed } = makeBridge();
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().setResourceBridge(bridge);

    const historyBefore = useEditorStore.getState().history.undoStack.length;
    const cleaned = makeSolidPage(210, 297, 250);
    const result = await commitCleanedPageAsLayer(doc, cleaned);

    expect(result.status).toBe('kept');
    if (result.status !== 'kept') return;

    const afterKeep = useEditorStore.getState();
    expect(afterKeep.document?.layers).toHaveLength(2);
    expect(afterKeep.document?.layers[1]?.id).toBe(result.layerId);
    expect(afterKeep.document?.layers[1]?.sourceSize).toEqual({ w: 210, h: 297 });
    expect(afterKeep.history.undoStack.length).toBe(historyBefore + 1);
    expect(installed.has(result.layerId)).toBe(true);

    // One Undo removes the layer and disposes its GPU texture.
    useEditorStore.getState().undo();
    const afterUndo = useEditorStore.getState();
    expect(afterUndo.document?.layers).toHaveLength(1);
    expect(afterUndo.history.undoStack.length).toBe(historyBefore);
    expect(disposed).toContain(result.layerId);
    expect(installed.has(result.layerId)).toBe(false);
  });

  it('leaves zero History entries and zero leaked textures when cancelled or when the photo changed', async () => {
    const base = createRasterLayer({ id: 'base', name: 'Photo', width: 300, height: 200 });
    const doc = createDocument({ id: 'doc-2', name: 'Letter', width: 300, height: 200, layers: [base], activeLayerId: base.id });
    const { bridge, installed } = makeBridge();
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().setResourceBridge(bridge);

    const ac = new AbortController();
    ac.abort();
    await expect(commitCleanedPageAsLayer(doc, makeSolidPage(100, 140, 255), ac.signal)).rejects.toThrow(/Cancelled/i);
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
    expect(installed.size).toBe(0);

    // Stale revision must dispose any provisional upload and touch neither document nor History.
    const changedDoc = { ...doc, revision: doc.revision + 1 };
    useEditorStore.setState({ document: changedDoc });
    const stale = await commitCleanedPageAsLayer(doc, makeSolidPage(100, 140, 255));
    expect(stale.status).toBe('stale');
    expect(installed.size).toBe(0);
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
  });

  it('fits oversized cleaned pages inside canvas display bounds while keeping 1:1 for pages that fit', () => {
    expect(fitCleanedLayerOnCanvas(200, 280, 400, 300)).toEqual({
      width: 200,
      height: 280,
      offset: { x: 100, y: 10 },
    });
    expect(fitCleanedLayerOnCanvas(600, 900, 400, 300)).toEqual({
      width: 200,
      height: 300,
      offset: { x: 100, y: 0 },
    });
  });

  it('refuses Keep before GPU allocation when memory admission or edit/isolation guards reject it', async () => {
    const base = createRasterLayer({ id: 'base', name: 'Photo', width: 400, height: 300 });
    const doc = createDocument({ id: 'doc-3', name: 'Big Page', width: 400, height: 300, layers: [base], activeLayerId: base.id });
    const { bridge, installed } = makeBridge();
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().setResourceBridge(bridge);

    // 1. Isolation active must refuse before touching GPU textures or History.
    useEditorStore.setState({ automationDocumentIsolationActive: true });
    const busy = await commitCleanedPageAsLayer(doc, makeSolidPage(200, 280, 255));
    expect(busy.status).toBe('busy');
    expect(installed.size).toBe(0);
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
    useEditorStore.setState({ automationDocumentIsolationActive: false });

    // 2. Exceeding the document byte ceiling must refuse cleanly before installing any layer pixels.
    useEditorStore.setState((state) => ({
      history: { ...state.history, estimatedMemoryBytes: 10 * 1024 * 1024 * 1024 },
    }));
    const mem = await commitCleanedPageAsLayer(doc, makeSolidPage(200, 280, 255));
    expect(mem.status).toBe('memory');
    if (mem.status === 'memory') expect(mem.message.length).toBeGreaterThan(10);
    expect(installed.size).toBe(0);
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
  });

  it('builds a multi-page PDF in exact page order with requested sheet size and passes pre-encoded JPEGs straight through', async () => {
    const jpegStub = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    const bytes = await buildCleanedPagesPdf([
      { kind: 'jpeg', data: jpegStub, width: 20, height: 30 },
      makeSolidPage(30, 20, 240),
    ], 'letter');
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.startsWith('%PDF-1.7\n')).toBe(true);
    expect(text).toContain('/Count 2');
    expect(text).toContain('/Filter /DCTDecode');
    expect(text).toContain('/MediaBox [0 0 612 792]');
    expect(text).toContain('/MediaBox [0 0 792 612]');
  });
});
