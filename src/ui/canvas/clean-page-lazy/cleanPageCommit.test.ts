import { afterEach, describe, expect, it, vi } from 'vitest';

import { registerShopReadyPort } from '@/lib/shell/shopReadyState';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { landMask8, landMask8Async } from '@/lib/sky/skyMood';
import { readCompositeStrips } from '@/ui/canvas/readCompositeStrips';

import { keepCleanedPage, readOpenDocumentRgba } from './cleanPageCommit';
import { CLEAN_PAGE_COPY as COPY } from './cleanPageCopy';

/** A document of one photo in the store, and a stand-in for the graphics card that remembers which layers lie on it. */
function openPhoto() {
  const base = createRasterLayer({ id: 'base', name: 'Desk Photo', width: 400, height: 300 });
  const document = createDocument({ id: 'doc', name: 'Receipt', width: 400, height: 300, layers: [base], activeLayerId: base.id });
  const onCard = new Set<string>();
  const install = vi.fn((layer: { readonly id: string }) => { onCard.add(layer.id); return true; });
  const bridge = {
    installLayerPixelsChecked: install,
    installLayerPixelsCheckedAsync: async (layer: { readonly id: string }) => install(layer),
    disposeLayer: (id: string) => { onCard.delete(id); },
  } as unknown as LayerResourceBridge;
  useEditorStore.getState().setDocument(document);
  useEditorStore.getState().setResourceBridge(bridge);
  return { document: useEditorStore.getState().document!, install, onCard };
}

const page = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(250) });
const steps = () => useEditorStore.getState().history.undoStack.length;

afterEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.setState({ automationDocumentIsolationActive: false });
});

