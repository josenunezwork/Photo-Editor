import { describe, expect, it } from 'vitest';
import type { PhotoMeasurements } from './photoMeasurements';
import { parsePhotoTriageRequest, PHOTO_TRIAGE_COPY, triageProjectPhotos, type MeasuredProjectPhoto } from './projectPhotoTriage';

const evidence = (patch: Partial<PhotoMeasurements> = {}): PhotoMeasurements => ({ version: 1, width: 768, height: 512, sharpness: 200,
  sharpnessRegion: 'centre-weighted', exposure: { mean: 0.5, median: 0.5, shadowsClipped: 0, highlightsClipped: 0 }, noise: 0,
  colourCast: { red: 0, green: 0, blue: 0, strength: 0 }, hash: '0f0f0f0f0f0f0f0f', subject: null, ...patch });
const photo = (id: string, patch: Partial<PhotoMeasurements> = {}): MeasuredProjectPhoto => ({ id, title: id, evidence: evidence(patch) });

describe('project triage requests and evidence', () => {
  it('routes the requested questions locally, leaving editing instructions to the compiler', () => {
    expect(parsePhotoTriageRequest('pick the best 5 portraits')).toEqual({ kind: 'best', count: 5, portraits: true });
    expect(parsePhotoTriageRequest('which photos are blurry or badly exposed?')).toEqual({ kind: 'issues' });
    expect(parsePhotoTriageRequest('find the duplicates')).toEqual({ kind: 'duplicates' });
    expect(parsePhotoTriageRequest('which shots have closed eyes?')).toEqual({ kind: 'eyes' });
    expect(parsePhotoTriageRequest('flag the ones that need fixing')).toEqual({ kind: 'issues' });
    expect(parsePhotoTriageRequest('blur the background')).toBeNull();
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
    const result = triageProjectPhotos([photo('soft', { sharpness: 2 }), photo('clipped', { exposure: { mean: 0.6, median: 0.6, shadowsClipped: 0, highlightsClipped: 0.2 } }), { id: 'unavailable', title: 'unavailable', evidence: null }], { kind: 'issues' });
    expect(result.photos.map(p => p.id).sort()).toEqual(['clipped', 'soft']);
    expect(result.unavailable).toBe(1);
    expect(result.summary).toContain(PHOTO_TRIAGE_COPY.unavailable(1));
    expect(result.flag).toBe('reject');
  });
  it('never fabricates closed-eye or portrait evidence', () => {
    const result = triageProjectPhotos([photo('a')], { kind: 'eyes' });
    expect(result.photos).toEqual([]);
    expect(result.summary).toBe(PHOTO_TRIAGE_COPY.eyes);
    expect(triageProjectPhotos([photo('a')], { kind: 'best', count: 5, portraits: true }).summary).toContain(PHOTO_TRIAGE_COPY.portraitLimit);
  });
});
