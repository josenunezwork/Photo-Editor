import { describe, expect, it } from 'vitest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from './pixels';
import { createGeneralImageQualityReviewContext } from './qualityEvidenceClient';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA as version, type GeneralImageQualityFinding } from './qualityEvidenceTypes';
import { finiteQualityRetentionBytes, GENERAL_IMAGE_FINITE_QUALITY_MAX_BYTES, parseFiniteQualityRetention, prepareFiniteQualityRetention, verifyStoredFiniteQualityRetention } from './finiteQualityStorage';
const hash = 'a'.repeat(64);
const binding = { taskId: 'task', sourcePixelDigest: hash, candidatePixelDigest: 'b'.repeat(64), width: 1, height: 1, requirements: [{ id: 'req', text: 'Fix contact gap' }] };
async function fields() {
  const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array([1, 2, 3, 255]))!;
  const previews = [await createGeneralImagePreview(pixels, 'source', 'source'), await createGeneralImagePreview(pixels, 'candidate', 'candidate')];
  const qualityReviewContext = (await createGeneralImageQualityReviewContext({ taskId: binding.taskId, intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: binding.sourcePixelDigest, candidateSha256: binding.candidatePixelDigest, sourceWidth: 1, sourceHeight: 1 }, previews, [{ viewId: 'source-view', previewIndex: 0, kind: 'individual-full' }, { viewId: 'candidate-view', previewIndex: 1, kind: 'individual-full' }]))!;
  const finding: GeneralImageQualityFinding = { requirementId: 'req', viewIds: ['source-view', 'candidate-view'], bbox: { x: 0, y: 0, width: 1, height: 1 }, category: 'contact', sourceObservation: 'Gap is visible.', candidateObservation: 'Requested gap is fixed.', origin: 'intentional-or-valid', disposition: 'nonissue', severity: 'none', confidence: 'high', suggestedIntervention: 'none' };
  return { qualityReviewContext, qualityEvidence: { version, viewSetDigest: qualityReviewContext.viewSetDigest, findings: [finding] } };
}
describe('finite ready-result diagnostic retention', () => {
  it('preserves absent historical metadata and snapshots valid diagnostic observations without pixel payloads', async () => {
    expect(await prepareFiniteQualityRetention({}, binding)).toEqual({});
    const original = await fields(); const saved = await prepareFiniteQualityRetention(original, binding);
    expect(saved).toEqual(original); expect(saved.qualityEvidence).not.toBe(original.qualityEvidence);
    expect(JSON.stringify(saved)).not.toContain('data:image'); expect(JSON.stringify(saved)).not.toContain('rgbaBase64');
  });
  it('rejects missing-versus-null pairs and mismatched task, intent, candidate, source and visual requirements', async () => {
    const good = await fields();
    for (const value of [{ qualityEvidence: good.qualityEvidence }, { qualityReviewContext: good.qualityReviewContext }, { ...good, qualityReviewContext: undefined }, { ...good, qualityEvidence: null }, { ...good, qualityEvidenceOmission: 'metadata-limit' }]) expect(() => parseFiniteQualityRetention(value as Parameters<typeof parseFiniteQualityRetention>[0], binding)).toThrow();
    for (const changed of [{ ...binding, taskId: 'other' }, { ...binding, sourcePixelDigest: 'c'.repeat(64) }, { ...binding, candidatePixelDigest: hash }, { ...binding, width: 2 }, { ...binding, requirements: [{ id: 'other', text: 'Other' }] }]) await expect(prepareFiniteQualityRetention(good, changed)).rejects.toThrow('identity mismatch');
    await expect(prepareFiniteQualityRetention({ ...good, qualityReviewContext: { ...good.qualityReviewContext, intentEpoch: 1 } }, binding)).rejects.toThrow();
  });
  it('rejects substituted view-set digests before persistence and honors lifecycle revocation', async () => {
    const good = await fields();
    const stale = { ...good, qualityReviewContext: { ...good.qualityReviewContext, viewSetDigest: hash }, qualityEvidence: { ...good.qualityEvidence, viewSetDigest: hash } };
    await expect(prepareFiniteQualityRetention(stale, binding)).rejects.toThrow('view digest');
    let current = true;
    await expect(prepareFiniteQualityRetention(good, binding, () => { const was = current; current = false; return was; })).rejects.toThrow('Stale');
  });
  it('bounds encoded diagnostics below the existing 64 KiB hold and explicitly omits oversize control-character JSON', async () => {
    const good = await fields();
    const observation = `${'\u0000'.repeat(399)}x`;
    const large = { ...good, qualityEvidence: { ...good.qualityEvidence, findings: Array.from({ length: 12 }, () => ({ ...good.qualityEvidence.findings[0], sourceObservation: observation, candidateObservation: observation })) } };
    expect(finiteQualityRetentionBytes(large)).toBeGreaterThan(GENERAL_IMAGE_FINITE_QUALITY_MAX_BYTES);
    expect(GENERAL_IMAGE_FINITE_QUALITY_MAX_BYTES + 16 * 1024).toBe(64 * 1024);
    expect(await prepareFiniteQualityRetention(large, binding)).toEqual({ qualityEvidenceOmission: 'metadata-limit' });
    await expect(verifyStoredFiniteQualityRetention(large, binding)).rejects.toThrow('Oversized stored');
    expect(await prepareFiniteQualityRetention({ qualityEvidenceOmission: 'metadata-limit' }, binding)).toEqual({ qualityEvidenceOmission: 'metadata-limit' });
  });
});
