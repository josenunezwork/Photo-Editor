import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { collagePhotoSize } from '@/lib/image/collagePhotoSize';
import * as collageDecodeSession from '@/lib/image/collageDecodeSession';
import type { CollageDecodeRequest } from '@/lib/image/decodeWorkerClient';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { readSourcePixelCache } from '@/ui/canvas/another-size-lazy/anotherSize';
import { printsOf } from '@/ui/canvas/another-size-lazy/pixelPrints';
import { clearCollagePhotoSources, collageUpgradeNeed, registerCollagePhotoSource } from '@/ui/canvas/collagePhotoUpgrade';

import { COLLAGE_MOST_PIXELS, COLLAGE_SHAPES, collageCanvasSize, collagePaperDpi } from './collageShapes';
import { createSubjectQueue, shareFor } from './collageSubject';

function makeFakeCompositor(initialRev: number, initialSize: { w: number; h: number }) {
  let rev = initialRev;
  let tex = { width: initialSize.w, height: initialSize.h };
  const uploads: Array<{ id: string; w: number; h: number }> = [];
  const compositor = {
    caps: { maxTextureSize: 8192 },
    isContextLost: () => false,
    getSourceRevision: () => rev,
    resources: {
      getTexture: () => tex,
      captureHistoryResourceIdentity: () => ({}),
      historyResourceIdentityMatches: () => true,
    },
    uploadPixelsToLayer: (id: string, w: number, h: number) => {
      rev += 1;
      tex = { width: w, height: h };
      uploads.push({ id, w, h });
    },
    uploadImageToLayer: (id: string, img: { width: number; height: number }) => {
      rev += 1;
      tex = { width: img.width, height: img.height };
      uploads.push({ id, w: img.width, h: img.height });
    },
  };
  return {
    compositor: compositor as unknown as Compositor,
    uploads,
    setLiveTexture(w: number, h: number, bumpRev = true) {
      if (bumpRev) rev += 1;
      tex = { width: w, height: h };
    },
  };
}

const flush = () => new Promise((resolve) => { setTimeout(resolve, 20); });
const makeHistory = (undoLabels: string[], redoLabels: string[] = []) => ({
  undoStack: undoLabels.map((label) => ({ label, do: () => {}, undo: () => {} })),
  redoStack: redoLabels.map((label) => ({ label, do: () => {}, undo: () => {} })),
  maxDepth: 50,
  estimatedMemoryBytes: 0,
  maxMemoryBytes: 1e9,
});

