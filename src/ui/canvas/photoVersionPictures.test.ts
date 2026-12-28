import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { encodePixelsToBlob } from '@/lib/export/exportFormats';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { photosAsFiles, type OtherPhotoPorts } from './photoVersionPictures';

vi.mock('@/lib/export/exportFormats', () => ({
  encodePixelsToBlob: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
}));

vi.mock('@/lib/image/fullResolution', () => ({
  awaitPendingFullResolutionUpgrade: vi.fn(async () => undefined),
}));

vi.mock('@/state/editorStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/state/editorStore')>();
  return { ...actual, flushPendingRasterCommit: vi.fn() };
});

vi.mock('./hooks/documentTabPaging', () => ({
  acquireDocumentResourceVisit: vi.fn(async () => () => undefined),
  captureDocumentTabPreview: vi.fn(async () => null),
  loadDocumentAhead: vi.fn(async () => undefined),
  pageInactiveDocument: vi.fn(async () => undefined),
  photosFitTogether: vi.fn(() => false),
}));

const encodePixelsToBlobMock = vi.mocked(encodePixelsToBlob);
const flushPendingRasterCommitMock = vi.mocked(flushPendingRasterCommit);

function makeDoc(name: string): Document {
  const layer = createRasterLayer({ name, width: 4, height: 4 });
  return createDocument({ name, width: 4, height: 4, layers: [layer], activeLayerId: layer.id });
}

function makeTab(id: string, document: Document): DocumentTabSession {
  return {
    id,
    title: document.name,
    kind: 'document',
    dirty: false,
    memoryBytes: 0,
    origin: { kind: 'opened-file', name: `${document.name}.jpg` },
    session: { document, history: { undoStack: [], redoStack: [] }, dirty: false } as unknown as DocumentTabSession['session'],
  };
}

afterEach(() => {
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, arrivingTabId: null, askedTabId: null, busy: false, transitioning: false });
  useEditorStore.setState({ document: null });
  vi.clearAllMocks();
});

describe('photosAsFiles', () => {
  it('flushes pending raster commits before reading the active tab and forwards AbortSignal to PNG encoding', async () => {
    const doc = makeDoc('Portrait');
    useDocumentTabsStore.setState({ activeTabId: 'tab-1', tabs: [makeTab('tab-1', doc)] });
    useEditorStore.setState({ document: doc });

    const pixels = { width: 4, height: 4, data: new Uint8Array(64) };
    const readCompositePixelsSrgbAsync = vi.fn(async () => pixels);
    const ports: OtherPhotoPorts = {
      readRenderer: () => ({ readCompositePixelsSrgbAsync } as unknown as Compositor),
      isChangingTab: () => false,
      refreshTabBytes: async () => undefined,
    };
    const controller = new AbortController();

    const result = await photosAsFiles(ports, ['tab-1'], controller.signal);

    expect(flushPendingRasterCommitMock).toHaveBeenCalledTimes(1);
    expect(readCompositePixelsSrgbAsync).toHaveBeenCalledWith(doc, controller.signal);
    expect(encodePixelsToBlobMock).toHaveBeenCalledWith(pixels, { format: 'png' }, true, controller.signal);
    expect(result.missed).toEqual([]);
    expect(result.files).toHaveLength(1);
    expect(result.files[0]!.name).toBe('Portrait.png');
  });

  it('skips encoding and reports no missed photos when aborted during readback', async () => {
    const doc = makeDoc('Large');
    useDocumentTabsStore.setState({ activeTabId: 'tab-1', tabs: [makeTab('tab-1', doc)] });
    useEditorStore.setState({ document: doc });

    const controller = new AbortController();
    const readCompositePixelsSrgbAsync = vi.fn(async () => {
      controller.abort();
      return { width: 4, height: 4, data: new Uint8Array(64) };
    });
    const ports: OtherPhotoPorts = {
      readRenderer: () => ({ readCompositePixelsSrgbAsync } as unknown as Compositor),
      isChangingTab: () => false,
      refreshTabBytes: async () => undefined,
    };

    const result = await photosAsFiles(ports, ['tab-1'], controller.signal);

    expect(encodePixelsToBlobMock).not.toHaveBeenCalled();
    expect(result).toEqual({ files: [], missed: [] });
  });

  it('downscales oversized inactive tabs via captureCompositeSampleAsync when maxEdge and jpeg are requested', async () => {
    const largeLayer = createRasterLayer({ name: 'Big', width: 4000, height: 3000 });
    const largeDoc = createDocument({ name: 'Big', width: 4000, height: 3000, layers: [largeLayer], activeLayerId: largeLayer.id });
    useDocumentTabsStore.setState({ activeTabId: 'tab-other', tabs: [makeTab('tab-big', largeDoc)] });
    useEditorStore.setState({ document: makeDoc('Active') });

    const samplePixels = { width: 1200, height: 900, data: new Uint8Array(1200 * 900 * 4) };
    const captureCompositeSampleAsync = vi.fn(async () => samplePixels);
    const readCompositePixelsSrgbAsync = vi.fn();
    const ports: OtherPhotoPorts = {
      readRenderer: () => ({ captureCompositeSampleAsync, readCompositePixelsSrgbAsync } as unknown as Compositor),
      isChangingTab: () => false,
      refreshTabBytes: async () => undefined,
    };
    const controller = new AbortController();

    const result = await photosAsFiles(ports, ['tab-big'], controller.signal, { maxEdge: 1200, format: 'jpeg', quality: 0.98 });

    expect(captureCompositeSampleAsync).toHaveBeenCalledWith(largeDoc, 1200, controller.signal, undefined, true);
    expect(readCompositePixelsSrgbAsync).not.toHaveBeenCalled();
    expect(encodePixelsToBlobMock).toHaveBeenCalledWith(samplePixels, { format: 'jpeg', quality: 0.98, matte: [255, 255, 255] }, true, controller.signal);
    expect(result.files).toHaveLength(1);
    expect(result.files[0]!.name).toBe('Big.jpg');
    expect(result.files[0]!.type).toBe('image/jpeg');
  });
});
