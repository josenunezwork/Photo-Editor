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
