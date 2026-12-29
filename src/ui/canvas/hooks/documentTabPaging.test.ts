// @vitest-environment jsdom
import { Blob as ReadableBlob } from 'node:buffer';
import { observeAskDocumentPageOut } from '@/lib/shell/askDocumentPaging';
import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { changeOfPhotosWaitsForCopies, registerRecoveryCopyWriter } from '@/lib/platform/recoveryCheckpointPort';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { registerLiveRasterGesture, useEditorStore } from '@/state/editorStore';
import { loadPhotoAskedForLast } from './photoAskedForLast';
import { useLoadTabAhead } from './useLoadTabAhead';
import { createEmptyDocumentTab, estimateDocumentSessionBytes } from '@/lib/document/documentTabs';
import { createHistoryState } from '@/state/history';
import { keepPixelBounds } from '@/ui/canvas/keptPixelBounds';
import { historyCopiesNotice } from './documentHistoryCopies';
import { copyLayersIntoOpenPhoto } from './copyLayersBetweenPhotos';
import { pasteCopiedLayers } from './pasteCopiedLayers';
import {
  acquireDocumentResourceVisit, armDeferredPagingSlot, canKeepLeavingPhotoLoaded, captureDocumentTabPreview, DEFERRED_PAGING_DELAY_MS,
  hydrateDocumentResources, pageInactiveDocument, pageOtherDocuments, pageOtherTabsForVisit, pageOutForArrival, pageTransitionDocument, photosLeftLoaded, residentTabBytes, scheduleDeferredPaging,
} from './documentTabPaging';

const withoutCopy = vi.hoisted(() => new Set<string>());
vi.mock('@/ui/canvas/recoveryCheckpointWriter', async (original) => ({
  ...await original<typeof import('@/ui/canvas/recoveryCheckpointWriter')>(), copyHoldsPhoto: (tabId: string) => !withoutCopy.has(tabId),
}));

function renderer() {
  const resident = new Set<string>();
  const cold = new Set<string>();
  const owners = new Map<string, readonly string[]>();
  const resources = {
    documentResourceIds: (id: string) => owners.get(id),
    rememberDocumentResourceIds: (id: string, ids: readonly string[]) => { owners.set(id, ids); },
    residentLayerResourceIds: () => [...resident],
    hydrateLayerResource: vi.fn(async (id: string) => { cold.delete(id); resident.add(id); }),
    pageLayerResource: vi.fn(async (id: string, allowed: () => boolean) => {
      if (!allowed()) return false;
      resident.delete(id); cold.add(id); return true;
    }),
    isLayerResourcePaged: (id: string) => cold.has(id),
    getTexture: (id: string) => {
      if (cold.has(id)) throw new Error('Load the local photo page before reading its pixels.');
      return resident.has(id) ? { width: 16, height: 16, internalFormat: 0x881a } : null;
    },
    getMask: () => null,
  };
  const prepareForDocumentPaging = vi.fn();
  const releaseDocumentPagingResources = vi.fn();
  return {
    resident,
    cold,
    prepareForDocumentPaging,
    releaseDocumentPagingResources,
    renderer: {
      resources,
      getSourceRevision: () => 0,
      invalidateLayerCache: vi.fn(),
      prepareForDocumentPaging,
      releaseDocumentPagingResources,
    } as unknown as Compositor,
  };
}

