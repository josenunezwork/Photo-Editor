import { describe, expect, it, vi } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import type { Raster, ResolvedMatte, RgbCrop, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { renderLayerSource } from './layerSourceComposite';
import { SourceUnavailableError } from './types';

const sources: readonly Source[] = [{ op: 'remove-mark', params: {} }, { inpaint: 'donor' }, { inpaint: 'lama' }];
const neighbourColumn = 19;
const neighbourTop = 6;
const neighbourBottom = 10;

function markedStripe(scale = 1) {
  const width = 40 * scale;
  const height = 16 * scale;
  const roi = { x: 0, y: 0, width, height };
  const alpha = new Uint8Array(width * height);
  const data = new Uint8Array(alpha.length * 4);
  const paper = [238, 242, 246];
  const ink = [215, 30, 45];
  const mixed = paper.map((value, i) => encodeLinear((SRGB8_TO_LINEAR[value]! + SRGB8_TO_LINEAR[ink[i]!]!) / 2));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const column = Math.floor(x / scale);
      const mark = column >= 10 && column < 18;
      const neighbour = column === neighbourColumn && y >= neighbourTop * scale && y < neighbourBottom * scale;
      alpha[index] = mark ? 255 : 0;
      const rgb = mark || neighbour ? ink : column === 18 ? mixed : paper;
      data.set([...rgb, 255], index * 4);
    }
  }
  const crop: RgbCrop = { ...roi, roi, data };
  const matte: ResolvedMatte = { roi, alpha, band: computeRing(alpha, width, height, DEFAULT_MATTE_BAND_PX),
    reliable: true, edge: 'open' };
  return { crop, matte };
}

function pixel(raster: Raster, x: number, y: number): number[] {
  const i = (y * raster.width + x) * 4;
  return [...raster.data.subarray(i, i + 4)];
}

const solveFromSurround: RunSourceFn = (_source, crop, mask) => {
  const data = crop.data.slice();
  // With the mixed rim masked, the solver samples a different part of the surface.
  const tone = mask[18] ? 90 : 180;
  mask.forEach((value, i) => {
    if (value) data.set([tone, tone, tone, 255], i * 4);
  });
  return { ...crop, data };
};

describe('open-edge removal source compositing', () => {
  it.each(sources)('solves %j once on the grown mask and keeps its interior at both sizes', async source => {
    const { crop, matte } = markedStripe();
    const { crop: native } = markedStripe(2);
    // The grown mask (mixed rim included) is the clean solve; leaving the rim unmasked would leak it.
    const solver = vi.fn<RunSourceFn>((_source, c, mask) => {
      const data = c.data.slice();
      const tone = mask[18] ? 180 : 90;
      mask.forEach((value, i) => {
        if (value) data.set([tone, tone, tone, 255], i * 4);
      });
      return { ...c, data };
    });
    const result = await renderLayerSource(source, crop, matte, undefined, solver, crop, 'none');
    expect(solver).toHaveBeenCalledTimes(1);
    expect(solver.mock.calls[0]?.[2][18]).toBe(255);
    expect(pixel(result.raster, 14, 7)).toEqual([180, 180, 180, 255]);
    expect(pixel(result.raster, 18, 2)).not.toEqual(pixel(crop, 18, 2));
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: crop, roi: matte.roi, patch: result.patch, mask: result.alpha, band: matte.band,
      workingSource: crop, detail: 'none', nativeReplay: result.nativeReplay, featherPx: 0,
    });
    expect(pixel(kept, 28, 14)).toEqual([180, 180, 180, 255]);
    for (const [before, after, scale] of [[crop, result.raster, 1], [native, kept, 2]] as const) {
      for (let y = neighbourTop * scale; y < neighbourBottom * scale; y++) {
        for (let x = neighbourColumn * scale; x < (neighbourColumn + 1) * scale; x++) {
          expect(pixel(after, x, y)).toEqual(pixel(before, x, y));
        }
      }
    }
    // Outside the mark and its fitted rim nothing changes.
    for (const x of [0, 5, 25, 39]) expect(pixel(result.raster, x, 7)).toEqual(pixel(crop, x, 7));
  });

  it.each(sources)('runs %j once for a bounded edge', async source => {
    const { crop, matte } = markedStripe();
    const solver = vi.fn(solveFromSurround);
    await renderLayerSource(source, crop, { ...matte, edge: 'bounded' }, undefined, solver, crop, 'none');
    expect(solver).toHaveBeenCalledExactlyOnceWith(source, crop, matte.alpha, matte.band, undefined);
  });

  it('dispatches an open-edge removal twice only when the first call fails', async () => {
    const { crop, matte } = markedStripe();
    const source = { op: 'remove-mark', params: {} } as const;
    const ok = vi.fn(solveFromSurround);
    await renderLayerSource(source, crop, matte, undefined, ok, crop, 'none');
    expect(ok).toHaveBeenCalledTimes(1);
    const failing = vi.fn(solveFromSurround).mockImplementationOnce(() => {
      throw new SourceUnavailableError('remove-mark', 'refused');
    });
    await renderLayerSource(source, crop, matte, undefined, failing, crop, 'none');
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('retries the original mask if the expanded removal is refused', async () => {
    const { crop, matte } = markedStripe();
    const source = { inpaint: 'lama' } as const;
    const solver = vi.fn(solveFromSurround).mockImplementationOnce(() => {
      throw new SourceUnavailableError('inpaint:lama', 'Insufficient context around the expanded mask.');
    });
    const result = await renderLayerSource(source, crop, matte, undefined, solver, crop, 'none');
    expect(solver).toHaveBeenCalledTimes(2);
    expect(solver).toHaveBeenLastCalledWith(source, crop, matte.alpha, matte.band, undefined);
    expect(result.nativeReplay).toBeUndefined();
    expect(pixel(result.raster, 14, 7)).toEqual([180, 180, 180, 255]);
  });
});
