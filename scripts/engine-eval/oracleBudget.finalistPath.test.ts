import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type { CandidateRankerFn, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources';
import type { LayerCompetitionResult } from '@/lib/automation/generalImage/sources/compete';
import { classifyFinalistPath, finalistPoolMatches } from './oracleBudget';
import { rehearsalRankingOptions } from './rehearseStructuredRemoval';

// Restated from compete.test.ts (`texturedMarkFixture`): deterministic hash noise over soft diagonal grain, with an
// opaque dark 24 x 24 mark, and three fills of the mark.
function texturedMarkFixture() {
  const width = 120, height = 96;
  const tex = (x: number, y: number) => {
    const h = Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 0;
    return Math.round(128 + 18 * Math.sin((x + y) * 0.9) + ((h >>> 8) % 41) - 20);
  };
  const truth = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = tex(x, y);
      truth.set([v, v - 6, v - 12, 255], (y * width + x) * 4);
      if (x >= 48 && x < 72 && y >= 36 && y < 60) alpha[y * width + x] = 255;
    }
  }
  const marked = truth.slice();
  let mr = 0, mg = 0, mb = 0, n = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i]) marked.set([28, 24, 30], i * 4);
    else { mr += truth[i * 4]!; mg += truth[i * 4 + 1]!; mb += truth[i * 4 + 2]!; n++; }
  }
  const fill = (pick: (x: number, y: number, o: number) => readonly number[]) => {
    const out = marked.slice();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        if (alpha[y * width + x]) out.set(pick(x, y, o), o);
      }
    }
    return out;
  };
  const flat = fill(() => [Math.round(mr / n), Math.round(mg / n), Math.round(mb / n)]);
  const textured = fill((x, y) => {
    const v = tex(x - 30, y);
    return [v, v - 6, v - 12];
  });
  const ghosted = fill((x, y, o) => {
    const v = tex(x - 30, y);
    const keep = x < 60 ? 0.6 : 0;
    return [v, v - 6, v - 12].map((c, k) => Math.round(c * (1 - keep) + marked[o + k]! * keep));
  });
  // Added here (not in compete.test.ts): a contested pair whose physical leader and signal choice differ. The
  // continuation 14 levels too bright, against the grain with the hash noise left out.
  const bright = fill((x, y) => {
    const v = tex(x - 30, y) + 14;
    return [v, v - 6, v - 12];
  });
  const smoothGrain = fill((x, y) => {
    const v = Math.round(128 + 18 * Math.sin((x + y) * 0.9));
    return [v, v - 6, v - 12];
  });
  const matte: ResolvedMatte = { roi: { x: 0, y: 0, width, height }, alpha, band: computeRing(alpha, width, height, 6), reliable: true };
  return { baseRaster: { width, height, data: marked } as Raster, matte, flat, textured, ghosted, bright, smoothGrain };
}

const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false })
  .filter(proposal => proposal.sourceKind !== 'fill:match-ring');
const digest = (raster: Raster) => createHash('sha256').update(raster.data).digest('hex');
const pool = (result: LayerCompetitionResult) => result.candidates.map(candidate => ({ id: candidate.proposal.id, digest: digest(candidate.raster) }));

/** Runs the competition the way the rehearsal does, on the main route (`false`) or the production finalist route (`true`). */
async function compete(first: Uint8Array, second: Uint8Array, finalistPath: boolean) {
  const { baseRaster, matte } = texturedMarkFixture();
  return (await runLayerCompetition({
    layer, intent: 'Remove the mark.', baseRaster, matte, proposals,
    runSource: (source, crop) => ({ ...crop, data: (source === proposals[0]!.source ? first : second).slice() }),
    ...rehearsalRankingOptions(finalistPath),
  }))!;
}

/** Both arms of one case, classified as `oracleBudget.ts --finalist-path` does. */
async function finalistCase(first: Uint8Array, second: Uint8Array) {
  const main = await compete(first, second, false);
  const arm = await compete(first, second, true);
  const poolMatchesMain = finalistPoolMatches(pool(main), main.winner.proposal.id, pool(arm), arm.winner.proposal.id);
  const path = classifyFinalistPath({
    poolMatchesMain, finalists: arm.finalists !== undefined, winnerId: arm.winner.proposal.id, mainWinnerId: main.winner.proposal.id,
  });
  return { main, arm, path };
}

describe('rehearsal ranking options', () => {
  it('leave the rehearsal competition call as it was without the flag', () => {
    expect(rehearsalRankingOptions(false)).toStrictEqual({ sharePreviews: false });
    expect(rehearsalRankingOptions(true)).toStrictEqual({ sharePreviews: true, deferRanking: true });
  });
});

