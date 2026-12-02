import { expect, it, vi } from 'vitest';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';

type Dispatch = NonNullable<GeneralImageWorkerPort['runLayerSource']>;

it('shares local worker promises across plain and competition renders, without crossing request or abort boundaries', async () => {
  const size = { width: 32, height: 24 };
  const roi = { x: 0, y: 0, ...size };
  const data = Uint8Array.from({ length: size.width * size.height * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : Math.floor(i / (size.width * 4)) % 8 < 4 ? 80 : 180);
  const pixels = encodeGeneralImagePixels(size.width, size.height, data)!;
  const crop = { ...size, roi, data };
  const alpha = new Uint8Array(size.width * size.height);
  alpha.fill(255, 100, 135);
  const ring = computeRing(alpha, size.width, size.height, 4);
  const task = new AbortController();
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const dispatch = vi.fn<Dispatch>(async request => {
    await blocked;
    return { kind: 'pixels', pixels: 'crop' in request ? request.crop : pixels, summary: 'Local patch.', measurements: {} };
  });
  const start = (taskId: string) => createGeneralImageProgramWorkerSources({
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(), runLayerSource: dispatch,
  }, {
    source: { id: 'source', name: 'Photograph', role: 'source', ...pixels },
    workingBytes: data, nativeSize: size, assets: [], layerSources: ['lama', 'remove-mark'], sceneModel: null,
    taskId, signal: task.signal, dispatchGenerativeSource: vi.fn(),
  });
  const run = start('one');
  const competition = run.forCompetition!();
  const lama = { inpaint: 'lama' } as const;
  const simultaneous = Promise.all([run(lama, crop, alpha, ring), competition(lama, crop, alpha.slice(), ring)]);
  await vi.waitFor(() => expect(dispatch).toHaveBeenCalledOnce());
  release();
  const [first, second] = await simultaneous;
  expect(dispatch).toHaveBeenCalledOnce();
  expect(first.data).not.toBe(second.data);
  expect(first.data).toEqual(second.data);
  first.data[0] = 0;
  expect((await run(lama, crop, alpha, ring)).data).toEqual(second.data);
  expect(dispatch).toHaveBeenCalledOnce();
  console.log('memoizeWorkerSources duplicate requests=3 workerCalls=1 duplicateWorkerCalls=0');

  const otherMask = alpha.slice();
  otherMask[120] = 0;
  await run(lama, crop, otherMask, ring);
  const otherCrop = { ...crop, data: crop.data.slice() };
  otherCrop.data[0] = 124;
  await run(lama, otherCrop, alpha, ring);
  await run({ op: 'remove-mark', params: { ventGuard: true } }, crop, alpha, ring);
  await start('two')(lama, crop, alpha, ring);
  await run(lama, crop, alpha, ring, undefined, new AbortController().signal);
  expect(dispatch.mock.calls.map(([request]) => [request.taskId, request.kind])).toEqual([
    ['one', 'lama'], ['one', 'lama'], ['one', 'lama'], ['one', 'remove-mark'], ['two', 'lama'], ['one', 'lama'],
  ]);
  task.abort();
  await expect(run(lama, crop, alpha, ring)).rejects.toMatchObject({ name: 'AbortError' });
  expect(dispatch).toHaveBeenCalledTimes(6);
  console.log('memoizeWorkerSources isolation reached=6 triggered=5 adversarialRejected=1');
});
