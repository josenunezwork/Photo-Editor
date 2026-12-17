// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { isModelStartFailure, modelStartError } from '@/lib/segmentation/modelStart';
import { LocalUpscaleWorkerClient, type UpscaleWorkerLike } from './localUpscaleRuntime';

function client() {
  const workers: UpscaleWorkerLike[] = [];
  const create = vi.fn(() => {
    const worker: UpscaleWorkerLike = { onmessage: null, onerror: null, onmessageerror: null, postMessage: vi.fn(), terminate: vi.fn() };
    workers.push(worker);
    return worker;
  });
  const same = () => new URL('/litert-wasm/', location.href).href;
  return { upscaler: new LocalUpscaleWorkerClient(create, same, () => new URL('/model.tflite', location.href).href), workers, create };
}
const image = () => ({ width: 2, height: 2, data: new Uint8Array(16) });

it('ends an upscale with the reason when its worker could not start, and starts a new worker for the next one', async () => {
  const { upscaler, workers, create } = client();
  const pending = upscaler.upscaleRgba(image(), { width: 4, height: 4 }, new AbortController().signal);
  workers[0]!.onerror!({ message: modelStartError('failed', 'Failed to fetch dynamically imported module').message } as ErrorEvent);
  await expect(pending).rejects.toSatisfy(isModelStartFailure);
  expect(workers[0]!.terminate).toHaveBeenCalled();
  void upscaler.upscaleRgba(image(), { width: 4, height: 4 }, new AbortController().signal).catch(() => undefined);
  expect(create).toHaveBeenCalledTimes(2);
});

it('keeps a crash after the start a plain failure', async () => {
  const { upscaler, workers } = client();
  const pending = upscaler.upscaleRgba(image(), { width: 4, height: 4 }, new AbortController().signal);
  workers[0]!.onerror!({ message: 'Uncaught RangeError' } as ErrorEvent);
  await expect(pending).rejects.toThrow('The upscale worker failed.');
});
