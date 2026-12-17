import { describe, expect, it } from 'vitest';
import type { PixelRect, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { runLayerCompetition, type ProposedLayerCandidate } from './index';

type Speck = readonly [number, number, number];

function wood(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  let seed = 4242;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      const grain = Math.sin(y * 0.55 + 2.5 * Math.sin(x * 0.045)) * 20 + (((seed >>> 16) & 255) / 255 - 0.5) * 6;
      const base = [128, 86, 52];
      for (let c = 0; c < 3; c++) data[(y * width + x) * 4 + c] = Math.max(0, Math.min(255, Math.round(base[c]! + grain)));
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return data;
}

const width = 200, height = 140;
const specks: Speck[] = [[24, 20, 3], [60, 24, 4], [176, 18, 3], [30, 112, 3], [96, 128, 2], [186, 120, 4]];
// 81 px across: above the component-local speck limit, so it is a "left" component.
const large: Speck = [118, 72, 40];
const inLarge = (i: number) => (i % width - large[0]) ** 2 + (Math.floor(i / width) - large[1]) ** 2 <= large[2] ** 2;

function scene() {
  const truth = wood(width, height);
  const data = truth.slice();
  const alpha = new Uint8Array(width * height);
  for (const [cx, cy, r] of [...specks, large]) {
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height || (x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        alpha[y * width + x] = 255;
        data.set([30, 24, 18], (y * width + x) * 4);
      }
    }
  }
  const baseRaster: Raster = { width, height, data };
  // The donor heals the specks but leaves the large mark exactly as it is (residue).
  const residue: Raster = { width, height, data: truth.map((v, k) => inLarge(k >> 2) ? data[k]! : v) };
  const complete: Raster = { width, height, data: truth };
  return { alpha, baseRaster, residue, complete };
}

const roi: PixelRect = { x: 0, y: 0, width, height };
const layer = { id: 'marks', kind: 'patch', where: { part: 'marks' }, source: { inpaint: 'donor' }, detail: 'none' } as const;
const donor: ProposedLayerCandidate = Object.freeze({
  id: 'marks:donor', label: 'A', source: { inpaint: 'donor' as const }, detail: 'none', sourceKind: 'inpaint:donor', rationale: 'Plan.',
});
const lama: ProposedLayerCandidate = Object.freeze({
  id: 'marks:lama', label: 'B', source: { inpaint: 'lama' as const }, detail: 'none', sourceKind: 'inpaint:lama', rationale: 'Plan.',
});

function compete(s: ReturnType<typeof scene>, proposals: readonly ProposedLayerCandidate[]) {
  const runSource: RunSourceFn = (method, crop) => ({
    ...crop, data: sliceDestinationRoi('inpaint' in method && method.inpaint === 'donor' ? s.residue : s.complete, crop.roi),
  });
  return runLayerCompetition({
    layer, intent: 'Remove the marks.', baseRaster: s.baseRaster,
    matte: { roi, alpha: s.alpha, band: computeRing(s.alpha, width, height, 6), reliable: true },
    proposals, runSource, sharePreviews: false,
  });
}

describe('component-local partial heal: the large component keeps a candidate that removes it', () => {
  it('declines when the only passing other candidate leaves the large component untouched', async () => {
    const s = scene();
    const result = (await compete(s, [donor]))!;
    const donorCandidate = result.candidates.find(c => c.proposal.id === 'marks:donor');
    // Precondition: the donor passes the hard checks, so it is the "best passing other candidate".
    expect(donorCandidate?.score.passedHardChecks).toBe(true);
    const local = result.candidates.find(c => c.proposal.id === 'marks:component-local');
    console.info(`[leftResidue] donor-only component-local=${local ? local.proposal.rationale : 'declined'}`);
    expect(local).toBeUndefined();
  });

  it('with a complete candidate beside the donor, the large component keeps the complete one', async () => {
    const s = scene();
    const result = (await compete(s, [donor, lama]))!;
    const local = result.candidates.find(c => c.proposal.id === 'marks:component-local');
    if (!local) return;
    expect(local.proposal.rationale).toContain('keep inpaint:lama');
    for (let i = 0; i < s.alpha.length; i++) {
      if (!s.alpha[i] || !inLarge(i)) continue;
      expect(local.raster.data[i * 4]).not.toBe(s.baseRaster.data[i * 4]);
    }
  });
});
