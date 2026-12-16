// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { renderHook } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Compositor } from '@/engine/Compositor';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import type { ProjectDocumentsModule } from '@/lib/library/projectDocumentAccess';
import * as sessionRecovery from '@/lib/platform/sessionRecovery';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { createBlankDocument, createDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { useDocumentIO, useDocumentLifecycle, type DocumentIOPorts, type DocumentLifecyclePorts } from './useDocumentIO';

const loadProjectDocuments = vi.hoisted(() => vi.fn<() => Promise<ProjectDocumentsModule>>());
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments }));
vi.mock('@/lib/project/gimpshop', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/project/gimpshop')>(), createGimpshopArchive: vi.fn(),
}));
vi.mock('@/lib/export/encode', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/encode')>(), downloadBlob: vi.fn(),
}));

type Pixels = { width: number; height: number; data: Uint8Array };
const size = 8;
const rgba = (value: number): Uint8Array => Uint8Array.from({ length: size * size * 4 }, (_, i) => i % 4 === 3 ? 255 : value);

/** The real Compositor mask rules over in-memory textures. */
function engine(masks: Map<string, Pixels>, paged = new Set<string>()): Compositor {
  return Object.assign(Object.create(Compositor.prototype) as object, {
    disposed: false, isContextLost: () => false, invalidate: vi.fn(),
    materializeLazyBackupsForSource: vi.fn(), bumpLayerSourceRevision: vi.fn(),
    readCompositePixelsSrgb: () => ({ width: size, height: size, data: rgba(149) }),
    readLayerPixelsSrgb: () => ({ width: size, height: size, data: rgba(71) }),
    readTextureSrgb: (texture: Pixels) => ({ ...texture, data: texture.data.slice() }),
    resources: {
      getMask: (id: string) => masks.get(id) ?? null,
      isLayerResourcePaged: (id: string) => paged.has(id),
      ensureLayerSourceTexture: vi.fn(),
      uploadMaskDataTopDown: (id: string, width: number, height: number, data: Float32Array) => {
        masks.set(id, { width, height, data: Uint8Array.from({ length: data.length * 4 }, (_, i) => i % 4 === 3 ? 255 : Math.round(data[i >> 2]! * 255)) });
      },
    },
  }) as unknown as Compositor;
}

let next = 0;
function photo(): { document: Document; layer: Layer } {
  const layer: Layer = { ...createRasterLayer({ id: `product-${String(next += 1)}`, name: 'Product', width: size, height: size }), hasMask: true };
  return { document: createDocument({ id: 'photo', name: 'Photo', width: size, height: size, layers: [layer] }), layer };
}

function open(document: Document): void {
  useEditorStore.getState().setDocument(document, { dirty: true });
  const session = useEditorStore.getState().captureDocumentSession();
  const tab: DocumentTabSession = { ...createEmptyDocumentTab('source'), kind: 'document', title: document.name, dirty: true, session };
  useDocumentTabsStore.getState().publish([tab], 'source');
}

/** An autosave from while the mask was still there. */
async function checkpoint(document: Document, value: number): Promise<void> {
  expect((await sessionRecovery.saveTiledRecoverySession({
    document, tabId: 'source', viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: () => ({ width: size, height: size, data: rgba(71) }),
    readMaskPixels: () => ({ width: size, height: size, data: rgba(value) }),
  })).status).toBe('saved');
}

