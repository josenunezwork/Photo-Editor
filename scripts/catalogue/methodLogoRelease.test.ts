import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { learnBrandMarks } from '@/lib/automation/generalImage/methodBrandMarks';
import * as subject from '@/lib/automation/generalImage/methodLocalSubject';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { prepareCatalogueMethod } from './localMethod';

afterEach(() => vi.restoreAllMocks());

function photo(variant: number) {
  const width = 240, height = 240;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  for (let y = 25; y < 200; y++) for (let x = 45 + variant * 10; x < 180; x++) {
    rgba.set([62 + variant * 20, 78, 98, 255], (y * width + x) * 4);
  }
  for (let y = 218; y < 234; y++) for (let x = 184; x < 232; x++) {
    const text = y >= 223 && y < 229 && x >= 192 && x < 224 && (x - 184) % 6 < 4;
    rgba.set(text ? [255, 255, 255, 255] : [20, 88, 156, 255], (y * width + x) * 4);
  }
  return { width, height, rgba };
}

async function fixture(policy: 'keep' | 'remove') {
  const photos = [0, 1, 2].map(photo);
  const markSet = learnBrandMarks(photos);
  expect(markSet.templates).toHaveLength(1);
  const { definition: method } = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS,
    name: 'Catalogue fallback', request: '', size: { width: 240, height: 240 },
    logos: { policy }, maxEnlargement: 1.25,
  });
  const original = photos[0]!;
  return { method, markSet, bytes: encodeRgba8Png({ ...original, data: original.rgba }) };
}

it('executes the original-pixel exclusion guard for catalogue removal', async () => {
  const input = await fixture('remove');
  const guard = vi.spyOn(subject, 'applyCapabilityExclusionMask');
  const result = await prepareCatalogueMethod({ ...input, ...{ catalogueRelease: true } });
  expect(result.status).toBe('checks-passed');
  expect(guard).toHaveBeenCalledOnce();
  expect(result.receipt).toMatchObject({ catalogueLogo: {
    status: 'removed', productPixelsChanged: 0, outsidePixelsChanged: 0,
  } });
});

it('explicit keep bypasses catalogue removal and reproduces the current raster', async () => {
  const input = await fixture('keep');
  const guard = vi.spyOn(subject, 'applyCapabilityExclusionMask');
  const control = await prepareCatalogueMethod(input);
  const candidate = await prepareCatalogueMethod({ ...input, ...{ catalogueRelease: true } });
  expect(control.status).toBe('checks-passed');
  expect(candidate).toEqual(control);
  expect(guard).not.toHaveBeenCalled();
});
