import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Compositor } from '@/engine/Compositor';
import { planDocumentGeometryResources } from '@/engine/documentGeometryResources';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { isTiledRecoverySession, loadRecoveryLayerMasks, loadRecoverySession, type StoredTiledSession } from '@/lib/platform/sessionRecovery';
import { IndexedDbTileStore } from '@/lib/platform/tileStore';
import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { planGeometryOfSettled, reportLostMasks, settleMissingMasks, settleRestoredMasks } from './missingLayerMasks';
import { checkpointPixels, writeRecoveryCheckpointTabs } from './recoveryCheckpointWriter';

vi.mock('@/lib/platform/sessionRecovery', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/platform/sessionRecovery')>();
  return { ...original, loadRecoveryLayerMasks: vi.fn(original.loadRecoveryLayerMasks) };
});

type Pixels = { width: number; height: number; data: Uint8Array };
const size = 4;
const filled = (value: number): Pixels => ({ width: size, height: size, data: Uint8Array.from({ length: size * size * 4 }, (_, i) => i % 4 === 3 ? 255 : value) });
let next = 0;

/** One photo with a masked layer, its renderer, and the autosave that writes it. */
function open(mask: number | null) {
  const layer: Layer = { ...createRasterLayer({ id: `product-${String(next += 1)}`, name: 'Product', width: size, height: size }), hasMask: true };
  const masks = new Map<string, Pixels>(mask === null ? [] : [[layer.id, filled(mask)]]);
  const state = { paged: false, lost: false, revision: 1 };
  const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
    disposed: false, isContextLost: () => state.lost, invalidate: vi.fn(),
    materializeLazyBackupsForSource: vi.fn(), bumpLayerSourceRevision: () => { state.revision += 1; },
    readLayerPixelsSrgbAsync: async () => filled(71),
    getLayerPixelRevisionToken: () => `layer-${String(state.revision)}`,
    getMaskPixelRevisionToken: (id: string) => masks.has(id) ? `mask-${String(state.revision)}` : null,
    readback: { readTextureSrgbAsync: async (texture: Pixels) => ({ ...texture, data: texture.data.slice() }) },
    gl: { NO_ERROR: 0, getError: () => 0, isContextLost: () => false },
    resources: {
      getTexture: () => null, getMask: (id: string) => masks.get(id) ?? null, isLayerResourcePaged: () => state.paged,
      uploadMaskDataTopDown: (id: string, _w: number, _h: number, data: Float32Array) => { masks.set(id, filled(Math.round(data[0]! * 255))); },
    },
  }) as unknown as Compositor;
  const tabId = `tab-${layer.id}`;
  let tab: DocumentTabSession;
  const show = (document: Document) => {
    useEditorStore.getState().setDocument(document, { dirty: true });
    tab = { ...createEmptyDocumentTab(tabId), kind: 'document', title: 'Photo', dirty: true, session: { ...useEditorStore.getState().captureDocumentSession(), dirty: true } };
  };
  show(createDocument({ id: `photo-${layer.id}`, name: 'first', width: size, height: size, layers: [layer] }));
  const showToast = vi.fn();
  const autosave = () => writeRecoveryCheckpointTabs(() => [tab], () => tab.session, {
    ...checkpointPixels(compositor), onLostMasks: settled => { reportLostMasks(settled, 'noticed', showToast); },
  });
  const edit = (name: string) => { const document = tab.session!.document!; show({ ...document, name, revision: document.revision + 1 }); };
  const stored = async () => {
    const session = await loadRecoverySession(tabId);
    if (!session || !isTiledRecoverySession(session)) return null;
    const found = (await loadRecoveryLayerMasks(tabId, session.document.id, [layer])).get(layer.id);
    return { name: session.name, hasMask: session.document.layers[0]!.hasMask, mask: found?.kind === 'recovered' ? Math.round(found.mask.data[0]! * 255) : null };
  };
  return { autosave, compositor, document: () => tab.session!.document!, edit, layer, masks, show, showToast, state, stored, tabId };
}

const OLDER = 'The mask on “Product” was lost. An earlier version was put back, so check it.';
const failReads = () => vi.spyOn(IndexedDbTileStore.prototype, 'loadRecoveryResource').mockRejectedValue(new Error('busy'));
const settle = (photo: ReturnType<typeof open>, document = photo.document(), isCurrent = () => true) =>
  settleMissingMasks({ document, tabId: photo.tabId, masks: photo.compositor, isCurrent });

beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange); });