describe('shared full-size photo visits', () => {
  it('serializes preview and recovery visits, releasing one photo before loading the next', async () => {
    const fake = renderer();
    const visible = createBlankDocument(6000, 4000);
    useEditorStore.getState().setDocument(visible);
    fake.resident.add(visible.layers[0]!.id);
    const documents = Array.from({ length: 12 }, () => createBlankDocument(6000, 4000));
    await Promise.all(documents.map(async document => {
      const release = await acquireDocumentResourceVisit(fake.renderer);
      try {
        await hydrateDocumentResources(fake.renderer, document);
        expect(fake.resident.size).toBe(2);
        await Promise.resolve();
        await pageInactiveDocument(fake.renderer, document);
        expect(fake.resident.size).toBe(1);
      } finally { release(); }
    }));
    expect(fake.cold.size).toBe(12);
    expect(fake.resident.has(visible.layers[0]!.id)).toBe(true);
  });

  it('copies a stored photo\'s layer into the open one as one step, and stores the photo again untouched', async () => {
    const fake = renderer();
    const duplicateLayerTexture = vi.fn();
    Object.assign(fake.renderer, { duplicateLayerTexture });
    const logo = createRasterLayer({ name: 'Logo', width: 100, height: 50 });
    const source = { ...createBlankDocument(1000, 800), layers: [logo], activeLayerId: logo.id };
    const target = createBlankDocument(400, 300);
    useEditorStore.getState().setDocument(target);
    await pageInactiveDocument(fake.renderer, source);

    const refusal = await copyLayersIntoOpenPhoto({ renderer: fake.renderer, source, rootIds: [logo.id], targetId: target.id, shift: { x: 30, y: 20 }, mayCopy: () => true });

    const copy = useEditorStore.getState().document!.layers.at(-1)!;
    expect(refusal).toBeNull();
    expect(copy).toMatchObject({ name: 'Logo', offset: { x: 30, y: 20 } });
    expect(copy.id).not.toBe(logo.id);
    expect(duplicateLayerTexture).toHaveBeenCalledExactlyOnceWith(logo.id, copy);
    expect(fake.cold.has(logo.id)).toBe(true);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toEqual(target.layers);
  });

  describe('a paste of copied layers', () => {
    const png = (width: number, shade: number) => {
      const bytes = new Uint8Array(25), head = new DataView(bytes.buffer);
      head.setUint32(0, 0x89504e47); head.setUint32(12, 0x49484452); head.setUint32(16, width); head.setUint32(20, 80);
      bytes[24] = shade;
      return new ReadableBlob([bytes]) as Blob;
    };
    const begin = () => {
      vi.stubGlobal('createImageBitmap', async (file: Blob) => {
        const bytes = new Uint8Array(await file.arrayBuffer());
        return { width: new DataView(bytes.buffer).getUint32(16), height: 80, shade: bytes[24], close: () => undefined };
      });
      vi.stubGlobal('OffscreenCanvas', class {
        getContext() {
          let shade = 0;
          return { drawImage: (picture: { shade: number }) => { shade = picture.shade; }, getImageData: () => ({ data: new Uint8ClampedArray(8).fill(shade) }) };
        }
      });
      const fake = renderer();
      Object.assign(fake.renderer, { duplicateLayerTexture: vi.fn() });
      const caption = createRasterLayer({ name: 'Caption', width: 100, height: 50 });
      fake.resident.add(caption.id);
      const source = { ...createBlankDocument(1000, 800), layers: [caption], activeLayerId: caption.id };
      useEditorStore.getState().setDocument(createBlankDocument(400, 300));
      const layers = { source, rootIds: [caption.id], documentId: 'left', originalIds: ['original'], looseIds: new Set<string>(), picture: png(100, 200), release: () => undefined };
      return { fake, paste: (file: Blob) => pasteCopiedLayers({ file, layers, mayPaste: () => true, renderer: fake.renderer }) };
    };
    const names = () => useEditorStore.getState().document!.layers.map(({ name }) => name);
    afterEach(() => { vi.unstubAllGlobals(); });

    it('does not wait for the photo that is being put away', async () => {
      const { fake, paste } = begin();
      const release = await acquireDocumentResourceVisit(fake.renderer);
      try {
        const late = new Promise((resolve) => { setTimeout(resolve, 500, 'still waiting'); });
        await expect(Promise.race([paste(png(100, 201)), late])).resolves.toEqual({ refusal: null, scale: 1 });
        expect(names()).toContain('Caption');
      } finally { release(); }
    });

    it('lands after a step and a stroke made since the key, and Undo takes them back one by one', async () => {
      const { paste } = begin();
      const before = names();
      let isDown = true;
      const rollBack = vi.fn();
      const pasting = paste(png(100, 201));
      useEditorStore.getState().addLayer();
      const worked = names();
      const unregister = registerLiveRasterGesture(rollBack, () => isDown);
      try {
        await new Promise((resolve) => { setTimeout(resolve, 60); });
        expect(names()).toEqual(worked);
        isDown = false;
        await expect(pasting).resolves.toEqual({ refusal: null, scale: 1 });
        expect(rollBack).not.toHaveBeenCalled();
        expect(names()).toHaveLength(worked.length + 1);
        useEditorStore.getState().undo();
        expect(names()).toEqual(worked);
        useEditorStore.getState().undo();
        expect(names()).toEqual(before);
      } finally { unregister(); }
    });

    it('gives way to a picture another app put on the clipboard, also after a paste that was ours', async () => {
      const { paste } = begin();
      await expect(paste(png(100, 201))).resolves.not.toBeNull();
      await expect(paste(png(100, 90))).resolves.toBeNull();
      await expect(paste(png(120, 201))).resolves.toBeNull();
    });
  });

  it('keeps the visible source and existing History memory charged; cold sources release only their actual charge', async () => {
    const fake = renderer();
    const document = createBlankDocument(6000, 4000);
    useEditorStore.getState().setDocument(document);
    const session = useEditorStore.getState().captureDocumentSession();
    const history = { ...session.history, estimatedMemoryBytes: 1000 };
    const tab = { ...createEmptyDocumentTab('photo'), session: { ...session, history } };
    await pageInactiveDocument(fake.renderer, document);
    expect(fake.renderer.resources.pageLayerResource).not.toHaveBeenCalled();
    expect(residentTabBytes(fake.renderer, tab)).toBe(estimateDocumentSessionBytes(tab.session));
    useEditorStore.getState().setDocument(null);
    await pageInactiveDocument(fake.renderer, document);
    expect(residentTabBytes(fake.renderer, tab)).toBe(1000);
    expect(tab.session.history).toBe(history);
    await hydrateDocumentResources(fake.renderer, document);
    expect(residentTabBytes(fake.renderer, tab)).toBe(192001000);
  });

  it('gives back no more for the mask of a layer without pixels than that mask was charged', async () => {
    const fake = renderer();
    const base = createBlankDocument(6000, 4000);
    const document = { ...base, layers: [...base.layers, createGroupLayer({ name: 'Group', width: 6000, height: 4000, hasMask: true })] };
    useEditorStore.getState().setDocument(document);
    const session = useEditorStore.getState().captureDocumentSession();
    const tab = { ...createEmptyDocumentTab('photo'), session: { ...session, history: { ...session.history, estimatedMemoryBytes: 1000 } } };
    useEditorStore.getState().setDocument(null);
    for (const { id } of document.layers) fake.cold.add(id);
    expect(residentTabBytes(fake.renderer, tab)).toBe(1000);
  });
});

it('does not load a third source when a previous scratch write fails', async () => {
  const fake = renderer();
  const visible = createBlankDocument(6000, 4000);
  const failed = createBlankDocument(6000, 4000);
  const next = createBlankDocument(6000, 4000);
  useEditorStore.getState().setDocument(visible);
  fake.resident.add(visible.layers[0]!.id); fake.resident.add(failed.layers[0]!.id);
  vi.mocked(fake.renderer.resources.pageLayerResource).mockRejectedValue(new Error('quota'));
  await expect(pageInactiveDocument(fake.renderer, failed)).rejects.toThrow('quota');
  await expect(hydrateDocumentResources(fake.renderer, next)).rejects.toThrow('quota');
  expect(fake.renderer.resources.hydrateLayerResource).not.toHaveBeenCalled();
  expect(fake.resident.size).toBe(2);
});

