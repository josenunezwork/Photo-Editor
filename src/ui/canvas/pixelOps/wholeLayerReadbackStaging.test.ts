import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { WholeLayerFilterWorkerHost } from './wholeLayerFilterWorkerHost';
import { commitWholeLayerPixelOpTransaction, WholeLayerPixelOpIntegrityError } from './wholeLayerPixelOpTransaction';
import { stageWholeLayerReadbackForWorker } from './wholeLayerReadbackStaging';

function readback(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 1) data[i] = (i * 2654435761) >>> 24;
  return { width, height, data };
}

const sha = (bytes: ArrayBufferView) => createHash('sha256')
  .update(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)).digest('hex');

/** Records what a job posts, and moves the transfer list the way a real Worker does. */
class TransferringWorker {
  received: ArrayBuffer[] = [];

  addEventListener(): void { /* no reply is needed */ }

  removeEventListener(): void { /* no reply is needed */ }

  postMessage(_message: unknown, transfer: Transferable[] = []): void {
    for (const buffer of transfer) this.received.push(structuredClone(buffer as ArrayBuffer, { transfer: [buffer] }));
  }

  terminate(): void { /* nothing to stop */ }
}

describe('staging a full-layer readback for the filter worker', () => {
  it('makes no copy: the worker gets the readback\'s own buffer, byte for byte', () => {
    const pixels = readback(640, 480);
    const buffer = pixels.data.buffer;
    const before = sha(pixels.data);

    const staged = stageWholeLayerReadbackForWorker(pixels);

    // Same allocation, so zero bytes copied on the main thread (the old duplicate was the whole layer).
    expect(staged.pixels.buffer).toBe(buffer);
    expect(staged.pixels.byteLength).toBe(640 * 480 * 4);
    expect({ width: staged.width, height: staged.height, byteLength: staged.byteLength })
      .toEqual({ width: 640, height: 480, byteLength: 640 * 480 * 4 });
    expect(sha(staged.pixels)).toBe(before);
  });

  it('leaves nothing of the layer on the main thread once the job is posted', () => {
    const pixels = readback(64, 32);
    const expectedSha = sha(pixels.data);
    const staged = stageWholeLayerReadbackForWorker(pixels);
    const worker = new TransferringWorker();
    const host = new WholeLayerFilterWorkerHost(() => worker as unknown as Worker);

    void host.run({
      identity: host.nextIdentity('doc', 'layer', 1),
      method: 'median',
      params: {},
      width: staged.width,
      height: staged.height,
      pixels: staged.pixels,
    });

    // One buffer crossed, with the readback's exact bytes; the main thread's views are empty.
    expect(worker.received).toHaveLength(1);
    expect(sha(new Uint8Array(worker.received[0]!))).toBe(expectedSha);
    expect(pixels.data.byteLength).toBe(0);
    expect(staged.pixels.byteLength).toBe(0);
    // The size check on the worker's reply still has the number it needs.
    expect(staged.byteLength).toBe(64 * 32 * 4);
    host.dispose();
  });

  it('copies only the view when the readback does not own its whole buffer', () => {
    const backing = new Uint8Array(4 + 2 * 2 * 4);
    backing.forEach((_, i) => { backing[i] = i; });
    const view = { width: 2, height: 2, data: backing.subarray(4) };

    const staged = stageWholeLayerReadbackForWorker(view);

    expect(staged.pixels.buffer).not.toBe(backing.buffer);
    expect(staged.pixels.buffer.byteLength).toBe(16);
    expect(Array.from(staged.pixels)).toEqual(Array.from(view.data));
  });
});

describe('a whole-layer commit whose readback was handed to the worker', () => {
  const expected = { width: 1, height: 1, data: Uint8Array.from([3, 5, 7, 255]) };
  const base = {
    backupId: 'backup', finalId: 'final', layerId: 'layer-1', expectedDocumentId: 'doc-1', expectedRevision: 8,
    original: null, expected,
    copyLayer: () => true, upload: () => undefined, restoreLayer: () => true, disposeBackup: () => undefined,
    uploadAndVerify: () => true,
  };

  it('confirms a rollback on the GPU without any CPU readback', () => {
    let readbacks = 0;
    expect(() => commitWholeLayerPixelOpTransaction({
      ...base,
      readback: () => { readbacks += 1; return expected; },
      verifyRollback: () => true,
      commit: () => null,
    })).toThrow('Could not confirm the whole-layer operation history commit.');
    expect(readbacks).toBe(0);
  });

  it('fails closed when neither a GPU check nor an original readback can confirm the rollback', () => {
    expect(() => commitWholeLayerPixelOpTransaction({
      ...base,
      readback: () => expected,
      commit: () => null,
    })).toThrow(WholeLayerPixelOpIntegrityError);
  });
});