describe('autosave of a layer whose mask is missing', () => {
  it('keeps the mask of the last autosave, puts it back on the canvas and says it may be older', async () => {
    const photo = open(40);
    expect((await photo.autosave()).ok).toBe(true);
    photo.masks.clear();
    photo.edit('later');
    expect((await photo.autosave()).ok).toBe(true);
    expect(await photo.stored()).toEqual({ name: 'later', hasMask: true, mask: 40 });
    expect(photo.masks.get(photo.layer.id)?.data[0]).toBe(40);
    expect(photo.showToast.mock.calls).toEqual([[OLDER, 'info']]);
  });

  it('stores the photo without the mask when none is left, and says so once', async () => {
    const photo = open(null);
    for (const name of ['first', 'second', 'third']) {
      photo.edit(name);
      expect((await photo.autosave()).ok).toBe(true);
      expect(await photo.stored()).toEqual({ name, hasMask: false, mask: null });
    }
    expect(photo.document().layers[0]!.hasMask).toBe(true);
    expect(photo.showToast.mock.calls).toEqual([['The mask on “Product” was lost.', 'info']]);
  });

  it('stores the mask on the canvas, not the one from the last autosave', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.set(photo.layer.id, filled(90));
    photo.state.revision += 1;
    photo.edit('painted');
    expect((await photo.autosave()).ok).toBe(true);
    expect(await photo.stored()).toEqual({ name: 'painted', hasMask: true, mask: 90 });
  });

  it.each(['paged', 'lost'] as const)('writes nothing while the mask can still return (%s)', async reason => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    photo.state[reason] = true;
    photo.edit('later');
    expect((await photo.autosave()).ok).toBe(false);
    expect(await photo.stored()).toEqual({ name: 'first', hasMask: true, mask: 40 });
    expect(photo.masks.size).toBe(0);
    expect(photo.showToast).not.toHaveBeenCalled();
  });
});

describe('autosave of a mask that cannot be read', () => {
  it('keeps trying, protects the rest of the photo, says nothing, and puts the mask back when it can', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    for (const name of ['second', 'third', 'fourth', 'fifth']) {
      photo.edit(name);
      const read = failReads();
      expect((await photo.autosave()).ok).toBe(true);
      read.mockRestore();
      expect(await photo.stored()).toEqual({ name, hasMask: false, mask: 40 });
    }
    expect(photo.showToast).not.toHaveBeenCalled();
    photo.edit('readable again');
    expect((await photo.autosave()).ok).toBe(true);
    expect(await photo.stored()).toEqual({ name: 'readable again', hasMask: true, mask: 40 });
    expect(photo.masks.get(photo.layer.id)?.data[0]).toBe(40);
    expect(photo.showToast.mock.calls).toEqual([[OLDER, 'info']]);
  });

  it('keeps it when the graphics card refuses it', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    photo.edit('later');
    const upload = vi.spyOn(photo.compositor, 'reinstallMask').mockImplementation(() => { throw new Error('out of memory'); });
    expect((await photo.autosave()).ok).toBe(true);
    upload.mockRestore();
    expect(await photo.stored()).toEqual({ name: 'later', hasMask: false, mask: 40 });
  });

  it('keeps the checkpoint when even that cannot be read', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    photo.edit('later');
    vi.mocked(loadRecoveryLayerMasks).mockRejectedValueOnce(new Error('busy'));
    expect((await photo.autosave()).ok).toBe(true);
    expect(await photo.stored()).toEqual({ name: 'later', hasMask: false, mask: 40 });
  });
});

describe('a mask captured before the layer was flipped', () => {
  it('is never put back, and the layer is stored without one', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    photo.compositor.flipLayerResources(photo.layer.id, true, false);
    photo.edit('flipped');
    expect((await photo.autosave()).ok).toBe(true);
    expect(photo.masks.size).toBe(0);
    expect(await photo.stored()).toEqual({ name: 'flipped', hasMask: false, mask: null });
    expect(photo.showToast.mock.calls).toEqual([['The mask on “Product” was lost.', 'info']]);
  });

  it('fits again once the flip is undone', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    photo.compositor.flipLayerResources(photo.layer.id, true, false);
    photo.compositor.flipLayerResources(photo.layer.id, true, false);
    photo.edit('undone');
    await photo.autosave();
    expect(photo.masks.get(photo.layer.id)?.data[0]).toBe(40);
  });

  it('is kept, not used, when nothing says which pixels it was captured for', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    const stored = [...(await loadRecoveryLayerMasks(photo.tabId, photo.document().id, [photo.layer]))];
    vi.mocked(loadRecoveryLayerMasks).mockResolvedValueOnce(new Map(stored.map(([id, answer]) => [id, { ...answer, geometry: undefined }])));
    expect(await settle(photo)).toMatchObject({ lost: [], unreadable: [photo.layer] });
    expect(photo.masks.size).toBe(0);
  });
});

