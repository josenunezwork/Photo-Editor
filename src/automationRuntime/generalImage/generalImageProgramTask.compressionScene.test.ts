import jpeg from 'jpeg-js';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { parseGeneralImageLayerProgramContext } from '@/lib/automation/generalImage/layerProgramContract';
import type { PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImageModelRequest, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';

// `scene`, `jpegRoundTrip` and `shrink` restate compressionRepair.native.test.ts:16-48; the task harness follows
// generalImageProgramTask.steerAbort.test.ts (a faked `readOperationCrop`), but without `buildSceneAndAtlas`, so the
// task's own scene builder runs.
const NW = 2600, NH = 1950;

function scene(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = (x % 400) / 2, v = (y % 320) / 2;
    let r = 60 + u * 0.7 + v * 0.25, g = 70 + u * 0.6 + v * 0.3, b = 90 + u * 0.5 + v * 0.2;
    if (u >= 37 && u < 61) { r = 25; g = 25; b = 30; }
    if (u >= 117 && u < 171 && v >= 43 && v < 115) { r = 205; g = 32; b = 38; }
    if (u >= 80 && v >= 124 && v < 152) { r += 30; g += 30; b += 30; }
    const o = (y * width + x) * 4;
    data[o] = Math.round(r); data[o + 1] = Math.round(g); data[o + 2] = Math.round(b); data[o + 3] = 255;
  }
  return { width, height, data };
}

function jpegRoundTrip(image: Raster, quality: number): Raster {
  const encoded = jpeg.encode({ width: image.width, height: image.height, data: Buffer.from(image.data) }, quality);
  const decoded = jpeg.decode(encoded.data, { useTArray: true, formatAsRGBA: true });
  return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
}

function shrink(image: Raster, width = 1024, height = 768): Raster {
  const sums = new Float64Array(width * height * 4), counts = new Uint32Array(width * height);
  for (let sy = 0; sy < image.height; sy++) {
    const y = Math.floor((sy + 0.5) * height / image.height);
    for (let sx = 0; sx < image.width; sx++) {
      const cell = y * width + Math.floor((sx + 0.5) * width / image.width);
      counts[cell]!++;
      for (let c = 0; c < 4; c++) sums[cell * 4 + c]! += image.data[(sy * image.width + sx) * 4 + c]!;
    }
  }
  return { width, height, data: Uint8Array.from(sums, (v, i) => Math.round(v / counts[i >> 2]!)) };
}

const clean = scene(NW, NH);
const q30 = jpegRoundTrip(clean, 30);

interface Options { readonly native: Raster; readonly reader?: boolean; readonly userMask?: boolean; readonly hold?: Promise<void> }

/** One Ask task on `native`; returns the planner requests and the native reads made before the first of them. */
function compressionTask(options: Options) {
  const { native } = options;
  const working = shrink(native);
  const source: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', ...encodeGeneralImagePixels(working.width, working.height, working.data)! };
  const reads: PixelRect[] = [];
  const readsAtFirstPlan = { value: null as number | null, at: null as number | null };
  const requests: GeneralImageModelRequest[] = [];
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.role === 'planner' && request.layerProgram) {
      requests.push(request);
      if (readsAtFirstPlan.value === null) { readsAtFirstPlan.value = reads.length; readsAtFirstPlan.at = performance.now(); }
    }
    return generalImageTestTurn(request, { kind: 'question', question: 'Which part should change?', options: [] });
  });
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const canvas = {
    publish: vi.fn(),
    capture: async () => ({ binding, asset: source, sourceKey: 'source' }),
    ...(options.reader === false ? {} : {
      readOperationCrop: async (_binding: unknown, roi: PixelRect) => {
        reads.push(roi);
        if (options.hold) await options.hold;
        const out = new Uint8Array(roi.width * roi.height * 4);
        for (let y = 0; y < roi.height; y++) out.set(native.data.subarray(((roi.y + y) * NW + roi.x) * 4, ((roi.y + y) * NW + roi.x + roi.width) * 4), y * roi.width * 4);
        return out;
      },
    }),
  } as unknown as GeneralImageCanvasPort;
  const worker: GeneralImageWorkerPort = {
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  };
  const controller = createGeneralImageTaskController(worker, canvas, {});
  onTestFinished(() => controller.dispose());
  const mask: GeneralImageAsset | null = options.userMask ? (() => {
    const data = new Uint8Array(working.width * working.height * 4);
    for (let y = 200; y < 560; y++) for (let x = 300; x < 720; x++) data[(y * working.width + x) * 4 + 3] = 255;
    return { id: 'area', name: 'Area', role: 'mask', ...encodeGeneralImagePixels(working.width, working.height, data)! };
  })() : null;
  const started = performance.now();
  const start = controller.start({
    goal: 'Make the photo look clean.', assets: mask ? [source, mask] : [source], binding, sharePreviews: false, requireInitialPlan: true,
    sourceKey: 'source', maxImageCostMicros: 0, maxModelCostMicros: 1_200_000, nativeSourceSize: { width: NW, height: NH },
  });
  return { controller, start, reads, requests, readsAtFirstPlan, started };
}

