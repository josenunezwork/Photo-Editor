import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { addAdjustments } from '@/model/AdjustmentArea';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import * as recovery from '@/lib/platform/sessionRecovery';
import { clearRecoverySession, saveTiledRecoverySession, type TiledRecoverySaveStatus } from '@/lib/platform/sessionRecovery';
import { checkpointPixels, writeRecoveryCheckpointTabs } from './recoveryCheckpointWriter';

vi.mock('@/lib/platform/sessionRecovery', async (importOriginal) => {
  const actual = await importOriginal<typeof recovery>();
  return { ...actual, clearRecoverySession: vi.fn(), saveTiledRecoverySession: vi.fn(), confirmUnchangedRecoveryCheckpoint: vi.fn() };
});
function tab(id: string, dirty = true): DocumentTabSession {
  const document = createDocument({ name: id, width: 4, height: 4 });
  useEditorStore.getState().setDocument(document);
  return { id, title: id, kind: 'document', dirty, memoryBytes: 0, session: { ...useEditorStore.getState().captureDocumentSession()!, dirty } };
}
function status(value: TiledRecoverySaveStatus) {
  return { status: value, estimatedBytes: 0, unchangedTiles: 0, writtenTiles: 0 };
}
const pixels = { readLayerPixels: () => null, readMaskPixels: () => null, onLostMasks: () => {}, masks: { maskIsGone: () => false, reinstallMask: () => {}, maskGeometryToken: () => '0' } };
const run = (tabs: DocumentTabSession[]) => writeRecoveryCheckpointTabs(() => tabs, id => tabs.find(t => t.id === id)?.session ?? null, pixels);
beforeEach(() => { vi.clearAllMocks(); });

