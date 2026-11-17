import { expect, it, vi } from 'vitest';
import { isSharedCodecWorkerEntry, sharedCodecWorkers } from './shared-codec-workers';

it('emits only the reviewed codec workers into the shared graph and retains module-worker options', () => {
  const plugin = sharedCodecWorkers('/repo');
  const transform = plugin.transform;
  if (typeof transform !== 'function') throw new Error('Expected transform hook');
  const emitFile = vi.fn().mockReturnValue('CODEC');
  const source = "new Worker(new URL('./exportEncode.worker.ts', import.meta.url), { type: 'module', name: 'process' });";
  const result = transform.call({ emitFile } as unknown as ThisParameterType<typeof transform>, source, '/repo/src/lib/export/encoderWorker.ts');
  expect(emitFile).toHaveBeenCalledWith({ type: 'chunk', id: '/repo/src/lib/export/exportEncode.worker.ts', name: 'codec-worker-export' });
  expect(result).toEqual({ code: "new Worker(import.meta.ROLLUP_FILE_URL_CODEC, { type: 'module', name: 'process' });", map: null });
  expect(transform.call({ emitFile } as unknown as ThisParameterType<typeof transform>, source.replace('exportEncode', 'unreviewed'), '/repo/src/lib/export/encoderWorker.ts')).toBeNull();
  expect(isSharedCodecWorkerEntry('/repo/src/lib/image/decode.worker.ts')).toBe(true);
  expect(isSharedCodecWorkerEntry('/repo/src/lib/image/other.worker.ts')).toBe(false);
});

it('shares Ask module workers and URL-based segmentation workers without bundling duplicate pixel math', () => {
  const plugin = sharedCodecWorkers('/repo');
  const transform = plugin.transform;
  if (typeof transform !== 'function') throw new Error('Expected hooks');
  const emitFile = vi.fn().mockReturnValue('PHOTO');
  const result = transform.call({ emitFile } as unknown as ThisParameterType<typeof transform>,
    "new Worker(new URL('./askPreparation.worker.ts', import.meta.url), { type: 'module' });", '/repo/src/ui/canvas/agent/partner/askPreparationWorkerFactory.ts');
  expect(result).toEqual({ code: "new Worker(import.meta.ROLLUP_FILE_URL_PHOTO, { type: 'module' });", map: null });
  expect(transform.call({ emitFile } as unknown as ThisParameterType<typeof transform>, "import workerUrl from './subjectCutout.worker?worker&url';", '/repo/src/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient.ts')).toEqual({ code: 'const workerUrl = import.meta.ROLLUP_FILE_URL_PHOTO;', map: null });
  expect(transform.call({ emitFile } as unknown as ThisParameterType<typeof transform>, "import workerUrl from './unreviewed.worker?worker&url';", '/repo/src/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient.ts')).toBeNull();
});
