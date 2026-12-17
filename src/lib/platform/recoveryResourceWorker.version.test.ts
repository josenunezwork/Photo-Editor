import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  decodeRecoveryPixelResourceAsync,
  encodeRecoveryPixelResourceAsync,
  resetRecoveryResourceWorkerClient,
  setRecoveryResourceWorkerFactoryForTests,
  type RecoveryResourceWorkerLike,
} from './recoveryResourceClient';
import { encodeRecoveryPixelResource, RECOVERY_RESOURCE_RECORD_VERSION } from './recoveryResourceCodec';
import type { RecoveryResourceWorkerRequest, RecoveryResourceWorkerResponse } from './recoveryResourceWorkerProtocol';

type ScopeHandler = ((event: MessageEvent<RecoveryResourceWorkerRequest>) => void) | null;

/** Loads the real `recoveryResource.worker.ts` against a fake worker scope and bridges it with structured clones. */
async function mountRealWorker(): Promise<RecoveryResourceWorkerLike> {
  const scope: { onmessage: ScopeHandler; postMessage: (message: RecoveryResourceWorkerResponse, transfer?: Transferable[]) => void } = {
    onmessage: null,
    postMessage: () => undefined,
  };
  vi.stubGlobal('self', scope);
  vi.resetModules();
  await import('./recoveryResource.worker');
  const handler = scope.onmessage;
  if (!handler) throw new Error('worker did not install onmessage');
  const worker: RecoveryResourceWorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(request, transfer = []) {
      const cloned = structuredClone(request, { transfer });
      scope.postMessage = (response, responseTransfer = []) => {
        const clonedResponse = structuredClone(response, { transfer: responseTransfer });
        queueMicrotask(() => worker.onmessage?.({ data: clonedResponse } as MessageEvent<RecoveryResourceWorkerResponse>));
      };
      handler({ data: cloned } as MessageEvent<RecoveryResourceWorkerRequest>);
    },
    terminate: vi.fn(),
  };
  return worker;
}

function halfPixels(width: number, height: number): Uint8Array {
  const data = new Uint16Array(width * height * 4);
  for (let i = 0; i < data.length; i += 1) data[i] = 0x3000 + i * 7;
  return new Uint8Array(data.buffer);
}

describe('recovery resource worker bridge keeps recordVersion (review F3)', () => {
  afterEach(() => {
    resetRecoveryResourceWorkerClient();
    vi.unstubAllGlobals();
  });

  it('encode through the worker stamps rgba16f-half with recordVersion 1 and leaves rgba8 unversioned', async () => {
    const worker = await mountRealWorker();
    setRecoveryResourceWorkerFactoryForTests(() => worker);
    const deep = await encodeRecoveryPixelResourceAsync({ kind: 'rgba16f-half', width: 4, height: 2, pixels: halfPixels(4, 2) });
    expect(deep.format).toBe('rgba16f-half');
    expect(deep.recordVersion).toBe(RECOVERY_RESOURCE_RECORD_VERSION);
    const legacy = await encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 4, height: 2, pixels: new Uint8Array(32).fill(7) });
    expect('recordVersion' in legacy).toBe(false);
    expect(legacy).toEqual(encodeRecoveryPixelResource({ kind: 'rgba8', width: 4, height: 2, pixels: new Uint8Array(32).fill(7) }));
  });

  it('decode through the worker refuses an unknown recordVersion and accepts v1 and legacy rows', async () => {
    const worker = await mountRealWorker();
    setRecoveryResourceWorkerFactoryForTests(() => worker);
    const encoded = encodeRecoveryPixelResource({ kind: 'rgba16f-half', width: 4, height: 2, pixels: halfPixels(4, 2) });
    const row = {
      contentHash: encoded.contentHash,
      format: encoded.format,
      width: encoded.width,
      height: encoded.height,
      rawByteLength: encoded.rawByteLength,
      compression: encoded.compression,
      compressedChecksum: encoded.compressedChecksum,
    };
    expect(await decodeRecoveryPixelResourceAsync({ ...row, recordVersion: 2, compressed: encoded.compressed!.slice() })).toBeNull();
    const ok = await decodeRecoveryPixelResourceAsync({ ...row, recordVersion: 1, compressed: encoded.compressed!.slice() });
    expect(ok?.data).toEqual(halfPixels(4, 2));
    const legacy = encodeRecoveryPixelResource({ kind: 'rgba8', width: 4, height: 2, pixels: new Uint8Array(32).fill(9) });
    const legacyDecoded = await decodeRecoveryPixelResourceAsync({
      contentHash: legacy.contentHash, format: legacy.format, width: 4, height: 2, rawByteLength: legacy.rawByteLength,
      compression: legacy.compression, compressedChecksum: legacy.compressedChecksum, compressed: legacy.compressed!.slice(),
    });
    expect(legacyDecoded?.data).toEqual(new Uint8Array(32).fill(9));
  });
});
