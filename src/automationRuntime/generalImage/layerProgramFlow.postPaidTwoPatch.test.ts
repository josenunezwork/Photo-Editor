import { expect, it } from 'vitest';
import type { Doubt, Layer, LayerProgram, Raster, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LayerProgramExecutionResult } from '@/lib/automation/generalImage/layerProgramRunner';
import { postPaidMechanismFence, postPaidMechanismFinding, postPaidZoneKept } from './layerProgramFlow';

// A compound request with two paid generative patches (a removal plus an added object) and a recolour on a third,
// non-paid layer. A leftover on that third layer may still take the one $0 mechanism rung; the zone it must keep is the
// union of both paid patches' written alphas. Synthetic pixels only.
const size = { width: 64, height: 48 };
type PixelRect = { x: number; y: number; width: number; height: number };
const paidA: Layer = { id: 'p1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { generative: 'fill' } } as unknown as Layer;
const paidB: Layer = { id: 'p2', kind: 'patch', where: { part: 's2' }, detail: 'none', source: { generative: 'add a mug' } } as unknown as Layer;
const recolor: Layer = { id: 'c1', kind: 'adjust', where: { part: 's3' } } as unknown as Layer;
// A local touch-up laid over the first paid patch: inside that paid lineage.
const overA: Layer = { id: 't1', kind: 'patch', where: { part: 's1' }, detail: 'none', over: 'p1', source: { inpaint: 'donor' } } as unknown as Layer;

const program = (pre: readonly Layer[]): LayerProgram => ({
  programId: 'prog', sourceSha256: 'sha', steerEpoch: 0, intent: [], queries: [], pre, reframe: null, post: [], attempts: [],
});
// Written alpha: a ring-free rectangle with one hole, so "written" is not the whole roi.
const patch = (layerId: string, roi: PixelRect) => {
  const alpha = new Uint8Array(roi.width * roi.height).fill(200);
  alpha[roi.width + 1] = 0;
  return { section: 'pre' as const, layerId, roi, sourceSize: size, alpha };
};
const roiA = { x: 4, y: 6, width: 10, height: 8 };
const roiB = { x: 40, y: 30, width: 12, height: 9 };
const draft = (patches: readonly ReturnType<typeof patch>[]) =>
  ({ retainedPatches: patches, reframeFrame: null }) as unknown as LayerProgramExecutionResult;
const doubtOn = (layerId: string): Doubt => ({ findingId: 'f1', layerId, primitive: 'surface', about: 'what', box: null,
  from: 'review', gating: true, repairable: true, note: 'old finish left on the handle' });
const verdict = (layerId: string): Verdict => ({ state: 'partial', doubts: [doubtOn(layerId)] });
const raster = (): Raster => {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < data.length; i++) data[i] = (i * 13) % 251;
  return { width: size.width, height: size.height, data } as Raster;
};
const writtenPixels = (p: ReturnType<typeof patch>) => {
  const out: number[] = [];
  for (let i = 0; i < p.alpha.length; i++) if (p.alpha[i]) out.push((p.roi.y + Math.floor(i / p.roi.width)) * size.width + p.roi.x + i % p.roi.width);
  return out;
};

it('two paid patches: a leftover on a third layer is offered the mechanism rung with the union zone', () => {
  const a = patch('p1', roiA), b = patch('p2', roiB);
  const found = postPaidMechanismFinding(verdict('c1'), program([paidA, paidB, recolor]), draft([a, b]), size);
  expect(found, 'postPaidMechanismFinding reached the two-patch path and returned a refinement').not.toBeNull();
  expect(found!.mechanism).toBe(true);
  expect(found!.paidLayerId).toBe('p1');
  expect(found!.zone.roi).toEqual({ x: 4, y: 6, width: 48, height: 33 });
  const fence = postPaidMechanismFence(found!.zone, size);
  const paidPixels = [...writtenPixels(a), ...writtenPixels(b)];
  // Every paid pixel is in the zone (fence 0), and nothing else is (the gap and each patch's hole stay writable).
  expect(paidPixels.every(at => fence[at] === 0)).toBe(true);
  expect(fence.filter(v => v === 0).length).toBe(paidPixels.length);
  const hole = (roiA.y + 1) * size.width + roiA.x + 1;
  expect(fence[hole]).toBe(255);
  // A candidate that changes one pixel in either paid zone is refused; one outside both is kept.
  const prior = raster();
  for (const at of [writtenPixels(a)[5]!, writtenPixels(b).at(-1)!]) {
    const candidate = { ...prior, data: prior.data.slice() };
    candidate.data[at * 4 + 1] ^= 1;
    expect(postPaidZoneKept(prior, candidate, found!.zone)).toBe(false);
  }
  const outside = { ...prior, data: prior.data.slice() };
  outside.data[(30 * size.width + 20) * 4] ^= 1;
  outside.data[hole * 4] ^= 1;
  expect(postPaidZoneKept(prior, outside, found!.zone)).toBe(true);
  console.info('postPaidMechanismFinding two-patch refinements: 1');
});

it('two paid patches: a finding inside either paid lineage still gets no mechanism rung', () => {
  const patches = [patch('p1', roiA), patch('p2', roiB), patch('t1', roiA)];
  const pre = [paidA, paidB, overA, recolor];
  expect(postPaidMechanismFinding(verdict('p2'), program(pre), draft(patches), size)).toBeNull();
  expect(postPaidMechanismFinding(verdict('p1'), program(pre), draft(patches), size)).toBeNull();
  expect(postPaidMechanismFinding(verdict('t1'), program(pre), draft(patches), size)).toBeNull();
  // A paid patch the draft did not retain on the working grid leaves its zone unknown: no rung.
  expect(postPaidMechanismFinding(verdict('c1'), program(pre), draft([patch('p1', roiA)]), size)).toBeNull();
});

it('one paid patch: the refinement is the one main returned (same roi and alpha)', () => {
  const a = patch('p1', roiA);
  const found = postPaidMechanismFinding(verdict('c1'), program([paidA, recolor]), draft([a]), size);
  expect(found).not.toBeNull();
  expect(found!.paidLayerId).toBe('p1');
  expect(found!.zone.roi).toBe(a.roi);
  expect(found!.zone.alpha).toBe(a.alpha);
  expect(found!.box).toEqual({ x: 0, y: 0, width: size.width, height: size.height });
  expect(postPaidMechanismFinding(verdict('p1'), program([paidA, recolor]), draft([a]), size)).toBeNull();
  expect(postPaidMechanismFinding(verdict('c1'), program([recolor]), draft([]), size)).toBeNull();
});
