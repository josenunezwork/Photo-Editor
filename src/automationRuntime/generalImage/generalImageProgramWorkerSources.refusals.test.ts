import { expect, it, vi } from 'vitest';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';

type Dispatch = NonNullable<GeneralImageWorkerPort['runLayerSource']>;

function setup(dispatch: Dispatch, taskId = 'refusals') {
  const size = { width: 16, height: 16 };
  const roi = { x: 0, y: 0, ...size };
  const data = new Uint8Array(16 * 16 * 4).fill(200);
  const alpha = new Uint8Array(16 * 16);
  alpha[8 * 16 + 8] = 255;
  const ring = computeRing(alpha, 16, 16, 2);
  const pixels = encodeGeneralImagePixels(16, 16, data)!;
  const run = createGeneralImageProgramWorkerSources({
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(), runLayerSource: dispatch,
  }, {
    source: { id: 'photo', name: 'Photo', role: 'source', ...pixels }, workingBytes: data, nativeSize: size, assets: [],
    layerSources: ['remove-mark'], sceneModel: null, taskId, signal: new AbortController().signal, dispatchGenerativeSource: vi.fn(),
  });
  const crop = { ...size, roi, data };
  return { attempt: () => run({ op: 'remove-mark', params: { inpaintQualified: false, ventGuard: false } }, crop, alpha, ring) };
}

const refusal = { kind: 'refused', sourceKind: 'op:remove-mark', reason: 'Insufficient backdrop contrast.' } as const;

it('answers an identical refused job from memory once the same refusal has been seen twice', async () => {
  const dispatch = vi.fn<Dispatch>(async () => refusal);
  const { attempt } = setup(dispatch);
  for (let i = 0; i < 5; i++) {
    await expect(attempt()).rejects.toMatchObject({ message: expect.stringContaining('Insufficient backdrop contrast.') });
  }
  // Main dispatched all five; the first two prove determinism, the other three are saved.
  expect(dispatch).toHaveBeenCalledTimes(2);
});

it('does not remember a refusal that a retry resolved', async () => {
  const dispatch = vi.fn<Dispatch>(async () => refusal).mockResolvedValueOnce(refusal);
  const { attempt } = setup(dispatch);
  await expect(attempt()).rejects.toBeDefined();
  dispatch.mockImplementationOnce(async request => ({
    kind: 'pixels', pixels: (request as { crop: { width: number; height: number; rgbaBase64: string } }).crop, summary: '', measurements: {},
  }));
  await attempt();
  await expect(attempt()).resolves.toBeDefined();
  expect(dispatch).toHaveBeenCalledTimes(2);
});

it('keeps refusals separate per task', async () => {
  const dispatch = vi.fn<Dispatch>(async () => refusal);
  for (const taskId of ['a', 'b']) {
    const { attempt } = setup(dispatch, taskId);
    await expect(attempt()).rejects.toBeDefined();
    await expect(attempt()).rejects.toBeDefined();
    await expect(attempt()).rejects.toBeDefined();
  }
  expect(dispatch).toHaveBeenCalledTimes(4);
});

it('answers a refusal from the closed deterministic table from memory on first sight', async () => {
  const dispatch = vi.fn<Dispatch>(async () => ({ ...refusal, reason: 'The available methods could not establish a supported removal.' }));
  const { attempt } = setup(dispatch);
  for (let i = 0; i < 5; i++) await expect(attempt()).rejects.toBeDefined();
  // Main dispatched twice before trusting the refusal.
  expect(dispatch).toHaveBeenCalledTimes(1);
});
