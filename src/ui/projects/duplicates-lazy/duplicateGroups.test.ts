import { describe, expect, it, vi } from 'vitest';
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

  it('keeps first-fit grouping with exact buckets, skips visual scans for exact-only photos and keeps mixed exact+visual groups intact', async () => {
    const matchesSpy = vi.spyOn(DuplicateSignatureMatcher.prototype, 'matches');
    const makeVisual = (id: string, exact: string | null, signature: ReturnType<typeof sample> | null, addedAt: number): DuplicatePhoto => ({
      ref: {
        id, title: id, width: 1000, height: 1000, addedAt, thumbnail: null, layerCount: 1,
        source: { kind: 'snapshot', tileDocumentId: id },
      },
      exact,
      signature,
      fileBytes: null,
      notes: [],
      looks: [],
      edits: false,
    });

    // 15 distinct visual photos + an exact copy of the last one + a visual near-duplicate of that exact pair.
    const distinct = Array.from({ length: 15 }, (_, i) =>
      makeVisual(`distinct-${i}`, `file:d-${i}`, sample({ color: [20 + i * 15, 40 + ((i * 37) % 180), 200 - i * 10], doors: (i % 4) + 1 }), i + 1),
    );
    const target = distinct[14]!;
    const exactCopySig = { ...target.signature! };
    const exactCopy = makeVisual('exact-copy', target.exact, exactCopySig, 20);
    const nearVisual = makeVisual(
      'near-visual',
      'file:recompressed',
      sample({ color: [20 + 14 * 15, 40 + ((14 * 37) % 180), 200 - 14 * 10], doors: (14 % 4) + 1, compressionNoise: 2 }),
      21,
    );

    // Also include 20 exact-only photos (no visual signature) to ensure they never trigger visual comparisons.
    const exactOnly = Array.from({ length: 20 }, (_, i) =>
      makeVisual(`exact-only-${i}`, `snapshot:only-${i}`, null, 30 + i),
    );
    const exactOnlyDup = makeVisual('exact-only-dup', 'snapshot:only-19', null, 60);

    try {
      const groups = await groupDuplicates([...distinct, exactCopy, nearVisual, ...exactOnly, exactOnlyDup], async () => {});
      expect(groups.map(group => group.map(photo => photo.ref.id))).toEqual([
        ['distinct-14', 'exact-copy', 'near-visual'],
        ['exact-only-19', 'exact-only-dup'],
      ]);

      // First-fit order is kept, so the exact copy still checks the 14 groups created before its twin (as on the base);
      // it never scans later groups, and `near-visual` checks the copy once while joining the group.
      const callsInvolvingExactCopy = matchesSpy.mock.calls.filter(
        ([a, b]) => a === exactCopySig || b === exactCopySig,
      );
      expect(callsInvolvingExactCopy).toHaveLength(15);
      expect(callsInvolvingExactCopy[14]).toEqual([nearVisual.signature, exactCopySig, 1]);
    } finally {
      matchesSpy.mockRestore();
    }
  });

  it('preserves all-pairs matching when an exact-only photo shares an exact key with a mixed visual group', async () => {
    const baseSig = sample();
    const nearSig = sample({ compressionNoise: 2 });
    const make = (id: string, exact: string | null, signature: ReturnType<typeof sample> | null, addedAt: number): DuplicatePhoto => ({
      ref: {
        id, title: id, width: 1000, height: 1000, addedAt, thumbnail: null, layerCount: 1,
        source: { kind: 'snapshot', tileDocumentId: id },
      },
      exact,
      signature,
      fileBytes: null,
      notes: [],
      looks: [],
      edits: false,
    });

    const p0 = make('p0', 'file:a', baseSig, 1);
    const p1 = make('p1', 'file:b', nearSig, 2);
    const p2 = make('p2', 'file:a', null, 3);
    const p3 = make('p3', 'file:a', null, 4);

    // p0+p1 form a mixed visual group; p2 has no signature so it cannot match p1, and p3 pairs with p2 by exact key.
    const groups = await groupDuplicates([p0, p1, p2, p3], async () => {});
    expect(groups.map(group => group.map(photo => photo.ref.id))).toEqual([
      ['p0', 'p1'],
      ['p2', 'p3'],
    ]);
  });

  it('joins the earliest matching group even when a later group shares its exact digest', async () => {
    const sig = (hash: string) => ({ hash, mean: 0, pixels: new Uint8Array(0), input: new Uint8Array(0) });
    const make = (id: string, addedAt: number, exact: string | null): DuplicatePhoto => ({
      ref: { id, title: id, width: 100, height: 100, addedAt, thumbnail: null, layerCount: 1,
        source: { kind: 'snapshot', tileDocumentId: id } }, exact, signature: sig(id),
      fileBytes: null, notes: [], looks: [], edits: false,
    });
    const matches = vi.spyOn(DuplicateSignatureMatcher.prototype, 'matches')
      .mockImplementation((a, b) => [a.hash, b.hash].sort().join() === 'p0,p2');
    try {
      const groups = await groupDuplicates([make('p0', 1, null), make('p1', 2, 'e'), make('p2', 3, 'e')], async () => {});
      expect(groups.map(group => group.map(photo => photo.ref.id))).toEqual([['p0', 'p2']]);
    } finally { matches.mockRestore(); }
  });
});