it('retries every failed initial page before loading another photo', async () => {
  const fake = renderer();
  const first = createBlankDocument(6000, 4000);
  const second = createBlankDocument(6000, 4000);
  const next = createBlankDocument(6000, 4000);
  useEditorStore.getState().setDocument(createBlankDocument(6000, 4000));
  const page = vi.mocked(fake.renderer.resources.pageLayerResource);
  page.mockRejectedValue(new Error('quota'));
  await expect(pageInactiveDocument(fake.renderer, first)).rejects.toThrow('quota');
  await expect(pageInactiveDocument(fake.renderer, second)).rejects.toThrow('quota');
  page.mockImplementation(async id => {
    if (id === first.layers[0]!.id) throw new Error('still full');
    return true;
  });
  await expect(hydrateDocumentResources(fake.renderer, next)).rejects.toThrow('still full');
  expect(fake.renderer.resources.hydrateLayerResource).not.toHaveBeenCalled();
});

it('unwinds a partially hydrated photo and blocks the next visit if that cleanup fails', async () => {
  const fake = renderer();
  const visible = createBlankDocument(6000, 4000);
  useEditorStore.getState().setDocument(visible);
  const document = createBlankDocument(6000, 4000);
  const second = createRasterLayer({ name: 'Second layer', width: 6000, height: 4000 });
  document.layers.push(second);
  fake.resident.add(visible.layers[0]!.id);
  fake.cold.add(document.layers[0]!.id); fake.cold.add(second.id);
  vi.mocked(fake.renderer.resources.hydrateLayerResource).mockImplementation(async id => {
    if (id === second.id) throw new Error('read failed');
    fake.cold.delete(id); fake.resident.add(id);
  });
  vi.mocked(fake.renderer.resources.pageLayerResource).mockRejectedValue(new Error('quota'));
  await expect(hydrateDocumentResources(fake.renderer, document)).rejects.toThrow('read failed');
  expect(fake.resident.size).toBe(2);
  const next = createBlankDocument(6000, 4000);
  await expect(hydrateDocumentResources(fake.renderer, next)).rejects.toThrow('quota');
  expect(fake.renderer.resources.hydrateLayerResource).not.toHaveBeenCalledWith(next.layers[0]!.id);
});

it('spills both History stacks before releasing any layer and preserves the cursor and replay', async () => {
  const fake = renderer();
  const document = createBlankDocument(6000, 4000);
  useEditorStore.getState().setDocument(document);
  const events: string[] = [];
  let value = 7;
  let resident = true;
  const undo = { label: 'Paint', do: () => { value = 7; }, undo: () => { value = 3; }, memoryBytes: 1024,
    spill: { canSpill: () => resident, residentMemoryBytes: () => resident ? 1024 : 0,
      needsHydration: () => !resident,
      beginSpill: async () => { events.push('spill undo'); resident = false; return true; },
      hydrate: async () => { resident = true; return true; } } };
  let redoResident = true;
  const redo = { ...undo, label: 'Future paint', spill: { ...undo.spill,
    needsHydration: () => !redoResident, residentMemoryBytes: () => redoResident ? 1024 : 0,
    beginSpill: async () => { events.push('spill redo'); redoResident = false; return true; } } };
  const history = { ...createHistoryState(), undoStack: [undo], redoStack: [redo], estimatedMemoryBytes: 2048 };
  const undoStack = history.undoStack;
  const redoStack = history.redoStack;
  vi.mocked(fake.renderer.resources.pageLayerResource).mockImplementation(async id => {
    events.push('release pixels'); fake.cold.add(id); return true;
  });
  await pageTransitionDocument(fake.renderer, document, history, () => true);
  expect(events).toEqual(['spill undo', 'spill redo', 'release pixels']);
  expect(history.undoStack).toBe(undoStack);
  expect(history.redoStack).toBe(redoStack);
  expect(residentTabBytes(fake.renderer, { ...createEmptyDocumentTab('photo'), session: {
    ...useEditorStore.getState().captureDocumentSession(), history,
  } })).toBe(0);
  await hydrateDocumentResources(fake.renderer, document);
  expect(await undo.spill.hydrate()).toBe(true);
  undo.undo(); expect(value).toBe(3);
  undo.do(); expect(value).toBe(7);
});

it('keeps pixels resident and History intact when an undo spill cannot make room', async () => {
  const fake = renderer();
  const document = createBlankDocument(6000, 4000);
  useEditorStore.getState().setDocument(document);
  const command = { label: 'Paint', do: vi.fn(), undo: vi.fn(), spill: {
    canSpill: () => true, residentMemoryBytes: () => 616 * 1024 * 1024, needsHydration: () => false,
    beginSpill: async () => false, hydrate: async () => true,
  } };
  const history = { ...createHistoryState(), undoStack: [command] };
  await expect(pageTransitionDocument(fake.renderer, document, history, () => true)).rejects.toThrow(/local storage/);
  expect(fake.renderer.resources.pageLayerResource).not.toHaveBeenCalled();
  expect(history.undoStack).toEqual([command]);
  command.undo();
  expect(command.undo).toHaveBeenCalledOnce();
});

