import { describe, expect, it, vi } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import * as draftSelection from './generatedDraftSelection';
import { paidPatchWins } from './paidPatchCompetition';
import * as trigger from './removalFloorTrigger';

/**
 * paidPatchWins takes the caller's removal witnesses of the local and paid drafts and measures only a missing one. The
 * verdict must not depend on which were passed in.
 */

const width = 64, height = 64;
const roi = { x: 0, y: 0, width, height };
const core = new Uint8Array(width * height);
const alpha = new Uint8Array(core.length);
for (let y = 22; y < 42; y++) core.fill(255, y * width + 22, y * width + 42);
for (let y = 18; y < 46; y++) alpha.fill(255, y * width + 18, y * width + 46);
const band = alpha.map((a, i) => a && !core[i] ? 255 : 0);
const matte = { roi, alpha, band, reliable: true };

function raster(pixel: (x: number, y: number, i: number) => readonly number[]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < core.length; i++) data.set([...pixel(i % width, Math.floor(i / width), i), 255], i * 4);
  return { width, height, data };
}

const hash = (i: number, seed: number) => ((Math.imul(i + seed * 7919, 2654435761) >>> 0) % 13) - 6;
const card = (i: number, seed: number) => { const t = 150 + hash(i, seed); return [t, t - 22, t - 52]; };
const before = raster((_, __, i) => core[i] ? card(i, 0).map((v, c) => v + [64, -30, -34][c]!) : card(i, 0));
const clean = (seed: number) => raster((_, __, i) => card(i, alpha[i] ? seed : 0));
const blotch = (seed: number, depth: number) => raster((x, y, i) => {
  const c = card(i, alpha[i] ? seed : 0);
  const k = Math.max(0, Math.min(1, 1.6 * (1 - Math.hypot(x - 32, y - 32) / 18)));
  return alpha[i] ? c.map(v => Math.round(v - depth * k)) : c;
});

const tie = (improvement: number) => vi.spyOn(draftSelection, 'evaluateGeneratedVsLocalDraft').mockImplementation(() => {
  const signals = { retainedContour: null } as unknown as draftSelection.TruthFreeDraftSignals;
  return { winner: 'local', reason: 'no-measurable-improvement', improvement, local: signals, paid: signals,
    localCandidateScore: {} as never, paidCandidateScore: {} as never };
});

describe('paidPatchWins with precomputed removal witnesses', () => {
  const pairs: readonly (readonly [string, Raster, Raster])[] = [
    ['dark local blotch, clean paid', blotch(1, 24), clean(1)],
    ['bright local blotch, clean paid', blotch(1, -24), clean(1)],
    ['both clean', clean(2), clean(1)],
    ['blotchy paid', clean(1), blotch(1, 24)],
    ['shared blotch', blotch(1, 24), blotch(1, 22)],
  ];
  for (const improvement of [0.002, -0.01]) {
    for (const [name, incumbent, paid] of pairs) {
      it(`${name}, improvement ${improvement}: the same verdict whichever witnesses are passed`, async () => {
        const spy = tie(improvement);
        const measure = vi.spyOn(trigger, 'measureRemovalDraftDefects');
        try {
          const run = (extra: Partial<Parameters<typeof paidPatchWins>[0]>) => paidPatchWins({ before, incumbent, paid, matte, core,
            layerId: 'sticker', intent: 'Remove the sticker.', signal: new AbortController().signal, ...extra });
          const baseline = await run({});
          const reachesWitness = improvement >= 0;
          expect(measure).toHaveBeenCalledTimes(reachesWitness ? 2 : 0);
          // The caller's witnesses are measured on the caller's matte; the band is not read.
          const callerMatte = { ...matte, band: new Uint8Array(band.length) };
          const localWitness = trigger.measureRemovalDraftDefects({ before, draft: incumbent, matte: callerMatte, core });
          const paidWitness = trigger.measureRemovalDraftDefects({ before, draft: paid, matte: callerMatte, core }, { advisory: true });
          measure.mockClear();
          expect(await run({ localWitness, paidWitness })).toEqual(baseline);
          expect(measure).toHaveBeenCalledTimes(0);
          expect(await run({ localWitness })).toEqual(baseline);
          expect(measure).toHaveBeenCalledTimes(reachesWitness ? 1 : 0);
          measure.mockClear();
          expect(await run({ paidWitness })).toEqual(baseline);
          expect(measure).toHaveBeenCalledTimes(reachesWitness ? 1 : 0);
        } finally {
          measure.mockRestore();
          spy.mockRestore();
        }
      });
    }
  }
  it('still decides the blotch case for the paid draft from precomputed witnesses', async () => {
    const spy = tie(0.002);
    try {
      const incumbent = blotch(1, 24), paid = clean(1);
      const localWitness = trigger.measureRemovalDraftDefects({ before, draft: incumbent, matte, core });
      const paidWitness = trigger.measureRemovalDraftDefects({ before, draft: paid, matte, core });
      await expect(paidPatchWins({ before, incumbent, paid, matte, core, localWitness, paidWitness, layerId: 'sticker',
        intent: 'Remove the sticker.', signal: new AbortController().signal }))
        .resolves.toMatchObject({ winner: 'paid', reason: expect.stringMatching(/^local-interior-blotch/) });
    } finally { spy.mockRestore(); }
  });
});
