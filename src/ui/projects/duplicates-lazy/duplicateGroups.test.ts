import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { duplicateExtras, groupDuplicates, type DuplicatePhoto } from './duplicateGroups';
import { duplicateSignature, DuplicateSignatureMatcher, SIGNATURE_INPUT_EDGE } from './duplicateSignatures';

function sample({ color = [55, 82, 125], doors = 2, border = 0, compressionNoise = 0 } = {}) {
  const width = SIGNATURE_INPUT_EDGE, height = width;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * 4;
    const summed = [0, 0, 0];
    for (let subY = 0; subY < 4; subY++) for (let subX = 0; subX < 4; subX++) {
      const sx = (x + (subX + 0.5) / 4 - border) / (width - 2 * border);
      const sy = (y + (subY + 0.5) / 4 - border) / (height - 2 * border);
      const cabinet = sx > 0.25 && sx < 0.7 && sy > 0.18 && sy < 0.83;
      const seam = cabinet && ((sy - 0.18) / 0.65 * doors) % 1 < 0.035;
      const logo = sx > 0.86 && sx < 0.94 && sy > 0.91 && sy < 0.95;
      const rgb = seam || logo ? [35, 35, 35] : cabinet ? color : [250, 250, 250];
      for (let c = 0; c < 3; c++) summed[c] += rgb[c];
    }
    for (let c = 0; c < 3; c++) data[offset + c] = summed[c] / 16 + ((x + y + c) % 3 - 1) * compressionNoise;
    data[offset + 3] = 255;
  }
  return duplicateSignature({ data, width, height });
}

describe('duplicate suggestions', () => {
  it('compares colour and local detail even when the silhouette and logo agree', () => {
    const matcher = new DuplicateSignatureMatcher();
    const original = sample();
    expect(matcher.matches(original, sample({ compressionNoise: 2 }), 1)).toBe(true);
    expect(matcher.matches(original, sample({ border: 2.56 }), 1)).toBe(true);
    expect(matcher.matches(original, sample({ border: -2.56 }), 1)).toBe(true);
    expect(matcher.matches(original, sample({ color: [124, 85, 64] }), 1)).toBe(false);
    expect(matcher.matches(original, sample({ doors: 3 }), 1)).toBe(false);
  });

  it('uses exact evidence without thumbnails and orders by area, existing work, then arrival', async () => {
    const make = (id: string, changes: Partial<LibraryDocumentRef> = {}, looks: string[] = []): DuplicatePhoto => ({
      ref: { id, title: id, width: 100, height: 100, addedAt: 2, thumbnail: null, layerCount: 1,
        source: { kind: 'snapshot', tileDocumentId: id }, ...changes }, exact: 'snapshot:one',
      signature: null, fileBytes: null, notes: [], looks, edits: false,
    });
    const bigger = make('bigger', { width: 200, addedAt: 7 });
    const worked = make('worked', { addedAt: 6 }, ['studio']);
    const early = make('early', { addedAt: 1 });
    const later = make('later', { addedAt: 3 });
    const distinct = { ...later, exact: 'snapshot:two' };
    expect(await groupDuplicates([early, later, distinct, worked, bigger], async () => {})).toEqual([[bigger, worked, early, later]]);
    expect(duplicateExtras({ ...worked, ref: { ...worked.ref, rating: 4, flag: 'pick' }, notes: ['note'], edits: true }, bigger))
      .toEqual({ otherDimensions: true, rating: true, flag: true, notes: true, looks: true, edits: true });
  });
});
