import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

/** Every command that takes a mask, a masked layer or a masked group away, or replaces the pixels under a mask. */
const COMMANDS = [
  'apply mask', 'delete mask', 'delete masked layer', 'delete masked adjustment', 'delete masked group', 'delete group mask',
  'ungroup masked group', 'crop masked layer', 'rotate masked group', 'paste over mask', 'add mask',
] as const;

interface Walk { readonly label: string; readonly changed: boolean; readonly steps: readonly { readonly name: string; readonly same: boolean }[]; readonly unloaded: number }

/** Real store, real History, real renderer and real local pages; only the React tab strip is left out. */
async function walk(page: Page, command: string, damagedCopy = ''): Promise<Walk> {
  return page.evaluate(async ({ name, damaged }) => {
    const load = (path: string) => (0, eval)(`import(${JSON.stringify(path)})`) as Promise<never>;
    const { Compositor } = await load('/src/engine/Compositor.ts') as typeof import('@/engine/Compositor');
    const docs = await load('/src/model/Document.ts') as typeof import('@/model/Document');
    const layers = await load('/src/model/Layer.ts') as typeof import('@/model/Layer');
    const { useEditorStore } = await load('/src/state/editorStore.ts') as typeof import('@/state/editorStore');
    const set = await load('/src/state/layerSetTransform.ts') as typeof import('@/state/layerSetTransform');
    const geometry = await load('/src/lib/layer/layerSetTransform.ts') as typeof import('@/lib/layer/layerSetTransform');
    const paging = await load('/src/ui/canvas/hooks/documentTabPaging.ts') as typeof import('./documentTabPaging');
    const W = 48, H = 32;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const gpu = new Compositor(canvas);
    const store = () => useEditorStore.getState();
    try {
      const bridge: Partial<NonNullable<ReturnType<typeof store>['resourceBridge']>> = {
        createLayer: (layer, fill) => gpu.createLayerTexture(layer, fill),
        disposeLayer: (id) => gpu.disposeLayerResource(id), disposeBackup: (id) => gpu.disposeBackupResource(id),
        createMask: (layer, fill) => gpu.createMask(layer, fill), deleteMask: (id) => gpu.deleteMaskResource(id),
        copyLayer: (from, to) => gpu.copyLayerTexture(from, to), restoreLayer: (from, to) => gpu.restoreLayerTexture(from, to),
        copyLayerChecked: (from, to) => gpu.copyLayerTexture(from, to), restoreLayerChecked: (from, to) => gpu.restoreLayerTexture(from, to),
        replaceLayer: (from, to, mask) => gpu.replaceLayerTexture(from, to, mask), copyMask: (from, to) => gpu.copyMaskTexture(from, to),
        restoreMask: (from, to) => gpu.restoreMaskTexture(from, to), replaceMask: (from, to) => gpu.replaceMaskTexture(from, to),
        uploadMaskTopDown: (id, w, h, data) => gpu.uploadMaskDataTopDown(id, w, h, data), uploadMask: (id, w, h, data) => gpu.uploadMaskData(id, w, h, data),
        readMaskPixels: (layer) => gpu.readMaskPixelsSrgb(layer), readLayerPixels: (layer) => gpu.readLayerPixelsSrgb(layer),
        flipLayer: (id, h, v, within) => gpu.flipLayerResources(id, h, v, within), bakeMaskPlacement: (layer) => gpu.bakeMaskPlacement(layer),
        applyMask: (id) => gpu.applyMaskToLayer(id, store().document?.layers.find((layer) => layer.id === id)),
        resampleDrawable: (id, kind, rect, w, h) => gpu.resampleDrawableToLayer(id, kind, rect, w, h),
        invalidateEffectCaches: (ids) => gpu.invalidateEffectCaches(ids),
        captureLayerResourceSnapshot: (id, max) => gpu.captureLayerResourceSnapshot(id, max),
        restoreLayerResourceSnapshotChecked: (snapshot, max) => gpu.restoreLayerResourceSnapshotChecked(snapshot, max),
        maxTextureSize: gpu.caps.maxTextureSize,
      };
      useEditorStore.setState({ resourceBridge: bridge as NonNullable<ReturnType<typeof store>['resourceBridge']> });

      const other = docs.createBlankDocument(8, 8);
      for (const layer of other.layers) gpu.resources.createLayerSourceTexture(layer);
      store().setDocument(other);
      const otherSession = store().captureDocumentSession();

      const paint = (id: string, seed: number) => {
        const pixels = new Uint8Array(W * H * 4);
        for (let i = 0; i < W * H; i += 1) pixels.set([(i * seed) % 256, (i * 7 + seed) % 256, (i >> 3) % 256, 128 + (i % 128)], i * 4);
        gpu.uploadPixelsToLayer(id, W, H, pixels);
      };
      const coverage = (seed: number) => Float32Array.from({ length: W * H }, (_, i) => ((i * seed) % 256) / 255);
      const base = layers.createRasterLayer({ id: 'base', name: 'Base', width: W, height: H });
      const group = layers.createGroupLayer({ id: 'group', name: 'Group', width: W, height: H });
      const photo = layers.createRasterLayer({ id: 'photo', name: 'Photo', width: W, height: H });
      const adjust = layers.createAdjustmentLayer({ id: 'adjust', name: 'Exposure', width: W, height: H,
        effects: [{ id: 'exposure', type: 'exposure', enabled: true, params: { exposure: 1, blackLevel: 0 } }] });
      photo.parentId = 'group';
      if (name === 'crop masked layer') photo.offset = { x: -9, y: 5 };
      const masked = name === 'add mask' ? [group, adjust] : [group, photo, adjust];
      for (const layer of masked) layer.hasMask = true;
      paint('base', 5); paint('photo', 11);
      gpu.resources.createLayerSourceTexture(group); gpu.resources.createLayerSourceTexture(adjust);
      masked.forEach((layer, index) => { gpu.uploadMaskDataTopDown(layer.id, W, H, coverage(3 + index * 4)); });
      const target = name.includes('group') ? 'group' : name.includes('adjustment') ? 'adjust' : 'photo';
      store().setDocument(docs.createDocument({ id: 'photo-document', name: 'Photo', width: W, height: H, layers: [base, photo, group, adjust], activeLayerId: target }));

      const read = async () => {
        const document = store().document!;
        gpu.invalidate();
        const parts: unknown[] = [document.layers.map((layer) => [layer.id, layer.hasMask, layer.offset, layer.size])];
        const digest = async (data: ArrayBufferView | undefined | null) => (data
          ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', data as ArrayBufferView<ArrayBuffer>))].join() : 'none');
        parts.push(await digest(gpu.readCompositePixelsSrgb(document).data));
        for (const layer of document.layers) {
          if (layer.type === 'raster') parts.push(await digest(gpu.readLayerHalfPixels(layer)?.data));
          if (layer.hasMask) parts.push(await digest(gpu.readMaskPixelsSrgb(layer)?.data));
        }
        return JSON.stringify(parts);
      };
      let unloaded = 0;
      const open = async (document: import('@/model/Document').Document) => { unloaded += (await paging.hydrateDocumentResources(gpu, document)).length; };
      /** Leaves for the other tab, takes a recovery copy of the stored photo, and comes back. */
      const awayAndBack = async (damage?: string) => {
        const session = store().captureDocumentSession();
        await paging.pageTransitionDocument(gpu, session.document!, session.history, () => true);
        if (damage) {
          const pages = (gpu.resources as unknown as { pagedResources: Map<string, { remove: () => Promise<void> }> }).pagedResources;
          await pages.get([...pages.keys()].find((id) => id.startsWith(damage))!)!.remove();
        }
        await open(other);
        store().restoreDocumentSession(otherSession);
        await open(session.document!);
        gpu.readCompositePixelsSrgb(session.document!);
        await paging.pageInactiveDocument(gpu, session.document!);
        await paging.pageTransitionDocument(gpu, other, otherSession.history, () => true);
        await open(session.document!);
        store().restoreDocumentSession(session);
      };

      const before = await read();
      if (name === 'apply mask') store().applyLayerMask('photo');
      else if (name === 'delete mask' || name === 'delete group mask') store().deleteLayerMask(target);
      else if (name.startsWith('delete')) store().deleteActiveLayer();
      else if (name.startsWith('ungroup')) store().ungroupLayer('group');
      else if (name.startsWith('crop')) store().cropLayerToBounds('photo');
      else if (name.startsWith('rotate')) set.commitLayerSetMap('Rotate', geometry.rotationMap({ x: W / 2, y: H / 2 }, 30));
      else if (name.startsWith('add')) store().addLayerMask('black');
      else { store().copyLayerMaskToClipboard('adjust'); store().pasteLayerMask('photo'); }
      const label = store().history.undoStack.map((entry) => entry.label).join();
      const after = await read();
      const steps: { name: string; same: boolean }[] = [];
      const check = async (step: string, expected: string) => { steps.push({ name: step, same: await read() === expected }); };
      if (damaged) {
        const { history } = store();
        for (const visit of ['first', 'second']) {
          await awayAndBack(visit === 'first' ? damaged : undefined);
          await check(`${visit} return`, after);
          let refused = false;
          try { store().undo(); } catch { refused = true; }
          steps.push({ name: `${visit} Undo refused and still in History`, same: refused && store().history === history });
          await check(`${visit} refused Undo`, after);
        }
        return { label, changed: before !== after, steps, unloaded };
      }
      await awayAndBack(); await check('back after the command', after);
      store().undo(); await check('undone', before);
      await awayAndBack(); await check('back after Undo', before);
      store().redo(); await check('redone', after);
      await awayAndBack(); await check('back after Redo', after);
      await awayAndBack(); store().undo(); await check('undone again', before);
      store().redo(); store().undo(); await check('redone and undone in place', before);
      return { label, changed: before !== after, steps, unloaded };
    } finally { gpu.dispose(); }
  }, { name: command, damaged: damagedCopy });
}

describe('leaving a photo whose History holds a removed mask or layer', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it.each(COMMANDS)('%s: every pixel, Undo and Redo survive going away and back', async (command) => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await walk(page, command);
      expect(result.label).not.toBe('');
      expect(result.changed).toBe(true);
      expect(result.steps.filter((step) => !step.same)).toEqual([]);
      expect(result.steps).toHaveLength(7);
      expect(result.unloaded).toBe(0);
    } finally { await page.close(); }
  });

  it.each(['mask-apply-coverage-backup', 'mask-apply-backup'])('opens and stores the photo when the stored copy %s… is gone, and refuses that Undo without touching a pixel', async (copy) => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await walk(page, 'apply mask', copy);
      expect(result.steps.filter((step) => !step.same)).toEqual([]);
      expect(result.steps).toHaveLength(6);
      // Two loads on each of two visits: the copy is reported every time, never forgotten.
      expect(result.unloaded).toBe(4);
    } finally { await page.close(); }
  });
});
