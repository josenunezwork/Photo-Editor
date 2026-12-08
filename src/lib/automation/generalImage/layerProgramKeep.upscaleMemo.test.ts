import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas } from './layerProgramTypes';
import type { GeneralImageRetainedLayerStep } from './operationPlanRunner';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import type { GeneralImageUpscaler } from './upscaleRaster';

const size = { width: 16, height: 12 };

function gradient(): Uint8Array {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < size.width * size.height; i += 1) {
    data.set([40 + (i % 97), 60 + ((i * 7) % 131), 90 + ((i * 3) % 101), 255], i * 4);
  }
  return data;
}

/** Real retained upscale frame from the runner; its retained source is the flat white working photo. */
async function upscaleFrameStep(upscaler: GeneralImageUpscaler) {
  const workingSource = { ...size, data: new Uint8Array(size.width * size.height * 4).fill(255) };
  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size, getMask: () => null, isReliable: () => true,
    listPicks: () => [], listParts: () => [],
  };
  const program: LayerProgram = {
    programId: 'upscale-memo', sourceSha256: 'b'.repeat(64), steerEpoch: 0, pre: [], post: [],
    reframe: { kind: 'upscale', width: 0, height: 0, scale: 2 }, intent: [], queries: [], attempts: [],
  };
  const execution = await executeLayerProgram({
    workingSource, resolveMatte: vi.fn(), runSource: vi.fn(), upscaleReframe: upscaler,
    program, atlas, cache: createLayerRenderCache(), target: 'preview',
  });
  const steps = buildLayerProgramOperationRaster(execution).programSteps!;
  expect(steps.map(step => step.kind)).toEqual(['frame']);
  return steps[0]!;
}

const adjust: GeneralImageRetainedLayerStep = {
  kind: 'adjust',
  adjustment: { id: 'warm', name: 'Warm', node: { type: 'exposure', params: { exposure: 0.4 } }, mask: null, maskSize: size },
};

function patch(): GeneralImageRetainedLayerStep {
  const roi = { x: 3, y: 2, width: 5, height: 4 };
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let i = 0; i < roi.width * roi.height; i += 1) data.set([200, 30 + i * 5, 10, 255], i * 4);
  return {
    kind: 'masked-patch',
    patch: {
      sourceSize: size, roi, patch: { width: roi.width, height: roi.height, data },
      mask: new Uint8Array(roi.width * roi.height).fill(255), featherPx: 0, detail: 'none',
    },
  };
}

/** Deterministic 2x nearest upscaler that counts calls and records every input it saw. */
function countingUpscaler() {
  const seen: Array<{ data: Uint8Array; copy: Uint8Array }> = [];
  const upscale = vi.fn<GeneralImageUpscaler>(async (input, target) => {
    const source = decodeGeneralImagePixels(input)!;
    seen.push({ data: source, copy: source.slice() });
    const out = new Uint8Array(target.width * target.height * 4);
    for (let y = 0; y < target.height; y += 1) {
      for (let x = 0; x < target.width; x += 1) {
        const from = (Math.floor(y * input.height / target.height) * input.width + Math.floor(x * input.width / target.width)) * 4;
        out.set(source.subarray(from, from + 4), (y * target.width + x) * 4);
        out[(y * target.width + x) * 4] = (out[(y * target.width + x) * 4]! + x + y) & 255;
      }
    }
    return encodeGeneralImagePixels(target.width, target.height, out)!;
  });
  return { upscale, seen };
}

function digest(published: Awaited<ReturnType<typeof renderNativeLayerProgramPublication>>): string {
  const hash = createHash('sha256');
  const raster = (label: string, image: { width: number; height: number; data: Uint8Array } | null) => {
    hash.update(`${label}:${image ? `${image.width}x${image.height}` : 'null'}:`);
    if (image) hash.update(image.data);
  };
  raster('base', published.base);
  raster('after', published.after);
  raster('sourceAfter', published.sourceAfter);
  raster('postReframe', published.postReframe);
  for (const layer of published.layers) {
    if (layer.kind === 'raster') raster(`raster ${layer.x},${layer.y},${layer.erase}`, layer.raster);
    else {
      hash.update(`adjust ${layer.adjustment.id} ${layer.adjustment.maskSize.width}x${layer.adjustment.maskSize.height}:`);
      hash.update(layer.adjustment.mask ?? new Uint8Array());
    }
  }
  return hash.digest('hex');
}

async function run(edits: readonly GeneralImageRetainedLayerStep[]) {
  const preview = countingUpscaler();
  const frame = await upscaleFrameStep(preview.upscale);
  expect(preview.upscale).toHaveBeenCalledTimes(1);
  const native = countingUpscaler();
  // Keep re-runs the model through the retained callable; swap in a fresh counter for the native pass.
  preview.upscale.mockImplementation(native.upscale);
  preview.upscale.mockClear();
  const published = await renderNativeLayerProgramPublication(
    { ...size, data: gradient() }, [...edits, frame], new AbortController().signal);
  return { calls: preview.upscale.mock.calls.length, seen: native.seen, digest: digest(published) };
}

// Digests recorded on main (4d6c314dd) with the same stub, before the memo existed. Main's upscale counts: 4, 1, 2.
const MAIN_DIGESTS = {
  adjustPatch: '45d8ad23180f73cd00fd08b30b9fa337b6189a5b76d91acc3b5f09e908644e70',
  patch: '97a6fee1c8098cd19a2792607ce1e56fc6ffb8e892ef12cca5228f3b421e5850',
  adjust: '99f55638e9d48013220dc66b39ebe540ae2bb1f63d69fb0449f3f6e30802e52c',
};

describe('renderNativeLayerProgramPublication upscales each distinct raster once per Keep', () => {
  it.each([
    ['adjustPatch', () => [adjust, patch()], 3],
    ['patch', () => [patch()], 1],
    ['adjust', () => [adjust], 2],
  ] as const)('%s + upscale', async (name, edits, expected) => {
    const result = await run(edits());
    // Every raster the model saw is still the bytes it saw: nothing mutates a raster after it is yielded.
    for (const { data, copy } of result.seen) expect(data).toEqual(copy);
    expect({ calls: result.calls, digest: result.digest }).toEqual({ calls: expected, digest: MAIN_DIGESTS[name] });
  });

  it('an aborted signal still stops between renders', async () => {
    const preview = countingUpscaler();
    const frame = await upscaleFrameStep(preview.upscale);
    const controller = new AbortController();
    const native = countingUpscaler();
    preview.upscale.mockImplementation(async (...args) => {
      const result = await native.upscale(...args);
      controller.abort();
      return result;
    });
    preview.upscale.mockClear();
    await expect(renderNativeLayerProgramPublication(
      { ...size, data: gradient() }, [adjust, patch(), frame], controller.signal)).rejects.toThrow();
    expect(preview.upscale).toHaveBeenCalledTimes(1);
  });
});