describe('the plan scene carries a measured compressionArtefacts flag', () => {
  it('sets it for a quality-30 photo, with one native read, and the request parses', async () => {
    const task = compressionTask({ native: q30 });
    await task.start;
    const first = task.requests[0];
    console.log(`[compression-scene] q30 flag=${String(first?.layerProgram?.scene.compressionArtefacts)} reads=${task.readsAtFirstPlan.value} window=${JSON.stringify(task.reads[0])}`);
    expect(first?.layerProgram?.scene.compressionArtefacts).toBe(true);
    expect(task.readsAtFirstPlan.value).toBe(1);
    expect(parseGeneralImageLayerProgramContext(JSON.parse(JSON.stringify(first!.layerProgram)))?.scene.compressionArtefacts).toBe(true);
  });

  it('leaves it out for a clean photo', async () => {
    const task = compressionTask({ native: clean });
    await task.start;
    const first = task.requests[0];
    expect(first?.layerProgram?.scene).toBeDefined();
    expect(first!.layerProgram!.scene).not.toHaveProperty('compressionArtefacts');
    expect(task.readsAtFirstPlan.value).toBe(1);
  });

  it('makes no extra read and sets no key for a user-mask capture', async () => {
    const task = compressionTask({ native: q30, userMask: true });
    await task.start;
    const first = task.requests[0];
    expect(first?.layerProgram?.scene.hasUserMask).toBe(true);
    expect(first!.layerProgram!.scene).not.toHaveProperty('compressionArtefacts');
    expect(task.readsAtFirstPlan.value).toBe(0);
  });

  it('builds no scene for the old run when it is stopped during the read', async () => {
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const task = compressionTask({ native: q30, hold });
    await vi.waitFor(() => expect(task.reads.length).toBe(1));
    task.controller.stop();
    release();
    await task.start;
    expect(task.requests).toHaveLength(0);
  });

  it('builds no scene for the old run when a direction is sent during the read', async () => {
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const task = compressionTask({ native: q30, hold });
    await vi.waitFor(() => expect(task.reads.length).toBe(1));
    expect(task.controller.steer('Keep the red panel as it is.')).toMatch(/queued|replaced/);
    release();
    await task.start;
    const view = task.controller.getSnapshot();
    // The run returns early as the scene build's other awaits do (current() is false while a direction is pending).
    console.log(`[compression-scene] steer during read: reads=${task.reads.length} plans=${task.requests.length} phase=${view.phase} pending=${JSON.stringify(view.pendingDirection)}`);
    expect(task.requests).toHaveLength(0);
  });

  it('records the scene-build time with and without the reader (alternating arms, fastest of each)', async () => {
    const best = { reader: Infinity, none: Infinity };
    for (let round = 0; round < 4; round++) {
      for (const arm of round % 2 === 0 ? (['reader', 'none'] as const) : (['none', 'reader'] as const)) {
        const task = compressionTask({ native: q30, reader: arm === 'reader' });
        await task.start;
        expect(task.readsAtFirstPlan.at).not.toBeNull();
        best[arm] = Math.min(best[arm], task.readsAtFirstPlan.at! - task.started);
        if (arm === 'none') expect(task.requests[0]!.layerProgram!.scene).not.toHaveProperty('compressionArtefacts');
      }
    }
    console.log(`[compression-scene] start->first plan ms: reader=${best.reader.toFixed(1)} none=${best.none.toFixed(1)} added=${(best.reader - best.none).toFixed(1)}`);
    expect(Number.isFinite(best.reader) && Number.isFinite(best.none)).toBe(true);
  });
});