describe('per-tab checkpoint confirmation', () => {
  it.each(['saved', 'unchanged'] as const)('confirms %s writes and retains clean-tab cleanup', async value => {
    vi.mocked(saveTiledRecoverySession).mockResolvedValue(status(value));
    expect(await run([tab('Dirty'), tab('Clean', false)])).toEqual({ ok: true, saved: 1, failed: [] });
    expect(saveTiledRecoverySession).toHaveBeenCalledOnce();
    expect(clearRecoverySession).toHaveBeenCalledWith('Clean');
    expect(await run([])).toEqual({ ok: true, saved: 0, failed: [] });
  });
  it.each(['failed', 'limit', 'quota', 'superseded', 'unavailable'] as const)('names %s tabs and still attempts later tabs', async value => {
    vi.mocked(saveTiledRecoverySession).mockResolvedValueOnce(status(value)).mockResolvedValueOnce(status('saved'));
    expect(await run([tab('First'), tab('Second')])).toEqual({ ok: false, saved: 1, failed: ['First'] });
    expect(saveTiledRecoverySession).toHaveBeenCalledTimes(2);
  });
  it('says whether the photo was at Fit', async () => {
    vi.mocked(saveTiledRecoverySession).mockResolvedValue(status('saved'));
    const [fitted, chosen] = [tab('Fitted'), tab('Chosen')];
    const view = { zoom: 2, panX: 56, panY: 90 };
    Object.assign(fitted.session!, { viewport: view, viewportFollowsCanvas: true });
    Object.assign(chosen.session!, { viewport: view, viewportFollowsCanvas: false });
    await run([fitted, chosen]);
    expect(vi.mocked(saveTiledRecoverySession).mock.calls.map(([options]) => options.viewport)).toEqual([{ ...view, fit: true }, view]);
  });
  it('continues after a thrown write', async () => {
    vi.mocked(saveTiledRecoverySession).mockRejectedValueOnce(new Error('write')).mockResolvedValueOnce(status('saved'));
    expect(await run([tab('First'), tab('Second')])).toEqual({ ok: false, saved: 1, failed: ['First'] });
  });
  it('does not replace or clear recovery while a project Keep holds the editor', async () => {
    const active = tab('In-progress Keep');
    const document = active.session!.document!;
    const editor = useEditorStore.getState();
    const token = editor.acquireDocumentIsolation(document.id);
    try {
      expect(await run([active])).toEqual({ ok: false, saved: 0, failed: ['In-progress Keep'] });
      expect(saveTiledRecoverySession).not.toHaveBeenCalled();
      expect(clearRecoverySession).not.toHaveBeenCalled();
    } finally { editor.releaseDocumentIsolation(token, () => true); }
  });
  it('rejects a changed document even if the storage write succeeds', async () => {
    const tabs = [tab('First')];
    vi.mocked(saveTiledRecoverySession).mockImplementationOnce(async options => {
      expect(options.isCurrent?.()).toBe(true);
      tabs[0] = tab('First');
      expect(options.isCurrent?.()).toBe(false);
      return status('saved');
    });
    expect(await run(tabs)).toEqual({ ok: false, saved: 0, failed: ['First'] });
  });
  it('rejects changed saved selections without changing document history', async () => {
    const tabs = [tab('First')];
    const document = tabs[0]!.session!.document!;
    const history = tabs[0]!.session!.history;
    vi.mocked(saveTiledRecoverySession).mockImplementationOnce(async options => {
      expect(options.isCurrent?.()).toBe(true);
      useEditorStore.setState({ savedSelections: { [document.id]: [] } });
      expect(options.isCurrent?.()).toBe(false);
      return status('saved');
    });
    expect(await run(tabs)).toEqual({ ok: false, saved: 0, failed: ['First'] });
    expect(tabs[0]!.session!.history).toBe(history);
  });
  it('refuses a dirty tab opened during the write', async () => {
    const tabs = [tab('First')];
    vi.mocked(saveTiledRecoverySession).mockImplementationOnce(async () => {
      // Replace the inventory so the current iteration cannot accidentally visit the new tab.
      latest = [...tabs, tab('New')];
      return status('saved');
    });
    let latest = tabs;
    expect(await writeRecoveryCheckpointTabs(() => latest, id => latest.find(t => t.id === id)?.session ?? null, pixels))
      .toEqual({ ok: false, saved: 1, failed: ['New'] });
  });
  it('cleans up a superseded write when the tab becomes clean', async () => {
    const tabs = [tab('First')];
    vi.mocked(saveTiledRecoverySession).mockImplementationOnce(async () => {
      tabs[0]!.session!.dirty = false;
      return status('superseded');
    });
    expect(await run(tabs)).toEqual({ ok: true, saved: 0, failed: [] });
    expect(clearRecoverySession).toHaveBeenCalledWith('First');
  });
  it('wires dirty-rect query and regional readback from Compositor in checkpointPixels', async () => {
    const dirtyRect = { x: 512, y: 512, w: 64, h: 64 };
    const regionPixels = { width: 512, height: 512, data: new Uint8Array(512 * 512 * 4) };
    const compositor = {
      readLayerPixelsSrgbAsync: vi.fn(),
      readLayerRegionPixelsSrgbAsync: vi.fn(async () => regionPixels),
      readMaskPixelsSrgbAsync: vi.fn(),
      getLayerPixelRevisionToken: vi.fn(() => '1:6000x4000:1:2'),
      getLayerDirtyRectSince: vi.fn(() => dirtyRect),
      getMaskPixelRevisionToken: vi.fn(() => null),
      maskGeometryToken: vi.fn(() => '0'),
      maskIsGone: vi.fn(() => false),
      reinstallMask: vi.fn(),
    };
    const wired = checkpointPixels(compositor as unknown as Parameters<typeof checkpointPixels>[0]);
    const layer = createRasterLayer({ name: 'Photo', width: 6000, height: 4000 });
    const state = wired.readLayerPixelRevision!(layer)!;
    expect(wired.readLayerDirtyRect?.(layer, state)).toEqual(dirtyRect);
    expect(compositor.getLayerDirtyRectSince).toHaveBeenCalledWith(layer.id, '1:6000x4000:1:2');
    // Another renderer counts from the start again: its equal state is not this one, so the layer is read whole.
    const other = checkpointPixels({ ...compositor } as unknown as Parameters<typeof checkpointPixels>[0]);
    expect(other.readLayerPixelRevision!(layer)).not.toBe(state);
    expect(other.readLayerDirtyRect?.(layer, state)).toBeNull();
    expect(await wired.readLayerPixelsRegion?.(layer, dirtyRect)).toBe(regionPixels);
    expect(compositor.readLayerRegionPixelsSrgbAsync).toHaveBeenCalledWith(layer, dirtyRect);
  });
});

