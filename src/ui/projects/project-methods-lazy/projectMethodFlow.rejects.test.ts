import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { projectSampleOption, suggestProjectSamples } from './projectMethodFlow';

function photo(id: string, width: number, flag?: 'pick' | 'reject'): LibraryDocumentRef {
  return { id, title: id, width, height: 800, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` }, ...(flag ? { flag } : {}) } as LibraryDocumentRef;
}

async function options(refs: readonly LibraryDocumentRef[]) {
  return Promise.all(refs.map(ref => projectSampleOption(ref, null, null)));
}

describe('Looks sample suggestions leave out culled rejects', () => {
  it('marks only rejected photos', async () => {
    const [kept, picked, rejected] = await options([photo('a', 800), photo('b', 900, 'pick'), photo('c', 1000, 'reject')]);
    expect(kept!.rejected).toBeUndefined();
    expect(picked!.rejected).toBeUndefined();
    expect(rejected!.rejected).toBe(true);
    expect('rejected' in kept!).toBe(false);
  });

  it('skips rejected photos when enough others remain', async () => {
    // Rejects are the widest, most distinct photos, so a spread-out pick would reach for them first.
    const refs = [
      ...['k1', 'k2', 'k3', 'k4', 'k5'].map((id, i) => photo(id, 800 + i * 10)),
      ...['r1', 'r2', 'r3'].map((id, i) => photo(id, 3000 + i * 1500, 'reject')),
    ];
    const ids = suggestProjectSamples(await options(refs), 16);
    expect(ids.length).toBe(3);
    expect(ids.filter(id => id.startsWith('r'))).toEqual([]);
  });

  it('keeps today\'s suggestions when every photo is rejected, so Looks can still start', async () => {
    const refs = ['r1', 'r2', 'r3', 'r4'].map((id, i) => photo(id, 800 + i * 400, 'reject'));
    const all = await options(refs);
    const unflagged = await options(refs.map(ref => photo(ref.id, ref.width)));
    expect(suggestProjectSamples(all, 4).length).toBe(3);
    expect(suggestProjectSamples(all, 4)).toEqual(suggestProjectSamples(unflagged, 4));
  });

  it('keeps today\'s suggestions when fewer than three photos are not rejected', async () => {
    const refs = [photo('k1', 800), photo('k2', 900), ...['r1', 'r2'].map((id, i) => photo(id, 2000 + i * 900, 'reject'))];
    const flagged = await options(refs);
    const unflagged = await options(refs.map(ref => photo(ref.id, ref.width)));
    const ids = suggestProjectSamples(flagged, 4);
    expect(ids.length).toBe(3);
    expect(ids).toEqual(suggestProjectSamples(unflagged, 4));
  });
});