it('restores earlier layers before releasing the transition when a later page has no room', async () => {
  const fake = renderer();
  const document = createBlankDocument(6000, 4000);
  document.layers.push(createRasterLayer({ name: 'Second', width: 6000, height: 4000 }));
  useEditorStore.getState().setDocument(document);
  const page = vi.mocked(fake.renderer.resources.pageLayerResource);
  page.mockImplementation(async id => {
    if (id === document.layers[1]!.id) throw new DOMException('full', 'QuotaExceededError');
    fake.cold.add(id); return true;
  });
  const history = createHistoryState();
  await expect(pageTransitionDocument(fake.renderer, document, history, () => true)).rejects.toThrow(/local storage/);
  expect(fake.cold.size).toBe(0);
  expect(fake.renderer.resources.hydrateLayerResource).toHaveBeenCalledWith(document.layers[0]!.id);
  expect(useEditorStore.getState().document).toBe(document);
});

it('pages and restores History-owned GPU snapshots alongside the photo', async () => {
  const fake = renderer();
  const document = createBlankDocument(6000, 4000);
  useEditorStore.getState().setDocument(document);
  fake.resident.add(document.layers[0]!.id);
  fake.resident.add('crop-before');
  await pageTransitionDocument(fake.renderer, document, createHistoryState(), () => true);
  expect(fake.resident.size).toBe(0);
  expect(fake.cold.has('crop-before')).toBe(true);
  await hydrateDocumentResources(fake.renderer, document);
  expect(fake.cold.size).toBe(0);
  expect(fake.resident.has('crop-before')).toBe(true);
});

it('still says where a layer lies while its photo is put aside', async () => {
  const fake = renderer();
  const document = createBlankDocument(6000, 4000);
  const layer = document.layers[0]!;
  useEditorStore.getState().setDocument(document);
  fake.resident.add(layer.id);
  const lastBox = { x: 40, y: 30, w: 200, h: 100 };
  Object.assign(fake.renderer, { readLayerPixelBounds: () => lastBox });
  const readPixelBounds = keepPixelBounds(fake.renderer, () => true);
  await pageTransitionDocument(fake.renderer, document, createHistoryState(), () => true);
  expect(fake.cold.has(layer.id)).toBe(true);
  expect(readPixelBounds(layer)).toBe(lastBox);
});

it('does not take a painted layer for empty for good when its box could not be measured once', () => {
  const fake = renderer();
  const layer = createBlankDocument(16, 16).layers[0]!;
  // A texture is the same object each time it is asked for.
  Object.assign(fake.renderer.resources, { getTexture: () => fake });
  const box = { x: 4, y: 3, w: 2, h: 1 };
  Object.assign(fake.renderer, { readLayerPixelBounds: vi.fn().mockReturnValueOnce(null).mockReturnValue(box) });
  const readPixelBounds = keepPixelBounds(fake.renderer, () => false);
  expect([readPixelBounds(layer), readPixelBounds(layer), readPixelBounds(layer)]).toEqual([null, box, box]);
  expect(fake.renderer.readLayerPixelBounds).toHaveBeenCalledTimes(2);
});

it('releases group effect caches without requiring an unmasked group to own a source texture', async () => {
  const fake = renderer();
  const document = createBlankDocument(6000, 4000);
  const group = createGroupLayer({ name: 'Group', width: 6000, height: 4000 });
  document.layers.push(group);
  useEditorStore.getState().setDocument(document);
  await pageTransitionDocument(fake.renderer, document, createHistoryState(), () => true);
  expect(fake.renderer.resources.pageLayerResource).not.toHaveBeenCalledWith(group.id, expect.any(Function), expect.any(Number));
  expect(fake.renderer.invalidateLayerCache).toHaveBeenCalledWith(group.id);
});

it('materializes lazy backups before paging and releases staging textures only after paging succeeds', async () => {
  const fake = renderer();
  const document = createBlankDocument(6000, 4000);
  const layerId = document.layers[0]!.id;
  useEditorStore.getState().setDocument(document);
  fake.resident.add(layerId);
  const order: string[] = [];
  fake.prepareForDocumentPaging.mockImplementation(() => { order.push('prepare'); });
  fake.releaseDocumentPagingResources.mockImplementation((_docId: string, _ids: readonly string[], all: boolean) => {
    order.push(all ? 'release-all' : 'release-owned');
  });
  vi.mocked(fake.renderer.resources.pageLayerResource).mockImplementation(async id => {
    order.push(`page:${id}`);
    fake.resident.delete(id);
    fake.cold.add(id);
    return true;
  });

  await pageTransitionDocument(fake.renderer, document, createHistoryState(), () => true);
  expect(order).toEqual(['prepare', `page:${layerId}`, 'release-all']);

  // Inactive paging uses owned-only release and never releases when a page write throws.
  order.length = 0;
  await hydrateDocumentResources(fake.renderer, document);
  useEditorStore.getState().setDocument(createBlankDocument(6000, 4000));
  await pageInactiveDocument(fake.renderer, document);
  expect(order).toEqual(['prepare', `page:${layerId}`, 'release-owned']);
});

it('reuses a bounded composite preview without a full-size readback', async () => {
  const document = createBlankDocument(6000, 4000);
  const captureCompositeSample = vi.fn(() => ({ width: 2, height: 1, data: new Uint8Array([20, 40, 60, 255, 80, 100, 120, 255]) }));
  const renderer = { captureCompositeSample } as unknown as Compositor;
  const preview = await captureDocumentTabPreview(renderer, document);
  expect(preview).toMatch(/^data:image\/png;base64,/);
  expect(captureCompositeSample).toHaveBeenCalledWith(document, 1024, true);
  expect(await captureDocumentTabPreview(renderer, document)).toBe(preview);
  expect(captureCompositeSample).toHaveBeenCalledOnce();
});

