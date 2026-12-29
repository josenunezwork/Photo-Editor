import { afterEach, expect, it } from 'vitest';

import { MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES, multiLayerMergeMemoryBlocked } from '@/lib/multiLayerMerge';
import { loadPhotoshop } from '@/lib/project/photoshopLoader';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { primeDeviceMemoryFromHost, resetDeviceMemoryForTests } from './deviceMemoryBudget';
import { installPlatformHost, webPlatformHost } from './host/platformHost';
import { workingRoomBytes } from './workingRoom';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

async function onMac(ramGb: number): Promise<void> {
  resetDeviceMemoryForTests();
  installPlatformHost({ ...webPlatformHost, memory: { limits: async () => ({ ok: true, value: { deviceMemoryBytes: ramGb * GIB, heapLimitBytes: 4 * GIB } }) } });
  await primeDeviceMemoryFromHost();
}

afterEach(() => {
  installPlatformHost(webPlatformHost);
  resetDeviceMemoryForTests();
});

it('keeps the browser number in a browser and on an 8 GB Mac, and grows from 16 GB up to the window and the format', () => {
  const rooms = (web: number, most?: number) => [null, 8, 16, 24, 64, 512].map((ram) => workingRoomBytes(web, most, ram === null ? null : ram * GIB) / MIB);
  expect(rooms(512 * MIB)).toEqual([512, 512, 1024, 1536, 4096, 6144]);
  expect(rooms(1536 * MIB)).toEqual([1536, 1536, 2048, 3072, 6144, 6144]);
  expect(rooms(512 * MIB, 2048 * MIB)).toEqual([512, 512, 1024, 1536, 2048, 2048]);
});

it('merges two photos of 50 megapixels on a large Mac only', async () => {
  const blocked = () => multiLayerMergeMemoryBlocked('focus-stack', 2, 8660, 5773, workingRoomBytes(MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES));
  expect(blocked()).toBe(true);
  await onMac(8);
  expect(blocked()).toBe(true);
  await onMac(64);
  expect(blocked()).toBe(false);
});

it('gives the Photoshop reader and writer the room of the computer', async () => {
  const photoshop = await loadPhotoshop();
  const layers = ['a', 'b'].map((id) => ({ ...createRasterLayer({ id, name: id, width: 8660, height: 5773 }) }));
  const document = { ...createDocument({ name: 'large', width: 8660, height: 5773 }), layers };
  const save = () => photoshop.createPhotoshopDocument({ document, readLayerPixels: () => { throw new Error('began to read'); }, readMergedPixels: () => { throw new Error('began to read'); } });
  expect(photoshop.MAX_PHOTOSHOP_FILE_BYTES).toBe(512 * MIB);
  expect(save).toThrow('too large to export as PSD');
  await onMac(8);
  expect(photoshop.MAX_PHOTOSHOP_FILE_BYTES).toBe(512 * MIB);
  expect(save).toThrow('too large to export as PSD');
  await onMac(64);
  expect(photoshop.MAX_PHOTOSHOP_FILE_BYTES).toBe(2 * GIB - 1);
  expect(save).toThrow('began to read');
});