function lifecycle(compositor: Compositor, showToast = vi.fn()) {
  const tabs = { get current() { return useDocumentTabsStore.getState().tabs; }, set current(next: DocumentTabSession[]) { useDocumentTabsStore.getState().publish(next); } };
  const ports = {
    document: useEditorStore.getState().document, documentTabsRef: tabs,
    activeDocumentTabIdRef: {
      get current() { return useDocumentTabsStore.getState().activeTabId ?? 'source'; },
      set current(id: string) { const state = useDocumentTabsStore.getState(); state.publish(state.tabs, id); },
    },
    activeSpatialContentAwareFillLeaseRef: { current: null }, activeSpatialDocumentIsolationRef: { current: null },
    captureRecentAssetRef: { current: vi.fn() }, latestRecentCaptureTokensRef: { current: new Map() },
    activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() },
    recentCaptureStatesRef: { current: new Map() }, cloneRef: { current: null }, closeLoadedProjectLayers: vi.fn(),
    compositorRef: { current: compositor }, confirmDiscardIfNeeded: vi.fn().mockResolvedValue(true),
    deferHeavyWorkRef: { current: new Set() }, dirtyRef: { current: false },
    documentFileHandlesRef: { current: new Map() }, documentFileHandleDocumentsRef: { current: new Map() },
    saveInFlightRef: { current: new Set() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' },
    inlineTextEditRef: { current: null }, interactionRef: { current: null }, isPhotoshop: () => false,
    liquifyRef: { current: null }, moveRef: { current: null }, normalizeProjectFileName: (name: string) => name,
    remapImportedProjectIds: (next: Document) => ({ document: next, sourceLayerIdByRuntimeId: new Map() }),
    setCloseDocumentRequest: vi.fn(), showToast, sourceDocumentDraftIsActive: () => false, sourceDocumentEditIsActive: () => false,
    strokeRef: { current: null }, tabOperationBusyRef: { current: false }, tabTransitionRef: { current: false },
  } as unknown as DocumentLifecyclePorts;
  return { showToast, ...renderHook(() => useDocumentLifecycle(ports)) };
}

type Stored = { hasMask: boolean; mask: number | null };
/** Records what one save would have written for the masked layer. */
function recordSaves(): Stored[] {
  const stored: Stored[] = [];
  const record = (input: { document: Document; readMaskPixels?: (layer: Layer) => Pixels | null }) => {
    const layer = input.document.layers[0]!;
    const mask = layer.hasMask ? input.readMaskPixels?.(layer) ?? null : null;
    if (layer.hasMask && !mask) throw new Error('Unable to read mask.');
    stored.push({ hasMask: layer.hasMask, mask: mask?.data[0] ?? null });
  };
  vi.mocked(createGimpshopArchive).mockImplementation(async input => { record(input); return new Uint8Array([1]); });
  loadProjectDocuments.mockResolvedValue({
    assessProjectSnapshotCapacity: vi.fn().mockResolvedValue({ decision: 'save-requested' }),
    saveProjectDocumentSnapshotDetailed: async (input: Parameters<typeof record>[0]) => { record(input); return { tileDocumentId: 'library/saved', estimatedBytes: 1, fidelity: 'editable' }; },
  } as unknown as ProjectDocumentsModule);
  return stored;
}

const saves = {
  'Save Project': async (compositor: Compositor, showToast = vi.fn()) => lifecycle(compositor, showToast).result.current.saveProject('photo.gimpshop'),
  'the library copy': async (compositor: Compositor, showToast = vi.fn()) => {
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'source' }, compositorRef: { current: compositor }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, pendingHandlesRef: { current: new Map() },
      latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() },
      recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      librarySnapshotIdentityMatches: (live: Document | null, expected: Document) => live === expected, showToast,
    } as unknown as DocumentIOPorts));
    return result.current.captureLibrarySnapshot('editable').then(() => true, () => false);
  },
};

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  // A jsdom Blob does not survive the structured clone that stores it.
  vi.stubGlobal('Blob', NodeBlob);
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false, transitioning: false, automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map() });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); useEditorStore.setState({ resourceBridge: null }); });

