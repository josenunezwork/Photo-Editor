import { afterEach, expect, it } from 'vitest';

import * as client from './recoveryResourceClient';
import * as inWorker from './recoveryResourceInWorker';

afterEach(() => client.resetRecoveryResourceWorkerClient());

const noise = Uint8Array.from({ length: 16 * 16 * 4 }, (_, i) => (i * 7919 + (i >> 3) * 104729) % 251), plain = new Uint8Array(16 * 16 * 4).fill(9);

it('stores and reads the same bytes as the client whose workers cannot start', async () => {
  client.setRecoveryResourceWorkerFactoryForTests(() => { throw new Error('Photo workers start from the page.'); });
  for (const pixels of [noise, plain]) {
    const input = { kind: 'rgba8', width: 16, height: 16, pixels } as const;
    const stored = await inWorker.encodeRecoveryPixelResourceAsync(input);
    expect(stored).toEqual(await client.encodeRecoveryPixelResourceAsync(input));
    expect(stored.compressed!.buffer).not.toBe(pixels.buffer);
    const row = { ...stored, compressed: stored.compressed! };
    expect(await inWorker.decodeRecoveryPixelResourceAsync(row)).toEqual(await client.decodeRecoveryPixelResourceAsync(row));
    expect((await inWorker.decodeRecoveryPixelResourceAsync(row))!.data).toEqual(pixels);
    expect(await inWorker.decodeRecoveryPixelResourceAsync({ ...row, contentHash: 'other' })).toBeNull();
  }
});
