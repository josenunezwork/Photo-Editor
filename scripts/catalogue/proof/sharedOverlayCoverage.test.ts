import { expect, it } from 'vitest';
import { summarizeSharedOverlayCoverage, type CensusPhoto } from './sharedOverlayCoverage';

it('counts artwork outside the corner independently of corner admission', () => {
  const photo = (id: string, marks: CensusPhoto['marks']): CensusPhoto => ({
    id, source: '/catalogue-full/mailboxes/' + id, sourceName: id, sha256: id, pixelSize: [1000, 1000], marks,
  });
  const corner = { box: [0.78, 0.93, 0.98, 0.97] } as const;
  const interior = { box: [0.3, 0.35, 0.6, 0.55] } as const;
  const photos = [
    photo('a', { 'custom-diagonal': { box: [...interior.box] }, 'mailboxes-wordmark': { box: [...corner.box] } }),
    photo('b', { 'mailboxes-wordmark-white': { box: [...corner.box] } }),
    photo('c', { 'custom-configurations': { box: [...interior.box] } }),
  ];
  const result = summarizeSharedOverlayCoverage(photos, {
    cohorts: [{ fits: [{ id: 'a', status: 'ready' }] }],
    statuses: {}, abstentions: { b: 'too-few-same-size-scenes', c: 'no-matching-artwork' },
  });
  expect(result).toMatchObject({
    photos: 3, cornerAdmitted: 1, noCornerAdmission: 2, interiorDiagonal: 1, stackedText: 1,
    unhandledDiagonalOrStack: 2, photosWithUnhandledArtwork: 3, smallCornerFamilies: { 'mailboxes-wordmark-white': 1 },
    noCornerAdmissionByReason: { 'too-few-same-size-scenes': 1, 'no-matching-artwork': 1 },
  });
  expect(result.rows[0]?.outside).toEqual(['custom-diagonal']);
});
