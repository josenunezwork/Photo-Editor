import { describe, expect, it } from 'vitest';
import type { GuidedPatchKeepOutcome, PixelRect, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch, type GeneralImageMaskedPatchStep } from '@/lib/automation/generalImage/operationPlanRunner';
import { proposeLayerCandidates, runLayerCompetition, runSource } from '@/lib/automation/generalImage/sources/index';

function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return ((seed >>> 16) & 255) / 255 - 0.5;
  };
}

function surface(kind: 'wood' | 'cardboard', width: number, height: number, scale: number): Raster {
  const data = new Uint8Array(width * height * 4);
  const noise = rng(kind === 'wood' ? 4242 : 7373);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / scale, v = y / scale;
      const rgb = kind === 'wood'
        ? (() => {
            const g = 20 * Math.sin(v * 0.6 + 2.2 * Math.sin(u * 0.05)) + 6 * Math.sin(y * 0.9 + x * 0.05) + 0.15 * u;
            return [120 + g, 80 + g * 0.8, 48 + g * 0.5];
          })()
        : (() => {
            const g = 14 * Math.sin(u * 0.9) + 5 * Math.sin(v * 0.31 + u * 0.05) + 6 * Math.sin(x * 1.1 + y * 0.7) - 0.1 * v;
            return [182 + g, 146 + g * 0.9, 100 + g * 0.7];
          })();
      const n = noise() * 8;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) data[o + c] = Math.max(0, Math.min(255, Math.round(rgb[c]! + n)));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function resampleBox(image: Raster, outW: number, outH: number): Raster {
  const data = new Uint8Array(outW * outH * 4);
  const sx = image.width / outW, sy = image.height / outH;
  for (let y = 0; y < outH; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.min(image.height, Math.ceil((y + 1) * sy));
    for (let x = 0; x < outW; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.min(image.width, Math.ceil((x + 1) * sx));
      let n = 0, r = 0, g = 0, b = 0;
      for (let ny = y0; ny < y1; ny++) {
        for (let nx = x0; nx < x1; nx++) {
          const o = (ny * image.width + nx) * 4;
          r += image.data[o]!;
          g += image.data[o + 1]!;
          b += image.data[o + 2]!;
          n++;
        }
      }
      const dst = (y * outW + x) * 4;
      data[dst] = Math.round(r / n);
      data[dst + 1] = Math.round(g / n);
      data[dst + 2] = Math.round(b / n);
      data[dst + 3] = 255;
    }
  }
  return { width: outW, height: outH, data };
}

function blurRgb(raster: Raster, sigma: number): Uint8Array {
  const radius = Math.ceil(3 * sigma);
  const k = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  const out = raster.data.slice();
  const count = raster.width * raster.height;
  for (let c = 0; c < 3; c++) {
    const plane = Float32Array.from({ length: count }, (_, i) => raster.data[i * 4 + c]!);
    const tmp = new Float32Array(count), blurred = new Float32Array(count);
    for (let y = 0; y < raster.height; y++) {
      for (let x = 0; x < raster.width; x++) {
        let acc = 0;
        for (let j = -radius; j <= radius; j++) acc += k[j + radius]! * plane[y * raster.width + Math.min(raster.width - 1, Math.max(0, x + j))]!;
        tmp[y * raster.width + x] = acc / sum;
      }
    }
    for (let y = 0; y < raster.height; y++) {
      for (let x = 0; x < raster.width; x++) {
        let acc = 0;
        for (let j = -radius; j <= radius; j++) acc += k[j + radius]! * tmp[Math.min(raster.height - 1, Math.max(0, y + j)) * raster.width + x]!;
        blurred[y * raster.width + x] = acc / sum;
      }
    }
    for (let i = 0; i < count; i++) out[i * 4 + c] = Math.round(blurred[i]!);
  }
  return out;
}

function lamaRunSource(previewTruth: Raster): RunSourceFn {
  const smooth = blurRgb(previewTruth, 4);
  return (source, crop, alpha, band, stage, signal) => {
    if (!('inpaint' in source) || source.inpaint !== 'lama') return runSource(source, crop, alpha, band, stage, signal);
    const data = crop.data.slice();
    for (let i = 0; i < alpha.length; i++) {
      if (!alpha[i]) continue;
      const f = ((crop.roi.y + Math.floor(i / crop.width)) * previewTruth.width + crop.roi.x + i % crop.width) * 4;
      data.set(smooth.subarray(f, f + 3), i * 4);
      data[i * 4 + 3] = 255;
    }
    return { ...crop, data };
  };
}

