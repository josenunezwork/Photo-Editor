import { describe, expect, it } from 'vitest';
import type { CandidateRankInput, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { scoreLayerCandidate } from '@/lib/automation/generalImage/measuredVerification';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { buildCandidateContactSheet } from '@/lib/automation/generalImage/reviewContract';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { componentLocalFill } from './componentLocalFill';
import { runLayerCompetition, runSource, type ProposedLayerCandidate } from './index';
import type { RunLayerCompetitionInput } from './compete';
import { renderLayerSource } from './layerSourceComposite';
import { SourceUnavailableError } from './types';

type Speck = readonly [number, number, number];
const MAGENTA = [255, 0, 255] as const;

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

function plant(width: number, height: number, specks: readonly Speck[]) {
  const truth = wood(width, height);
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
  const roi: PixelRect = { x: 0, y: 0, width, height };
  return { width, height, truth, alpha, baseRaster: { width, height, data } as Raster, roi };
}

const layer = { id: 'specks', kind: 'patch', where: { part: 'specks' }, source: { fill: 'match-ring' }, detail: 'none' } as const;
const baseline: ProposedLayerCandidate = Object.freeze({
  id: 'specks:baseline', label: 'A', source: { fill: 'match-ring' as const }, detail: 'none', sourceKind: 'fill:match-ring',
  rationale: 'Plan baseline.',
});

function compete(s: ReturnType<typeof plant>, extra: Partial<RunLayerCompetitionInput> = {}) {
  return runLayerCompetition({
    layer, intent: 'Remove the crumbs.', baseRaster: s.baseRaster,
    matte: { roi: s.roi, alpha: s.alpha, band: computeRing(s.alpha, s.width, s.height, 6), reliable: true },
    proposals: [baseline], runSource, sharePreviews: false, ...extra,
  });
}

function truthMae(truth: Uint8Array, raster: Uint8Array, pixels: (i: number) => boolean, count: number) {
  let sum = 0, n = 0;
  for (let i = 0; i < count; i++) {
    if (!pixels(i)) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(truth[i * 4 + c]! - raster[i * 4 + c]!);
    n += 3;
  }
  return n ? sum / n : 0;
}

/** A LaMa-like smooth fill: each component diffused in from its own boundary (harmonic fill), no grain. */
function blurFill(s: ReturnType<typeof plant>): Uint8Array {
  const out = s.baseRaster.data.slice();
  const { width, height } = s;
  for (const { box } of labelComponents(s.alpha, width, height, 8).components) {
    const x0 = Math.max(0, box.x - 2), y0 = Math.max(0, box.y - 2);
    const x1 = Math.min(width, box.x + box.width + 2), y1 = Math.min(height, box.y + box.height + 2);
    for (let it = 0; it < 6 * Math.max(box.width, box.height) ** 1.5; it++) {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = y * width + x;
          if (!s.alpha[i]) continue;
          for (let c = 0; c < 3; c++) {
            let sum = 0, n = 0;
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
              const nx = x + dx, ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
              sum += out[(ny * width + nx) * 4 + c]!;
              n++;
            }
            out[i * 4 + c] = sum / n;
          }
        }
      }
    }
  }
  return out;
}

