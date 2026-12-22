import { describe, expect, it } from 'vitest';
import type { PhotoMeasurements } from './photoMeasurements';
import { parsePhotoTriageRequest, PHOTO_TRIAGE_COPY, triageProjectPhotos, type MeasuredProjectPhoto } from './projectPhotoTriage';

const evidence = (patch: Partial<PhotoMeasurements> = {}): PhotoMeasurements => ({ version: 1, width: 768, height: 512, sharpness: 200,
  sharpnessRegion: 'centre-weighted', exposure: { mean: 0.5, median: 0.5, shadowsClipped: 0, highlightsClipped: 0 }, noise: 0,
  colourCast: { red: 0, green: 0, blue: 0, strength: 0 }, hash: '0f0f0f0f0f0f0f0f', subject: null, ...patch });
const photo = (id: string, patch: Partial<PhotoMeasurements> = {}): MeasuredProjectPhoto => ({ id, title: id, evidence: evidence(patch) });

describe('project triage requests and evidence', () => {
  it('uses singular verbs when exactly one photo is excluded', () => {
    expect(PHOTO_TRIAGE_COPY.unavailable(1)).toBe('1 photo could not be measured and was excluded.');
    expect(PHOTO_TRIAGE_COPY.unavailable(2)).toMatch(/were excluded/u);
    expect(PHOTO_TRIAGE_COPY.faceUnavailable(1)).toContain('it was');
    expect(PHOTO_TRIAGE_COPY.faceUnavailable(2)).toContain('they were');
  });
  it('agrees with countNoun singularity for floored non-integer and invalid counts', () => {
    expect(PHOTO_TRIAGE_COPY.unavailable(1.5)).toBe('1 photo could not be measured and was excluded.');
    expect(PHOTO_TRIAGE_COPY.faceUnavailable(1.5)).toContain('for 1 photo; it was');
    expect(PHOTO_TRIAGE_COPY.unavailable(0)).toBe('0 photos could not be measured and were excluded.');
    expect(PHOTO_TRIAGE_COPY.unavailable(Number.NaN)).toBe('0 photos could not be measured and were excluded.');
    expect(PHOTO_TRIAGE_COPY.faceUnavailable(0)).toContain('for 0 photos; they were');
  });
  it('routes the requested questions locally, leaving editing instructions to the compiler', () => {
    expect(parsePhotoTriageRequest('pick the best 5 portraits')).toEqual({ kind: 'best', count: 5, portraits: true });
    expect(parsePhotoTriageRequest('which photos are blurry or badly exposed?')).toEqual({ kind: 'blur-exposure' });
    expect(parsePhotoTriageRequest('find the duplicates')).toEqual({ kind: 'duplicates' });
    expect(parsePhotoTriageRequest('which shots have closed eyes?')).toEqual({ kind: 'eyes' });
    expect(parsePhotoTriageRequest('flag the ones that need fixing')).toEqual({ kind: 'issues' });
    expect(parsePhotoTriageRequest('blur the background')).toBeNull();
    expect(parsePhotoTriageRequest('duplicate this layer')).toBeNull();
    expect(parsePhotoTriageRequest('fix closed eyes')).toBeNull();
    expect(parsePhotoTriageRequest('fix the exposure')).toBeNull();
  });
  it('penalizes extra near-duplicates and explains the transparent score', () => {
    const result = triageProjectPhotos([photo('one', { sharpness: 240 }), photo('copy'), photo('different', { hash: '00ff00ff00ff00ff', sharpness: 190 })], { kind: 'best', count: 2, portraits: false });
    expect(result.photos.map(p => p.id)).toEqual(['one', 'different']);
    expect(result.summary).toContain(PHOTO_TRIAGE_COPY.ranking);
    expect(result.flag).toBe('pick');
    const duplicates = triageProjectPhotos([photo('one', { sharpness: 240 }), photo('copy')], { kind: 'duplicates' });
    expect(duplicates.photos).toEqual([expect.objectContaining({ id: 'copy', duplicateOf: 'one', reason: PHOTO_TRIAGE_COPY.duplicate('one') })]);
  });
  it('does not group blank frames or different exposures just because their hash matches', () => {
    expect(triageProjectPhotos([photo('a', { sharpness: 0 }), photo('b', { sharpness: 0 })], { kind: 'duplicates' }).photos).toEqual([]);
    expect(triageProjectPhotos([photo('a'), photo('b', { exposure: { mean: 0.1, median: 0.1, shadowsClipped: 0.5, highlightsClipped: 0 } })], { kind: 'duplicates' }).photos).toEqual([]);
  });
  it('flags soft and clipped evidence and keeps unmeasurable photos explicit', () => {
    const result = triageProjectPhotos([photo('soft', { sharpness: 2 }), photo('clipped', { exposure: { mean: 0.85, median: 0.9, shadowsClipped: 0, highlightsClipped: 0.2 } }), { id: 'unavailable', title: 'unavailable', evidence: null }], { kind: 'issues' });
    expect(result.photos.map(p => p.id).sort()).toEqual(['clipped', 'soft']);
    expect(result.unavailable).toBe(1);
    expect(result.summary).toContain(PHOTO_TRIAGE_COPY.unavailable(1).replace(/\.$/u, ''));
    expect(result.flag).toBe('reject');
  });
  it('never fabricates closed-eye or portrait evidence', () => {
    const result = triageProjectPhotos([photo('a')], { kind: 'eyes' });
    expect(result.photos).toEqual([]);
    expect(result.summary).toBe(PHOTO_TRIAGE_COPY.eyes);
    expect(triageProjectPhotos([photo('a')], { kind: 'best', count: 5, portraits: true }).summary).toContain(PHOTO_TRIAGE_COPY.portraitLimit.replace(/\.$/u, ''));
  });
});

