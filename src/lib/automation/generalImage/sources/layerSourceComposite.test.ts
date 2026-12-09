import { describe, expect, it, vi } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import type { Raster, ResolvedMatte, RgbCrop, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { renderLayerSource } from './layerSourceComposite';
import { proposeLayerCandidates, runLayerCompetition } from './compete';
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

  it('dispatches an open-edge LaMa removal twice only when the first call fails', async () => {
    const { crop, matte } = markedStripe();
    const source = { inpaint: 'lama' } as const;
    const ok = vi.fn(solveFromSurround);
    await renderLayerSource(source, crop, matte, undefined, ok, crop, 'none');
    expect(ok).toHaveBeenCalledTimes(1);
    const failing = vi.fn(solveFromSurround).mockImplementationOnce(() => {
      throw new SourceUnavailableError('inpaint:lama', 'refused');
    });
    await renderLayerSource(source, crop, matte, undefined, failing, crop, 'none');
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it.each([
    [{ op: 'remove-mark', params: {} }, 'Patch synthesis is not offered when LaMa can inpaint the region.'],
    [{ inpaint: 'donor' }, 'No verified same-photo donor patch was available for the masked region.'],
  ] as const)('does not repeat a refused %j on the original mask', async (source, reason) => {
    const { crop, matte } = markedStripe();
    const solver = vi.fn<RunSourceFn>(() => { throw new SourceUnavailableError('worker', reason); });
    await expect(renderLayerSource(source, crop, matte, undefined, solver, crop, 'none')).rejects.toThrow(reason);
    expect(solver).toHaveBeenCalledTimes(1);
    // The one dispatch is the grown-mask solve (mixed rim column 18 included).
    expect(solver.mock.calls[0]?.[2][18]).toBe(255);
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

describe('worker-grown removal coverage', () => {
  const width = 48, height = 24;
  const paper = [200, 200, 200, 255];
  // A 3 px red cable on plain paper; the worker grew 2 px above it and 3 px below, plus one row past the edge band.
  const cableRow = (y: number) => y >= 10 && y < 13;
  const grownRow = (y: number) => y === 5 || (y >= 8 && y < 10) || (y >= 13 && y < 16);
  function cable(scale = 1) {
    const w = width * scale, h = height * scale;
    const roi = { x: 0, y: 0, width: w, height: h };
    const data = new Uint8Array(w * h * 4);
    const alpha = new Uint8Array(w * h);
    for (let i = 0; i < alpha.length; i++) {
      const x = Math.floor(i % w / scale), y = Math.floor(Math.floor(i / w) / scale);
      const mark = cableRow(y) && x >= 4 && x < 44;
      alpha[i] = mark ? 255 : 0;
      data.set(mark ? [215, 30, 45, 255] : paper, i * 4);
    }
    const crop: RgbCrop = { ...roi, roi, data };
    const matte: ResolvedMatte = { roi, alpha, band: computeRing(alpha, w, h, DEFAULT_MATTE_BAND_PX), reliable: true, edge: 'open' };
    return { crop, matte };
  }
  // The worker's reply after the Source boundary: bytes inside the matte only, grown solve carried beside them.
  const grownSolver = vi.fn<RunSourceFn>((_source, c, mask) => {
    const solved = c.data.slice();
    const grown = new Uint8Array(mask.length);
    for (let i = 0; i < mask.length; i++) {
      const x = i % c.width, y = Math.floor(i / c.width);
      if (!mask[i] && grownRow(y) && x >= 2 && x < 46) grown[i] = 255;
      if (mask[i] || grown[i]) solved.set([90, 90, 90, 255], i * 4);
    }
    const data = c.data.slice();
    mask.forEach((value, i) => { if (value) data.set(solved.subarray(i * 4, i * 4 + 4), i * 4); });
    return { ...c, data, grownCoverage: { alpha: grown, data: solved } };
  });
  const atlas = { nativeSize: { width, height }, workingSize: { width, height },
    getMask: () => null, listPicks: () => [], listParts: () => [], isReliable: () => true };

  it.each(sources)('publishes %j grown rim inside the edge band at preview and native Keep', async source => {
    const { crop, matte } = cable();
    const result = await renderLayerSource(source, crop, matte, undefined, grownSolver, crop, 'none');
    expect(pixel(result.raster, 20, 8)).toEqual([90, 90, 90, 255]);
    expect(pixel(result.raster, 20, 15)).toEqual([90, 90, 90, 255]);
    // Row 5 is grown but beyond the 4 px band: byte-identical.
    expect(pixel(result.raster, 20, 5)).toEqual(paper);
    for (let i = 0; i < width * height; i++) {
      const y = Math.floor(i / width);
      if (!matte.alpha[i] && !(grownRow(y) && y !== 5)) expect(pixel(result.raster, i % width, y)).toEqual(pixel(crop, i % width, y));
    }
    const { crop: native } = cable(2);
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: crop, roi: matte.roi, patch: result.patch, mask: result.alpha, band: matte.band,
      workingSource: crop, detail: 'none', nativeReplay: result.nativeReplay, featherPx: 0,
    });
    expect(pixel(kept, 40, 17)).toEqual([90, 90, 90, 255]);
    expect(pixel(kept, 40, 29)).toEqual([90, 90, 90, 255]);
    expect(pixel(kept, 40, 10)).toEqual(paper);
  });

  it('never publishes grown coverage outside the matte write scope', async () => {
    const { crop, matte } = cable();
    const scope = new Uint8Array(width * height);
    for (let i = 0; i < scope.length; i++) if (i % width < 24) scope[i] = 255;
    const scoped: ResolvedMatte = { ...matte, writeScope: () => scope };
    const stage = { raster: crop, atlas, grid: 'working' as const, frame: null };
    const result = await renderLayerSource({ op: 'remove-mark', params: {} }, crop, scoped, stage, grownSolver, crop, 'none');
    expect(pixel(result.raster, 20, 14)).toEqual([90, 90, 90, 255]);
    // The scope admits row 5, but the verifier's edge band does not.
    expect(pixel(result.raster, 20, 5)).toEqual(paper);
    for (let y = 0; y < height; y++) {
      for (let x = 24; x < width; x++) if (!matte.alpha[y * width + x]) expect(pixel(result.raster, x, y)).toEqual(pixel(crop, x, y));
    }
    // A scope with no stage grid cannot be evaluated, so the grown pixels stay out.
    const blind = await renderLayerSource({ op: 'remove-mark', params: {} }, crop, scoped, undefined, grownSolver, crop, 'none');
    expect(pixel(blind.raster, 20, 14)).toEqual(paper);
  });

  it('ignores grown coverage on a bounded edge', async () => {
    const { crop, matte } = cable();
    const result = await renderLayerSource({ inpaint: 'lama' }, crop, { ...matte, edge: 'bounded' }, undefined, grownSolver, crop, 'none');
    for (let i = 0; i < width * height; i++) {
      if (!matte.alpha[i]) expect(pixel(result.raster, i % width, Math.floor(i / width))).toEqual(paper);
    }
  });
});

describe('ground-composite native Keep', () => {
  const scale = 4;
  const working = { width: 40, height: 30 };
  const native = { width: working.width * scale, height: working.height * scale };
  const subject = (x: number, y: number) => x >= 14 && x < 26 && y >= 4 && y < 16;
  // Soft contact shadow below the subject, on the working grid.
  const shadowGain = (x: number, y: number) => {
    const d = Math.hypot((x - 20) / 10, (y - 18) / 4);
    return 1 - 0.35 * Math.max(0, Math.min(1, 1.6 - d));
  };
  const grain = (x: number, y: number) => {
    const h = Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 0;
    return ((h >>> 8) % 41) - 20;
  };
  // A dark stripe checks that the ratio stays finite and smooth near black.
  const floorBase = (y: number) => (y >= 24 && y < 26 ? 3 : 150);

  function nativeFloor(): Raster {
    const data = new Uint8Array(native.width * native.height * 4);
    for (let y = 0; y < native.height; y++) {
      for (let x = 0; x < native.width; x++) {
        const wx = Math.floor(x / scale), wy = Math.floor(y / scale);
        const v = subject(wx, wy) ? 40 + (x % 3) * 30 : Math.max(0, Math.min(255, floorBase(wy) + (floorBase(wy) > 10 ? grain(x, y) : 0)));
        data.set([v, subject(wx, wy) ? 200 : v, v, 255], (y * native.width + x) * 4);
      }
    }
    return { ...native, data };
  }

  function boxDown(src: Raster): RgbCrop {
    const data = new Uint8Array(working.width * working.height * 4);
    for (let y = 0; y < working.height; y++) {
      for (let x = 0; x < working.width; x++) {
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
            sum += SRGB8_TO_LINEAR[src.data[((y * scale + dy) * native.width + x * scale + dx) * 4 + c]!]!;
          }
          data[(y * working.width + x) * 4 + c] = encodeLinear(sum / (scale * scale));
        }
        data[(y * working.width + x) * 4 + 3] = 255;
      }
    }
    const roi = { x: 0, y: 0, ...working };
    return { ...roi, roi, data };
  }

  const groundMatte = (): ResolvedMatte => {
    const alpha = new Uint8Array(working.width * working.height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = subject(i % working.width, Math.floor(i / working.width)) ? 0 : 255;
    return { roi: { x: 0, y: 0, ...working }, alpha, band: computeRing(alpha, working.width, working.height, DEFAULT_MATTE_BAND_PX), reliable: true };
  };

  const shadowWorker: RunSourceFn = async (_source, crop, mask) => {
    const data = crop.data.slice();
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const g = shadowGain(i % crop.width, Math.floor(i / crop.width));
      for (let c = 0; c < 3; c++) data[i * 4 + c] = encodeLinear(SRGB8_TO_LINEAR[crop.data[i * 4 + c]!]! * g);
    }
    return { ...crop, data };
  };

  /** Native high-frequency energy: deviation from each 4x4 block's linear mean, inside the shadow core. */
  function hfEnergy(raster: Raster): number {
    let sum = 0, count = 0;
    for (let wy = 17; wy < 21; wy++) {
      for (let wx = 15; wx < 25; wx++) {
        let mean = 0;
        for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
          mean += SRGB8_TO_LINEAR[raster.data[((wy * scale + dy) * native.width + wx * scale + dx) * 4]!]!;
        }
        mean /= scale * scale;
        for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
          const v = SRGB8_TO_LINEAR[raster.data[((wy * scale + dy) * native.width + wx * scale + dx) * 4]!]! - mean;
          sum += v * v;
          count++;
        }
      }
    }
    return Math.sqrt(sum / count);
  }

  it('keeps native floor texture under the working shadow instead of upsampling the patch', async () => {
    const full = nativeFloor();
    const crop = boxDown(full);
    const matte = groundMatte();
    const result = await renderLayerSource({ op: 'ground-composite', params: {} }, crop, matte, undefined, shadowWorker, crop, 'none');
    const step = { sourceSize: working, roi: matte.roi, patch: result.patch, mask: result.alpha, band: matte.band,
      workingSource: crop, detail: 'none' as const, nativeReplay: result.nativeReplay, featherPx: 0 };
    const kept = applyRetainedMaskedPatch(full, step);
    const expected = { ...full, data: full.data.slice() };
    for (let y = 0; y < native.height; y++) {
      for (let x = 0; x < native.width; x++) {
        const wx = Math.floor(x / scale), wy = Math.floor(y / scale);
        if (subject(wx, wy)) continue;
        const g = shadowGain(wx, wy);
        for (let c = 0; c < 3; c++) {
          const p = (y * native.width + x) * 4 + c;
          expected.data[p] = encodeLinear(SRGB8_TO_LINEAR[full.data[p]!]! * g);
        }
      }
    }
    // Native texture survives the shadow (an upsampled 1K patch keeps well under a quarter of it).
    expect(hfEnergy(kept) / hfEnergy(expected)).toBeGreaterThanOrEqual(0.85);
    // The shadow itself still lands: the core is darker than the unshaded floor by about the working gain.
    let keptSum = 0, fullSum = 0;
    for (let y = 17 * scale; y < 21 * scale; y++) for (let x = 15 * scale; x < 25 * scale; x++) {
      keptSum += SRGB8_TO_LINEAR[kept.data[(y * native.width + x) * 4]!]!;
      fullSum += SRGB8_TO_LINEAR[full.data[(y * native.width + x) * 4]!]!;
    }
    expect(keptSum / fullSum).toBeLessThan(0.8);
    // No light rim along the contact line: the first native rows under the subject carry the working shadow.
    let rimKept = 0, rimExpected = 0;
    for (let y = 16 * scale; y < 16 * scale + 2; y++) for (let x = 15 * scale; x < 25 * scale; x++) {
      rimKept += SRGB8_TO_LINEAR[kept.data[(y * native.width + x) * 4]!]!;
      rimExpected += SRGB8_TO_LINEAR[expected.data[(y * native.width + x) * 4]!]!;
    }
    expect(Math.abs(rimKept / rimExpected - 1)).toBeLessThan(0.04);
    for (let i = 0; i < native.width * native.height; i++) {
      const x = i % native.width, y = Math.floor(i / native.width);
      // Subject pixels and alpha never change.
      if (subject(Math.floor(x / scale), Math.floor(y / scale))) {
        expect(pixel(kept, x, y)).toEqual(pixel(full, x, y));
      }
      expect(kept.data[i * 4 + 3]).toBe(255);
      // The dark stripe stays near black with no ratio blow-up.
      if (Math.floor(y / scale) === 24 || Math.floor(y / scale) === 25) expect(kept.data[i * 4]).toBeLessThanOrEqual(6);
    }
  });

  it('keeps the working-grid result exact and refuses a ratio when the patch is new content', async () => {
    const full = nativeFloor();
    const crop = boxDown(full);
    const matte = groundMatte();
    const result = await renderLayerSource({ op: 'ground-composite', params: {} }, crop, matte, undefined, shadowWorker, crop, 'none');
    const sameGrid = applyRetainedMaskedPatch(crop, { sourceSize: working, roi: matte.roi, patch: result.patch, mask: result.alpha,
      band: matte.band, workingSource: crop, detail: 'none', nativeReplay: result.nativeReplay, featherPx: 0 });
    expect(sameGrid.data).toEqual(result.raster.data);
    expect(result.nativeReplay?.kind).toBe('ground-ratio');
    // A worker that paints a new bright object onto the black stripe is not a lighting change.
    const painter: RunSourceFn = async (_source, c, mask) => {
      const data = c.data.slice();
      for (let i = 0; i < mask.length; i++) if (mask[i] && Math.floor(i / c.width) >= 24) data.set([250, 250, 250, 255], i * 4);
      return { ...c, data };
    };
    const painted = await renderLayerSource({ op: 'ground-composite', params: {} }, crop, matte, undefined, painter, crop, 'none');
    expect(painted.nativeReplay).toBeUndefined();
  });
});

