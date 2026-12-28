import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { blurToUndo } from '@/lib/automation/agent/creativePartner/photoSharpness';
import { BLUR_UNDONE_BY, blurInSteps, PHOTO_MEND_METHOD, photoBlurOf, photoMendParams, type PhotoBlur } from '@/lib/photoBlurShape';
import { encodeNoiseProfile, measurePhotoNoise } from '@/lib/photoNoise';
import { readPhotoSoftness } from '@/lib/pixelOps/photoBlurTrial';
import { mendPhoto, photoDeblur } from '@/lib/pixelOps/photoDeblur';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { setRecoverDetailRepeating, useRecoverDetailRequests } from '@/lib/shell/recoverDetailState';
import { getLastAppliedFilter, repeatLastFilterLabel } from '@/lib/shell/repeatLastFilter';
import { registerShopReadyPort } from '@/lib/shell/shopReadyState';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createEmptySelection } from '@/model/Selection';
import { commandPublishedForDocument, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { denoiseFilterStrengthHV1 } from '@/ui/canvas/agent/creativePartnerGeometryAndDenoise';
import { mergeInsideSelection } from '@/ui/canvas/pixelOps/wholeLayerFilterMerge';
import type { WholeLayerFilterWorkerHost, WholeLayerFilterWorkerRunInput } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import { WholeLayerPixelOpIntegrityError } from '@/ui/canvas/pixelOps/wholeLayerPixelOpTransaction';

import { RECOVER_DETAIL_COPY as COPY } from './recoverDetailCopy';
import { repeatRecoverDetail, runRecoverDetailCommand } from './recoverDetailRun';
import {
  commitRecoverDetailPixels,
  readActiveLayerBlur,
  recoverDetailCoverage,
  RecoverDetailEngine,
  type RecoverDetailEngineDeps,
} from './recoverDetailSession';

afterEach(() => {
  setRecoverDetailRepeating(null);
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(null);
});

/** Crisp synthetic scene with edges at every orientation, optionally blurred and given deterministic grain. */
function makePhoto(width: number, height: number, blur: PhotoBlur | null, grainAmplitude = 0): RgbaImage {
  const tone = (x: number, y: number) => {
    const u = ((x % 48) + 48) % 48 - 24;
    const v = ((y % 48) + 48) % 48 - 24;
    return Math.hypot(u, v) < 15 ? 0.55 : Math.abs(u + v) < 4 ? 0.04 : 0.14;
  };
  const points: [number, number][] = [];
  if (!blur) {
    points.push([0, 0]);
  } else if (blur.kind === 'disk') {
    for (let a = -8; a <= 8; a += 2) {
      for (let b = -8; b <= 8; b += 2) {
        if (a * a + b * b <= 64) points.push([(a / 8) * blur.radius, (b / 8) * blur.radius]);
      }
    }
  } else {
    const rad = (blur.degrees * Math.PI) / 180;
    for (let a = -8; a <= 8; a += 1) {
      points.push([(a / 16) * blur.length * Math.cos(rad), (a / 16) * blur.length * Math.sin(rad)]);
    }
  }
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 0x1234567;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  for (let i = 0; i < width * height; i += 1) {
    const x = i % width;
    const y = Math.floor(i / width);
    let sum = 0;
    for (const [dx, dy] of points) {
      for (let a = 0; a < 4; a += 2) {
        for (let b = 0; b < 4; b += 2) {
          sum += tone(x + (a + 0.5) / 4 + dx, y + (b + 0.5) / 4 + dy);
        }
      }
    }
    const v = sum / points.length / 4;
    const srgb = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
    const base = srgb * 255;
    const nR = grainAmplitude ? nextRand() * grainAmplitude : 0;
    const nG = grainAmplitude ? nextRand() * grainAmplitude : 0;
    const nB = grainAmplitude ? nextRand() * grainAmplitude : 0;
    data[i * 4] = Math.round(base + nR);
    data[i * 4 + 1] = Math.round(base * 0.96 + nG);
    data[i * 4 + 2] = Math.round(base * 0.9 + nB);
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

/** The window's work with the real kernels, but on the page. */
function onThePage(beforeRun?: () => Promise<void> | void): { readonly deps: RecoverDetailEngineDeps; readonly calls: WholeLayerFilterWorkerRunInput[] } {
  const calls: WholeLayerFilterWorkerRunInput[] = [];
  const host = {
    busy: false,
    nextIdentity: (documentId: string, layerId: string, revision: number) => ({ requestId: calls.length + 1, generation: 1, documentId, layerId, revision }),
    cancel: () => undefined,
    dispose: () => undefined,
    measureNoise: async ({ width, height, pixels }: { width: number; height: number; pixels: Uint8ClampedArray }) => encodeNoiseProfile(measurePhotoNoise({ width, height, data: pixels })),
    run: async (input: WholeLayerFilterWorkerRunInput, signal?: AbortSignal) => {
      calls.push(input);
      await beforeRun?.();
      if (signal?.aborted) return { kind: 'cancelled' as const, reason: 'canceled' };
      const { params, width, height } = input;
      const data = mendPhoto({ width, height, data: new Uint8ClampedArray(input.pixels) }, { clean: Number(params.clean), blur: photoBlurOf(params as Record<string, number>), amount: Number(params.amount), noise: params.noise as string }).data;
      return { kind: 'ok' as const, width, height, data };
    },
  };
  return { calls, deps: { createFilterHost: () => host as unknown as WholeLayerFilterWorkerHost, readSoftness: async ({ strongest, spread }) => readPhotoSoftness(strongest, spread) } };
}

function createStoreHarness(photo: RgbaImage, options?: Readonly<{ selection?: Document['selection']; failCommitIntegrity?: boolean }>) {
  const { width, height } = photo;
  const layer = createRasterLayer({ id: 'photo', name: 'Photo', width, height });
  const doc: Document = {
    ...createDocument({
      id: 'doc-1',
      name: 'Photo',
      width,
      height,
      layers: [layer],
      activeLayerId: layer.id,
    }),
    selection: options?.selection ?? null,
  };
  const store = new Map<string, Uint8Array>([[layer.id, new Uint8Array(photo.data)]]);
  const copyLayerChecked = vi.fn((sourceId: string, targetId: string) => {
    const src = store.get(sourceId);
    if (!src) return false;
    store.set(targetId, new Uint8Array(src));
    return true;
  });
  const restoreLayerChecked = vi.fn((sourceId: string, targetId: string) => {
    const src = store.get(sourceId);
    if (!src) return false;
    store.set(targetId, new Uint8Array(src));
    return true;
  });
  const captureDrawableTiles = vi.fn((_layerId: string, _kind: string, _resId: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => {
    const live = store.get(layer.id)!;
    return rects.map((rect) => {
      const data = new Uint8Array(rect.width * rect.height * 4);
      for (let y = 0; y < rect.height; y += 1) {
        const from = ((rect.y + y) * width + rect.x) * 4;
        data.set(live.subarray(from, from + rect.width * 4), y * rect.width * 4);
      }
      return { rect, encoding: 'rgba8' as const, data };
    });
  });
  const restoreDrawableTilesChecked = vi.fn((_layerId: string, _kind: string, desired: readonly { rect: { x: number; y: number; width: number; height: number }; data: Uint8Array }[]) => {
    const live = store.get(layer.id);
    if (!live) return false;
    for (const tile of desired) {
      for (let y = 0; y < tile.rect.height; y += 1) {
        const to = ((tile.rect.y + y) * width + tile.rect.x) * 4;
        live.set(tile.data.subarray(y * tile.rect.width * 4, (y + 1) * tile.rect.width * 4), to);
      }
    }
    return true;
  });
  const applyImageRegion = vi.fn((_layerId: string, _kind: string, _resId: string, _w: number, _h: number, rect: { x: number; y: number; w: number; h: number }, data: Uint8Array) => {
    const live = store.get(layer.id);
    if (!live) return false;
    for (let y = 0; y < rect.h; y += 1) {
      const to = ((rect.y + y) * width + rect.x) * 4;
      live.set(data.subarray(y * rect.w * 4, (y + 1) * rect.w * 4), to);
    }
    return true;
  });
  const bridge = {
    copyLayerChecked,
    restoreLayerChecked,
    restoreLayer: (sourceId: string, targetId: string) => {
      const src = store.get(sourceId);
      if (src) store.set(targetId, new Uint8Array(src));
    },
    disposeBackup: (id: string) => { store.delete(id); },
    applyImageRegion,
    captureDrawableTiles,
    restoreDrawableTilesChecked,
    restoreDrawableTiles: (layerId: string, kind: string, tiles: readonly { rect: { x: number; y: number; width: number; height: number }; data: Uint8Array }[]) => {
      restoreDrawableTilesChecked(layerId, kind, tiles);
    },
  } as unknown as LayerResourceBridge;

  const compositor = {
    isContextLost: () => false,
    captureCompositeSampleAsync: async () => ({ width, height, data: new Uint8Array(store.get(layer.id)!) }),
    readLayerRegionPixelsSrgb: (_l: Layer, rect: { x: number; y: number; w: number; h: number }) => {
      const live = store.get(layer.id);
      if (!live) return null;
      const data = new Uint8Array(rect.w * rect.h * 4);
      for (let y = 0; y < rect.h; y += 1) {
        const from = ((rect.y + y) * width + rect.x) * 4;
        data.set(live.subarray(from, from + rect.w * 4), y * rect.w * 4);
      }
      return { width: rect.w, height: rect.h, data };
    },
    readLayerRegionPixelsSrgbAsync: async (l: Layer, rect: { x: number; y: number; w: number; h: number }) =>
      compositor.readLayerRegionPixelsSrgb(l, rect),
    readLayerPixelsSrgb: () => {
      const live = store.get(layer.id);
      return live ? { width, height, data: new Uint8Array(live) } : null;
    },
    readLayerPixelsSrgbAsync: async (l: Layer) => compositor.readLayerPixelsSrgb(l),
    uploadPixelsToLayer: (id: string, _w: number, _h: number, data: Uint8Array) => {
      store.set(id, new Uint8Array(data));
    },
    uploadAndVerifyPixelsToLayerChecked: (id: string, _w: number, _h: number, data: Uint8Array) => {
      if (options?.failCommitIntegrity) {
        // Upload corrupted pixels and break rollback so `WholeLayerPixelOpIntegrityError` is raised.
        store.set(id, new Uint8Array(data.length));
        return false;
      }
      store.set(id, new Uint8Array(data));
      return true;
    },
    verifyLayerMatchesBackupBitExact: (id: string, backupId: string) => {
      if (options?.failCommitIntegrity) return false;
      const now = store.get(id);
      const bak = store.get(backupId);
      return !!now && !!bak && now.every((v, i) => v === bak[i]);
    },
    prepareWholeLayerPixelsAsync: async () => false,
    installPreparedWholeLayerPixelsChecked: () => false,
  } as unknown as Compositor;

  useEditorStore.getState().setDocument(doc);
  useEditorStore.getState().setResourceBridge(bridge);
  const notifications: { message: string; tone?: string }[] = [];
  const unregister = registerShopReadyPort({
    editIsActive: () => false,
    find: async () => null,
    markDirty: () => undefined,
    mend: async () => undefined,
    notify: (message, tone) => { notifications.push({ message, tone }); },
    renderer: () => compositor,
  });
  return {
    doc,
    layer,
    store,
    compositor,
    copyLayerChecked,
    captureDrawableTiles,
    applyImageRegion,
    notifications,
    cleanup: unregister,
  };
}

describe('Recover Detail', () => {
  it('asks the workers for the same work as Ask at 100 percent, in a grainy photo too', async () => {
    for (const [blur, noise] of [[{ kind: 'smear', length: 5.5, degrees: 0 }, 0], [{ kind: 'disk', radius: 1.7 }, 14]] as const) {
      const photo = makePhoto(192, 192, blur, noise), { deps, calls } = onThePage(), harness = createStoreHarness(photo);
      try {
        const softness = readPhotoSoftness([photo], [photo]);
        if (typeof softness.blur !== 'object') throw new Error('no blur was found');
        expect(softness.grain).toBe(noise > 0);
        expect((await runRecoverDetailCommand(100, new AbortController().signal, undefined, deps)).kind).toBe('applied');
        const undo = blurToUndo({ kind: 'sharpen', stdDevMilliPixels: 1000, thresholdPermille: 0, ...blurInSteps(softness.blur) })!;
        const { noise: measured, ...params } = calls[0]!.params;
        expect(calls).toHaveLength(1);
        expect(calls[0]!.method).toBe(PHOTO_MEND_METHOD);
        expect(params).toEqual(photoMendParams(denoiseFilterStrengthHV1(noise > 0 ? 500 : 0) / 32, undo));
        expect(measured).toBe(encodeNoiseProfile(measurePhotoNoise(photo)));
      } finally { harness.cleanup(); }
    }
  });

  it('works on after a stopped drag, from the pixels the photo had', async () => {
    const photo = makePhoto(160, 160, { kind: 'disk', radius: 1.7 }, 14), found = { blur: { kind: 'disk', radius: 1.7 }, amount: 1, grain: true } as const;
    const stop = new AbortController();
    const { deps, calls } = onThePage(() => { if (calls.length === 1) stop.abort(); });
    const engine = new RecoverDetailEngine(deps), signal = new AbortController().signal, rest = { found, coverage: 'whole', preserveAlpha: false } as const;
    expect(await engine.loadSource(photo.data.slice(), 160, 160, signal)).toBe(true);
    expect(await engine.compute({ ...rest, strength: 100, signal: stop.signal })).toBeNull();
    expect(await engine.compute({ ...rest, strength: 85, signal })).toHaveLength(photo.data.length);
    expect(calls[1]!.pixels).toEqual(photo.data);
    engine.dispose();
  });

  it('commits whole-layer 1-step Undo, uses tile history for selection commits, and rethrows integrity errors', async () => {
    const photo = makePhoto(160, 160, { kind: 'disk', radius: 1.6 }, 0);
    const { deps } = onThePage();

    // 1. Whole-layer headless command: applies in 1 Undo step named "Recover Detail", marks BLUR_UNDONE_BY, records Repeat, and Undo restores exact pixels.
    const whole = createStoreHarness(photo);
    try {
      const outcome = await runRecoverDetailCommand(100, new AbortController().signal, undefined, deps);
      expect(outcome.kind).toBe('applied');
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(useEditorStore.getState().history.undoStack[0]?.label).toBe(COPY.title);
      const publishedCommand = commandPublishedForDocument(useEditorStore.getState().document);
      expect(publishedCommand && BLUR_UNDONE_BY.has(publishedCommand)).toBe(true);
      expect(repeatLastFilterLabel(getLastAppliedFilter())).toBe('Repeat Recover Detail');
      expect(whole.store.get('photo')).not.toEqual(new Uint8Array(photo.data));
      // Running Recover Detail a second time in a row must not double-deblur.
      const secondEngine = new RecoverDetailEngine(deps);
      try {
        expect(await readActiveLayerBlur(whole.compositor, useEditorStore.getState().document!, whole.layer, secondEngine, new AbortController().signal, 'whole')).toBe('rims');
      } finally {
        secondEngine.dispose();
      }
      useEditorStore.getState().undo();
      expect(whole.store.get('photo')).toEqual(new Uint8Array(photo.data));
    } finally {
      whole.cleanup();
    }

    // 2. Selection-clipped commit on a layer large enough for tile history (`512x512`, 1 tile < half layer) uses `captureDrawableTiles`, NOT `copyLayerChecked`, and never alters outside pixels.
    const bigData = new Uint8ClampedArray(512 * 512 * 4).fill(120);
    for (let i = 3; i < bigData.length; i += 4) bigData[i] = 255;
    const bigPhoto: RgbaImage = { width: 512, height: 512, data: bigData };
    const selection = createEmptySelection(512, 512);
    for (let y = 32; y < 96; y += 1) {
      for (let x = 24; x < 88; x += 1) selection.data[y * 512 + x] = 1;
    }
    selection.bounds = { x: 24, y: 32, w: 64, h: 64 };
    const sel = createStoreHarness(bigPhoto, { selection });
    try {
      const coverage = recoverDetailCoverage(sel.layer, { width: 512, height: 512 }, selection, 'selection');
      expect(coverage).not.toBe('whole');
      expect(coverage).not.toBe('none');
      const mended = new Uint8ClampedArray(bigData);
      for (let i = 0; i < mended.length; i += 4) { mended[i] = 180; mended[i + 1] = 160; mended[i + 2] = 140; }
      const merged = coverage !== 'whole' && coverage !== 'none'
        ? mergeInsideSelection(new Uint8ClampedArray(bigPhoto.data), mended, 512, coverage)
        : mended;
      const committed = await commitRecoverDetailPixels({
        compositor: sel.compositor,
        document: sel.doc,
        layer: sel.layer,
        width: 512,
        height: 512,
        output: merged,
        coverage,
        found: { blur: { kind: 'disk', radius: 1.6 }, amount: 1, grain: false },
        strength: 100,
        signal: new AbortController().signal,
      });
      expect(committed.ok).toBe(true);
      expect(sel.captureDrawableTiles).toHaveBeenCalled();
      expect(sel.copyLayerChecked).not.toHaveBeenCalled();
      const after = sel.store.get('photo')!;
      // Pixel outside selection is byte-identical.
      expect(after.slice(0, 4)).toEqual(new Uint8Array(bigPhoto.data.slice(0, 4)));
      // Undo restores exact original pixels via tiles.
      useEditorStore.getState().undo();
      expect(sel.store.get('photo')).toEqual(new Uint8Array(bigPhoto.data));
    } finally {
      sel.cleanup();
    }

    // 3. Integrity error is rethrown instead of swallowed.
    const broken = createStoreHarness(photo, { failCommitIntegrity: true });
    try {
      const mended = photoDeblur(photo, { blur: { kind: 'disk', radius: 1.6 }, amount: 1 }).data;
      await expect(commitRecoverDetailPixels({
        compositor: broken.compositor,
        document: broken.doc,
        layer: broken.layer,
        width: 160,
        height: 160,
        output: mended,
        coverage: 'whole',
        found: { blur: { kind: 'disk', radius: 1.6 }, amount: 1, grain: false },
        strength: 100,
        signal: new AbortController().signal,
      })).rejects.toThrow(WholeLayerPixelOpIntegrityError);
    } finally {
      broken.cleanup();
    }
  });

  it('strips clipToBelow and blendIf when reading blur on a clipped photo layer, and leaves sharp photos untouched', async () => {
    const sharp = makePhoto(160, 160, null, 0);
    const seenDocs: Document[] = [];
    const clippedLayer: Layer = {
      ...createRasterLayer({ id: 'clipped', name: 'Clipped', width: 160, height: 160 }),
      clipToBelow: true,
      blendIf: {
        channel: 'gray',
        thisLayer: { blackFull: 10, blackFade: 20, whiteFade: 240, whiteFull: 255 },
        underlying: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
      },
    };
    const doc = createDocument({ id: 'doc-clip', name: 'Clipped', width: 160, height: 160, layers: [clippedLayer], activeLayerId: clippedLayer.id });
    const fakeCompositor = {
      captureCompositeSampleAsync: async (d: Document) => {
        seenDocs.push(d);
        return { width: 160, height: 160, data: new Uint8Array(sharp.data) };
      },
      readLayerRegionPixelsSrgbAsync: async (_l: Layer, rect: { x: number; y: number; w: number; h: number }) => ({
        width: rect.w,
        height: rect.h,
        data: new Uint8Array(sharp.data.slice(0, rect.w * rect.h * 4)),
      }),
    } as unknown as Compositor;

    const { deps } = onThePage();
    const engine = new RecoverDetailEngine(deps);
    try {
      const found = await readActiveLayerBlur(fakeCompositor, doc, clippedLayer, engine, new AbortController().signal);
      expect(found).toBe('sharp');
      expect(seenDocs[0]?.layers[0]?.clipToBelow).toBe(false);
      expect(seenDocs[0]?.layers[0]?.blendIf).toBeUndefined();
    } finally {
      engine.dispose();
    }
  });

  it('gates repeatRecoverDetail single-flight, exposes cancellable progress, and aborts on document switch', async () => {
    const photo = makePhoto(120, 120, { kind: 'disk', radius: 1.5 }, 0);
    const step = { found: { blur: { kind: 'disk' as const, radius: 1.5 }, amount: 1, grain: false }, strength: 100 };

    // 1. Single-flight + Cancel
    let releaseRun!: () => void;
    let runStarted!: () => void;
    const started = new Promise<void>((resolve) => { runStarted = resolve; });
    const { deps } = onThePage(async () => {
        runStarted();
        await new Promise<void>((resolve) => { releaseRun = resolve; });
    });
    const h = createStoreHarness(photo);
    try {
      const first = repeatRecoverDetail(step, undefined, deps);
      await started;
      expect(useRecoverDetailRequests.getState().repeating).not.toBeNull();
      // Concurrent Cmd+F must be refused immediately.
      expect(await repeatRecoverDetail(step, undefined, deps)).toBe(false);
      useRecoverDetailRequests.getState().repeating?.cancel();
      releaseRun();
      expect(await first).toBe(false);
      expect(useRecoverDetailRequests.getState().repeating).toBeNull();
      expect(h.store.get('photo')).toEqual(new Uint8Array(photo.data));
      expect(h.notifications.some((n) => n.message === COPY.canceled)).toBe(true);
    } finally {
      h.cleanup();
    }

    // 2. Document switch aborts automatically.
    let releaseRun2!: () => void;
    let runStarted2!: () => void;
    const started2 = new Promise<void>((resolve) => { runStarted2 = resolve; });
    const { deps: deps2 } = onThePage(async () => {
        runStarted2();
        await new Promise<void>((resolve) => { releaseRun2 = resolve; });
    });
    const h2 = createStoreHarness(photo);
    try {
      const run = repeatRecoverDetail(step, undefined, deps2);
      await started2;
      const otherLayer = createRasterLayer({ id: 'other', name: 'Other', width: 64, height: 64 });
      useEditorStore.getState().setDocument(createDocument({ id: 'doc-2', name: 'Other', width: 64, height: 64, layers: [otherLayer], activeLayerId: otherLayer.id }));
      releaseRun2();
      expect(await run).toBe(false);
      expect(useRecoverDetailRequests.getState().repeating).toBeNull();
      expect(h2.store.get('photo')).toEqual(new Uint8Array(photo.data));
    } finally {
      h2.cleanup();
    }
  });
});
