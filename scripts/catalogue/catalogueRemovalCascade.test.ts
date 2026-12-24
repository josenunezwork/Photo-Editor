import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { classifyPatchFeasibility } from '@/lib/automation/generalImage/feasibilityClassifier';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { SingleCallPayload } from '../engine-eval/imggenCoreFlowPilot';
import { outsideWrites } from '../engine-eval/removalMaskAtlas';
import { routeCatalogueRemoval } from './catalogueRemovalCascade';

const execute = promisify(execFile);
const pixel: Raster = { width: 1, height: 1, data: Uint8Array.of(10, 20, 30, 255) };
const feasible = classifyPatchFeasibility({ sourceLongest: 800 });
const impossible = classifyPatchFeasibility({ sourceLongest: 320, enlargement: 3 });

it.each([
  ['Class H', impossible, true, true, true, []],
  ['sibling pass', feasible, true, true, true, ['sibling']],
  ['local pass', feasible, false, true, true, ['sibling', 'cohort']],
  ['local-only hold', feasible, false, false, null, ['sibling', 'cohort']],
  ['paid pass', feasible, false, false, true, ['sibling', 'cohort', 'clean-plate']],
  ['paid rubric hold', feasible, false, false, false, ['sibling', 'cohort', 'clean-plate']],
] as const)('%s executes only the allowed stages in order', async (_name, feasibility, sibling, local, paid, expected) => {
  const stepped: string[] = [];
  const stage = (name: string, accept: boolean | null) => async () => {
    stepped.push(name);
    return { draft: pixel, accepted: accept === true };
  };
  const result = await routeCatalogueRemoval(feasibility, {
    sibling: stage('sibling', sibling), local: stage('cohort', local),
    paid: paid === null ? undefined : stage('clean-plate', paid),
  });
  const selected = impossible === feasibility ? null : sibling ? 'sibling' : local ? 'cohort' : paid ? 'clean-plate' : null;
  expect(stepped).toEqual(expected);
  expect(Object.keys(result.decision.attempts)).toEqual(expected);
  expect(result.decision).toMatchObject({ selected, status: selected ? 'completed'
    : feasibility === impossible ? 'needs-clean-source' : 'review' });
  if (selected) expect(result.draft).toBe(pixel);
  if (feasibility === impossible) expect(result.draft).toBeUndefined();
});

it('leaves the clean-plate stage untouched on an invalid local result', async () => {
  const paid = vi.fn(async () => ({ draft: pixel, accepted: true }));
  await expect(routeCatalogueRemoval(feasible, {
    sibling: async () => ({}), local: async () => { throw new Error('Locked pixels changed.'); }, paid,
  })).rejects.toThrow('Locked pixels changed.');
  expect(paid).not.toHaveBeenCalled();
});

const mainFlags = ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/consistencyCli.ts',
  '--input', 'development-input', '--out', 'new-output', '--remove-shared-overlay', '--text-census', 'census.json',
  '--text-artwork', 'example-text', '--cohort-mask-engine', 'local-test'];

it.concurrent.each([
  [['--paid'], 'require --class-cascade'],
  [['--paid', '--spend-cap', '0.05'], 'require --class-cascade'],
  [['--no-paid'], 'require --class-cascade'],
  [['--class-cascade', '--no-paid', '--spend-cap', '0.05'], 'cannot be combined'],
  [['--paid-batch'], 'requires --class-cascade'],
  [['--class-cascade', '--paid-batch', '--no-paid'], 'cannot be combined'],
  [['--class-cascade', '--paid', '--spend-cap', '3.001'], 'spend cap must be within'],
  [['--class-cascade', '--spend-cap', '3.001'], 'spend cap must be within'],
])('keeps paid admission capped and tied to the cascade for %j', async (flags, error) => {
  await expect(execute(process.execPath, [...mainFlags, ...flags], { timeout: 20_000 })).rejects.toThrow(error);
});

it.each([
  ['empty then success', 'empty', false, 500_000, 2],
  ['two empties', 'empty', true, 500_000, 2],
  ['safety', 'safety', false, 500_000, 1],
  ['upper-bound', 'upper-bound', false, 500_000, 1],
  ['zero', 'zero', false, 500_000, 1],
  ['cap', 'empty', false, 150_000, 1],
] as const)('clean-plate retry: %s', async (_name, mode, twice, cap, dispatches) => {
  const { tryCleanPlate } = await import('./catalogueRemovalCascade');
  const { openCleanPlateLedger } = await import('./generatedCleanPlateSpend');
  await mkdir('.tmp', { recursive: true });
  const dir = await mkdtemp(join(process.cwd(), '.tmp', 'cascade-retry-'));
  const ledger = await openCleanPlateLedger(join(dir, 'spend.jsonl'), cap);
  const native: Raster = { width: 180, height: 180, data: new Uint8Array(180 * 180 * 4) };
  const permission = new Uint8Array(180 * 180);
  for (let y = 0; y < 180; y++) for (let x = 0; x < 180; x++) {
    const i = y * 180 + x; const tone = y % 10 < 4 ? 48 : 196;
    native.data.set([tone, tone, tone, 255], i * 4);
    if (x >= 65 && x < 95 && y >= 65 && y < 95) permission[i] = 255;
  }
  const send = vi.fn(async (payload: SingleCallPayload) => {
    if (send.mock.calls.length === 1 || twice) return { ok: false, errorClass: 'invalid-envelope' as const,
      costStatus: mode === 'upper-bound' ? 'upper-bound' as const : 'actual' as const,
      chargedMicros: mode === 'zero' ? 0 : 32_547, ...(mode === 'safety' ? { finishReason: 'IMAGE_SAFETY' } : {}) };
    return { ok: true, mimeType: 'image/png' as const, imageBase64: payload.sourcePngBase64, chargedMicros: 51_357, costStatus: 'actual' as const };
  });
  const generate: typeof ledger.generate = (id, quote, payload, _dispatch, options) => ledger.generate(id, quote, payload, send, options);
  const leaves = { why: undefined, ask: async () => true, ended: async () => undefined, unusable: vi.fn() };
  try {
    const result = await tryCleanPlate('v2-catalogue-mask-0534', {
      ground: { native, working: native },
      support: { ink: { rgb: [215, 30, 80], opacity: 0.7 }, protectedPixels: new Uint8Array(permission.length), footprint: permission },
      atlas: { limit: permission, work: permission, workProtected: new Uint8Array(permission.length) },
      matte: { roi: { x: 0, y: 0, width: 180, height: 180 }, alpha: permission, band: permission.map(value => value ? 0 : 255), reliable: true },
    }, async () => ({ ...ledger, generate }), 'auto', leaves);
    // Only an answer with a picture that gave no draft is said to be unusable here; the ledger says it of the others.
    expect(leaves.unusable).toHaveBeenCalledTimes(dispatches === 2 && !twice && !result.draft ? 1 : 0);
    expect(send).toHaveBeenCalledTimes(dispatches);
    expect(ledger.snapshot().attempted).toBe(dispatches);
    if (dispatches === 2) {
      expect(ledger.snapshot().settledMicros).toBe(twice ? 65_094 : 83_904);
      const evidence = result.evidence as { spend?: { attempts: unknown[] }; attempts?: unknown[] };
      expect(evidence.spend?.attempts ?? evidence.attempts).toHaveLength(2);
    }
    if (result.draft) expect(outsideWrites(native, result.draft, permission)).toBe(0);
  } finally { await ledger.close(); await rm(dir, { recursive: true, force: true }); }
});