describe.each(Object.entries(saves))('%s of a layer whose mask is missing', (_name, save) => {
  it('stores the mask from the recovery copy, puts it back on the canvas and says nothing', async () => {
    const { document, layer } = photo();
    const masks = new Map<string, Pixels>();
    open(document);
    await checkpoint(document, 40);
    const stored = recordSaves();
    const showToast = vi.fn();
    expect(await save(engine(masks), showToast)).toBe(true);
    expect(stored).toEqual([{ hasMask: true, mask: 40 }]);
    expect(masks.get(layer.id)?.data[0]).toBe(40);
    expect(JSON.stringify(showToast.mock.calls)).not.toContain('was lost');
  });

  it('stores no mask and says so when none is left', async () => {
    const { document } = photo();
    open(document);
    const stored = recordSaves();
    const showToast = vi.fn();
    expect(await save(engine(new Map()), showToast)).toBe(true);
    expect(stored).toEqual([{ hasMask: false, mask: null }]);
    expect(showToast).toHaveBeenCalledWith('The mask on “Product” was lost, so the file was saved without it.', 'info');
    expect(useEditorStore.getState().document).toBe(document);
  });

  it('stores the real mask, not the older recovery copy, while there is one', async () => {
    const { document, layer } = photo();
    open(document);
    await checkpoint(document, 40);
    const stored = recordSaves();
    expect(await save(engine(new Map([[layer.id, { width: size, height: size, data: rgba(90) }]])))).toBe(true);
    expect(stored).toEqual([{ hasMask: true, mask: 90 }]);
  });

  it('refuses while the mask is only paged out', async () => {
    const { document, layer } = photo();
    open(document);
    await checkpoint(document, 40);
    const stored = recordSaves();
    const masks = new Map<string, Pixels>();
    expect(await save(engine(masks, new Set([layer.id])))).toBe(false);
    expect(stored).toEqual([]);
    expect(masks.size).toBe(0);
  });
});

describe('undoing committed Smart Object contents', () => {
  it('keeps the layer mask', async () => {
    const { document: parent, layer } = photo();
    layer.smartObject = { version: 1, name: 'Product' };
    const pixels = new Map([[layer.id, rgba(71)]]);
    const masks = new Map<string, Pixels>([[layer.id, { width: size, height: size, data: rgba(40) }]]);
    const copy = (from: string, to: string) => { pixels.set(to, pixels.get(from)!.slice()); };
    useEditorStore.getState().setDocument(parent);
    const parentTab = { ...createEmptyDocumentTab('parent'), kind: 'document' as const, title: 'Parent', session: useEditorStore.getState().captureDocumentSession() };
    useEditorStore.getState().setDocument(createBlankDocument(size, size, 'Contents'), { dirty: true });
    const childTab = { ...createEmptyDocumentTab('child'), kind: 'document' as const, title: 'Contents', dirty: true, session: useEditorStore.getState().captureDocumentSession(),
      smartObjectEdit: { parentTabId: 'parent', parentDocumentId: parent.id, layerId: layer.id, layerName: layer.name, parentSourceMatches: () => true } };
    useDocumentTabsStore.getState().publish([parentTab, childTab], 'child');
    useEditorStore.setState({ resourceBridge: {
      copyLayer: copy, restoreLayer: copy, disposeLayer: vi.fn(), disposeBackup: vi.fn(),
      // Compositor.replaceLayerTexture recreates the texture, and the mask goes with it.
      replaceLayer: (from: string, to: string) => { copy(from, to); masks.delete(to); },
      applyImage: (id: string, _kind: string, _width: number, _height: number, data: Uint8Array) => { pixels.set(id, data.slice()); },
    } as unknown as LayerResourceBridge });
    const compositor = engine(masks);
    Object.assign(compositor, { getSourceRevision: () => 0, invalidateLayerCache: vi.fn(), captureCompositeSample: () => ({ width: 1, height: 1, data: new Uint8Array(4) }) });
    Object.assign(compositor.resources, { residentLayerResourceIds: () => [], documentResourceIds: () => undefined, rememberDocumentResourceIds: vi.fn(), pageLayerResource: vi.fn().mockResolvedValue(true), hydrateLayerResource: vi.fn() });
    await lifecycle(compositor).result.current.commitSmartObjectContents();
    expect(pixels.get(layer.id)).toEqual(rgba(149));
    useEditorStore.getState().undo();
    expect(pixels.get(layer.id)).toEqual(rgba(71));
    expect(masks.get(layer.id)?.data[0]).toBe(40);
  });
});