describe('component-local reach', () => {
  it('(1) open-edge matte: does not reproduce on main; the heal passes and competes', async () => {
    const s = plant(200, 140, [[40, 30, 3], [150, 36, 4], [52, 104, 3], [140, 110, 4]]);
    const matte = { roi: s.roi, alpha: s.alpha, band: computeRing(s.alpha, s.width, s.height, 6), reliable: true, edge: 'open' as const };
    // The raw-matte score main gave this candidate: the crop outside the specks is the frame's own, so feathering into
    // the band changes nothing there.
    const fill = componentLocalFill(s.baseRaster, s.roi, s.alpha, { excludedFrame: s.alpha.map(v => v ? 1 : 0) })!;
    const crop = { ...s.baseRaster, roi: s.roi, data: s.baseRaster.data.slice() };
    const composited = await renderLayerSource({ fill: 'match-ring' }, crop, matte, undefined, () => fill.crop, s.baseRaster, 'none');
    const raw = scoreLayerCandidate({ kind: 'removal', before: s.baseRaster, after: composited.raster, matte });
    console.info(`[fillreach.openEdge] raw-matte hardFailureReason=${raw.hardFailureReason}`);
    expect(raw.hardFailureReason).toBeNull();
    const result = (await compete(s, { matte }))!;
    const local = result.candidates.find(candidate => candidate.proposal.id === 'specks:component-local');
    expect(local?.score.passedHardChecks).toBe(true);
    expect(result.winner.proposal.id).toBe('specks:component-local');
  });

  it('(2) one large crumb no longer disables the heal: specks heal, the crumb keeps the other candidate', async () => {
    const specks: Speck[] = [[24, 20, 3], [60, 24, 4], [176, 18, 3], [30, 112, 3], [96, 128, 2], [186, 120, 4]];
    // 81 px across on a 200 px frame: above the 64 px fixed limit and the frame-relative one.
    const s = plant(200, 140, [...specks, [118, 72, 40]]);
    const result = (await compete(s))!;
    const local = result.candidates.find(candidate => candidate.proposal.id === 'specks:component-local');
    const flat = result.candidates.find(candidate => candidate.proposal.id === 'specks:baseline')!;
    expect(local?.score.passedHardChecks).toBe(true);
    expect(local!.nativeReplay).toBeUndefined();
    const big = (i: number) => s.alpha[i]! > 0 && (i % s.width - 118) ** 2 + (Math.floor(i / s.width) - 72) ** 2 <= 41 * 41;
    let differs = 0;
    for (let i = 0; i < s.alpha.length; i++) {
      if (big(i)) for (let c = 0; c < 4; c++) expect(local!.raster.data[i * 4 + c]).toBe(flat.raster.data[i * 4 + c]);
      if (!s.alpha[i]) for (let c = 0; c < 4; c++) expect(local!.raster.data[i * 4 + c]).toBe(s.baseRaster.data[i * 4 + c]);
      if (s.alpha[i] && !big(i) && local!.raster.data[i * 4] !== flat.raster.data[i * 4]) differs++;
    }
    const small = (i: number) => s.alpha[i]! > 0 && !big(i);
    const localMae = truthMae(s.truth, local!.raster.data, small, s.alpha.length);
    const flatMae = truthMae(s.truth, flat.raster.data, small, s.alpha.length);
    console.info(`[fillreach.partial] specks truthMAE component-local=${localMae.toFixed(2)} match-ring=${flatMae.toFixed(2)}`
      + ` differing speck px=${differs} winner=${result.winner.proposal.id}`);
    expect(differs).toBeGreaterThan(0);
    expect(localMae).toBeLessThan(flatMae);
  });

  it('(2) the mixed patch carries the large crumb\'s edge replay to native Keep instead of an upscaled patch', async () => {
    const specks: Speck[] = [[24, 20, 3], [60, 24, 4], [176, 18, 3], [30, 112, 3], [96, 128, 2], [186, 120, 4]];
    const crumb: Speck = [118, 72, 40];
    // Native is 2x with its own grain; the working frame is its 2x2 box average.
    const native = plant(400, 280, [...specks, crumb].map(([x, y, r]) => [x * 2, y * 2, r * 2] as const));
    const s = plant(200, 140, []);
    for (let i = 0; i < s.alpha.length; i++) {
      const x = (i % 200) * 2, y = Math.floor(i / 200) * 2;
      const cells = [0, 1, 400, 401].map(d => y * 400 + x + d);
      s.alpha[i] = cells.some(n => native.alpha[n]) ? 255 : 0;
      for (let c = 0; c < 3; c++) s.baseRaster.data[i * 4 + c] = Math.round(cells.reduce((sum, n) => sum + native.baseRaster.data[n * 4 + c]!, 0) / 4);
    }
    const matte = { roi: s.roi, alpha: s.alpha, band: computeRing(s.alpha, s.width, s.height, 6), reliable: true, edge: 'open' as const };
    const lama: ProposedLayerCandidate = { id: 'specks:lama', label: 'A', source: { inpaint: 'lama' }, detail: 'preserve-hf', sourceKind: 'inpaint:lama', rationale: 'LaMa.' };
    const result = (await compete(s, {
      matte, proposals: [lama],
      runSource: ((source, crop, alpha) => ({ ...crop, data: blurFill({ ...s, alpha: Uint8Array.from(alpha) }) })) as typeof runSource,
    }))!;
    const donor = result.candidates.find(candidate => candidate.proposal.id === 'specks:lama')!;
    const local = result.candidates.find(candidate => candidate.proposal.id === 'specks:component-local')!;
    expect(donor.nativeReplay?.kind).toBe('edge');
    const replay = local.nativeReplay;
    if (replay?.kind !== 'component-local' || !replay.donorRegion) throw new Error(`mixed patch replay: ${replay?.kind}`);
    expect(replay.declined).toBe(donor.nativeReplay);
    const keep = (candidate: typeof local, replayed = true, nativeProtection?: () => Uint8Array | null) => applyRetainedMaskedPatch(native.baseRaster, {
      sourceSize: s.baseRaster, roi: s.roi, patch: candidate.crop, mask: candidate.alpha, detail: candidate.proposal.detail, featherPx: 0, workingSource: s.baseRaster,
      ...(replayed && candidate.nativeReplay ? { nativeReplay: candidate.nativeReplay } : {}),
      ...(nativeProtection ? { nativeProtection } : {}),
    });
    const kept = keep(local), donorKept = keep(donor), resampled = keep(local, false);
    let regionPx = 0, regionOffDonor = 0, regionOffResample = 0, strayPx = 0, healedPx = 0;
    for (let i = 0; i < native.alpha.length; i++) {
      const w = (Math.floor(i / 400) >> 1) * 200 + ((i % 400) >> 1);
      const differs = (a: Uint8Array | Uint8ClampedArray, b: Uint8Array | Uint8ClampedArray) => [0, 1, 2, 3].some(c => a[i * 4 + c] !== b[i * 4 + c]);
      if (replay.donorRegion[w]) {
        regionPx++;
        if (differs(kept.data, donorKept.data)) regionOffDonor++;
        if (differs(kept.data, resampled.data)) regionOffResample++;
      } else if (differs(kept.data, native.baseRaster.data)) {
        if (local.alpha[w]) healedPx++; else strayPx++;
      }
    }
    console.info(`[fillreach.mixedKeep] region px=${regionPx} off donor Keep=${regionOffDonor} differs from resampled=${regionOffResample}`
      + ` healed speck px=${healedPx} stray=${strayPx}`);
    // The crumb's region is the donor's own native Keep byte for byte, not the resampled working patch.
    expect(regionOffDonor).toBe(0);
    expect(regionOffResample).toBeGreaterThan(0);
    expect(healedPx).toBeGreaterThan(0);
    expect(strayPx).toBe(0);
    // Protection that cannot answer for the step refuses both halves: neither the donor replay nor the heal writes.
    expect(keep(local, true, () => null).data).toEqual(native.baseRaster.data);
    // Protection over the whole step leaves every pixel as it was.
    expect(keep(local, true, () => new Uint8Array(400 * 280).fill(255)).data).toEqual(native.baseRaster.data);
  });

  it('(2) declines a partial heal when no other candidate passes', async () => {
    const s = plant(200, 140, [[24, 20, 3], [60, 24, 4], [118, 72, 40]]);
    // The only proposal is refused, so no other candidate can answer for the large crumb.
    const result = await compete(s, { runSource: () => { throw new SourceUnavailableError('fill:match-ring', 'offline'); } });
    expect(result?.candidates.some(candidate => candidate.proposal.id === 'specks:component-local') ?? false).toBe(false);
    // The same mask with a passing other candidate does get the partial heal.
    const answered = (await compete(s))!;
    expect(answered.candidates.some(candidate => candidate.proposal.id === 'specks:component-local')).toBe(true);
  });

  it('(3) every candidate carries its own label and the review contact sheet has no duplicate', async () => {
    const s = plant(200, 140, [[24, 20, 3], [60, 30, 4], [140, 40, 6], [30, 90, 5], [118, 84, 4], [186, 124, 5]]);
    const proposals: ProposedLayerCandidate[] = [
      baseline,
      { id: 'specks:grey', label: 'B', source: { fill: [120, 84, 52] }, detail: 'none', sourceKind: 'fill:rgb', rationale: 'b' },
      { id: 'specks:dark', label: 'C', source: { fill: [100, 70, 40] }, detail: 'none', sourceKind: 'fill:rgb', rationale: 'c' },
      { id: 'specks:light', label: 'D', source: { fill: [150, 100, 70] }, detail: 'none', sourceKind: 'fill:rgb', rationale: 'd' },
    ];
    let sheetLabels: string[] = [];
    const result = (await compete(s, {
      proposals, sharePreviews: true,
      rankCandidates: async (request: CandidateRankInput) => {
        sheetLabels = request.candidates.map(candidate => candidate.label);
        return null;
      },
    }))!;
    const labels = result.candidates.map(candidate => candidate.proposal.label);
    console.info(`[fillreach.labels] ${result.candidates.map(c => `${c.proposal.label}=${c.proposal.id}`).join(' ')}`
      + ` winner=${result.winner.proposal.label}=${result.winner.proposal.id} sheet=${sheetLabels.join(',') || 'none'}`);
    expect(result.candidates.map(candidate => candidate.proposal.id)).toContain('specks:component-local');
    expect(labels.length).toBeLessThanOrEqual(4);
    expect(new Set(labels).size).toBe(labels.length);
    expect(result.candidates).toContain(result.winner);
    expect(new Set(sheetLabels).size).toBe(sheetLabels.length);
    const sheet = buildCandidateContactSheet({
      before: s.baseRaster, matte: { roi: s.roi, alpha: s.alpha, band: computeRing(s.alpha, s.width, s.height, 6), reliable: true },
      candidates: result.candidates.map(c => ({ id: c.proposal.id, label: c.proposal.label, raster: c.raster })),
    });
    const tiles = sheet.tiles.map(tile => tile.label);
    expect(new Set(tiles).size).toBe(tiles.length);
  });
});

