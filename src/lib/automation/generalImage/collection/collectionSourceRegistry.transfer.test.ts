import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

const calls: Array<{ input: { rgba: Uint8Array }; transfer: Transferable[] | undefined }> = [];
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({
  preparePixelsInWorker: vi.fn(async (input: { rgba: Uint8Array; width: number; height: number }, transfer?: Transferable[]) => {
    calls.push({ input, transfer });
    return encodeRgba8Png({ width: input.width, height: input.height, data: input.rgba });
  }),
}));
const { CollectionSourceRegistry } = await import('./collectionSourceRegistry');

describe('collection staging hands its pixel buffer to the worker', () => {
  it('passes the decoded raster buffer as the transfer list', async () => {
    const registry = new CollectionSourceRegistry();
    const data = new Uint8Array([201, 99, 31, 255, 111, 88, 55, 255]);
    const file = new File([Uint8Array.from(encodeRgba8Png({ width: 2, height: 1, data })).buffer], 'a.png', { type: 'image/png' });
    const [entry] = await registry.census([{ memberId: 'm', ordinal: 0, file }], { isCurrent: () => true });
    if (!entry || entry.status === 'failed') throw new Error('fixture-intake');
    (await registry.stage('m', entry.descriptor, { isCurrent: () => true })).release();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.transfer).toEqual([calls[0]!.input.rgba.buffer]);
  });
});
