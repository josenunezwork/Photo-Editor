import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { readSmbLockerPhotoNames, smbMailboxPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { sha256Text } from '@/lib/automation/core/digest';
import { serializeBrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { assembleBrandMarkSetFromSummaries, createBrandMarkLearner, summarizePhotoForBrandMarks, type BrandMarkRaster } from './brandMarks';

async function shopPhotos(): Promise<BrandMarkRaster[]> {
  const shop = ['tests/fixtures/photos/smb', `${homedir()}/Projects/Photo Editor/tests/fixtures/photos/smb`]
    .find(path => existsSync(join(path, 'mailboxes')) && existsSync(join(path, 'lockers')));
  if (!shop) return [];
  const lockers = (await readSmbLockerPhotoNames(shop)).filter(name => /\.jpe?g$/i.test(name));
  const paths = [
    ...smbMailboxPhotoNames.slice(4, 30).map(name => join(shop, 'mailboxes', name)),
    ...lockers.slice(57, 73).map(name => join(shop, 'lockers', name)),
  ];
  const photos = [];
  for (const path of paths) {
    const { width, height, data } = jpeg.decode(await readFile(path), { useTArray: true });
    photos.push({ width, height, rgba: data });
  }
  return photos;
}

async function expectParity(photos: readonly BrandMarkRaster[]) {
  const learner = createBrandMarkLearner();
  for (const photo of photos) learner.add(photo);
  const expected = serializeBrandMarkSet(learner.finish());
  const saved = structuredClone(photos.map(photo => summarizePhotoForBrandMarks(photo)));
  const alternateOrder = [...saved.filter((_, index) => index % 2 === 0), ...saved.filter((_, index) => index % 2 !== 0).reverse()];
  for (const summaries of [saved, [...saved].reverse(), alternateOrder]) {
    const actual = serializeBrandMarkSet(assembleBrandMarkSetFromSummaries(summaries));
    expect(actual).toBe(expected);
    expect(await sha256Text(actual)).toBe(await sha256Text(expected));
  }
}

describe('brand-mark photo summaries', () => {
  it('preserves the exact serialized set through structured clone and reordered input', async () => {
    const photos = Array.from({ length: 8 }, (_, index) => {
      const width = 150 + 15 * index, height = 180;
      const rgba = new Uint8Array(width * height * 4).fill(255);
      for (let y = 35; y < 95 + index; y++) for (let x = 40; x < 55 + index * 6; x++) {
        rgba.set([20 + index * 7, 80 + index * 3, 49, 255], (y * width + x) * 4);
      }
      return { width, height, rgba };
    });
    await expectParity(photos);
  });

  it('preserves the exact learned-set digest for the 42 shop photos when available', async () => {
    const photos = await shopPhotos();
    if (!photos.length) return;
    expect(photos).toHaveLength(42);
    const set = assembleBrandMarkSetFromSummaries(photos.map(photo => summarizePhotoForBrandMarks(photo)));
    expect(set.templates.length).toBeGreaterThan(0);
    await expectParity(photos);
  }, 45_000);
});