describe('the size of a collage and of its photos', () => {
  afterEach(() => {
    clearCollagePhotoSources();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('never makes a canvas larger than the app holds, however many large photos there are', () => {
    for (const shape of COLLAGE_SHAPES) {
      const { w, h } = collageCanvasSize(shape, false, Array.from({ length: 20 }, () => 24_000_000));
      expect(w * h, shape.key).toBeLessThanOrEqual(COLLAGE_MOST_PIXELS);
      expect(Math.abs(w / h - shape.w / shape.h), shape.key).toBeLessThan(0.01);
    }
  });

  it('makes each photo just large enough to cover its frame with room to spare, and never enlarges one', () => {
    const frame = { w: 1000, h: 1500 };
    const fitted = collagePhotoSize({ w: 6000, h: 4000 }, frame);
    expect(fitted.w >= frame.w && fitted.h >= frame.h).toBe(true);
    expect(fitted.w * fitted.h).toBeLessThan(6000 * 4000 / 2);
    expect(collagePhotoSize({ w: 800, h: 600 }, frame)).toEqual({ w: 800, h: 600 });
  });

  it('centers a photo horizontally on its subject when there is spare width, and clamps at the edges', () => {
    // No horizontal spare: stays centered regardless of subject x.
    expect(shareFor(0.85, { w: 400, h: 600 }, { w: 400, h: 400 })).toEqual({ x: 0.5, y: 0.5 });
    // Subject in the middle: stays at 0.5.
    expect(shareFor(0.5, { w: 600, h: 400 }, { w: 200, h: 400 })).toEqual({ x: 0.5, y: 0.5 });
    // Subject off-center: shifts further than x itself so the subject lands in the middle of the frame.
    expect(shareFor(0.7, { w: 600, h: 400 }, { w: 200, h: 400 })).toEqual({ x: 0.8, y: 0.5 });
    // Subject near either edge: clamped to [0, 1], vertical always stays 0.5.
    expect(shareFor(0.05, { w: 600, h: 400 }, { w: 200, h: 400 })).toEqual({ x: 0, y: 0.5 });
    expect(shareFor(0.95, { w: 600, h: 400 }, { w: 200, h: 400 })).toEqual({ x: 1, y: 0.5 });
  });

  it('deduplicates queued subject detections and lets submit resolve them immediately', async () => {
    let finishFirst!: (x: number | null) => void;
    const detect = vi.fn((url: string) => (url === 'u1' ? new Promise<number | null>((resolve) => { finishFirst = resolve; }) : Promise.resolve(0.72)));
    const queue = createSubjectQueue(detect);
    const seen: Array<[string, number]> = [];
    queue.enqueue('k1', 'u1', (x) => seen.push(['k1', x]));
    queue.enqueue('k2', 'u2', (x) => seen.push(['k2', x]));

    // Resolving a queued item runs it right away without waiting for k1; resolving k1 shares the in-flight call.
    const r2 = queue.resolve('k2', 'u2');
    const r1 = queue.resolve('k1', 'u1');
    expect(await r2).toBe(0.72);
    finishFirst(0.31);
    expect(await r1).toBe(0.31);
    expect(detect).toHaveBeenCalledTimes(2);
    expect(seen).toEqual([['k2', 0.72], ['k1', 0.31]]);
    expect(queue.peek('k1')).toBe(0.31);
    queue.dispose();
  });

  it('computes print DPI only for paper collage shapes', () => {
    const eightByTen = COLLAGE_SHAPES.find((shape) => shape.key === 'photo-8-10')!;
    const square = COLLAGE_SHAPES.find((shape) => shape.key === 'square')!;
    const tall = COLLAGE_SHAPES.find((shape) => shape.key === '9:16')!;
    expect(collagePaperDpi(eightByTen, { w: 3576, h: 4472 })).toBe(447);
    expect(collagePaperDpi(square, { w: 4000, h: 4000 })).toBeUndefined();
    expect(collagePaperDpi(tall, { w: 3000, h: 5332 })).toBeUndefined();
  });

  it('decides when swapping, enlarging a frame, or scaling the collage needs a larger decode from the original file', () => {
    const record = { natural: { w: 6000, h: 4000 }, decoded: { w: 1500, h: 1000 }, sourceRevision: 3 };
    const small = createRasterLayer({ name: 'p1', width: 1200, height: 800, sourceSize: { w: 1500, h: 1000 } });
    expect(collageUpgradeNeed(record, small, 3, 8192, 'Swap photos')).toEqual({ kind: 'none' });

    const swappedBigger = { ...small, size: { w: 2600, h: 1734 } };
    expect(collageUpgradeNeed(record, swappedBigger, 3, 8192, 'Swap photos')).toEqual({
      kind: 'enlarged',
      frame: { w: 2600, h: 1734 },
      target: collagePhotoSize({ w: 6000, h: 4000 }, { w: 2600, h: 1734 }, 8192),
    });

    // Destructively painted or masked layers are never overwritten by a re-decode.
    expect(collageUpgradeNeed(record, swappedBigger, 4, 8192, 'Swap photos')).toEqual({ kind: 'none' });
    expect(collageUpgradeNeed(record, { ...swappedBigger, hasMask: true }, 3, 8192, 'Swap photos')).toEqual({ kind: 'none' });

    // Scaling the whole collage up via Image Size re-reads at the new layer sourceSize, unless masked.
    const scaled = { ...small, sourceSize: { w: 3000, h: 2000 }, size: { w: 2400, h: 1600 } };
    expect(collageUpgradeNeed(record, scaled, 4, 8192, 'Image size')).toEqual({
      kind: 'image-size',
      exactSize: { w: 3000, h: 2000 },
    });
    expect(collageUpgradeNeed(record, { ...scaled, hasMask: true }, 4, 8192, 'Image size')).toEqual({ kind: 'none' });

    // A photo already at its natural resolution never re-reads.
    expect(collageUpgradeNeed({ natural: { w: 1500, h: 1000 }, decoded: { w: 1500, h: 1000 }, sourceRevision: 3 }, swappedBigger, 3, 8192, 'Swap photos')).toEqual({ kind: 'none' });
  });

  it('never overwrites a destructively edited collage photo on a later Image size', async () => {
    const decodeSpy = vi.fn(async (req: CollageDecodeRequest) => {
      const size = req.exactSize ?? { w: 3000, h: 2000 };
      return {
        width: size.w, height: size.h, originalWidth: 6000, originalHeight: 4000,
        surface: { bitmap: {} as TexImageSource, pixels: { width: size.w, height: size.h, data: new Uint8Array(size.w * size.h * 4) } },
      };
    });
    vi.spyOn(collageDecodeSession, 'createCollageDecodeSession').mockReturnValue({
      decode: decodeSpy,
      thumb: vi.fn(async () => null),
      dispose: vi.fn(),
    });

    const layer = createRasterLayer({ name: 'p1', width: 1200, height: 800, sourceSize: { w: 1500, h: 1000 } });
    const doc = { ...createDocument({ name: 'Collage', width: 2000, height: 2000 }), layers: [layer], activeLayerId: layer.id };
    const fake = makeFakeCompositor(1, { w: 1500, h: 1000 });
    useEditorStore.setState({ document: doc, history: makeHistory(['Create collage']) });

    registerCollagePhotoSource({
      documentId: doc.id, layerId: layer.id, file: new File(['x'], 'p1.jpg', { type: 'image/jpeg' }),
      name: 'p1.jpg', natural: { w: 6000, h: 4000 }, decoded: { w: 1500, h: 1000 }, sourceRevision: 1,
    }, { compositorRef: { current: fake.compositor } });

    // Destructive paint bumps sourceRevision under a non-Image-size command.
    fake.setLiveTexture(1500, 1000, true);
    useEditorStore.setState({
      document: { ...doc, revision: doc.revision + 1 },
      history: makeHistory(['Create collage', 'Brush stroke']),
    });

    // Later Image size scales the canvas up; the painted layer must NOT be overwritten from disk.
    const scaledLayer: Layer = { ...layer, sourceSize: { w: 3000, h: 2000 }, size: { w: 2400, h: 1600 } };
    fake.setLiveTexture(3000, 2000, true);
    useEditorStore.setState({
      document: { ...doc, revision: doc.revision + 2, layers: [scaledLayer] },
      history: makeHistory(['Brush stroke', 'Image size']),
    });
    await flush();

    expect(decodeSpy).not.toHaveBeenCalled();
    expect(fake.uploads).toHaveLength(0);
  });

  it('re-enables upgrades after undoing Image size restores the smaller texture', async () => {
    const decodeSpy = vi.fn(async (req: CollageDecodeRequest) => {
      const size = req.exactSize ?? collagePhotoSize({ w: 6000, h: 4000 }, req.frame!, 8192);
      return {
        width: size.w, height: size.h, originalWidth: 6000, originalHeight: 4000,
        surface: { bitmap: {} as TexImageSource, pixels: { width: size.w, height: size.h, data: new Uint8Array(4) } },
      };
    });
    vi.spyOn(collageDecodeSession, 'createCollageDecodeSession').mockReturnValue({
      decode: decodeSpy,
      thumb: vi.fn(async () => null),
      dispose: vi.fn(),
    });

    const layer = createRasterLayer({ name: 'p1', width: 1200, height: 800, sourceSize: { w: 1500, h: 1000 } });
    const doc = { ...createDocument({ name: 'Collage', width: 2000, height: 2000 }), layers: [layer], activeLayerId: layer.id };
    const fake = makeFakeCompositor(1, { w: 1500, h: 1000 });
    useEditorStore.setState({ document: doc, history: makeHistory(['Create collage']) });

    registerCollagePhotoSource({
      documentId: doc.id, layerId: layer.id, file: new File(['x'], 'p1.jpg', { type: 'image/jpeg' }),
      name: 'p1.jpg', natural: { w: 6000, h: 4000 }, decoded: { w: 1500, h: 1000 }, sourceRevision: 1,
    }, { compositorRef: { current: fake.compositor } });

    // Step 1: Image size enlarges to 3000x2000 and triggers upgrade.
    const scaledLayer: Layer = { ...layer, sourceSize: { w: 3000, h: 2000 }, size: { w: 2400, h: 1600 } };
    fake.setLiveTexture(3000, 2000, true);
    useEditorStore.setState({
      document: { ...doc, revision: doc.revision + 1, layers: [scaledLayer] },
      history: makeHistory(['Image size']),
    });
    // Image Size touches the pixels once more before it lets go of the document; that is no edit of a person's.
    useEditorStore.setState({ automationDocumentIsolationActive: true });
    fake.setLiveTexture(3000, 2000, true);
    useEditorStore.setState({ automationDocumentIsolationActive: false });
    await flush();
    expect(fake.uploads).toHaveLength(1);
    expect(fake.uploads[0]).toMatchObject({ w: 3000, h: 2000 });

    // While Undo of Image size needs the pixels in this size, a bigger place does not change it.
    useEditorStore.setState({
      document: { ...doc, revision: doc.revision + 1, layers: [{ ...scaledLayer, size: { w: 4200, h: 2800 } }] },
      history: makeHistory(['Image size', 'Swap photos']),
    });
    await flush();
    expect(fake.uploads).toHaveLength(1);

    // Step 2: Undo of Image size restores 1500x1000 texture.
    fake.setLiveTexture(1500, 1000, true);
    useEditorStore.setState({
      document: { ...doc, revision: doc.revision + 2, layers: [layer] },
      history: makeHistory(['Create collage'], ['Image size']),
    });
    await flush();

    // Step 3: Swapping into a bigger frame after Undo must still re-read at the larger size.
    const swappedBigger: Layer = { ...layer, size: { w: 2600, h: 1734 } };
    useEditorStore.setState({
      document: { ...doc, revision: doc.revision + 3, layers: [swappedBigger] },
      history: makeHistory(['Swap photos']),
    });
    await flush();

    expect(fake.uploads).toHaveLength(2);
    expect(fake.uploads[1]!.w).toBeGreaterThan(2600);
  });

  it('stores empty picture fingerprints for vector layers and respects abort in readSourcePixelCache', async () => {
    const vectorLayer: Layer = {
      ...createRasterLayer({ name: 'Shape', width: 10, height: 10 }),
      vector: { shapes: [] },
    };
    const photoLayer = createRasterLayer({ name: 'Photo', width: 10, height: 10 });
    const doc = { ...createDocument({ name: 'Doc', width: 10, height: 10 }), layers: [vectorLayer, photoLayer], activeLayerId: photoLayer.id };
    const token = {};
    const readLayer = vi.fn(async () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(200) }));
    const compositor = {
      maskIsGone: () => false,
      reinstallMask: vi.fn(),
      maskGeometryToken: () => '0',
      getSourceRevision: () => 1,
      resources: {
        captureHistoryResourceIdentity: () => token,
        historyResourceIdentityMatches: (_id: string, candidate: object) => candidate === token,
      },
      readLayerPixelsSrgbAsync: readLayer,
      readMaskPixelsSrgbAsync: vi.fn(async () => null),
    } as unknown as Compositor;

    await readSourcePixelCache(compositor, doc, 'tab-1');
    expect(printsOf(compositor, vectorLayer)).toEqual({ picture: '', mask: '' });
    expect(printsOf(compositor, photoLayer)?.picture).not.toBe('');

    const aborted = new AbortController();
    aborted.abort();
    readLayer.mockClear();
    const cache = await readSourcePixelCache(compositor, doc, 'tab-1', aborted.signal);
    expect(readLayer).not.toHaveBeenCalled();
    expect(cache.layers.size).toBe(0);
  });
});