describe('removal competition dispatch on an open edge', () => {
  it('sends each refusing worker removal once beside the LaMa candidate', async () => {
    const { crop, matte } = markedStripe();
    const layer = { id: 'remove-mark', kind: 'patch', where: { part: 'mark' }, source: { inpaint: 'lama' }, detail: 'none' } as const;
    const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, inpaintLamaAvailable: true });
    const kinds = proposals.map(proposal => proposal.sourceKind);
    expect(kinds).toEqual(expect.arrayContaining(['inpaint:lama', 'inpaint:donor', 'op:remove-mark']));
    const runSource = vi.fn<RunSourceFn>((source, c, mask, ring, stage) => {
      if ('inpaint' in source && source.inpaint === 'donor') {
        throw new SourceUnavailableError('donor', 'No verified same-photo donor patch was available for the masked region.');
      }
      if ('op' in source && source.op === 'remove-mark') {
        throw new SourceUnavailableError('remove-mark', 'Patch synthesis is not offered when LaMa can inpaint the region.');
      }
      return solveFromSurround(source, c, mask, ring, stage);
    });
    const result = await runLayerCompetition({
      layer, intent: 'Remove the red mark.', baseRaster: crop, matte, proposals, runSource,
      sharePreviews: false, sandboxConcurrency: 3,
    });
    const dispatched = (kind: string) => runSource.mock.calls.filter(([source]) => sourceKindOf(source) === kind).length;
    expect(dispatched('inpaint:donor')).toBe(1);
    expect(dispatched('op:remove-mark')).toBe(1);
    expect(dispatched('inpaint:lama')).toBe(1);
    expect(result?.refused.map(item => item.proposal.sourceKind).sort()).toEqual(['inpaint:donor', 'op:remove-mark']);
    expect(result?.winner.proposal.sourceKind).toBe('inpaint:lama');
  });
});

function sourceKindOf(source: Source): string {
  if ('inpaint' in source) return `inpaint:${source.inpaint}`;
  if ('op' in source) return `op:${source.op}`;
  return Object.keys(source)[0]!;
}