describe('keepCleanedPage', () => {
  it('adds one layer and cuts the canvas to it in one step of History, and Undo takes all back', async () => {
    const { document, onCard } = openPhoto();
    expect(await keepCleanedPage(document, page(200, 280), new AbortController().signal)).toBeNull();

    const kept = useEditorStore.getState().document!, layer = kept.layers[1]!;
    expect([kept.width, kept.height]).toEqual([200, 280]);
    expect(layer).toMatchObject({ name: COPY.layerBaseName, offset: { x: 0, y: 0 }, size: { h: 280, w: 200 }, sourceSize: { h: 280, w: 200 } });
    expect([steps(), onCard.has(layer.id)]).toEqual([1, true]);

    useEditorStore.getState().undo();
    const again = useEditorStore.getState().document!;
    expect([again.width, again.height, again.layers.length]).toEqual([400, 300, 1]);
    expect([steps(), onCard.size]).toEqual([0, 0]);
  });

  it('leaves no layer, no step and no pixels when it is stopped or the photo has changed', async () => {
    const { document, install, onCard } = openPhoto();
    const stopped = new AbortController();
    install.mockImplementationOnce(({ id }) => { onCard.add(id); stopped.abort(); return true; });
    expect(await keepCleanedPage(document, page(100, 140), stopped.signal)).toBeNull();
    expect([steps(), onCard.size]).toEqual([0, 0]);

    useEditorStore.setState({ document: { ...document, revision: document.revision + 1 } });
    expect(await keepCleanedPage(document, page(100, 140), new AbortController().signal)).toBe(COPY.documentChanged);
    expect([steps(), onCard.size]).toEqual([0, 0]);
  });

  it('refuses before any pixels are laid when another edit runs or the memory has no room', async () => {
    const { document, install } = openPhoto();
    useEditorStore.setState({ automationDocumentIsolationActive: true });
    expect(await keepCleanedPage(document, page(200, 280), new AbortController().signal)).toBe(COPY.busyEdit);
    useEditorStore.setState((state) => ({
      automationDocumentIsolationActive: false, history: { ...state.history, estimatedMemoryBytes: 10 * 1024 ** 4 },
    }));
    expect(await keepCleanedPage(document, page(200, 280), new AbortController().signal)).toEqual(expect.any(String));
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);
  });

  it('reads the open photo through async composite readback when available', async () => {
    const { document } = openPhoto();
    const syncRead = vi.fn();
    const asyncRead = vi.fn(async () => ({ width: 4, height: 3, data: new Uint8Array(4 * 3 * 4).fill(240) }));
    const unregister = registerShopReadyPort({
      renderer: () => ({ readCompositePixelsSrgb: syncRead, readCompositePixelsSrgbAsync: asyncRead }) as never,
      editIsActive: () => false,
      markDirty: () => undefined,
    } as never);
    try {
      const read = await readOpenDocumentRgba(document.id, new AbortController().signal);
      expect(asyncRead).toHaveBeenCalledTimes(1);
      expect(syncRead).not.toHaveBeenCalled();
      expect([read?.image.width, read?.image.height]).toEqual([4, 3]);
    } finally {
      unregister();
    }
  });

  it('reads >4 MP composites in strips byte-identically to a single read and stops immediately on cancel', async () => {
    const width = 2500, height = 2000; // 5 MP (> 4 MP threshold)
    const full = new Uint8Array(width * height * 4);
    for (let i = 0; i < full.length; i += 1) full[i] = (i * 31 + 17) & 255;
    const regionCalls: Array<{ x: number; y: number; w: number; h: number }> = [];
    const compositor = {
      readCompositePixelsSrgb: () => ({ width, height, data: full }),
      readCompositeRegionPixelsSrgbAsync: async (_doc: unknown, rect: { x: number; y: number; w: number; h: number }) => {
        regionCalls.push(rect);
        const start = rect.y * width * 4;
        const end = (rect.y + rect.h) * width * 4;
        return { width: rect.w, height: rect.h, data: full.slice(start, end) };
      },
    };
    const doc = createDocument({ id: 'big', name: 'Big', width, height, layers: [], activeLayerId: null });
    const striped = await readCompositeStrips(compositor as never, doc, new AbortController().signal);
    expect(regionCalls.length).toBeGreaterThan(1);
    expect(striped?.width).toBe(width);
    expect(striped?.height).toBe(height);
    expect(Buffer.compare(Buffer.from(striped!.data), Buffer.from(full))).toBe(0);

    // Mid-strip abort stops reading further strips and returns null.
    const abort = new AbortController();
    let seen = 0;
    const abortComp = {
      readCompositePixelsSrgb: () => ({ width, height, data: full }),
      readCompositeRegionPixelsSrgbAsync: async (_doc: unknown, rect: { x: number; y: number; w: number; h: number }) => {
        seen += 1;
        if (seen === 1) abort.abort();
        return { width: rect.w, height: rect.h, data: new Uint8Array(rect.w * rect.h * 4) };
      },
    };
    expect(await readCompositeStrips(abortComp as never, doc, abort.signal)).toBeNull();
    expect(seen).toBe(1);

    // Mutating the open document mid-strip stops readOpenDocumentRgba and returns null (no torn pixels).
    const { document: liveDoc } = openPhoto();
    const bigDoc = { ...liveDoc, width, height };
    useEditorStore.getState().setDocument(bigDoc);
    let stripsSeen = 0;
    const unregister = registerShopReadyPort({
      renderer: () => ({
        readCompositePixelsSrgb: () => ({ width, height, data: full }),
        readCompositeRegionPixelsSrgbAsync: async (_doc: unknown, rect: { x: number; y: number; w: number; h: number }) => {
          stripsSeen += 1;
          if (stripsSeen === 1) {
            useEditorStore.setState({ document: { ...bigDoc, revision: bigDoc.revision + 1 } });
          }
          return { width: rect.w, height: rect.h, data: new Uint8Array(rect.w * rect.h * 4) };
        },
      }) as never,
      editIsActive: () => false,
      markDirty: () => undefined,
    } as never);
    try {
      expect(await readOpenDocumentRgba(bigDoc.id, new AbortController().signal)).toBeNull();
      expect(stripsSeen).toBe(1);
    } finally {
      unregister();
    }

    // Chunked sky land mask inversion matches synchronous inversion across multiple chunks and stops mid-loop on abort.
    const sky = new Uint8Array(1024);
    for (let i = 0; i < sky.length; i += 1) sky[i] = (i * 19) & 255;
    const syncLand = landMask8(sky);
    const asyncLand = await landMask8Async(sky, new AbortController().signal, 256);
    expect(asyncLand).toEqual(syncLand);

    const midAbort = new AbortController();
    const realSetTimeout = globalThis.setTimeout;
    let yields = 0;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: TimerHandler, ms?: number, ...rest: unknown[]) => {
      yields += 1;
      if (yields === 2) midAbort.abort();
      return realSetTimeout(fn, ms, ...rest);
    }) as typeof setTimeout);
    try {
      expect(await landMask8Async(sky, midAbort.signal, 256)).toBeNull();
      expect(yields).toBe(2);
    } finally {
      spy.mockRestore();
    }
  });
});