describe('autosave with paged background tabs', () => {
  it('leaves an unchanged paged tab alone while the active tab is edited, and recovers both', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const actual = await vi.importActual<typeof recovery>('@/lib/platform/sessionRecovery');
    vi.mocked(saveTiledRecoverySession).mockImplementation(actual.saveTiledRecoverySession);
    vi.mocked(clearRecoverySession).mockImplementation(actual.clearRecoverySession);
    vi.mocked(recovery.confirmUnchangedRecoveryCheckpoint).mockImplementation(actual.confirmUnchangedRecoveryCheckpoint);
    try {
      const content = new Map<string, Uint8Array>();
      const photo = (name: string, fill: number, from?: Document) => {
        const layer = from?.layers[0] ?? createRasterLayer({ name: 'Photo', width: 2, height: 2 });
        content.set(layer.id, new Uint8Array(16).fill(fill));
        return from ? { ...from, revision: from.revision + 1 } : createDocument({ name, width: 2, height: 2, layers: [layer] });
      };
      const session = (id: string, document: Document): DocumentTabSession => {
        useEditorStore.getState().setDocument(document);
        return { id, title: id, kind: 'document', dirty: true, memoryBytes: 0, session: { ...useEditorStore.getState().captureDocumentSession()!, dirty: true } };
      };
      let docA = photo('Tab A', 10);
      let docB = photo('Tab B', 77);
      const tabs = [session('hx-tab-a', docA), session('hx-tab-b', docB)];
      // Tab B is in the background: its pixels are paged out until prepareDocument brings them back.
      const resident = new Set<string>(docA.layers.map(layer => layer.id));
      const hydrations = new Map<string, number>();
      const releases = new Map<string, number>();
      const read = (layer: Layer) => {
        if (!resident.has(layer.id)) throw new Error('paged out');
        return { width: 2, height: 2, data: new Uint8Array(content.get(layer.id)!) };
      };
      const saved: string[] = [];
      const paging = {
        ...pixels,
        readLayerPixels: read,
        onTabSaved: (id: string) => { saved.push(id); },
        prepareDocument: async (document: Document | null) => {
          if (!document || document.layers.every(layer => resident.has(layer.id))) return;
          hydrations.set(document.name, (hydrations.get(document.name) ?? 0) + 1);
          document.layers.forEach(layer => resident.add(layer.id));
        },
        releaseDocument: async (document: Document | null) => {
          if (!document || document.name !== 'Tab B' || !resident.has(document.layers[0]!.id)) return;
          releases.set(document.name, (releases.get(document.name) ?? 0) + 1);
          document.layers.forEach(layer => resident.delete(layer.id));
        },
      };
      const autosave = () => writeRecoveryCheckpointTabs(() => tabs, id => tabs.find(t => t.id === id)?.session ?? null, paging);

      expect(await autosave()).toEqual({ ok: true, saved: 2, failed: [] });
      expect(hydrations.get('Tab B')).toBe(1);
      expect(releases.get('Tab B')).toBe(1);

      for (const fill of [20, 30]) {
        docA = photo('Tab A', fill, docA);
        tabs[0] = session('hx-tab-a', docA);
        saved.length = 0;
        expect(await autosave()).toEqual({ ok: true, saved: 2, failed: [] });
        expect(saved).toEqual(['hx-tab-a', 'hx-tab-b']);
      }
      // The unchanged background tab was never read back, uploaded or released again.
      expect(hydrations.get('Tab B')).toBe(1);
      expect(releases.get('Tab B')).toBe(1);

      // After a crash both tabs come back: A as last edited, B as it was.
      for (const [id, document, fill] of [['hx-tab-a', docA, 30], ['hx-tab-b', docB, 77]] as const) {
        const stored = await actual.loadRecoverySession(id);
        if (!stored || !actual.isTiledRecoverySession(stored)) throw new Error(`no recovery copy for ${id}`);
        expect(stored.document.revision).toBe(document.revision);
        const snapshot = await actual.loadTiledRecoverySnapshot(stored);
        const source = snapshot?.session.layerResources[0]?.source;
        expect(snapshot && source ? (await actual.loadTiledRecoveryPixels(snapshot, source))?.data : null).toEqual(new Uint8Array(16).fill(fill));
      }

      // A real change to the background tab still hydrates it and stores the new pixels.
      docB = photo('Tab B', 88, docB);
      tabs[1] = session('hx-tab-b', docB);
      expect(await autosave()).toEqual({ ok: true, saved: 2, failed: [] });
      expect(hydrations.get('Tab B')).toBe(2);
      const storedB = await actual.loadRecoverySession('hx-tab-b');
      expect(storedB && actual.isTiledRecoverySession(storedB) ? storedB.document.revision : null).toBe(docB.revision);
    } finally {
      await Promise.all(['hx-tab-a', 'hx-tab-b'].map(id => actual.clearRecoverySession(id)));
      vi.unstubAllGlobals();
    }
  });
});

it('stores the area an adjustment was made in, so a crash does not lose it', async () => {
  vi.mocked(saveTiledRecoverySession).mockResolvedValue(status('saved'));
  const actual = await vi.importActual<typeof recovery>('@/lib/platform/sessionRecovery');
  const layer = createRasterLayer({ name: 'Photo', width: 2, height: 2 });
  const plain = createDocument({ name: 'Shelf', width: 2, height: 2, layers: [layer] });
  const added = addAdjustments({ ...plain, selection: createSelectionFromMask(2, 2, new Float32Array([1, 0, 0.5, 0]), 0) }, layer.id, [createAdjustmentNode('levels')]);
  if (!added.ok) throw new Error(added.message);
  const write = async (document: Document) => {
    useEditorStore.getState().setDocument({ ...document, selection: null });
    await run([{ id: 'area', title: 'area', kind: 'document', dirty: true, memoryBytes: 0, session: { ...useEditorStore.getState().captureDocumentSession()!, dirty: true } }]);
    return vi.mocked(saveTiledRecoverySession).mock.lastCall![0];
  };
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  try {
    const read = () => ({ width: 2, height: 2, data: new Uint8Array(16) });
    expect((await actual.saveTiledRecoverySession({ ...await write(added.document), readLayerPixels: read })).status).toBe('saved');
    const stored = await actual.loadRecoverySession('area');
    if (!stored || !actual.isTiledRecoverySession(stored)) throw new Error('no recovery copy');
    const [record] = actual.migrateRecoveryDocumentMetadata(stored.document).adjustmentAreas ?? [];
    expect(record?.id).toBe(stored.document.layers[0]!.effects[0]!.area!.id);
    expect(Math.max(...record!.data)).toBe(255);
    expect((await write(plain)).adjustmentAreas).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});