describe('finalist path classifier on the competition', () => {
  it.each([['bright first', 'bright', 'smoothGrain'], ['grain first', 'smoothGrain', 'bright']] as const)(
    'names a contested removal the signal rule hands to the challenger (%s)', async (_name, a, b) => {
      const fixture = texturedMarkFixture();
      const { main, arm, path } = await finalistCase(fixture[a], fixture[b]);
      // The rehearsal keeps the physical leader (the noiseless grain); the production route takes the signal rule's
      // choice (the textured continuation, too bright).
      expect(main.finalists).toBeUndefined();
      expect(arm.finalists).toBeUndefined();
      expect(main.winner.proposal.id).toBe(proposals[a === 'smoothGrain' ? 0 : 1]!.id);
      expect(arm.winner.proposal.id).toBe(proposals[a === 'bright' ? 0 : 1]!.id);
      expect(path).toBe('signal-challenger');
    });

  it('names a signal tie that production sends to the ranker, without calling one', async () => {
    const { marked, broken, continued, matte, permit } = mixedTieFixture();
    const rankCandidates = vi.fn<CandidateRankerFn>();
    const run = (finalistPath: boolean) => runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster: marked, matte, proposals,
      writeLimit: () => permit,
      runSource: (source, crop) => ({ ...crop, data: (source === proposals[0]!.source ? broken : continued).slice() }),
      ...rehearsalRankingOptions(finalistPath),
    });
    const main = (await run(false))!;
    const arm = (await run(true))!;
    expect(main.finalists).toBeUndefined();
    expect(arm.finalists).toBeDefined();
    expect([arm.finalists!.leader.proposal.id, arm.finalists!.challenger.proposal.id].sort())
      .toEqual(proposals.map(proposal => proposal.id).sort());
    expect(rankCandidates).not.toHaveBeenCalled();
    const poolMatchesMain = finalistPoolMatches(pool(main), main.winner.proposal.id, pool(arm), arm.winner.proposal.id);
    expect(poolMatchesMain).toBe(true);
    expect(classifyFinalistPath({
      poolMatchesMain, finalists: true, winnerId: arm.winner.proposal.id, mainWinnerId: main.winner.proposal.id,
    })).toBe('ranker');
  });

  it('keeps the leader on an uncontested pair, with the same winner both ways', async () => {
    const { textured } = texturedMarkFixture();
    const { main, arm, path } = await finalistCase(textured, textured);
    expect(arm.winner.proposal.id).toBe(main.winner.proposal.id);
    expect(digest(arm.winner.raster)).toBe(digest(main.winner.raster));
    expect(path).toBe('leader-kept');
  });

  it('names a rerun whose pool is not the main pool, whatever it chose', async () => {
    const { flat, textured, ghosted } = texturedMarkFixture();
    const main = await compete(textured, flat, false);
    const arm = await compete(textured, ghosted, true);
    const poolMatchesMain = finalistPoolMatches(pool(main), main.winner.proposal.id, pool(arm), arm.winner.proposal.id);
    expect(poolMatchesMain).toBe(false);
    expect(classifyFinalistPath({
      poolMatchesMain, finalists: arm.finalists !== undefined, winnerId: arm.winner.proposal.id, mainWinnerId: main.winner.proposal.id,
    })).toBe('rerun-differs');
    expect(classifyFinalistPath({ poolMatchesMain: false, finalists: true, winnerId: 'a', mainWinnerId: 'b' })).toBe('rerun-differs');
  });

  it('compares the two winners by presence only when a finish may have touched them', () => {
    const main = [{ id: 'a', digest: 'a-finished' }, { id: 'b', digest: 'b' }, { id: 'c', digest: 'c' }];
    const arm = [{ id: 'a', digest: 'a' }, { id: 'b', digest: 'b-finished' }, { id: 'c', digest: 'c' }];
    expect(finalistPoolMatches(main, 'a', arm, 'b')).toBe(true);
    expect(finalistPoolMatches(main, 'a', arm, 'a')).toBe(false);
    expect(finalistPoolMatches(main, 'a', [...arm.slice(0, 2), { id: 'c', digest: 'c2' }], 'b')).toBe(false);
    expect(finalistPoolMatches(main, 'a', arm.slice(0, 2), 'b')).toBe(false);
  });
});

// Restated from compete.test.ts (`makePeriodicStripedRaster` and the phase-evidence case near :620-656): a draft
// whose stripes are shifted two rows against one whose middle columns carry checker noise is a mixed signal tie.
function mixedTieFixture() {
  const width = 120, height = 96;
  const truth = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y % 10) < 4 ? 195 : 85;
    for (let x = 0; x < width; x++) truth.set([v, v, v, 255], (y * width + x) * 4);
  }
  const marked = truth.slice();
  const alpha = new Uint8Array(width * height);
  for (let y = 34; y < 58; y++) {
    for (let x = 44; x < 68; x++) {
      alpha[y * width + x] = 255;
      marked.set([225, 28, 32], (y * width + x) * 4);
    }
  }
  const broken = truth.slice(), continued = truth.slice();
  const permit = alpha.slice();
  const protectedPixel = 35 * width + 44;
  permit[protectedPixel] = 0;
  marked.set([225, 28, 32, 255], (protectedPixel - 1) * 4);
  for (let y = 34; y < 58; y++) {
    for (let x = 45; x < 67; x++) {
      const offset = (y * width + x) * 4, shifted = ((y + 2) * width + x) * 4;
      broken.set(truth.subarray(shifted, shifted + 3), offset);
      if (x >= 52 && x < 60) continued.fill(truth[offset]! + ((x + y) % 2 ? 12 : -12), offset, offset + 3);
    }
  }
  const matte: ResolvedMatte = { roi: { x: 0, y: 0, width, height }, alpha, band: computeRing(alpha, width, height, 6), reliable: true };
  return { marked: { width, height, data: marked } as Raster, broken, continued, matte, permit };
}