describe('tl4-guidedkeep review round 1 attacks', () => {
  it('Finding 1a (guidedPatchFill.ts:400): non-integer 12MP scale (4000/1536 = 500/192) crashes Keep with RangeError', async () => {
    const workW = 192, workH = 144, natW = 500, natH = 375;
    const scale = natW / workW;
    const truth = surface('wood', natW, natH, scale);
    const marked = { ...truth, data: truth.data.slice() };
    const cx = 96 * scale, cy = 72 * scale, r = 6 * scale;
    const alpha = new Uint8Array(workW * workH);
    for (let y = 0; y < natH; y++) {
      for (let x = 0; x < natW; x++) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > r * r) continue;
        marked.data.set([24, 22, 26], (y * natW + x) * 4);
        alpha[Math.floor((y + 0.5) / scale) * workW + Math.floor((x + 0.5) / scale)] = 255;
      }
    }
    const preview = resampleBox(marked, workW, workH);
    const previewTruth = resampleBox(truth, workW, workH);
    const roi: PixelRect = { x: 0, y: 0, width: workW, height: workH };
    const layer = { id: 'plug', kind: 'patch', where: { part: 'plug' }, source: { inpaint: 'lama' }, detail: 'none' } as const;
    const reports: GuidedPatchKeepOutcome[] = [];
    const competed = (await runLayerCompetition({
      layer, intent: 'Remove the plug.', baseRaster: preview,
      matte: { roi, alpha, band: computeRing(alpha, workW, workH, 6), reliable: true },
      proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: false, inpaintLamaAvailable: true, markRemovalAvailable: false }),
      runSource: lamaRunSource(previewTruth), writeLimit: () => alpha, sharePreviews: false,
      guidedPatchKeep: outcome => reports.push(outcome),
    }))!;
    expect(competed.winner.proposal.id).toBe('plug:guided-patch');

    const step: GeneralImageMaskedPatchStep = {
      sourceSize: { width: workW, height: workH }, roi,
      patch: competed.winner.crop, mask: competed.winner.alpha,
      featherPx: 0, detail: 'none', nativeReplay: competed.winner.nativeReplay,
      preserveCoverage: true,
    };
    const kept = applyRetainedMaskedPatch(marked, step);
    expect(kept.width).toBe(natW);
    expect(reports).toHaveLength(1);
    expect(reports[0]!.healed).toBe(true);
  });

  it('Finding 1b (guidedPatchFill.ts:400): half-integer collar at 24MP scale (6000/1536 = 500/128) silently zeroes inHole and declines', async () => {
    const workW = 128, workH = 96, natW = 500, natH = 375;
    const scale = natW / workW;
    const truth = surface('cardboard', natW, natH, scale);
    const marked = { ...truth, data: truth.data.slice() };
    const cx = 64 * scale, cy = 48 * scale, r = 8 * scale;
    const alpha = new Uint8Array(workW * workH);
    for (let y = 0; y < natH; y++) {
      for (let x = 0; x < natW; x++) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > r * r) continue;
        marked.data.set([24, 22, 26], (y * natW + x) * 4);
        alpha[Math.floor((y + 0.5) / scale) * workW + Math.floor((x + 0.5) / scale)] = 255;
      }
    }
    const preview = resampleBox(marked, workW, workH);
    const previewTruth = resampleBox(truth, workW, workH);
    const roi: PixelRect = { x: 0, y: 0, width: workW, height: workH };
    const layer = { id: 'plug', kind: 'patch', where: { part: 'plug' }, source: { inpaint: 'lama' }, detail: 'none' } as const;
    const reports: GuidedPatchKeepOutcome[] = [];
    const competed = (await runLayerCompetition({
      layer, intent: 'Remove the plug.', baseRaster: preview,
      matte: { roi, alpha, band: computeRing(alpha, workW, workH, 6), reliable: true },
      proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: false, inpaintLamaAvailable: true, markRemovalAvailable: false }),
      runSource: lamaRunSource(previewTruth), writeLimit: () => alpha, sharePreviews: false,
      guidedPatchKeep: outcome => reports.push(outcome),
    }))!;
    expect(competed.winner.proposal.id).toBe('plug:guided-patch');

    const step: GeneralImageMaskedPatchStep = {
      sourceSize: { width: workW, height: workH }, roi,
      patch: competed.winner.crop, mask: competed.winner.alpha,
      featherPx: 0, detail: 'none', nativeReplay: competed.winner.nativeReplay,
      preserveCoverage: true,
    };
    applyRetainedMaskedPatch(marked, step);
    expect(reports).toHaveLength(1);
    expect(reports[0]!).toMatchObject({ healed: true });
  });

  it('Finding 2 (guidedPatchFill.ts:434, compete.ts:1006): overlapping matte labels personMask cells as mark (2) instead of person (1), leaking unexcluded native person pixels into the hole shading and grain', async () => {
    const workW = 160, workH = 120, scale = 4, natW = workW * scale, natH = workH * scale;
    const truth = surface('wood', natW, natH, scale);
    const previewTruth = resampleBox(truth, workW, workH);
    const marked = { ...truth, data: truth.data.slice() };
    const plug = new Uint8Array(natW * natH);
    const nativePerson = new Uint8Array(natW * natH);
    const cx = 80.5 * scale, cy = 60.5 * scale, r = 13.6 * scale;
    for (let y = 0; y < natH; y++) {
      for (let x = 0; x < natW; x++) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > r * r) continue;
        plug[y * natW + x] = 1;
        marked.data.set([24, 22, 26], (y * natW + x) * 4);
      }
    }
    const PERSON_RGB = [0, 118, 88] as const;
    const alpha = new Uint8Array(workW * workH);
    for (let i = 0; i < plug.length; i++) {
      if (plug[i]) alpha[Math.floor(Math.floor(i / natW) / scale) * workW + Math.floor((i % natW) / scale)] = 255;
    }
    for (let wy = 44; wy < 77; wy++) {
      let rightCell = -1;
      for (let wx = 0; wx < workW; wx++) if (alpha[wy * workW + wx]) rightCell = wx;
      if (rightCell < 0) continue;
      for (let dy = 0; dy < scale; dy++) {
        const y = wy * scale + dy;
        for (let x = (rightCell + 1) * scale + 2; x < Math.min(natW, (rightCell + 13) * scale); x++) {
          nativePerson[y * natW + x] = 1;
          marked.data.set(PERSON_RGB, (y * natW + x) * 4);
        }
      }
      alpha[wy * workW + rightCell + 2] = 255;
    }
    const preview = resampleBox(marked, workW, workH);
    const previewPerson = new Uint8Array(workW * workH);
    for (let wy = 0; wy < workH; wy++) {
      for (let wx = 0; wx < workW; wx++) {
        let pCount = 0;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) if (nativePerson[(wy * scale + dy) * natW + wx * scale + dx]) pCount++;
        }
        if (pCount * 2 > scale * scale) previewPerson[wy * workW + wx] = 255;
      }
    }
    const workLimit = alpha.map((a, i) => (previewPerson[i] ? 0 : a));
    const roi: PixelRect = { x: 0, y: 0, width: workW, height: workH };
    const layer = { id: 'plug', kind: 'patch', where: { part: 'plug' }, source: { inpaint: 'lama' }, detail: 'none' } as const;
    const competed = (await runLayerCompetition({
      layer, intent: 'Remove the plug.', baseRaster: preview,
      matte: { roi, alpha, band: computeRing(alpha, workW, workH, 6), reliable: true },
      proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: false, inpaintLamaAvailable: true, markRemovalAvailable: false }),
      runSource: lamaRunSource(previewTruth),
      writeLimit: () => workLimit,
      personMask: previewPerson,
      sharePreviews: false,
    }))!;
    expect(competed.winner.proposal.id).toBe('plug:guided-patch');
    const replay = competed.winner.nativeReplay;
    expect(replay?.kind).toBe('guided-patch');
    if (replay?.kind !== 'guided-patch') throw new Error('expected guided-patch');

    const makeStep = (nativeReplay: typeof replay): GeneralImageMaskedPatchStep => ({
      sourceSize: { width: workW, height: workH }, roi,
      patch: competed.winner.crop, mask: competed.winner.alpha,
      featherPx: 0, detail: 'none', nativeReplay,
      preserveCoverage: true,
      nativeWriteLimit: rect => {
        const out = new Uint8Array(rect.width * rect.height);
        for (let i = 0; i < out.length; i++) {
          const p = (rect.y + Math.floor(i / rect.width)) * natW + rect.x + i % rect.width;
          out[i] = nativePerson[p] ? 0 : 255;
        }
        return out;
      },
    });
    const fixedMask = replay.excluded.mask.slice();
    for (let y = 0; y < replay.excluded.rect.height; y++) {
      for (let x = 0; x < replay.excluded.rect.width; x++) {
        const fx = replay.excluded.rect.x + x, fy = replay.excluded.rect.y + y;
        if (previewPerson[fy * workW + fx]) fixedMask[y * replay.excluded.rect.width + x] = 1;
      }
    }
    let mislabelledPersonCells = 0;
    for (let i = 0; i < fixedMask.length; i++) {
      if (fixedMask[i] === 1 && replay.excluded.mask[i] === 2) mislabelledPersonCells++;
    }
    const keptBuggy = applyRetainedMaskedPatch(marked, makeStep(replay));
    const keptFixed = applyRetainedMaskedPatch(marked, makeStep({
      ...replay, excluded: { ...replay.excluded, mask: fixedMask },
    }));
    let holePixelsShiftedTowardPersonGreen = 0;
    for (let i = 0; i < plug.length; i++) {
      if (!plug[i] || nativePerson[i]) continue;
      const o = i * 4;
      const buggyGreenMinusRed = keptBuggy.data[o + 1]! - keptBuggy.data[o]!;
      const fixedGreenMinusRed = keptFixed.data[o + 1]! - keptFixed.data[o]!;
      if (buggyGreenMinusRed > fixedGreenMinusRed) holePixelsShiftedTowardPersonGreen++;
    }
    console.info(`[review1.finding2] mislabelledPersonCells=${mislabelledPersonCells} holePixelsShiftedTowardPersonGreen=${holePixelsShiftedTowardPersonGreen}`);
    expect({ mislabelledPersonCells, holePixelsShiftedTowardPersonGreen }).toEqual({
      mislabelledPersonCells: 0,
      holePixelsShiftedTowardPersonGreen: 0,
    });
  });

  it('Finding 3 (operationPlanRunner.ts:626): keepGuidedPatchNative ignores step.mask and writes pixels outside step.mask', async () => {
    const workW = 160, workH = 120, scale = 2, natW = workW * scale, natH = workH * scale;
    const truth = surface('wood', natW, natH, scale);
    const previewTruth = resampleBox(truth, workW, workH);
    const smoothNative = { width: natW, height: natH, data: blurRgb(truth, 4 * scale) };
    const marked = { ...truth, data: truth.data.slice() };
    const cx = 80.5 * scale, cy = 60.5 * scale, r = 13.6 * scale;
    const alpha = new Uint8Array(workW * workH);
    for (let y = 0; y < natH; y++) {
      for (let x = 0; x < natW; x++) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > r * r) continue;
        const o = (y * natW + x) * 4;
        marked.data[o] = Math.min(255, smoothNative.data[o]! + 6);
        marked.data[o + 1] = Math.min(255, smoothNative.data[o + 1]! + 6);
        marked.data[o + 2] = Math.min(255, smoothNative.data[o + 2]! + 6);
        alpha[Math.floor(y / scale) * workW + Math.floor(x / scale)] = 255;
      }
    }
    const preview = resampleBox(marked, workW, workH);
    const roi: PixelRect = { x: 0, y: 0, width: workW, height: workH };
    const layer = { id: 'plug', kind: 'patch', where: { part: 'plug' }, source: { inpaint: 'lama' }, detail: 'none' } as const;
    const reports: GuidedPatchKeepOutcome[] = [];
    const competed = (await runLayerCompetition({
      layer, intent: 'Remove the plug.', baseRaster: preview,
      matte: { roi, alpha, band: computeRing(alpha, workW, workH, 6), reliable: true },
      proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: false, inpaintLamaAvailable: true, markRemovalAvailable: false }),
      runSource: lamaRunSource(previewTruth), writeLimit: () => alpha, sharePreviews: false,
      guidedPatchKeep: outcome => reports.push(outcome),
    }))!;
    expect(competed.winner.proposal.id).toBe('plug:guided-patch');

    const narrowedMask = competed.winner.alpha.map((v, i) => ((i % workW) < 80 ? v : 0));
    const step: GeneralImageMaskedPatchStep = {
      sourceSize: { width: workW, height: workH }, roi,
      patch: competed.winner.crop, mask: narrowedMask,
      featherPx: 0, detail: 'none', nativeReplay: competed.winner.nativeReplay,
      preserveCoverage: true,
    };
    const kept = applyRetainedMaskedPatch(marked, step);
    let writesOutsideStepMask = 0;
    for (let y = 0; y < natH; y++) {
      for (let x = 80 * scale; x < natW; x++) {
        const o = (y * natW + x) * 4;
        if ([0, 1, 2, 3].some(c => kept.data[o + c] !== marked.data[o + c])) writesOutsideStepMask++;
      }
    }
    console.info(`[review1.finding3] healed=${reports[0]?.healed} writesOutsideStepMask=${writesOutsideStepMask}`);
    expect(writesOutsideStepMask).toBe(0);
  });
});