describe('settling missing masks', () => {
  it('says nothing when the mask is the one of this very revision', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    expect(await settle(photo)).toEqual({ document: photo.document(), lost: [], unreadable: [], older: [] });
    expect(photo.masks.size).toBe(1);
  });

  it('puts the readable mask back when the one beside it is not', async () => {
    const photo = open(40);
    const second: Layer = { ...createRasterLayer({ id: `${photo.layer.id}-second`, name: 'Second', width: size, height: size }), hasMask: true };
    photo.masks.set(second.id, filled(90));
    photo.show({ ...photo.document(), layers: [photo.layer, second] });
    await photo.autosave();
    photo.masks.clear();
    const original = IndexedDbTileStore.prototype.loadRecoveryResource;
    const refs = (await loadRecoverySession(photo.tabId) as StoredTiledSession).layerResources;
    const read = vi.spyOn(IndexedDbTileStore.prototype, 'loadRecoveryResource').mockImplementation(function (this: IndexedDbTileStore, hash) {
      return hash === refs[1]!.mask!.contentHash ? Promise.reject(new Error('bad')) : original.call(this, hash);
    });
    expect(await settle(photo)).toMatchObject({ lost: [], unreadable: [second], older: [] });
    read.mockRestore();
    expect([...photo.masks.keys()]).toEqual([photo.layer.id]);
  });

  it('changes nothing for a photo that moved on while it was reading, and loses nothing', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    expect(await settle(photo, photo.document(), () => false)).toMatchObject({ lost: [], unreadable: [photo.layer] });
    expect(photo.masks.size).toBe(0);
  });

  it('keeps a pass-through group pass-through once its mask is gone, and still restores older checkpoints saved as normal', async () => {
    const photo = open(null);
    const group = (id: string, maskEnabled: boolean): Layer => ({ ...createGroupLayer({ id, name: id, width: size, height: size }), blendMode: 'pass-through', hasMask: true, maskEnabled });
    const { document } = await settle(photo, { ...photo.document(), layers: [group('masked', true), group('mask off', false)] });
    expect(document.layers.map(layer => [layer.hasMask, layer.blendMode])).toEqual([[false, 'pass-through'], [false, 'pass-through']]);

    // Older checkpoints saved a masked pass-through group as Normal while keeping pass-through in the unread mask entry.
    const olderPhoto = open(40);
    const ptGroup: Layer = { ...createGroupLayer({ id: olderPhoto.layer.id, name: 'Folder', width: size, height: size }), blendMode: 'pass-through', hasMask: true, maskEnabled: true };
    olderPhoto.show({ ...olderPhoto.document(), layers: [ptGroup] });
    await olderPhoto.autosave();
    olderPhoto.masks.clear();
    olderPhoto.edit('later');
    const read = failReads();
    await olderPhoto.autosave();
    const session = await loadRecoverySession(olderPhoto.tabId) as StoredTiledSession;
    const savedAsNormal = { ...olderPhoto.document(), layers: [{ ...ptGroup, hasMask: false, blendMode: 'normal' as const }] };
    const stillUnreadable = await settleRestoredMasks(session, savedAsNormal);
    read.mockRestore();
    expect(stillUnreadable.document.layers[0]).toMatchObject({ hasMask: false, blendMode: 'normal' });
    const restored = await settleRestoredMasks(session, savedAsNormal);
    expect(restored.document.layers[0]).toMatchObject({ hasMask: true, maskEnabled: true, blendMode: 'pass-through' });
  });

  it('plans a crop or resize without a lost mask, for the live document', async () => {
    const photo = open(null);
    const planned = planGeometryOfSettled(planDocumentGeometry, await settle(photo), photo.document(), { kind: 'scale-image', width: 8, height: 8 });
    if (planned.kind !== 'planned') throw new Error(planned.kind);
    expect(planned.expectedDocument).toBe(photo.document());
    expect(planDocumentGeometryResources(planned).beforePlan).toMatchObject([{ layerId: photo.layer.id, source: true, mask: false }]);
  });

  it('stops a crop or resize while a mask cannot be read', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    const read = failReads();
    const settled = await settle(photo);
    read.mockRestore();
    expect(planGeometryOfSettled(planDocumentGeometry, settled, photo.document(), { kind: 'scale-image', width: 8, height: 8 })).toEqual({
      kind: 'unreadable-mask', message: 'The mask on “Product” couldn’t be read, so nothing was changed. Try again, or delete the mask.',
    });
  });

  it('opens a restored photo with its kept mask, or without one and says so', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    photo.edit('later');
    const read = failReads();
    await photo.autosave();
    const session = await loadRecoverySession(photo.tabId) as StoredTiledSession;
    const drawn = { ...photo.document(), layers: [{ ...photo.layer, hasMask: false }] };
    const without = await settleRestoredMasks(session, drawn);
    read.mockRestore();
    expect([without.document, without.unreadable, without.pixels.size]).toEqual([drawn, drawn.layers, 0]);
    reportLostMasks(without, 'restored', photo.showToast);
    expect(photo.showToast.mock.calls).toEqual([['The mask on “Product” couldn’t be read, so it isn’t shown. The recovery copy was kept.', 'info']]);
    const withMask = await settleRestoredMasks(session, drawn);
    expect(withMask.document.layers[0]!.hasMask).toBe(true);
    expect(Math.round(withMask.pixels.get(photo.layer.id)![0]! * 255)).toBe(40);
    expect([withMask.unreadable, withMask.older]).toEqual([[], drawn.layers]);
  });

  it('counts the layers when several masks are lost', () => {
    const showToast = vi.fn();
    const layers = ['One', 'Two'].map(name => createRasterLayer({ id: `several-${name}`, name, width: 1, height: 1 }));
    const settled = { lost: layers, unreadable: [], older: [] };
    reportLostMasks(settled, 'saved', showToast);
    reportLostMasks(settled, 'saved', showToast);
    expect(showToast.mock.calls).toEqual([['The masks on 2 layers were lost, so the file was saved without them.', 'info']]);
  });
});
