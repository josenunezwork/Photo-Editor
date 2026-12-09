import { describe, expect, it, vi } from 'vitest';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { proposeLayerCandidates, runLayerCompetition, runSource } from './index';

const calls = vi.hoisted(() => ({ fill: 0 }));
vi.mock('./componentLocalFill', async importOriginal => {
  const original = await importOriginal<typeof import('./componentLocalFill')>();
  return {
    ...original,
    componentLocalFill: (...args: Parameters<typeof original.componentLocalFill>) => {
      calls.fill++;
      return original.componentLocalFill(...args);
    },
  };
});

const width = 200, height = 140;

/** Two-zone textured table (glare and dark wood) with grain and fine noise. */
function table() {
  const data = new Uint8Array(width * height * 4);
  let seed = 777;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      const glare = x < width * 0.4;
      const grain = Math.sin(y * 0.55 + 2.5 * Math.sin(x * 0.045)) * (glare ? 10 : 22) + (((seed >>> 16) & 255) / 255 - 0.5) * 6;
      const base = glare ? [196, 170, 140] : [118, 78, 46];
      for (let c = 0; c < 3; c++) data[(y * width + x) * 4 + c] = Math.max(0, Math.min(255, Math.round(base[c]! + grain)));
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return data;
}

function scene(specks: readonly (readonly [number, number, number])[]) {
  const truth = table();
  const data = truth.slice();
  const alpha = new Uint8Array(width * height);
  for (const [cx, cy, r] of specks) {
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height || (x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        alpha[y * width + x] = 255;
        data.set((cx + cy) % 2 ? [240, 236, 228] : [30, 24, 18], (y * width + x) * 4);
      }
    }
  }
  const roi = { x: 0, y: 0, width, height };
  return {
    truth, alpha, baseRaster: { width, height, data },
    matte: { roi, alpha, band: computeRing(alpha, width, height, 6), reliable: true },
  };
}

function compete({ baseRaster, matte, alpha }: ReturnType<typeof scene>, personMask?: Uint8Array) {
  const layer = { id: 'specks', kind: 'patch', where: { part: 'specks' }, source: { fill: 'match-ring' }, detail: 'none' } as const;
  return runLayerCompetition({
    layer, intent: 'Remove the crumbs.', baseRaster, matte,
    proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: false, markRemovalAvailable: false }),
    runSource, writeLimit: () => alpha, sharePreviews: false, ...(personMask ? { personMask } : {}),
  });
}

function truthMae(truth: Uint8Array, raster: Uint8Array, alpha: Uint8Array) {
  let sum = 0, n = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(truth[i * 4 + c]! - raster[i * 4 + c]!);
    n += 3;
  }
  return sum / n;
}

const scattered = [
  [0, 60, 5], [24, 20, 3], [60, 30, 4], [100, 22, 2], [140, 40, 6], [176, 18, 3],
  [30, 90, 5], [72, 110, 3], [118, 84, 4], [160, 100, 2], [186, 124, 5], [96, 128, 3],
] as const;

describe('component-local competition candidate', () => {
  it('competes on scattered specks and wins with less truth error than the flat surround fill', async () => {
    calls.fill = 0;
    const fixture = scene(scattered);
    const result = (await compete(fixture))!;
    expect(calls.fill).toBe(1);
    const local = result.candidates.find(candidate => candidate.proposal.id === 'specks:component-local');
    const flat = result.candidates.find(candidate => candidate.proposal.id === 'specks:baseline');
    expect(local?.score.passedHardChecks).toBe(true);
    expect(flat).toBeDefined();
    const localMae = truthMae(fixture.truth, local!.raster.data, fixture.alpha);
    const flatMae = truthMae(fixture.truth, flat!.raster.data, fixture.alpha);
    const winnerMae = truthMae(fixture.truth, result.winner.raster.data, fixture.alpha);
    console.info(`[compete.componentLocal] winner=${result.winner.proposal.id} truthMAE winner=${winnerMae.toFixed(2)}`
      + ` component-local=${localMae.toFixed(2)} match-ring=${flatMae.toFixed(2)}`);
    expect(localMae).toBeLessThan(flatMae * 0.6);
    expect(result.winner.proposal.id).toBe('specks:component-local');
    // Pixels outside the mark are never written.
    for (let i = 0; i < fixture.alpha.length; i++) {
      if (fixture.alpha[i]) continue;
      for (let c = 0; c < 4; c++) expect(result.winner.raster.data[i * 4 + c]).toBe(fixture.baseRaster.data[i * 4 + c]);
    }
  });

  it('never copies a person beside a speck and keeps native Keep inside the mark', async () => {
    const fixture = scene(scattered);
    const person = new Uint8Array(width * height);
    // A magenta person three pixels right of the speck at (60, 30, r=4).
    for (let y = 20; y <= 40; y++) {
      for (let x = 67; x <= 80; x++) {
        person[y * width + x] = 255;
        fixture.baseRaster.data.set([255, 0, 255], (y * width + x) * 4);
      }
    }
    const result = (await compete(fixture, person))!;
    expect(result.winner.proposal.id).toBe('specks:component-local');
    for (let i = 0; i < fixture.alpha.length; i++) {
      if (!fixture.alpha[i]) continue;
      const [r, g, b] = result.winner.raster.data.subarray(i * 4, i * 4 + 3);
      expect(r! > 200 && g! < 60 && b! > 200).toBe(false);
    }
    // Keep at twice the working size writes only native pixels whose working pixel is in the mark.
    const native = { width: width * 2, height: height * 2, data: new Uint8Array(width * height * 16) };
    for (let y = 0; y < native.height; y++) {
      for (let x = 0; x < native.width; x++) {
        native.data.set(fixture.baseRaster.data.subarray(((y >> 1) * width + (x >> 1)) * 4, ((y >> 1) * width + (x >> 1)) * 4 + 4),
          (y * native.width + x) * 4);
      }
    }
    const { winner } = result;
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: fixture.baseRaster, roi: fixture.matte.roi, patch: winner.crop, mask: winner.alpha,
      detail: 'none', featherPx: 0, nativeReplay: winner.nativeReplay,
    });
    let written = 0;
    for (let y = 0; y < native.height; y++) {
      for (let x = 0; x < native.width; x++) {
        const o = (y * native.width + x) * 4;
        const changed = [0, 1, 2, 3].some(c => kept.data[o + c] !== native.data[o + c]);
        if (!changed) continue;
        written++;
        expect(fixture.alpha[(y >> 1) * width + (x >> 1)]).toBe(255);
      }
    }
    expect(written).toBeGreaterThan(0);
  });

  it('adds nothing for a single mark', async () => {
    calls.fill = 0;
    const result = (await compete(scene([[100, 70, 9]])))!;
    expect(calls.fill).toBe(0);
    expect(result.candidates.map(candidate => candidate.proposal.id)).not.toContain('specks:component-local');
  });
});
