import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Compositor } from '@/engine/Compositor';
import { planDocumentGeometryResources } from '@/engine/documentGeometryResources';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { isTiledRecoverySession, loadRecoveryLayerMasks, loadRecoverySession } from '@/lib/platform/sessionRecovery';
import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { reportLostMasks, settleMissingMasks } from './missingLayerMasks';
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
    resources: {
      getMask: (id: string) => masks.get(id) ?? null, isLayerResourcePaged: () => state.paged,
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
    ...checkpointPixels(compositor), onLostMasks: lost => { reportLostMasks(lost, 'noticed', showToast); },
  });
  const edit = (name: string) => { const document = tab.session!.document!; show({ ...document, name, revision: document.revision + 1 }); };
  const stored = async () => {
    const session = await loadRecoverySession(tabId);
    if (!session || !isTiledRecoverySession(session)) return null;
    const found = await loadRecoveryLayerMasks(tabId, session.document.id, [layer]);
    return { name: session.name, hasMask: session.document.layers[0]!.hasMask, mask: found.has(layer.id) ? Math.round(found.get(layer.id)!.data[0]! * 255) : null };
  };
  return { autosave, compositor, document: () => tab.session!.document!, edit, layer, masks, showToast, state, stored, tabId };
}

beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange); });

describe('autosave of a layer whose mask is missing', () => {
  it('keeps the mask of the last autosave, puts it back on the canvas and says nothing', async () => {
    const photo = open(40);
    expect((await photo.autosave()).ok).toBe(true);
    photo.masks.clear();
    photo.edit('later');
    expect((await photo.autosave()).ok).toBe(true);
    expect(await photo.stored()).toEqual({ name: 'later', hasMask: true, mask: 40 });
    expect(photo.masks.get(photo.layer.id)?.data[0]).toBe(40);
    expect(photo.showToast).not.toHaveBeenCalled();
  });

  it('stores the photo without the mask when none is left, and says so once', async () => {
    const photo = open(null);
    for (const name of ['first', 'second', 'third']) {
      photo.edit(name);
      expect((await photo.autosave()).ok).toBe(true);
      expect(await photo.stored()).toEqual({ name, hasMask: false, mask: null });
    }
    expect(photo.document().layers[0]!.hasMask).toBe(true);
    expect(photo.showToast.mock.calls).toEqual([['The mask on “Product” was lost. Undo may bring it back.', 'info']]);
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

describe('settling missing masks', () => {
  const settle = (photo: ReturnType<typeof open>, document = photo.document(), isCurrent = () => true) =>
    settleMissingMasks({ document, tabId: photo.tabId, masks: photo.compositor, isCurrent });

  it('reads the recovery copy again after one failed read', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    vi.mocked(loadRecoveryLayerMasks).mockRejectedValueOnce(new Error('replaced'));
    expect(await settle(photo)).toEqual({ document: photo.document(), lost: [] });
  });

  it('changes nothing for a photo that moved on while it was reading', async () => {
    const photo = open(40);
    await photo.autosave();
    photo.masks.clear();
    const answers = [true, false];
    await settle(photo, photo.document(), () => answers.shift() ?? false);
    expect(photo.masks.size).toBe(0);
  });

  it('keeps a pass-through group drawn on its own once its mask is gone', async () => {
    const photo = open(null);
    const group = (id: string, maskEnabled: boolean): Layer => ({ ...createGroupLayer({ id, name: id, width: size, height: size }), blendMode: 'pass-through', hasMask: true, maskEnabled });
    const { document } = await settle(photo, { ...photo.document(), layers: [group('masked', true), group('mask off', false)] });
    expect(document.layers.map(layer => [layer.hasMask, layer.blendMode])).toEqual([[false, 'normal'], [false, 'pass-through']]);
  });

  it('lets a crop or resize go on without the mask', async () => {
    const photo = open(null);
    const planned = planDocumentGeometry((await settle(photo)).document, { kind: 'scale-image', width: 8, height: 8 });
    if (planned.kind !== 'planned') throw new Error(planned.kind);
    expect(planDocumentGeometryResources(planned).beforePlan).toMatchObject([{ layerId: photo.layer.id, source: true, mask: false }]);
  });

  it('counts the layers when several masks are lost', () => {
    const showToast = vi.fn();
    const layers = ['One', 'Two'].map(name => createRasterLayer({ id: `several-${name}`, name, width: 1, height: 1 }));
    reportLostMasks(layers, 'saved', showToast);
    reportLostMasks(layers, 'saved', showToast);
    expect(showToast.mock.calls).toEqual([['The masks on 2 layers were lost, so the file was saved without them.', 'info']]);
  });
});
