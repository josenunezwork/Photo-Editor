import { describe, expect, it } from 'vitest';
import type { Raster } from './layerProgramTypes';
import { reviewDraft } from './reviewContract';

// tl8-reviewfail: a failed critic call is an unfinished review; a cancelled one is an abort and is not swallowed.
const raster: Raster = { width: 16, height: 16, data: new Uint8Array(16 * 16 * 4).fill(200) };
const overview = { before: raster, after: raster, maxEdge: 1024 };

describe('reviewDraft transport failures', () => {
  it('rethrows an AbortError from the transport', async () => {
    const abort = new DOMException('The review was cancelled.', 'AbortError');
    await expect(reviewDraft(overview, [], [], async () => { throw abort; })).rejects.toBe(abort);
  });

  it('returns an incomplete review for any other failure or an unparseable reply', async () => {
    await expect(reviewDraft(overview, [], [], async () => { throw new Error('The critic timed out.'); }))
      .resolves.toMatchObject({ reviewIncomplete: true });
    await expect(reviewDraft(overview, [], [], async () => 'not a review'))
      .resolves.toMatchObject({ reviewIncomplete: true });
  });
});
