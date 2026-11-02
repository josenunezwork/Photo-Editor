import { describe, expect, it } from 'vitest';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImagePreview } from '@/lib/automation/generalImage/types';
import { verifyWorkerQualitySourcePreviews } from './workingInputReview';

const source: GeneralImageAsset = { ...encodeGeneralImagePixels(600, 2, new Uint8Array(600 * 2 * 4).fill(255))!, id: 'source', name: 'Source', role: 'source' };
const other: GeneralImageAsset = { ...source, ...encodeGeneralImagePixels(600, 2, new Uint8Array(600 * 2 * 4))! };
const request = (previews: GeneralImagePreview[]): GeneralImageModelRequest => ({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'critic', routingPolicyId: 'policy', routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 1000, planAllowed: false, goal: 'Change the result', assets: [], journal: [], previews, feedback: '', previousProgram: null, shareEvidence: true, remainingInspections: 0, observations: [], userDirections: [], remainingExperiments: 0, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [], step: 1 });

describe('retained worker source quality views', () => {
  it('accepts exact downsampled full and native crop views without candidate pixel authority', async () => {
    const full = await createGeneralImagePreview(source, source.id, 'source');
    const crop = await createGeneralImagePreviewCrop(source, source.id, 'source', { x: 10, y: 0, width: 12, height: 2 });
    const candidate = await createGeneralImagePreview(other, 'candidate', 'candidate');
    expect(full.width).toBeLessThan(source.width);
    expect(await verifyWorkerQualitySourcePreviews(request([full, crop, candidate]), source, () => true)).toBe(true);
  });
  it('refuses substituted full and crop PNGs despite valid shapes and identifiers', async () => {
    const full = await createGeneralImagePreview(other, source.id, 'source');
    const crop = await createGeneralImagePreviewCrop(other, source.id, 'source', { x: 10, y: 0, width: 12, height: 2 });
    expect(await verifyWorkerQualitySourcePreviews(request([full]), source, () => true)).toBe(false);
    expect(await verifyWorkerQualitySourcePreviews(request([crop]), source, () => true)).toBe(false);
  });
  it('refuses wrong source IDs, crop metadata, dimensions, absent sources and stale work', async () => {
    const full = await createGeneralImagePreview(source, source.id, 'source');
    const crop = await createGeneralImagePreviewCrop(source, source.id, 'source', { x: 10, y: 0, width: 12, height: 2 });
    for (const preview of [{ ...full, assetId: 'forged' }, { ...full, width: full.width - 1 }, { ...crop, crop: { ...crop.crop!, sourceWidth: 599 } }]) expect(await verifyWorkerQualitySourcePreviews(request([preview]), source, () => true)).toBe(false);
    expect(await verifyWorkerQualitySourcePreviews(request([]), source, () => true)).toBe(false);
    let checks = 0;
    expect(await verifyWorkerQualitySourcePreviews(request([full]), source, () => ++checks < 3)).toBe(false);
  });
});
