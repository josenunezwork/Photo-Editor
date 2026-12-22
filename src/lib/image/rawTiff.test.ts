import { describe, expect, it } from 'vitest';

import { writeSyntheticDng } from './rawDng.testFixture';
import { isUnreadableRawTiff } from './rawTiff';

/** A little-endian TIFF head whose first image names `make`, as camera makers' own software writes it. */
function tiffFrom(make: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(64);
  const view = new DataView(bytes.buffer);
  bytes.set([0x49, 0x49, 42, 0]);
  view.setUint32(4, 8, true);
  view.setUint16(8, 1, true);
  view.setUint16(10, 0x010f, true);
  view.setUint16(12, 2, true);
  view.setUint32(14, make.length + 1, true);
  view.setUint32(18, 32, true);
  bytes.set(new TextEncoder().encode(make), 32);
  return bytes;
}

const dng = writeSyntheticDng({ patches: [[200, 100, 50]], columns: 1, patchSize: 4 }).bytes as Uint8Array<ArrayBuffer>;

describe('isUnreadableRawTiff', () => {
  it.each([
    ['shot.CR2', tiffFrom('Canon')],
    ['shot.pef', tiffFrom('NIKON CORPORATION')],
  ])('is true for %s, whose first image is only a thumbnail', async (name, bytes) => {
    await expect(isUnreadableRawTiff(new File([bytes], name.split(' ').at(-1)!))).resolves.toBe(true);
  });

  it.each([
    ['shot.dng', dng],
    ['scan.tif', dng],
    ['shot.cr2', dng],
    ['shot.NEF', tiffFrom('NIKON CORPORATION')],
  ])('leaves %s to the RAW decoder, which opens it or says why not', async (name, bytes) => {
    await expect(isUnreadableRawTiff(new File([bytes], name))).resolves.toBe(false);
  });

  it('leaves an ordinary TIFF saved by a camera maker’s software alone', async () => {
    await expect(isUnreadableRawTiff(new File([tiffFrom('NIKON CORPORATION')], 'export.tif'))).resolves.toBe(false);
  });

  it('is false for anything that is not a TIFF, and for an empty file', async () => {
    await expect(isUnreadableRawTiff(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'renamed.cr2'))).resolves.toBe(false);
    await expect(isUnreadableRawTiff(new File([], 'empty.cr2'))).resolves.toBe(false);
  });
});