it('reads the preview through the non-blocking readback and refuses a submission after the document moved on', async () => {
  const document = createBlankDocument(6000, 4000);
  const captureCompositeSample = vi.fn(() => ({ width: 2, height: 1, data: new Uint8Array([20, 40, 60, 255, 80, 100, 120, 255]) }));
  const captureCompositeSampleAsync = vi.fn(async (_document: unknown, _edge: number, _signal: unknown, beforeResolve?: () => boolean) =>
    (beforeResolve && !beforeResolve() ? null : { width: 2, height: 1, data: new Uint8Array([20, 40, 60, 255, 80, 100, 120, 255]) }));
  const renderer = { captureCompositeSample, captureCompositeSampleAsync } as unknown as Compositor;
  await expect(captureDocumentTabPreview(renderer, document, () => false)).rejects.toThrow();
  const preview = await captureDocumentTabPreview(renderer, document, () => true);
  expect(preview).toMatch(/^data:image\/png;base64,/);
  expect(captureCompositeSampleAsync).toHaveBeenLastCalledWith(document, 1024, undefined, expect.any(Function), true);
  expect(captureCompositeSample).not.toHaveBeenCalled();
});

it('releases the outgoing Ask draft before the first source page (transition or inactive) and never releases another photo’s draft', async () => {
  const fake = renderer();
  const document = createBlankDocument(8, 8);
  useEditorStore.getState().setDocument(document);
  fake.resident.add(document.layers[0]!.id);
  const releases: string[] = [];
  const remove = observeAskDocumentPageOut(document.id, () => { releases.push('released'); });
  const removeOther = observeAskDocumentPageOut('another-photo', () => { releases.push('wrong-photo'); });
  fake.renderer.resources.pageLayerResource = vi.fn(async (id: string) => {
    expect(releases).toContain('released');
    fake.resident.delete(id);
    fake.cold.add(id);
    return true;
  });
  try {
    await pageTransitionDocument(fake.renderer, document, createHistoryState(), () => true);
    expect(releases).toEqual(['released']);

    // Deferred/background paging of an inactive photo also releases its Ask draft before the first layer write.
    releases.length = 0;
    fake.cold.clear();
    fake.resident.add(document.layers[0]!.id);
    useEditorStore.getState().setDocument(createBlankDocument(8, 8));
    await pageInactiveDocument(fake.renderer, document);
    expect(releases).toEqual(['released']);

    // Already-paged inactive photos do not re-fire Ask page-out listeners.
    releases.length = 0;
    await pageInactiveDocument(fake.renderer, document);
    expect(releases).toEqual([]);
  } finally { remove(); removeOther(); }
});

describe('a History copy that cannot be stored or loaded', () => {
  function photoWithCopy() {
    const fake = renderer();
    const document = createBlankDocument(6000, 4000);
    useEditorStore.getState().setDocument(document);
    fake.resident.add(document.layers[0]!.id);
    fake.resident.add('mask-copy');
    return { fake, document, layerId: document.layers[0]!.id, page: vi.mocked(fake.renderer.resources.pageLayerResource), load: vi.mocked(fake.renderer.resources.hydrateLayerResource) };
  }

  it('opens the photo, reports the copy once, and tries it again after every later switch', async () => {
    const { fake, document, layerId, load } = photoWithCopy();
    await pageTransitionDocument(fake.renderer, document, createHistoryState(), () => true);
    const loadAnything = load.getMockImplementation()!;
    load.mockImplementation(async id => {
      if (id === 'mask-copy') throw new Error('unreadable');
      await loadAnything(id);
    });
    const unloaded = await hydrateDocumentResources(fake.renderer, document);
    expect(unloaded).toEqual(['mask-copy']);
    expect(fake.resident.has(layerId)).toBe(true);
    expect(fake.cold.has('mask-copy')).toBe(true);
    expect(historyCopiesNotice(fake.renderer, unloaded)).toMatch(/Undo or Redo steps could not be loaded/);
    expect(historyCopiesNotice(fake.renderer, unloaded)).toBeNull();

    await pageTransitionDocument(fake.renderer, document, createHistoryState(), () => true);
    expect(fake.renderer.resources.documentResourceIds(document.id)).toContain('mask-copy');
    load.mockImplementation(loadAnything);
    expect(await hydrateDocumentResources(fake.renderer, document)).toEqual([]);
    expect(fake.resident.has('mask-copy')).toBe(true);
    expect(historyCopiesNotice(fake.renderer, ['mask-copy'])).not.toBeNull();
  });

  it('leaves a copy that cannot be written in memory, on the switch and on a later recovery visit', async () => {
    const { fake, document, layerId, page } = photoWithCopy();
    const write = page.getMockImplementation()!;
    page.mockImplementation(async (id, allowed, revision) => {
      if (id === 'mask-copy') throw new Error('unreadable texture');
      return write(id, allowed, revision);
    });
    await pageTransitionDocument(fake.renderer, document, createHistoryState(), () => true);
    expect([...fake.resident]).toEqual(['mask-copy']);
    useEditorStore.getState().setDocument(createBlankDocument(10, 10));
    await hydrateDocumentResources(fake.renderer, document);
    await pageInactiveDocument(fake.renderer, document);
    expect(fake.cold.has(layerId)).toBe(true);
    expect(await hydrateDocumentResources(fake.renderer, createBlankDocument(10, 10))).toEqual([]);
  });

  it('still refuses when storage is full, the graphics context is lost, or a layer of the photo is the one that failed', async () => {
    const { fake, document, layerId, page, load } = photoWithCopy();
    page.mockImplementation(async id => {
      if (id === 'mask-copy') throw new DOMException('full', 'QuotaExceededError');
      fake.resident.delete(id); fake.cold.add(id);
      return true;
    });
    await expect(pageTransitionDocument(fake.renderer, document, createHistoryState(), () => true)).rejects.toThrow(/local storage/);
    expect(fake.resident.has(layerId)).toBe(true);
    load.mockImplementation(async id => { if (id === 'mask-copy') throw new Error('lost'); });
    Object.assign(fake.renderer, { isContextLost: () => true });
    await expect(hydrateDocumentResources(fake.renderer, document)).rejects.toThrow('lost');
    Object.assign(fake.renderer, { isContextLost: () => false });
    load.mockImplementation(async id => { if (id === layerId) throw new Error('photo unreadable'); });
    await expect(hydrateDocumentResources(fake.renderer, document)).rejects.toThrow('photo unreadable');
  });

  it.each([false, new Error('spill failed')])('keeps a small step in memory when it cannot be written out (%s)', async (outcome) => {
    const { fake, document, layerId } = photoWithCopy();
    const command = { label: 'Paint', do: vi.fn(), undo: vi.fn(), spill: {
      canSpill: () => true, residentMemoryBytes: () => 1024, needsHydration: () => false,
      beginSpill: async () => { if (outcome instanceof Error) throw outcome; return outcome; }, hydrate: async () => true,
    } };
    const history = { ...createHistoryState(), undoStack: [command] };
    await pageTransitionDocument(fake.renderer, document, history, () => true);
    expect(fake.cold.has(layerId)).toBe(true);
    expect(history.undoStack).toEqual([command]);
  });
});

