import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { blurToUndo } from '@/lib/automation/agent/creativePartner/photoSharpness';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { searchPaletteCommands } from '@/lib/command/commandPaletteSearch';
import { PHOTO_DEBLUR_METHOD, photoBlurOf, photoDeblurParams, type PhotoBlur } from '@/lib/photoBlurShape';
import {
  applyGrainPreservedDelta,
  BLUR_UNDONE_BY,
  encodeBlurToUndo,
  NOISY_DEBLUR_AMOUNT_SCALE,
  noisyDeblurDenoiseParams,
  normalizeBlurToUndo,
  readPhotoSharpness,
} from '@/lib/photoBlurSharpness';
import { encodeNoiseProfile, isGrainyPhoto, isNoisyPhoto, measurePhotoNoise } from '@/lib/photoNoise';
import { findBlurToUndo } from '@/lib/pixelOps/photoBlurTrial';
import { photoDeblur } from '@/lib/pixelOps/photoDeblur';
import { photoDenoise } from '@/lib/pixelOps/photoDenoise';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { setRecoverDetailRepeating, useRecoverDetailRequests } from '@/lib/shell/recoverDetailState';
import { getLastAppliedFilter, repeatLastFilterLabel } from '@/lib/shell/repeatLastFilter';
import { registerShopReadyPort } from '@/lib/shell/shopReadyState';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createEmptySelection } from '@/model/Selection';
import { commandPublishedForDocument, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { enforceLockedTransparency } from '@/ui/canvas/pixelOps/lockedTransparency';
import { mergeInsideSelection } from '@/ui/canvas/pixelOps/wholeLayerFilterMerge';
import type { WholeLayerFilterWorkerHost, WholeLayerFilterWorkerRunInput } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import { WholeLayerPixelOpIntegrityError } from '@/ui/canvas/pixelOps/wholeLayerPixelOpTransaction';

import { RECOVER_DETAIL_COPY as COPY } from './recoverDetailCopy';
import { createRecoverDetailWorkerHandler, type RecoverDetailWorkerReply, type RecoverDetailWorkerRequest } from './recoverDetailRead.worker';
import { repeatRecoverDetail, runRecoverDetailCommand } from './recoverDetailRun';
import {
  commitRecoverDetailPixels,
  readActiveLayerBlur,
  recoverDetailCoverage,
  RecoverDetailEngine,
  type RecoverDetailEngineDeps,
} from './recoverDetailSession';

const pause = async (): Promise<void> => undefined;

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

/** Exact Ask deblur pipeline (`creativePartnerGeometryAndDenoise.ts`) run synchronously for byte comparison. */
function runAskPipeline(image: RgbaImage, found: ReturnType<typeof normalizeBlurToUndo>): Uint8ClampedArray {
  const op = {
    kind: 'sharpen' as const,
    stdDevMilliPixels: 1000,
    thresholdPermille: 0,
    ...encodeBlurToUndo(found),
  };
  const deblur = blurToUndo(op)!;
  const measured = measurePhotoNoise(image);
  const grainStays = isNoisyPhoto(measured);
  if (!grainStays) {
    const params = photoDeblurParams(deblur.blur, deblur.amount);
    return photoDeblur(image, { blur: deblur.blur, amount: params.amount! }).data;
  }
  const denoise = noisyDeblurDenoiseParams(isGrainyPhoto(measured));
  const clean = photoDenoise(image, {
    patchRadius: denoise.patchRadius,
    searchRadius: denoise.searchRadius,
    strength: denoise.h / 32,
  });
  const deblurred = photoDeblur(clean, {
    blur: deblur.blur,
    amount: deblur.amount * NOISY_DEBLUR_AMOUNT_SCALE,
    noise: encodeNoiseProfile(measured),
  });
  return applyGrainPreservedDelta(image.data, clean.data, deblurred.data);
}

/** In-process test harness wiring real `createRecoverDetailWorkerHandler` and real pixel kernels into `RecoverDetailEngine`. */
function createProductionEngineDeps(hooks?: Readonly<{
  onFilterRun?: (input: WholeLayerFilterWorkerRunInput) => Promise<void> | void;
  onHelperRequest?: (request: RecoverDetailWorkerRequest) => Promise<void> | void;
}>): {
  readonly deps: RecoverDetailEngineDeps;
  readonly filterCalls: WholeLayerFilterWorkerRunInput[];
} {
  const filterCalls: WholeLayerFilterWorkerRunInput[] = [];
  const deps: RecoverDetailEngineDeps = {
    createHelper: () => {
      const listeners = new Set<(event: MessageEvent<RecoverDetailWorkerReply>) => void>();
      let terminated = false;
      const handle = createRecoverDetailWorkerHandler((reply) => {
        if (terminated) return;
        const event = { data: reply } as MessageEvent<RecoverDetailWorkerReply>;
        for (const listener of [...listeners]) listener(event);
      });
      return {
        addEventListener: (type: string, listener: (event: MessageEvent<RecoverDetailWorkerReply>) => void) => {
          if (type === 'message') listeners.add(listener);
        },
        removeEventListener: (type: string, listener: (event: MessageEvent<RecoverDetailWorkerReply>) => void) => {
          if (type === 'message') listeners.delete(listener);
        },
        postMessage: (request: RecoverDetailWorkerRequest) => {
          void (async () => {
            await hooks?.onHelperRequest?.(request);
            if (!terminated) await handle(request);
          })();
        },
        terminate: () => {
          terminated = true;
          listeners.clear();
        },
      } as unknown as Worker;
    },
    createFilterHost: () => {
      let nextReq = 0;
      return {
        busy: false,
        nextIdentity: (documentId: string, layerId: string, revision: number) => ({
          requestId: ++nextReq,
          generation: 1,
          documentId,
          layerId,
          revision,
        }),
        cancel: () => undefined,
        dispose: () => undefined,
        run: async (input: WholeLayerFilterWorkerRunInput, signal?: AbortSignal) => {
          filterCalls.push(input);
          await hooks?.onFilterRun?.(input);
          if (signal?.aborted) return { kind: 'cancelled' as const, reason: 'canceled' };
          const src: RgbaImage = { width: input.width, height: input.height, data: new Uint8ClampedArray(input.pixels) };
          let out: Uint8ClampedArray;
          if (input.method === 'denoiseImage') {
            out = photoDenoise(src, {
              patchRadius: Number(input.params.patchRadius ?? 2),
              searchRadius: Number(input.params.searchRadius ?? 5),
              strength: Number(input.params.h ?? 32) / 32,
            }).data;
          } else if (input.method === PHOTO_DEBLUR_METHOD) {
            out = photoDeblur(src, {
              blur: photoBlurOf(input.params),
              amount: Number(input.params.amount ?? 1),
              noise: typeof input.params.noise === 'string' ? input.params.noise : undefined,
            }).data;
          } else {
            return { kind: 'failed' as const, reason: `unexpected method ${input.method}` };
          }
          if (input.coverage && input.coverage !== 'whole' && input.coverage !== 'none') {
            out = mergeInsideSelection(new Uint8ClampedArray(input.pixels), out, input.width, input.coverage);
          }
          if (input.preserveAlpha) {
            enforceLockedTransparency(input.pixels, out);
          }
          return { kind: 'ok' as const, width: input.width, height: input.height, data: out };
        },
      } as unknown as WholeLayerFilterWorkerHost;
    },
  };
  return { deps, filterCalls };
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
  it('runs production RecoverDetailEngine matching Ask byte-for-byte at 100% across four soft photos and passes measured noise to denoiseImage', async () => {
    const cases: readonly { readonly name: string; readonly blur: PhotoBlur; readonly grain: number }[] = [
      { name: 'mild disk blur', blur: { kind: 'disk', radius: 1.5 }, grain: 0 },
      { name: 'wider disk blur', blur: { kind: 'disk', radius: 2.3 }, grain: 0 },
      { name: 'horizontal shake smear', blur: { kind: 'smear', length: 5.5, degrees: 0 }, grain: 0 },
      { name: 'noisy out-of-focus photo', blur: { kind: 'disk', radius: 1.7 }, grain: 14 },
    ];

    for (const item of cases) {
      const photo = makePhoto(160, 160, item.blur, item.grain);
      const { deps, filterCalls } = createProductionEngineDeps();
      const engine = new RecoverDetailEngine(deps);
      try {
        const signal = new AbortController().signal;
        const found = await engine.readBlur([{ width: photo.width, height: photo.height, pixels: photo.data.slice().buffer }], signal);
        expect(typeof found, `${item.name} should detect a blur`).toBe('object');
        if (typeof found !== 'object' || !found) continue;

        expect(await engine.loadSource(photo.data.slice(), photo.width, photo.height, signal)).toBe(true);
        const computed = await engine.compute({
          blur: found.blur,
          baseAmount: found.amount,
          strength: 100,
          coverage: 'whole',
          preserveAlpha: false,
          wantPreview: false,
          signal,
        });
        expect(computed, `${item.name} should compute output`).not.toBeNull();
        expect(computed!.output, `${item.name} must match Ask byte-for-byte`).toEqual(runAskPipeline(photo, found));

        if (item.grain > 0) {
          const denoiseCall = filterCalls.find((call) => call.method === 'denoiseImage');
          expect(typeof denoiseCall?.params.noise).toBe('string');
        }
      } finally {
        engine.dispose();
      }
    }
  });

  it('survives aborting a slider drag mid-blend-grain on a noisy photo without detaching original pixels', async () => {
    const photo = makePhoto(160, 160, { kind: 'disk', radius: 1.7 }, 14);
    let releaseFirstBlend!: () => void;
    let firstBlendStarted!: () => void;
    const blendStarted = new Promise<void>((resolve) => { firstBlendStarted = resolve; });
    let blendCalls = 0;

    const { deps } = createProductionEngineDeps({
      onHelperRequest: async (request) => {
        if (request.kind === 'blend-grain') {
          blendCalls += 1;
          if (blendCalls === 1) {
            firstBlendStarted();
            await new Promise<void>((resolve) => { releaseFirstBlend = resolve; });
          }
        }
      },
    });

    const engine = new RecoverDetailEngine(deps);
    try {
      const signal = new AbortController().signal;
      const found = await engine.readBlur([{ width: photo.width, height: photo.height, pixels: photo.data.slice().buffer }], signal);
      expect(typeof found).toBe('object');
      if (typeof found !== 'object' || !found) return;
      expect(await engine.loadSource(photo.data.slice(), photo.width, photo.height, signal)).toBe(true);

      // Start a noisy compute and abort it while `blend-grain` is in flight.
      const abort1 = new AbortController();
      const firstPromise = engine.compute({
        blur: found.blur,
        baseAmount: found.amount,
        strength: 100,
        coverage: 'whole',
        preserveAlpha: false,
        wantPreview: false,
        signal: abort1.signal,
      });
      await blendStarted;
      // Even while blend-grain is in flight, `engine.original` must stay intact and non-detached.
      expect(engine.original?.byteLength).toBe(photo.data.byteLength);
      abort1.abort();
      expect(await firstPromise).toBeNull();
      releaseFirstBlend();

      // Dragging to 0% immediately sees intact original pixels.
      const atZero = await engine.compute({
        blur: found.blur,
        baseAmount: found.amount,
        strength: 0,
        coverage: 'whole',
        preserveAlpha: false,
        wantPreview: false,
        signal,
      });
      expect(atZero?.output).toEqual(photo.data);

      // Next slider value still computes cleanly without reloading source.
      const retry = await engine.compute({
        blur: found.blur,
        baseAmount: found.amount,
        strength: 85,
        coverage: 'whole',
        preserveAlpha: false,
        wantPreview: false,
        signal,
      });
      expect(retry).not.toBeNull();
      expect(retry!.output.byteLength).toBe(photo.data.byteLength);
    } finally {
      engine.dispose();
    }
  });

  it('commits whole-layer 1-step Undo, uses tile history for selection commits, and rethrows integrity errors', async () => {
    const photo = makePhoto(160, 160, { kind: 'disk', radius: 1.6 }, 0);
    const { deps } = createProductionEngineDeps();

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
        blur: { kind: 'disk', radius: 1.6 },
        amount: 1,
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
        blur: { kind: 'disk', radius: 1.6 },
        amount: 1,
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

    const { deps } = createProductionEngineDeps();
    const engine = new RecoverDetailEngine(deps);
    try {
      const found = await readActiveLayerBlur(fakeCompositor, doc, clippedLayer, engine, new AbortController().signal);
      expect(found).toBe('sharp');
      expect(seenDocs[0]?.layers[0]?.clipToBelow).toBe(false);
      expect(seenDocs[0]?.layers[0]?.blendIf).toBeUndefined();
    } finally {
      engine.dispose();
    }

    const sharpness = readPhotoSharpness([sharp]);
    expect(await findBlurToUndo([sharp], sharpness, pause)).toBe('sharp');
  });

  it('gates repeatRecoverDetail single-flight, exposes cancellable progress, and aborts on document switch', async () => {
    const photo = makePhoto(120, 120, { kind: 'disk', radius: 1.5 }, 0);
    const step = { blur: { kind: 'disk' as const, radius: 1.5 }, amount: 1, strength: 100 };

    // 1. Single-flight + Cancel
    let releaseRun!: () => void;
    let runStarted!: () => void;
    const started = new Promise<void>((resolve) => { runStarted = resolve; });
    const { deps } = createProductionEngineDeps({
      onFilterRun: async () => {
        runStarted();
        await new Promise<void>((resolve) => { releaseRun = resolve; });
      },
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
    const { deps: deps2 } = createProductionEngineDeps({
      onFilterRun: async () => {
        runStarted2();
        await new Promise<void>((resolve) => { releaseRun2 = resolve; });
      },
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

  it('is found by Search Commands under all required everyday phrases', () => {
    const commands = PINNED_EDITOR_COMMANDS.map((entry) => ({
      id: entry.id,
      group: entry.group,
      title: entry.title,
      enabled: true,
      run: () => undefined,
    }));
    const requiredQueries = ['unblur', 'fix the blur', 'blurry photo', 'shaky photo', 'out of focus'];
    for (const query of requiredQueries) {
      const result = searchPaletteCommands(commands, query, [], (command) => command.title);
      const ids = result.matches.map((m) => m.command.id);
      expect(ids, `Search Commands for "${query}" should include editor.filter.recover-detail`).toContain('editor.filter.recover-detail');
    }
  });
});
