import { describe, expect, it, vi } from 'vitest';
import type { Layer, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import type { WorkerMarkRemovalRequest } from './types';

// The program contract must carry `lamaCompetes` before compete may attach it (a winning Source is
// re-parsed in repair, diff, point and program-memory turns). These tests run with a contract that does.
const contractCarriesFlag = vi.hoisted(() => ({ value: true }));
vi.mock('@/lib/automation/generalImage/layerProgramContract', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/layerProgramContract')>();
  return {
    ...actual,
    parseSource: (value: unknown) => {
      const params = (value as { params?: Record<string, unknown> } | null)?.params;
      if (contractCarriesFlag.value && params && Object.hasOwn(params, 'lamaCompetes')) {
        const { lamaCompetes, ...rest } = params;
        const parsed = actual.parseSource({ ...(value as object), params: rest });
        return parsed && typeof lamaCompetes === 'boolean' ? parsed : null;
      }
      return actual.parseSource(value);
    },
  };
});

const { proposeLayerCandidates } = await import('./compete');
const { opSourcePlugin } = await import('./opSource');

type PatchLayer = Extract<Layer, { kind: 'patch' }>;
const markLayer = (source: Source, detail: PatchLayer['detail'] = 'none'): PatchLayer =>
  ({ id: 'mark', kind: 'patch', where: { part: 'mark' }, source, detail });
const measured = (proposals: ReturnType<typeof proposeLayerCandidates>) =>
  proposals.find(proposal => proposal.id === 'mark:remove-mark');
const flag = (source: Source | undefined) =>
  source && 'op' in source ? (source.params as Record<string, unknown>).lamaCompetes : undefined;
const all = { inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true } as const;

describe('measured removal skips its embedded LaMa only when inpaint:lama competes', () => {
  it('flags the measured removal when LaMa is pushed after it (prioritised order)', () => {
    const proposals = proposeLayerCandidates(markLayer({ inpaint: 'donor' }), { ...all, prioritizeMeasuredRemoval: true });
    expect(proposals.some(proposal => proposal.sourceKind === 'inpaint:lama')).toBe(true);
    expect(flag(measured(proposals)?.source)).toBe(true);
  });

  it('flags the measured removal when LaMa was pushed before it', () => {
    const proposals = proposeLayerCandidates(markLayer({ inpaint: 'lama' }), all);
    expect(flag(measured(proposals)?.source)).toBe(true);
  });

  it('leaves the flag off when LaMa is unavailable, refused, or crowded out by the cap', () => {
    for (const options of [
      { ...all, inpaintLamaAvailable: false },
      { ...all, refusedSourceKinds: new Set(['inpaint:lama']) },
      { ...all, prioritizeMeasuredRemoval: true, maxCandidates: 2 },
    ]) {
      const proposals = proposeLayerCandidates(markLayer({ fill: 'match-ring' }), options);
      expect(proposals.some(proposal => proposal.sourceKind === 'inpaint:lama')).toBe(false);
      expect(measured(proposals)).toBeDefined();
      expect(flag(measured(proposals)?.source)).toBeUndefined();
    }
  });

  it('never flags while the program contract cannot carry it, so every proposal still parses', async () => {
    const { parseSource } = await import('@/lib/automation/generalImage/layerProgramContract');
    contractCarriesFlag.value = false;
    try {
      const proposals = proposeLayerCandidates(markLayer({ inpaint: 'lama' }), all);
      expect(measured(proposals)).toBeDefined();
      expect(flag(measured(proposals)?.source)).toBeUndefined();
      for (const proposal of proposals) expect(parseSource(proposal.source)).not.toBeNull();
    } finally {
      contractCarriesFlag.value = true;
    }
  });
});

describe('the unmix-first measured removal keeps a slot beside LaMa', () => {
  it.each([
    ['planned remove-mark', { op: 'remove-mark', params: {} }],
    ['planned match-ring fill', { fill: 'match-ring' }],
  ] as const)('%s with preserve-hf: measured removal takes the no-hf re-render slot', (_name, source) => {
    const proposals = proposeLayerCandidates(markLayer(source as Source, 'preserve-hf'), all);
    expect(proposals).toHaveLength(4);
    expect(proposals.map(proposal => proposal.label)).toEqual(['A', 'B', 'C', 'D']);
    expect(proposals.some(proposal => proposal.sourceKind === 'inpaint:lama')).toBe(true);
    expect(measured(proposals)).toBeDefined();
    expect(flag(measured(proposals)?.source)).toBe(true);
    expect(proposals.some(proposal => proposal.id === 'mark:no-hf-detail')).toBe(false);
  });

  it('keeps the no-hf re-render when LaMa does not compete', () => {
    const proposals = proposeLayerCandidates(markLayer({ fill: 'match-ring' }, 'preserve-hf'), { ...all, inpaintLamaAvailable: false });
    expect(proposals.some(proposal => proposal.id === 'mark:no-hf-detail')).toBe(true);
  });
});

describe('op:remove-mark forwards lamaCompetes to the worker', () => {
  const width = 48, height = 48;
  const data = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i++) {
    const x = i % width, y = Math.floor(i / width);
    const v = (x * 7 + y * 13) % 90 + 80;
    data.set([v, 255 - v, (v * 3) % 255, 255], i * 4);
    if (x >= 18 && x < 30 && y >= 18 && y < 30) alpha[i] = 255;
  }
  const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data };
  const ring = computeRing(alpha, width, height, 12);
  const run = async (params: Record<string, unknown>) => {
    const runWorkerMarkRemoval = vi.fn(async (_req: WorkerMarkRemovalRequest) => crop);
    await opSourcePlugin.execute({ op: 'remove-mark', params: { left: 0, top: 0, right: 10_000, bottom: 10_000, ...params } },
      crop, alpha, ring, { runWorkerMarkRemoval });
    return runWorkerMarkRemoval.mock.calls[0]![0];
  };

  it('passes the flag only when set', async () => {
    expect((await run({ lamaCompetes: true })).lamaCompetes).toBe(true);
    expect(await run({})).not.toHaveProperty('lamaCompetes');
    expect(await run({ lamaCompetes: false })).not.toHaveProperty('lamaCompetes');
  });
});