describe('component-local reach at 1536 px', () => {
  const width = 1536, height = 1024;
  const specks: Speck[] = [];
  for (let k = 0; k < 50; k++) {
    const col = k % 10, row = Math.floor(k / 10);
    specks.push([90 + col * 145 + (row % 2) * 30, 90 + row * 190, 2 + (k * 7) % 4]);
  }
  // The medium speck: 75 px across, inside the detector's 5% limit (77 px) and above the old 64 px one.
  const medium: Speck = [760, 470, 37];
  // A protected part (magenta) touching the right side of the speck at index 12.
  const touched = specks[12]!;

  it('heals 50 small + 1 medium speck, writes only inside matte and limit, never on the protected neighbour', async () => {
    const s = plant(width, height, [...specks, medium]);
    const person = new Uint8Array(width * height);
    for (let y = touched[1] - 12; y <= touched[1] + 12; y++) {
      for (let x = touched[0] + touched[2] + 1; x <= touched[0] + touched[2] + 20; x++) {
        person[y * width + x] = 255;
        s.baseRaster.data.set(MAGENTA, (y * width + x) * 4);
        s.truth.set(MAGENTA, (y * width + x) * 4);
      }
    }
    const limit = s.alpha.map((a, i) => person[i] ? 0 : a);
    const started = performance.now();
    const result = (await compete(s, { personMask: person, writeLimit: () => limit }))!;
    const seconds = (performance.now() - started) / 1000;
    const local = result.candidates.find(candidate => candidate.proposal.id === 'specks:component-local');
    const flat = result.candidates.find(candidate => candidate.proposal.id === 'specks:baseline')!;
    expect(local?.score.passedHardChecks).toBe(true);
    const isMedium = (i: number) => (i % width - medium[0]) ** 2 + (Math.floor(i / width) - medium[1]) ** 2 <= medium[2] ** 2;
    const inMask = (i: number) => s.alpha[i]! > 0;
    const blur = blurFill(s);
    const report = (name: string, pick: (i: number) => boolean) => [local!.raster.data, flat.raster.data, blur]
      .map(data => truthMae(s.truth, data, i => inMask(i) && pick(i), s.alpha.length).toFixed(2));
    const [lSmall, fSmall, bSmall] = report('small', i => !isMedium(i));
    const [lMed, fMed, bMed] = report('medium', isMedium);
    console.info(`[fillreach.1536] ${seconds.toFixed(1)} s winner=${result.winner.proposal.id} truthMAE small:`
      + ` component-local=${lSmall} match-ring=${fSmall} lama-like-blur=${bSmall}; medium: component-local=${lMed}`
      + ` match-ring=${fMed} lama-like-blur=${bMed}`);
    expect(Number(lSmall)).toBeLessThan(Number(fSmall));
    expect(Number(lMed)).toBeLessThan(Number(fMed));
    // Preview: no write outside matte and limit, none on the protected part.
    let outside = 0;
    for (const candidate of [local!, result.winner]) {
      for (let i = 0; i < s.alpha.length; i++) {
        if (limit[i]) continue;
        if ([0, 1, 2, 3].some(c => candidate.raster.data[i * 4 + c] !== s.baseRaster.data[i * 4 + c])) outside++;
      }
    }
    // Native Keep at 2x with the protected part as native limit and protection.
    const native = { width: width * 2, height: height * 2, data: new Uint8Array(width * height * 16) };
    for (let y = 0; y < native.height; y++) {
      for (let x = 0; x < native.width; x++) {
        const f = ((y >> 1) * width + (x >> 1)) * 4;
        native.data.set(s.baseRaster.data.subarray(f, f + 4), (y * native.width + x) * 4);
      }
    }
    const nativeSlice = (roi: PixelRect, value: (x: number, y: number) => number) => {
      const out = new Uint8Array(roi.width * roi.height);
      for (let i = 0; i < out.length; i++) out[i] = value(roi.x + i % roi.width, roi.y + Math.floor(i / roi.width));
      return out;
    };
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: s.baseRaster, roi: s.roi, patch: local!.crop, mask: local!.alpha, detail: 'none', featherPx: 0,
      ...(local!.nativeReplay ? { nativeReplay: local!.nativeReplay } : {}),
      nativeWriteLimit: roi => nativeSlice(roi, (x, y) => person[(y >> 1) * width + (x >> 1)] ? 0 : 255),
      nativeProtection: roi => nativeSlice(roi, (x, y) => person[(y >> 1) * width + (x >> 1)] ? 1 : 0),
    });
    let nativeOutside = 0, nativeWritten = 0;
    for (let y = 0; y < native.height; y++) {
      for (let x = 0; x < native.width; x++) {
        const o = (y * native.width + x) * 4;
        if (![0, 1, 2, 3].some(c => kept.data[o + c] !== native.data[o + c])) continue;
        nativeWritten++;
        if (!limit[(y >> 1) * width + (x >> 1)]) nativeOutside++;
      }
    }
    console.info(`[fillreach.1536] writes outside matte∩limit: preview=${outside} native=${nativeOutside} (native written=${nativeWritten})`
      + ` replay=${local!.nativeReplay?.kind ?? 'none'}`);
    expect({ outside, nativeOutside }).toEqual({ outside: 0, nativeOutside: 0 });
    expect(nativeWritten).toBeGreaterThan(0);
  }, 120_000);
});