describe('deferred paging on new-tab open', () => {
  it('keeps the leaving photo loaded only when it fits half the budget and every other photo’s layers are paged', async () => {
    const fake = renderer();
    const leaving = createBlankDocument(6000, 4000, 'Leaving');
    const other = createBlankDocument(6000, 4000, 'Other');
    other.layers.push(createGroupLayer({ name: 'Unmasked group', width: 6000, height: 4000 }));
    const tabOf = (id: string, doc: typeof leaving, historyBytes = 0) => {
      useEditorStore.getState().setDocument(doc);
      const session = useEditorStore.getState().captureDocumentSession();
      return { ...createEmptyDocumentTab(id), kind: 'document' as const, session: { ...session, history: { ...session.history, estimatedMemoryBytes: historyBytes } } };
    };
    const leavingTab = tabOf('leaving', leaving);
    const otherTab = tabOf('other', other, 64 * 1024 * 1024);
    expect(canKeepLeavingPhotoLoaded(fake.renderer, leavingTab, [leavingTab])).toBe(true);
    // Another unpaged photo refuses.
    expect(canKeepLeavingPhotoLoaded(fake.renderer, leavingTab, [otherTab, leavingTab])).toBe(false);
    // Once the other photo's raster layers are paged, its retained History bytes and unmasked groups do not block.
    fake.cold.add(other.layers[0]!.id);
    expect(canKeepLeavingPhotoLoaded(fake.renderer, leavingTab, [otherTab, leavingTab])).toBe(true);
    // A leaving photo over half of MAX_DOCUMENT_TABS_SESSION_BYTES (512 MiB) refuses.
    const oversized = tabOf('big', leaving, 400 * 1024 * 1024);
    expect(canKeepLeavingPhotoLoaded(fake.renderer, oversized, [otherTab, oversized])).toBe(false);
    // A previously failed background page refuses even if its layers were paged before another resource failed.
    const failedDoc = createBlankDocument(8, 8, 'Failed');
    useEditorStore.getState().setDocument(leaving);
    vi.mocked(fake.renderer.resources.pageLayerResource).mockRejectedValueOnce(new Error('quota'));
    await expect(pageInactiveDocument(fake.renderer, failedDoc)).rejects.toThrow('quota');
    fake.cold.add(failedDoc.layers[0]!.id);
    expect(canKeepLeavingPhotoLoaded(fake.renderer, leavingTab, [tabOf('failed', failedDoc), leavingTab])).toBe(false);
  });

  it('keeps a photo of many layers loaded beside small ones, but never more than half the limit beside the largest', () => {
    const fake = renderer();
    const MB = 1024 * 1024;
    const tabOf = (id: string, megabytes: number) => {
      const document = createBlankDocument(8, 8, id);
      useEditorStore.getState().setDocument(document);
      const session = useEditorStore.getState().captureDocumentSession();
      const own = estimateDocumentSessionBytes({ ...session, history: { ...session.history, estimatedMemoryBytes: 0 } });
      return { ...createEmptyDocumentTab(id), kind: 'document' as const, session: { ...session, history: { ...session.history, estimatedMemoryBytes: megabytes * MB - own } } };
    };
    const [large, otherLarge, small, next, third] = [tabOf('large', 1500), tabOf('otherLarge', 1500), tabOf('small', 200), tabOf('next', 200), tabOf('third', 200)];
    const idOf = (tab: typeof large) => tab.session.document!.id;
    const stays = (leaving: typeof large, arriving: typeof large, tabs: readonly (typeof large)[]) => [...photosLeftLoaded(fake.renderer, leaving, arriving, tabs)].sort();
    expect(stays(large, small, [large, small])).toEqual([idOf(large)]);
    expect(stays(small, large, [large, small])).toEqual([idOf(small)]);
    // Looking on from photo to photo: the large one left before still waits for no one, whichever tab comes first.
    expect(stays(small, next, [small, next, large])).toEqual([idOf(small), idOf(large)].sort());
    expect(stays(next, third, [small, large, next, third])).toEqual([idOf(next), idOf(large)].sort());
    expect(stays(large, otherLarge, [large, otherLarge])).toEqual([]);
    expect(stays(large, tabOf('half', 600), [large])).toEqual([]);
  });

  it('writes the large photo away before a second large one loads, though it could stay beside the small one asked for first', async () => {
    const tabOf = (id: string) => ({ ...createEmptyDocumentTab(id), session: { ...useEditorStore.getState().captureDocumentSession(), document: createBlankDocument(8, 8, id) } });
    const tabs = [tabOf('large'), tabOf('small'), tabOf('otherLarge')];
    let front = 'small';
    const steps: string[] = [];
    const shown = await loadPhotoAskedForLast({
      leaving: tabs[0]!, readTab: (id) => tabs.find((tab) => tab.id === id), tabInFrontNow: () => front,
      mayStayLoaded: (arriving) => arriving.id === 'small',
      writeLeaving: async (stayLoaded) => { steps.push(stayLoaded ? 'kept' : 'written'); },
      makeRoom: async (_error, writeLeaving) => { await writeLeaving?.(); steps.push('others written'); },
      load: async (document) => { steps.push(`load ${document.name}`); front = 'otherLarge'; },
      unload: async (document) => { steps.push(`unload ${document.name}`); },
    });
    expect(shown.id).toBe('otherLarge');
    expect(steps).toEqual(['kept', 'load small', 'unload small', 'written', 'load otherLarge']);
  });

  it('retries failed pages on transition and active hydrate, skipping them only for rollback', async () => {
    const fake = renderer();
    const failedDoc = createBlankDocument(6000, 4000, 'Failed');
    const activeDoc = createBlankDocument(8, 8, 'Active');
    useEditorStore.getState().setDocument(activeDoc);
    const page = vi.mocked(fake.renderer.resources.pageLayerResource);
    page.mockImplementation(async id => {
      if (id === failedDoc.layers[0]!.id) throw new DOMException('full', 'QuotaExceededError');
      fake.cold.add(id);
      return true;
    });
    await expect(pageInactiveDocument(fake.renderer, failedDoc)).rejects.toThrow('full');
    // Forward active hydrate still retries failedPages.
    await expect(hydrateDocumentResources(fake.renderer, activeDoc)).rejects.toThrow('full');
    // Explicit rollback skips failedPages cleanly.
    await expect(hydrateDocumentResources(fake.renderer, activeDoc, { skipFailedPages: true })).resolves.toEqual([]);
    // Forward transition retries failedPages and wraps the failure in DocumentPagingStorageError even when activeDoc itself fits.
    await expect(pageTransitionDocument(fake.renderer, activeDoc, createHistoryState(), () => true)).rejects.toThrow(/local storage/);
    expect(fake.cold.has(activeDoc.layers[0]!.id)).toBe(false);
  });

  it('waits a full rest window after pointer, wheel, busy, or stale-pointer recovery, fires once, and stops on cancel', async () => {
    vi.useFakeTimers();
    const listeners = new Map<string, Set<(event: unknown) => void>>();
    const prevWindow = globalThis.window;
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => { listeners.get(type)?.delete(fn); },
    });
    const emit = (type: string, event: unknown) => { for (const fn of [...(listeners.get(type) ?? [])]) fn(event); };
    try {
      const run = vi.fn().mockResolvedValue(undefined);
      let busy = false;
      const first = scheduleDeferredPaging(run, () => busy);
      // Pointer down cancels the timer; pointer up starts a fresh full rest window (never fires between strokes).
      emit('pointerdown', { pointerId: 1, pointerType: 'mouse' });
      await vi.advanceTimersByTimeAsync(DEFERRED_PAGING_DELAY_MS + 500);
      expect(run).not.toHaveBeenCalled();
      emit('pointerup', { pointerId: 1, pointerType: 'mouse' });
      await vi.advanceTimersByTimeAsync(DEFERRED_PAGING_DELAY_MS - 100);
      expect(run).not.toHaveBeenCalled();
      // Wheel zoom resets the rest window.
      emit('wheel', {});
      await vi.advanceTimersByTimeAsync(DEFERRED_PAGING_DELAY_MS - 100);
      expect(run).not.toHaveBeenCalled();
      // Busy at expiration polls until idle, then waits a fresh rest window.
      busy = true;
      await vi.advanceTimersByTimeAsync(200);
      expect(run).not.toHaveBeenCalled();
      busy = false;
      await vi.advanceTimersByTimeAsync(300);
      expect(run).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(DEFERRED_PAGING_DELAY_MS);
      expect(run).toHaveBeenCalledTimes(1);
      first.cancel();

      // Out-of-window mouse release recovers via pointermove with buttons === 0 instead of polling forever.
      const second = scheduleDeferredPaging(run, () => false);
      emit('pointerdown', { pointerId: 2, pointerType: 'mouse' });
      await vi.advanceTimersByTimeAsync(DEFERRED_PAGING_DELAY_MS + 1000);
      expect(run).toHaveBeenCalledTimes(1);
      emit('pointermove', { pointerId: 2, pointerType: 'mouse', buttons: 0 });
      await vi.advanceTimersByTimeAsync(DEFERRED_PAGING_DELAY_MS - 100);
      expect(run).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(150);
      expect(run).toHaveBeenCalledTimes(2);
      second.cancel();

      const third = scheduleDeferredPaging(run, () => false);
      third.cancel();
      await vi.advanceTimersByTimeAsync(DEFERRED_PAGING_DELAY_MS + 500);
      expect(run).toHaveBeenCalledTimes(2);
    } finally {
      if (prevWindow === undefined) vi.unstubAllGlobals();
      else vi.stubGlobal('window', prevWindow);
      vi.useRealTimers();
    }
  });
});

