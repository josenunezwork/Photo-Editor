import { expect, it, vi } from 'vitest';
import { isSharedCodecWorkerEntry, sharedCodecWorkers, sharedCodecWorkersInWorkerPass } from './shared-codec-workers';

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

it('keeps reviewed photo workers out of the worker pass so no unreferenced IIFE copy is emitted', () => {
  const transform = sharedCodecWorkersInWorkerPass('/repo').transform;
  if (typeof transform !== 'function') throw new Error('Expected transform hook');
  const error = vi.fn((message: string) => { throw new Error(message); });
  const context = { error } as unknown as ThisParameterType<typeof transform>;
  const caller = '/repo/src/lib/automation/generalImage/pixelPreparationClient.ts';
  const result = transform.call(context, "try { worker = new Worker(new URL('./pixelPreparation.worker.ts', import.meta.url), { type: 'module' }); } catch { fallback(); }", caller);
  expect(result).toEqual({ code: "try { worker = new Worker((() => { throw new Error('Photo workers start from the page.'); })(), { type: 'module' }); } catch { fallback(); }", map: null });
  expect(() => new Function('fallback', `let worker; ${(result as { code: string }).code} return worker;`)(() => undefined)).not.toThrow();
  expect(transform.call(context, "new Worker(new URL('./unreviewed.worker.ts', import.meta.url), { type: 'module' });", caller)).toBeNull();
  expect(() => transform.call(context, "import workerUrl from './subjectCutout.worker?worker&url';", '/repo/src/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient.ts')).toThrow(/inside a worker/);
});
