import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { SourceUnavailableError } from './sources/types';
import { GENERAL_IMAGE_UPSCALE_COPY } from './upscale';
import { createLiteRtGeneralImageUpscaler } from './upscaleLiteRt';
import { UPSCALE_TILE_SIZE, renderGeneralImageUpscale, renderLayerUpscaleRaster } from './upscaleRaster';
import { UPSCALE_MODEL_SCALE } from '@/lib/automation/core/upscaleLimits';

const MODEL_BYTES = new Uint8Array(readFileSync(new URL('../../../assets/models/fsrcnn-x4-160.tflite', import.meta.url)));
const OUTPUT_LENGTH = (UPSCALE_TILE_SIZE * UPSCALE_MODEL_SCALE) ** 2;

/** Nearest-neighbour x4 of the input tile, so a normal stub output is non-zero exactly where the input is. */
const nearest = (input: Float32Array) => {
  const side = UPSCALE_TILE_SIZE * UPSCALE_MODEL_SCALE;
  const out = new Float32Array(OUTPUT_LENGTH);
  for (let i = 0; i < out.length; i += 1) {
    const y = Math.floor(Math.floor(i / side) / UPSCALE_MODEL_SCALE);
    const x = Math.floor((i % side) / UPSCALE_MODEL_SCALE);
    out[i] = input[y * UPSCALE_TILE_SIZE + x]!;
  }
  return out;
};

function stubRuntime(output: (input: Float32Array) => Float32Array) {
  const counts = { runs: 0, tensorsCreated: 0, tensorsDeleted: 0, outputsDeleted: 0, modelsDeleted: 0 };
  class Tensor {
    constructor(readonly input: Float32Array) { counts.tensorsCreated += 1; }
    delete() { counts.tensorsDeleted += 1; }
  }
  const module = {
    Tensor,
    loadAndCompile: async () => ({
      run: async (tensor: Tensor) => {
        counts.runs += 1;
        const values = output(tensor.input);
        return [{ data: async () => values, delete: () => { counts.outputsDeleted += 1; } }];
      },
      delete: () => { counts.modelsDeleted += 1; },
    }),
  };
  const upscale = createLiteRtGeneralImageUpscaler(async () => ({ module, bytes: MODEL_BYTES }));
  return { upscale, counts };
}

const rgba = (width: number, height: number, pixel: (i: number) => [number, number, number, number]) => {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set(pixel(i), i * 4);
  return { width, height, data };
};

const textured = rgba(48, 40, i => [(i * 37) % 256, (i * 11) % 256, (i * 5) % 256, 255]);
const target = { width: 96, height: 80 };

describe('createLiteRtGeneralImageUpscaler', () => {
  it('treats an all-zero model output for a non-zero tile as a runtime failure, so the unavailable fallback is used', async () => {
    const { upscale, counts } = stubRuntime(() => new Float32Array(OUTPUT_LENGTH));
    const source = encodeGeneralImagePixels(textured.width, textured.height, textured.data)!;
    await expect(upscale(source, target, new AbortController().signal)).rejects.toThrow('The upscale model returned an empty tile.');
    expect(counts.runs).toBe(1);
    // Every native handle is released on the failure path.
    expect(counts).toMatchObject({ tensorsCreated: 1, tensorsDeleted: 1, outputsDeleted: 1, modelsDeleted: 1 });

    const fallback = renderLayerUpscaleRaster(textured, target, upscale, new AbortController().signal);
    await expect(fallback).rejects.toBeInstanceOf(SourceUnavailableError);
    await expect(fallback).rejects.toThrow(GENERAL_IMAGE_UPSCALE_COPY.unavailable);
  });

  it('treats a non-finite model output as a runtime failure', async () => {
    const { upscale } = stubRuntime(input => nearest(input).fill(Number.NaN, 0, 1));
    const source = encodeGeneralImagePixels(textured.width, textured.height, textured.data)!;
    await expect(upscale(source, target, new AbortController().signal)).rejects.toThrow();
  });

  it('still upscales an all-black source whose model output is legitimately zero', async () => {
    const black = rgba(48, 40, () => [0, 0, 0, 255]);
    const { upscale, counts } = stubRuntime(() => new Float32Array(OUTPUT_LENGTH));
    const result = await renderLayerUpscaleRaster(black, target, upscale, new AbortController().signal);
    expect(counts.runs).toBeGreaterThan(0);
    expect(result).toMatchObject(target);
  });

  it('keeps a normal output byte-identical to the raster pipeline with the same inference', async () => {
    const { upscale, counts } = stubRuntime(nearest);
    const source = encodeGeneralImagePixels(textured.width, textured.height, textured.data)!;
    const viaLiteRt = await upscale(source, target, new AbortController().signal);
    const direct = await renderGeneralImageUpscale(source, target, async tile => nearest(tile), new AbortController().signal);
    expect(viaLiteRt).toEqual(direct);
    expect(counts.runs).toBeGreaterThan(0);
    expect(counts.tensorsDeleted).toBe(counts.tensorsCreated);
  });
});