it('ranks detected portraits separately from sharper products without inventing an eye-state signal', () => {
  const result = triageProjectPhotos([photo('portrait', { faceDetected: true, sharpness: 180 }), photo('product', { faceDetected: false, sharpness: 2000 }),
    photo('unavailable', { faceDetected: null })], { kind: 'best', portraits: true, count: 5 });
  expect(result.photos.map(photo => photo.id)).toEqual(['portrait']);
  expect(result.summary).toContain(PHOTO_TRIAGE_COPY.facesOnly.replace(/\.$/u, ''));
  expect(result.summary).not.toContain(PHOTO_TRIAGE_COPY.portraitLimit);
});
it('uses a subject matte for exposure instead of rejecting an intentional white background', () => {
  const clipped = { mean: 0.9, median: 1, shadowsClipped: 0, highlightsClipped: 0.7 };
  const subject = { area: 0.3, x: 0.5, y: 0.5, exposure: { mean: 0.5, median: 0.5, shadowsClipped: 0, highlightsClipped: 0 } };
  const result = triageProjectPhotos([photo('product', { exposure: clipped, subject })], { kind: 'blur-exposure' });
  expect(result.photos).toEqual([]);
});

it('keeps an intentional dark background out of exposure flags when no subject matte is available', () => {
  const result = triageProjectPhotos([photo('product', { exposure: { mean: 0.2, median: 0.02, shadowsClipped: 0.5, highlightsClipped: 0 } })], { kind: 'blur-exposure' });
  expect(result.photos).toEqual([]);
});

describe('which ones are too dark', () => {
  const lit = (id: string, mean: number, subject?: number) => photo(id, { exposure: { mean, median: mean, shadowsClipped: 0, highlightsClipped: 0 },
    ...(subject === undefined ? {} : { subject: { exposure: { mean: subject, median: subject, shadowsClipped: 0, highlightsClipped: 0 } } as PhotoMeasurements['subject'] }) });

  it('reads the question, never an instruction or one photo’s own area', () => {
    expect(parsePhotoTriageRequest('which ones are too dark?')).toEqual({ kind: 'dark' });
    expect(parsePhotoTriageRequest('are any of these too bright?')).toEqual({ kind: 'bright' });
    expect(parsePhotoTriageRequest('are any of these blurry?')).toEqual({ kind: 'blur' });
    for (const text of ['these are too dark', 'brighten the dark ones', 'which part is too dark?', 'make the photos darker']) expect(parsePhotoTriageRequest(text)).toBeNull();
  });
  it('lists the photos that stand out from the set, darkest first, and none in an even set', () => {
    const set = [lit('a', 0.6), lit('b', 0.62), lit('c', 0.4), lit('d', 0.15), lit('e', 0.61)];
    const dark = triageProjectPhotos(set, { kind: 'dark' });
    expect(dark.photos.map(pick => pick.id)).toEqual(['d', 'c']);
    expect(triageProjectPhotos([lit('a', 0.6), lit('b', 0.62)], { kind: 'dark' }).photos).toEqual([]);
    expect(triageProjectPhotos([lit('a', 0.6), lit('b', 0.62), lit('c', 0.9)], { kind: 'bright' }).photos.map(pick => pick.id)).toEqual(['c']);
  });
  it('never calls a well-lit photo dark for the color of its product', () => {
    const set = [lit('a', 0.8, 0.6), lit('b', 0.82, 0.62), lit('navy mug', 0.7, 0.1)];
    expect(triageProjectPhotos(set, { kind: 'dark' }).photos).toEqual([]);
    const large = photo('large dark product', { exposure: { mean: 0.35, median: 0.8, shadowsClipped: 0, highlightsClipped: 0 } });
    expect(triageProjectPhotos([...set, large], { kind: 'dark' }).photos).toEqual([]);
  });
  it('answers in counts and names, short once there are many', () => {
    expect(PHOTO_TRIAGE_COPY.answer('dark', ['Mug', 'Jar'], 6)).toBe('2 of 6 look too dark: Mug and Jar.');
    expect(PHOTO_TRIAGE_COPY.answer('dark', ['Mug'], 6)).toBe('1 of 6 looks too dark: Mug.');
    expect(PHOTO_TRIAGE_COPY.answer('dark', [], 6)).toBe('None of these 6 photos look too dark.');
    expect(PHOTO_TRIAGE_COPY.answer('dark', Array.from({ length: 9 }, (_, i) => `p${i}`), 60)).toBe('9 of 60 look too dark.');
    expect(PHOTO_TRIAGE_COPY.answer('best', ['Mug'], 6)).toBeNull();
  });
});