describe('a photo left loaded and its recovery copy', () => {
  afterEach(() => { withoutCopy.clear(); vi.useRealTimers(); });

  function leftWithoutCopy() {
    const fake = renderer();
    const left = createBlankDocument(8, 8, 'Left');
    useEditorStore.getState().setDocument(left, { dirty: true });
    const tab = { ...createEmptyDocumentTab('left'), kind: 'document' as const, session: useEditorStore.getState().captureDocumentSession() };
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Open'), { dirty: false });
    fake.resident.add(left.layers[0]!.id);
    withoutCopy.add('left');
    return { fake, tab, isLoaded: () => fake.resident.has(left.layers[0]!.id) };
  }
  const visit = (fake: ReturnType<typeof renderer>, tab: ReturnType<typeof leftWithoutCopy>['tab']) =>
    pageOtherTabsForVisit(fake.renderer, () => [tab], false, undefined, () => false, () => {}, async () => {});

  it('stays loaded through background work until the copy exists, and goes at once when a change of photos needs its memory', async () => {
    const { fake, tab, isLoaded } = leftWithoutCopy();
    await pageOtherDocuments(fake.renderer, [tab], undefined, () => true);
    expect(isLoaded()).toBe(true);
    withoutCopy.clear();
    await pageOtherDocuments(fake.renderer, [tab], undefined, () => true);
    expect(isLoaded()).toBe(false);

    const second = leftWithoutCopy();
    await pageOtherDocuments(second.fake.renderer, [second.tab]);
    expect(second.isLoaded()).toBe(false);
  });

  it('is copied before its layers leave when work asks for the memory, and stays when the copy fails', async () => {
    const { fake, tab, isLoaded } = leftWithoutCopy();
    let stop = registerRecoveryCopyWriter(async () => { throw new Error('The device is full.'); });
    await visit(fake, tab);
    stop();
    expect(isLoaded()).toBe(true);

    let loadedAtCopy = false;
    stop = registerRecoveryCopyWriter(async (tabIds) => { loadedAtCopy = isLoaded(); tabIds.forEach((id) => withoutCopy.delete(id)); });
    await visit(fake, tab);
    stop();
    expect([loadedAtCopy, isLoaded()]).toEqual([true, false]);
  });

  it.each([true, false])('is copied before a refused photo takes its memory, for a second at most (copy ends in time: %s)', async (inTime) => {
    vi.useFakeTimers();
    const { fake, tab, isLoaded } = leftWithoutCopy();
    let held: (() => void) | undefined = await acquireDocumentResourceVisit(fake.renderer);
    const atCopy: boolean[] = [];
    const stop = registerRecoveryCopyWriter(async () => {
      const release = await acquireDocumentResourceVisit(fake.renderer);
      atCopy.push(isLoaded(), changeOfPhotosWaitsForCopies());
      // One that takes longer reads on until it is told to give way.
      while (!inTime && changeOfPhotosWaitsForCopies()) await new Promise((resolve) => { setTimeout(resolve, 100); });
      release();
    });
    let done = false;
    const written = pageOutForArrival(fake.renderer, () => [tab], (next) => { held?.(); held = next; }).makeRoom(new TextureRefusedError('No room.')).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(900);
    expect([done, isLoaded()]).toEqual([inTime, !inTime]);
    await vi.advanceTimersByTimeAsync(300);
    await written;
    stop();
    expect([atCopy, isLoaded(), changeOfPhotosWaitsForCopies(), typeof held]).toEqual([[true, true], false, false, 'function']);
  });

  it('holds the writing that waits for rest, however long the copy takes', async () => {
    vi.useFakeTimers();
    const { fake, tab } = leftWithoutCopy();
    const preparePaging = vi.fn(async () => {});
    const slot = { active: null, mounted: true };
    armDeferredPagingSlot(slot, {
      compositor: () => fake.renderer, tabs: () => [tab], preparePaging, refreshBytes: async () => {},
      isEditActive: () => false, isTabBusy: () => false, hasDeferredWork: () => false,
    });
    await vi.advanceTimersByTimeAsync(20 * DEFERRED_PAGING_DELAY_MS);
    expect(preparePaging).not.toHaveBeenCalled();
    withoutCopy.clear();
    await vi.advanceTimersByTimeAsync(2 * DEFERRED_PAGING_DELAY_MS);
    expect(preparePaging).toHaveBeenCalledOnce();
  });

  it('is not pushed out by the pointer resting on another tab', async () => {
    const { fake, tab, isLoaded } = leftWithoutCopy();
    const sessionOf = (id: string, document: ReturnType<typeof createBlankDocument>) => ({ ...tab, id, session: { ...tab.session, document, dirty: false } });
    const onBeforeLoadAhead = vi.fn();
    const { result } = renderHook(() => useLoadTabAhead({
      activeDocumentTabIdRef: { current: 'open' }, compositorRef: { current: fake.renderer },
      documentTabsRef: { current: [tab, sessionOf('open', useEditorStore.getState().document!), sessionOf('hovered', createBlankDocument(8, 8, 'Hovered'))] },
      onBeforeLoadAhead, refreshPagedTabBytes: async () => {}, sourceDocumentEditIsActive: () => false, tabTransitionRef: { current: false },
    }));
    await result.current('hovered');
    expect([isLoaded(), onBeforeLoadAhead.mock.calls.length]).toEqual([true, 0]);
    withoutCopy.clear();
    await result.current('hovered');
    expect([isLoaded(), onBeforeLoadAhead.mock.calls.length]).toEqual([false, 1]);
  });
});
